import { z } from "zod";
import {
  normalizeAthleteName,
  type DomainLineupPlayer,
  type DomainTacticalLineup,
  type DomainTacticalStarter,
} from "./types.ts";

export const SCORES365_SPORTING_ID = 153;
const SCORES365_BASE_URL = "https://webws.365scores.com";
const SCORES365_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
};

const GAME_CACHE_TTL_MS = 30 * 60 * 1000;
const FINISHED_GAME_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SEASON_GAMES_CACHE_TTL_MS = 15 * 60 * 1000;

const scores365YardFormationSchema = z.object({
  line: z.number().nullable().optional(),
  fieldPosition: z.number().nullable().optional(),
  fieldLine: z.number().nullable().optional(),
  fieldSide: z.number().nullable().optional(),
});

const scores365PlayerStatSchema = z.object({
  type: z.number(),
  value: z.union([z.string(), z.number()]).transform(String),
  name: z.string().nullable().optional(),
});

const scores365LineupMemberSchema = z.object({
  id: z.number(),
  status: z.number().nullable().optional(),
  ranking: z.number().nullable().optional(),
  position: z
    .object({
      id: z.number().nullable().optional(),
      name: z.string().nullable().optional(),
      shortName: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  yardFormation: scores365YardFormationSchema.nullable().optional(),
  stats: z.array(scores365PlayerStatSchema).nullable().optional(),
});

const scores365CompetitorSchema = z.object({
  id: z.number(),
  name: z.string().nullable().optional(),
  score: z.number().nullable().optional(),
  imageVersion: z.number().nullable().optional(),
  lineups: z
    .object({
      formation: z.string().nullable().optional(),
      members: z.array(scores365LineupMemberSchema).nullable().optional(),
    })
    .nullable()
    .optional(),
});

const scores365MemberMetaSchema = z.object({
  id: z.number().nullable().optional(),
  competitorId: z.number().nullable().optional(),
  athleteId: z.number().nullable().optional(),
  name: z.string().nullable().optional(),
  shortName: z.string().nullable().optional(),
  jerseyNumber: z.union([z.number(), z.string()]).nullable().optional(),
  imageVersion: z.number().nullable().optional(),
});

const scores365EventSchema = z.object({
  playerId: z.number().nullable().optional(),
  extraPlayers: z.array(z.number()).nullable().optional(),
  gameTime: z.number().nullable().optional(),
  eventType: z
    .object({
      id: z.number().nullable().optional(),
      name: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});

const scores365GameDetailSchema = z.object({
  game: z.object({
    id: z.number(),
    startTime: z.string().nullable().optional(),
    competitionDisplayName: z.string().nullable().optional(),
    statusGroup: z.number().nullable().optional(),
    homeCompetitor: scores365CompetitorSchema,
    awayCompetitor: scores365CompetitorSchema,
    members: z.array(scores365MemberMetaSchema).nullable().optional(),
    events: z.array(scores365EventSchema).nullable().optional(),
  }),
});

const scores365FeedGameSchema = z.object({
  id: z.number(),
  startTime: z.string(),
  competitionDisplayName: z.string().optional(),
  statusGroup: z.number().optional(),
  homeCompetitor: z.object({
    id: z.number(),
    name: z.string().optional(),
    score: z.number().nullable().optional(),
    imageVersion: z.number().optional(),
  }),
  awayCompetitor: z.object({
    id: z.number(),
    name: z.string().optional(),
    score: z.number().nullable().optional(),
    imageVersion: z.number().optional(),
  }),
});

const scores365GamesFeedSchema = z.object({
  games: z.array(scores365FeedGameSchema).optional(),
});

export type Scores365GameDetail = z.infer<typeof scores365GameDetailSchema>["game"];
export type Scores365FeedGame = z.infer<typeof scores365FeedGameSchema>;
export type Scores365LineupMember = z.infer<typeof scores365LineupMemberSchema>;
export type Scores365MemberMeta = z.infer<typeof scores365MemberMetaSchema>;

export interface TacticalLineupEnrichOptions {
  readonly homeStarters?: readonly DomainLineupPlayer[];
  readonly awayStarters?: readonly DomainLineupPlayer[];
  readonly homeIsSporting?: boolean;
  readonly awayIsSporting?: boolean;
}

const memoryGameCache = new Map<number, { data: Scores365GameDetail; expiresAt: number }>();
let memorySeasonGamesCache: { data: readonly Scores365FeedGame[]; expiresAt: number } | null = null;

function normalizeTeamTokens(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(
      (t) =>
        t.length >= 3 && !["real", "club", "futbol", "deportivo", "sporting"].includes(t)
    );
}

function isSameMatchFixture(
  candidate: {
    readonly startTime: string;
    readonly homeName: string;
    readonly awayName: string;
  },
  kickoffAt: string,
  targetHomeName: string,
  targetAwayName: string
): boolean {
  const targetMs = new Date(kickoffAt).getTime();
  const candMs = new Date(candidate.startTime).getTime();
  if (Number.isNaN(targetMs) || Number.isNaN(candMs)) return false;

  if (Math.abs(candMs - targetMs) > 24 * 60 * 60 * 1000) return false;

  const targetTokens = new Set([
    ...normalizeTeamTokens(targetHomeName),
    ...normalizeTeamTokens(targetAwayName),
  ]);
  const candTokens = [
    ...normalizeTeamTokens(candidate.homeName),
    ...normalizeTeamTokens(candidate.awayName),
  ];

  return candTokens.some((token) => targetTokens.has(token));
}

/**
 * Builds a public 365Scores athlete portrait PNG URL.
 */
export function build365ScoresAthletePhotoUrl(
  athleteId: number,
  imageVersion: number = 1
): string {
  return `https://imagecache.365scores.com/image/upload/f_png,w_120,h_120,c_limit,q_auto:eco,dpr_2/v${imageVersion}/Athletes/${athleteId}`;
}

function resolveStarterPhotoUrl(
  name: string,
  shirtNumber: string,
  isSporting: boolean,
  meta?: Scores365MemberMeta,
  espnStarters?: readonly DomainLineupPlayer[]
): string {
  if (isSporting && shirtNumber) {
    return `/images/players/${shirtNumber}.png`;
  }
  if (meta?.athleteId && meta.imageVersion && meta.imageVersion > 0) {
    return build365ScoresAthletePhotoUrl(meta.athleteId, meta.imageVersion);
  }
  if (!espnStarters || espnStarters.length === 0) return "";

  const normalized = name.toLowerCase();
  const match = espnStarters.find(
    (s) =>
      (shirtNumber && s.jersey !== null && String(s.jersey) === shirtNumber) ||
      s.name.toLowerCase() === normalized
  );
  return match?.photoUrl ?? "";
}

function mapCompetitorToTacticalLineup(
  competitor: z.infer<typeof scores365CompetitorSchema>,
  membersMap: ReadonlyMap<number, Scores365MemberMeta>,
  isSporting: boolean,
  espnStarters?: readonly DomainLineupPlayer[]
): DomainTacticalLineup | null {
  const rawMembers = competitor.lineups?.members ?? [];
  const startersWithYard = rawMembers.filter(
    (m): m is Scores365LineupMember & {
      readonly yardFormation: {
        readonly fieldLine: number;
        readonly fieldSide: number;
      };
    } =>
      m.status === 1 &&
      typeof m.yardFormation?.fieldLine === "number" &&
      typeof m.yardFormation?.fieldSide === "number"
  );

  if (startersWithYard.length < 7) return null;

  // Count how many players share each tactical line so 5-player lines spread wider
  const lineCounts = new Map<number, number>();
  for (const member of startersWithYard) {
    const lineKey = Math.round(member.yardFormation.fieldLine);
    lineCounts.set(lineKey, (lineCounts.get(lineKey) ?? 0) + 1);
  }

  const starters: DomainTacticalStarter[] = startersWithYard.map((member) => {
    const meta = membersMap.get(member.id);
    const rawName = meta?.name || meta?.shortName || "";
    const norm = normalizeAthleteName({
      id: String(meta?.athleteId ?? member.id),
      displayName: rawName,
      shortName: meta?.shortName ?? undefined,
    });
    const shirt =
      meta?.jerseyNumber !== undefined && meta.jerseyNumber !== null
        ? String(meta.jerseyNumber)
        : "";

    const clampedLine = Math.max(0, Math.min(100, member.yardFormation.fieldLine));
    const clampedSide = Math.max(0, Math.min(100, member.yardFormation.fieldSide));
    const rowCount = lineCounts.get(Math.round(clampedLine)) ?? 4;

    // 365Scores fieldSide runs 0 (left) -> 100 (right); domain x runs ~0.88..0.96 (left) -> ~0.04..0.12 (right)
    const minX = rowCount >= 5 ? 0.04 : 0.12;
    const maxX = rowCount >= 5 ? 0.96 : 0.88;
    const x = +(maxX - (clampedSide / 100) * (maxX - minX)).toFixed(3);
    const y = +(0.1 + (clampedLine / 100) * 0.78).toFixed(3);

    const rating =
      typeof member.ranking === "number" && Number.isFinite(member.ranking) && member.ranking > 0
        ? member.ranking
        : null;

    return {
      id: meta?.athleteId ?? member.id,
      name: norm.name || rawName || "Jugador",
      shirtNumber: shirt,
      x,
      y,
      photoUrl: resolveStarterPhotoUrl(
        norm.name || rawName,
        shirt,
        isSporting,
        meta,
        espnStarters
      ),
      rating,
    };
  });

  return {
    formation: competitor.lineups?.formation || "4-2-3-1",
    starters,
  };
}

/**
 * Parses a validated 365Scores game payload into home and away DomainTacticalLineup objects
 * using exact yardFormation pitch coordinates.
 *
 * @param game Validated 365Scores game detail payload.
 * @param options Optional ESPN starter rosters and Sporting flags for photo enrichment.
 * @returns Pair of home/away tactical lineups, or null when coordinates are unavailable.
 */
export function parse365ScoresTacticalLineups(
  game: Scores365GameDetail,
  options?: TacticalLineupEnrichOptions
): { readonly home: DomainTacticalLineup; readonly away: DomainTacticalLineup } | null {
  const membersMap = new Map<number, Scores365MemberMeta>();
  for (const m of game.members ?? []) {
    if (typeof m.id === "number") {
      membersMap.set(m.id, m);
    }
  }

  const isHomeSporting =
    options?.homeIsSporting ?? game.homeCompetitor.id === SCORES365_SPORTING_ID;
  const isAwaySporting =
    options?.awayIsSporting ?? game.awayCompetitor.id === SCORES365_SPORTING_ID;

  const home = mapCompetitorToTacticalLineup(
    game.homeCompetitor,
    membersMap,
    isHomeSporting,
    options?.homeStarters
  );
  const away = mapCompetitorToTacticalLineup(
    game.awayCompetitor,
    membersMap,
    isAwaySporting,
    options?.awayStarters
  );

  if (!home || !away) return null;
  return { home, away };
}

/**
 * Enriches DomainMatchLineup starters and substitutes with 365Scores athlete photos
 * whenever ESPN lacks player headshots (e.g. rival LaLiga 2 / Copa del Rey squads).
 */
export function enrichLineupPhotosFrom365Scores<
  T extends { readonly starters: readonly DomainLineupPlayer[]; readonly substitutes: readonly DomainLineupPlayer[]; readonly isSporting: boolean } | null,
>(
  lineup: T,
  game: Scores365GameDetail,
  side: "home" | "away"
): T {
  if (!lineup) return lineup;
  const competitor = side === "home" ? game.homeCompetitor : game.awayCompetitor;
  const membersMap = new Map<number, Scores365MemberMeta>();
  for (const m of game.members ?? []) {
    if (typeof m.id === "number") {
      membersMap.set(m.id, m);
    }
  }

  const candidateMetas = (competitor.lineups?.members ?? [])
    .map((lm) => membersMap.get(lm.id))
    .filter((m): m is Scores365MemberMeta => Boolean(m && m.athleteId && m.imageVersion && m.imageVersion > 0));

  if (candidateMetas.length === 0) return lineup;

  const enrichPlayer = (player: DomainLineupPlayer): DomainLineupPlayer => {
    if (player.photoUrl || lineup.isSporting) return player;
    const lowerName = player.name.toLowerCase();
    const meta = candidateMetas.find(
      (m) =>
        (player.jersey !== null &&
          m.jerseyNumber !== null &&
          m.jerseyNumber !== undefined &&
          String(m.jerseyNumber) === String(player.jersey)) ||
        (m.name && m.name.toLowerCase() === lowerName)
    );
    if (!meta?.athleteId) return player;
    return {
      ...player,
      photoUrl: build365ScoresAthletePhotoUrl(meta.athleteId, meta.imageVersion ?? 1),
    };
  };

  return {
    ...lineup,
    starters: lineup.starters.map(enrichPlayer),
    substitutes: lineup.substitutes.map(enrichPlayer),
  };
}

/**
 * Fetches all finished official 2026/27 Real Sporting games from 365Scores.
 * Excludes pre-season friendlies and caches briefly in memory.
 */
export async function fetch365ScoresSportingSeasonGames(): Promise<readonly Scores365FeedGame[]> {
  const now = Date.now();
  if (memorySeasonGamesCache && memorySeasonGamesCache.expiresAt > now) {
    return memorySeasonGamesCache.data;
  }

  try {
    const res = await fetch(
      `${SCORES365_BASE_URL}/web/games/results/?appTypeId=5&langId=14&competitors=${SCORES365_SPORTING_ID}`,
      {
        headers: SCORES365_HEADERS,
        next: { revalidate: 900 },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return [];

    const parsed = scores365GamesFeedSchema.safeParse(await res.json());
    if (!parsed.success) return [];

    const official = (parsed.data.games ?? [])
      .filter((g) => {
        const comp = (g.competitionDisplayName ?? "").toLowerCase();
        const isFriendly = comp.includes("amistoso") || comp.includes("friendly");
        return !isFriendly && g.startTime >= "2026-08-01";
      })
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());

    memorySeasonGamesCache = {
      data: official,
      expiresAt: now + SEASON_GAMES_CACHE_TTL_MS,
    };
    return official;
  } catch {
    return [];
  }
}

/**
 * Fetches a single 365Scores game detail payload with in-memory caching.
 */
export async function fetch365ScoresGameDetail(
  gameId: number
): Promise<Scores365GameDetail | null> {
  const now = Date.now();
  const cached = memoryGameCache.get(gameId);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  try {
    const res = await fetch(
      `${SCORES365_BASE_URL}/web/game/?appTypeId=5&langId=14&gameId=${gameId}`,
      {
        headers: SCORES365_HEADERS,
        next: { revalidate: 3600 },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return null;

    const parsed = scores365GameDetailSchema.safeParse(await res.json());
    if (!parsed.success) return null;

    const game = parsed.data.game;
    const isFinished = game.statusGroup === 4;
    memoryGameCache.set(gameId, {
      data: game,
      expiresAt: now + (isFinished ? FINISHED_GAME_CACHE_TTL_MS : GAME_CACHE_TTL_MS),
    });
    return game;
  } catch {
    return null;
  }
}

/**
 * Finds and fetches the matching 365Scores game detail for a Real Sporting fixture.
 */
export async function fetch365ScoresGameForMatch(
  kickoffAt: string,
  homeTeamName: string,
  awayTeamName: string
): Promise<Scores365GameDetail | null> {
  try {
    const feedUrls = [
      `${SCORES365_BASE_URL}/web/games/results/?appTypeId=5&langId=14&competitors=${SCORES365_SPORTING_ID}`,
      `${SCORES365_BASE_URL}/web/games/current/?appTypeId=5&langId=14&competitors=${SCORES365_SPORTING_ID}`,
    ];

    let matchedGameId: number | null = null;

    for (const feedUrl of feedUrls) {
      const res = await fetch(feedUrl, {
        headers: SCORES365_HEADERS,
        cache: "no-store",
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;

      const parsed = scores365GamesFeedSchema.safeParse(await res.json());
      if (!parsed.success) continue;

      const found = (parsed.data.games ?? []).find((g) =>
        isSameMatchFixture(
          {
            startTime: g.startTime,
            homeName: g.homeCompetitor.name ?? "",
            awayName: g.awayCompetitor.name ?? "",
          },
          kickoffAt,
          homeTeamName,
          awayTeamName
        )
      );

      if (found) {
        matchedGameId = found.id;
        break;
      }
    }

    if (!matchedGameId) return null;
    return await fetch365ScoresGameDetail(matchedGameId);
  } catch {
    return null;
  }
}

/**
 * Fetches exact tactical lineup coordinates (yardFormation) and per-match ratings
 * from 365Scores' public web feed for a Real Sporting fixture.
 *
 * @param kickoffAt Match kickoff ISO timestamp.
 * @param homeTeamName Normalized home team name.
 * @param awayTeamName Normalized away team name.
 * @param options Optional ESPN starter rosters for photoUrl inheritance.
 * @returns Tactical lineups for home and away teams, or null if unavailable.
 */
export async function fetch365ScoresTacticalLineups(
  kickoffAt: string,
  homeTeamName: string,
  awayTeamName: string,
  options?: TacticalLineupEnrichOptions
): Promise<{ readonly home: DomainTacticalLineup; readonly away: DomainTacticalLineup } | null> {
  const game = await fetch365ScoresGameForMatch(kickoffAt, homeTeamName, awayTeamName);
  if (!game) return null;
  return parse365ScoresTacticalLineups(game, options);
}
