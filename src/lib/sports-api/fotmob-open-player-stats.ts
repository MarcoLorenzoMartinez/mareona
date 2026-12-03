import type {
  DomainPlayerProfile,
  PlayerProfileStatGroup,
  PlayerProfileStatItem,
} from "./fotmob-player-profile-types.ts";
import {
  translatePlayerStatGroupTitle,
  translatePlayerStatTitle,
} from "./fotmob-player-stats-translations.ts";
import { normalizePlayerSearchKey } from "./player-stats-matcher.ts";

const FOTMOB_SPORTING_ID = 9869;
const FOTMOB_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36",
};
const CACHE_TTL_MS = 30 * 60 * 1000;

export interface OpenPlayerStatEntry {
  readonly statValue: number;
  readonly subStatValue: number;
  readonly matchesPlayed: number;
  readonly minutesPlayed: number;
}

export interface OpenSportingPlayerRecord {
  readonly fotmobId: number;
  readonly name: string;
  readonly matchesPlayed: number;
  readonly minutesPlayed: number;
  readonly averageRating: number | null;
  readonly stats: ReadonlyMap<string, OpenPlayerStatEntry>;
}

interface FotMobPlayerCatalogResponse {
  readonly tournamentSeasons?: ReadonlyArray<{
    readonly tournamentId?: string | number;
  }>;
  readonly players?: ReadonlyArray<{
    readonly name?: string;
    readonly fetchAllUrl?: string;
  }>;
}

interface FotMobPlayerLeaderboardResponse {
  readonly TopLists?: ReadonlyArray<{
    readonly StatList?: ReadonlyArray<{
      readonly ParticipantName?: string;
      readonly ParticiantId?: number;
      readonly ParticipantId?: number;
      readonly TeamId?: number;
      readonly StatValue?: number;
      readonly SubStatValue?: number;
      readonly MinutesPlayed?: number;
      readonly MatchesPlayed?: number;
    }>;
  }>;
}

interface StatSpec {
  readonly key: string;
  readonly title: string;
  readonly mode: "total" | "per90" | "pct" | "signed";
  readonly decimals?: number;
  readonly accuracyTitle?: string;
}

const GROUP_SPECS: ReadonlyArray<{ readonly key: string; readonly items: readonly StatSpec[] }> = [
  {
    key: "shooting",
    items: [
      { key: "goals", title: "Goals", mode: "total" },
      { key: "expected_goals", title: "xG", mode: "total", decimals: 2 },
      { key: "expected_goalsontarget", title: "xGOT", mode: "total", decimals: 2 },
      { key: "total_scoring_att", title: "Shots", mode: "per90" },
      { key: "ontarget_scoring_att", title: "Shots on target", mode: "per90", accuracyTitle: "Shot conversion %" },
      { key: "big_chance_missed", title: "Big chances missed", mode: "total" },
    ],
  },
  {
    key: "passing",
    items: [
      { key: "goal_assist", title: "Assists", mode: "total" },
      { key: "expected_assists", title: "xA", mode: "total", decimals: 2 },
      { key: "total_att_assist", title: "Chances created", mode: "total" },
      { key: "big_chance_created", title: "Big chances created", mode: "total" },
      { key: "accurate_pass", title: "Accurate passes", mode: "per90", accuracyTitle: "Pass accuracy" },
      { key: "accurate_long_balls", title: "Accurate long balls", mode: "per90", accuracyTitle: "Long ball accuracy" },
      { key: "lbp_total", title: "Line-breaking passes", mode: "per90" },
    ],
  },
  {
    key: "possession",
    items: [
      { key: "touches_in_opp_box", title: "Touches in opposition box", mode: "per90" },
      { key: "won_contest", title: "Dribbles", mode: "per90", accuracyTitle: "Dribbles success rate" },
      { key: "penalty_won", title: "Penaltis provocados", mode: "total" },
    ],
  },
  {
    key: "defending",
    items: [
      { key: "defensive_contributions", title: "Defensive actions", mode: "per90" },
      { key: "total_tackle", title: "Tackles", mode: "per90" },
      { key: "interception", title: "Interceptions", mode: "per90" },
      { key: "effective_clearance", title: "Clearances", mode: "per90" },
      { key: "outfielder_block", title: "Blocks", mode: "per90" },
      { key: "ball_recovery", title: "Recoveries", mode: "per90" },
      { key: "poss_won_att_3rd", title: "Possession won final 3rd", mode: "per90" },
      { key: "penalty_conceded", title: "Penaltis cometidos", mode: "total" },
    ],
  },
  {
    key: "goalkeeping",
    items: [
      { key: "saves", title: "Saves", mode: "per90" },
      { key: "_save_percentage", title: "Save percentage", mode: "pct" },
      { key: "goals_conceded", title: "Goals conceded", mode: "per90" },
      { key: "_goals_prevented", title: "Goals prevented", mode: "signed", decimals: 2 },
      { key: "clean_sheet", title: "Clean sheets", mode: "total" },
      { key: "total_high_claim", title: "High claims", mode: "per90" },
      { key: "total_keeper_sweeper", title: "Sweeper actions", mode: "per90" },
    ],
  },
  {
    key: "discipline",
    items: [
      { key: "yellow_card", title: "Yellow cards", mode: "total" },
      { key: "red_card", title: "Red cards", mode: "total" },
      { key: "fouls", title: "Fouls committed", mode: "per90" },
    ],
  },
];

let cachedPlayersMap: {
  readonly data: ReadonlyMap<number, OpenSportingPlayerRecord>;
  readonly expiresAt: number;
} | null = null;
let inFlightPlayersMap: Promise<ReadonlyMap<number, OpenSportingPlayerRecord>> | null = null;

function formatNumber(val: number, decimals: number = 0): string {
  if (decimals === 0) return String(Math.round(val));
  return Number.isInteger(val) ? String(val) : val.toFixed(decimals);
}

/**
 * Fetches all Sporting Gijón player season metrics from FotMob's open `teamseasonstats`
 * and `data.fotmob.com` leaderboard JSON feeds (`200 OK`), cached in memory across the squad.
 *
 * @returns Map keyed by FotMob player ID containing minutes, rating, and stat entries.
 */
export async function fetchOpenSportingPlayerStatsMap(): Promise<
  ReadonlyMap<number, OpenSportingPlayerRecord>
> {
  if (cachedPlayersMap && Date.now() < cachedPlayersMap.expiresAt) {
    return cachedPlayersMap.data;
  }
  if (inFlightPlayersMap) {
    return inFlightPlayersMap;
  }

  inFlightPlayersMap = (async () => {
    const result = new Map<number, OpenSportingPlayerRecord>();
    try {
      const baseRes = await fetch(
        `https://www.fotmob.com/api/data/teamseasonstats?teamId=${FOTMOB_SPORTING_ID}`,
        { headers: FOTMOB_HEADERS, cache: "no-store", signal: AbortSignal.timeout(5000) }
      );
      if (!baseRes.ok) return result;
      const baseJson = (await baseRes.json()) as FotMobPlayerCatalogResponse;
      const tid = baseJson.tournamentSeasons?.[0]?.tournamentId;
      if (!tid) return result;

      const catRes = await fetch(
        `https://www.fotmob.com/api/data/teamseasonstats?teamId=${FOTMOB_SPORTING_ID}&tournamentId=${tid}`,
        { headers: FOTMOB_HEADERS, cache: "no-store", signal: AbortSignal.timeout(5000) }
      );
      if (!catRes.ok) return result;
      const catJson = (await catRes.json()) as FotMobPlayerCatalogResponse;

      const playerFeeds = (catJson.players ?? []).filter(
        (p): p is { readonly name: string; readonly fetchAllUrl: string } =>
          Boolean(p.name && p.fetchAllUrl?.startsWith("https://data.fotmob.com/"))
      );

      const mutable = new Map<
        number,
        {
          name: string;
          matchesPlayed: number;
          minutesPlayed: number;
          averageRating: number | null;
          stats: Map<string, OpenPlayerStatEntry>;
        }
      >();

      const settled = await Promise.allSettled(
        playerFeeds.map(async (feed) => {
          const r = await fetch(feed.fetchAllUrl, {
            headers: FOTMOB_HEADERS,
            cache: "no-store",
            signal: AbortSignal.timeout(5000),
          });
          if (!r.ok) return null;
          const json = (await r.json()) as FotMobPlayerLeaderboardResponse;
          const sportingRows = (json.TopLists?.[0]?.StatList ?? []).filter(
            (row) => row.TeamId === FOTMOB_SPORTING_ID
          );
          return { key: feed.name, rows: sportingRows };
        })
      );

      for (const item of settled) {
        if (item.status !== "fulfilled" || !item.value) continue;
        const { key, rows } = item.value;
        for (const row of rows) {
          const pid = row.ParticiantId ?? row.ParticipantId;
          if (!pid || typeof row.StatValue !== "number") continue;

          let acc = mutable.get(pid);
          if (!acc) {
            acc = {
              name: row.ParticipantName ?? "",
              matchesPlayed: row.MatchesPlayed ?? 0,
              minutesPlayed: row.MinutesPlayed ?? 0,
              averageRating: null,
              stats: new Map(),
            };
            mutable.set(pid, acc);
          }

          if ((row.MatchesPlayed ?? 0) > acc.matchesPlayed) {
            acc.matchesPlayed = row.MatchesPlayed ?? acc.matchesPlayed;
          }
          if ((row.MinutesPlayed ?? 0) > acc.minutesPlayed) {
            acc.minutesPlayed = row.MinutesPlayed ?? acc.minutesPlayed;
          }
          if (key === "rating") {
            acc.averageRating = row.StatValue;
          }

          acc.stats.set(key, {
            statValue: row.StatValue,
            subStatValue: typeof row.SubStatValue === "number" ? row.SubStatValue : 0,
            matchesPlayed: row.MatchesPlayed ?? 0,
            minutesPlayed: row.MinutesPlayed ?? 0,
          });
        }
      }

      for (const [pid, acc] of mutable.entries()) {
        result.set(pid, {
          fotmobId: pid,
          name: acc.name,
          matchesPlayed: acc.matchesPlayed,
          minutesPlayed: acc.minutesPlayed,
          averageRating: acc.averageRating,
          stats: acc.stats,
        });
      }

      if (result.size > 0) {
        cachedPlayersMap = {
          data: result,
          expiresAt: Date.now() + CACHE_TTL_MS,
        };
      }
    } catch {
      // Return partial/empty map transparently without throwing
    }
    return result;
  })().finally(() => {
    inFlightPlayersMap = null;
  });

  return inFlightPlayersMap;
}

const OPEN_NAME_ALIAS_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["guillermo", "guille"],
  ["ignacio", "nacho"],
  ["mata", "matabuena"],
];

function buildSearchVariants(raw: string): string[] {
  const base = normalizePlayerSearchKey(raw);
  if (!base) return [];
  const variants = new Set<string>([base]);
  for (const [a, b] of OPEN_NAME_ALIAS_PAIRS) {
    if (base.includes(a)) variants.add(base.replace(a, b));
    if (base.includes(b)) variants.add(base.replace(b, a));
  }
  return [...variants];
}

/**
 * Matches a Sporting player against the cached open `data.fotmob.com` roster by normalized name.
 */
export function findOpenPlayerIdByName(
  playersMap: ReadonlyMap<number, OpenSportingPlayerRecord>,
  playerName: string,
  fullName?: string | null
): number | null {
  const variants = [
    ...buildSearchVariants(playerName),
    ...(fullName ? buildSearchVariants(fullName) : []),
  ];

  for (const record of playersMap.values()) {
    const rKey = normalizePlayerSearchKey(record.name);
    if (!rKey) continue;
    for (const v of variants) {
      if (rKey === v || rKey.includes(v) || v.includes(rKey)) {
        return record.fotmobId;
      }
    }
  }
  return null;
}

/**
 * Builds a `DomainPlayerProfile` containing real seasonal stats, minutes, and average rating
 * from FotMob's open `data.fotmob.com` leaderboards without requiring gated `/api/data/playerData`.
 *
 * @param playerId FotMob player ID.
 * @param record Open seasonal player record, or undefined if player has no league stats yet.
 * @param fallbackName Display name from ESPN squad.
 * @param shirtNumber Dorsal from ESPN squad.
 * @returns Normalized DomainPlayerProfile, or null if no seasonal record exists.
 */
export function buildPlayerProfileFromOpenStats(
  playerId: number,
  record: OpenSportingPlayerRecord | undefined,
  fallbackName: string = "",
  shirtNumber: number | null = null
): DomainPlayerProfile | null {
  if (!record || record.stats.size === 0) {
    return null;
  }

  const mins = record.minutesPlayed;
  const statsGroups: PlayerProfileStatGroup[] = [];

  for (const group of GROUP_SPECS) {
    const items: PlayerProfileStatItem[] = [];

    for (const spec of group.items) {
      const entry = record.stats.get(spec.key);
      if (!entry) continue;

      if (spec.mode === "pct") {
        items.push({
          title: translatePlayerStatTitle(spec.title),
          statValue: `${formatNumber(entry.statValue, 1)}%`,
          per90: 0,
        });
        continue;
      }

      if (spec.mode === "signed") {
        const prefix = entry.statValue > 0 ? "+" : "";
        items.push({
          title: translatePlayerStatTitle(spec.title),
          statValue: `${prefix}${formatNumber(entry.statValue, spec.decimals ?? 2)}`,
          per90: 0,
        });
        continue;
      }

      if (spec.mode === "total") {
        const omitPer90 = spec.key === "yellow_card" || spec.key === "red_card";
        const per90 =
          !omitPer90 && mins >= 90
            ? Math.round((entry.statValue / (mins / 90)) * 100) / 100
            : 0;
        items.push({
          title: translatePlayerStatTitle(spec.title),
          statValue: formatNumber(entry.statValue, spec.decimals ?? 0),
          per90,
        });
        continue;
      }

      // spec.mode === "per90": StatValue is the per-90 rate; compute season total from minutes played.
      const effectiveMins = entry.minutesPlayed > 0 ? entry.minutesPlayed : mins;
      const estimatedTotal =
        effectiveMins > 0 ? Math.round(entry.statValue * (effectiveMins / 90)) : 0;
      items.push({
        title: translatePlayerStatTitle(spec.title),
        statValue: String(estimatedTotal),
        per90: Math.round(entry.statValue * 100) / 100,
      });

      if (spec.accuracyTitle && entry.subStatValue > 0 && entry.subStatValue <= 100) {
        items.push({
          title: translatePlayerStatTitle(spec.accuracyTitle),
          statValue: `${formatNumber(entry.subStatValue, 1)}%`,
          per90: 0,
        });
      }
    }

    if (items.length > 0) {
      statsGroups.push({
        title: translatePlayerStatGroupTitle(group.key),
        items,
      });
    }
  }

  return {
    fotmobId: playerId,
    name: record.name || fallbackName,
    shirtNumber,
    biometrics: {
      height: null,
      age: null,
      birthDate: null,
      preferredFoot: null,
      country: null,
      countryCode: null,
      marketValue: null,
      contractEnd: null,
    },
    positions: {
      primaryPosition: "",
      primaryPositionShort: "",
      allPositions: [],
    },
    heatmap: [],
    statsGroups,
    recentMatches: [],
    summary: {
      matchesPlayed: record.matchesPlayed,
      minutesPlayed: record.minutesPlayed,
      averageRating: record.averageRating,
    },
  };
}
