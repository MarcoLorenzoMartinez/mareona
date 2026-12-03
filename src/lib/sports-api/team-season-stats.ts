import type {
  TeamSeasonStats,
  TeamSeasonStatsSplit,
  TeamSeasonGoalItem,
  TeamSeasonPatterns,
} from "./team-season-types.ts";
import {
  getCurrentSeasonYear,
  type DomainMatchSummary,
  type DomainStandingRow,
  type DomainStandingSplit,
} from "./types.ts";
import { COPA_COMPETITION_NAME } from "./copa.ts";
import { getCachedPayload, setCachedPayload } from "./cache.ts";

const FOTMOB_SPORTING_ID = 9869;
const FOTMOB_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36",
};

/** In-memory cache for fast tab navigation */
let memoryCachedTeamStats: {
  data: TeamSeasonStats;
  expiresAt: number;
} | null = null;
let inFlightTeamStats: Promise<TeamSeasonStats | null> | null = null;
const TEAM_STATS_TTL_MS = 30 * 60 * 1000;

interface RawStatItem {
  readonly header?: string;
  readonly participant?: {
    readonly value?: number;
    readonly rank?: number;
    readonly stat?: { readonly name?: string; readonly value?: number; readonly format?: string };
  };
}

interface RawSplitRow {
  readonly id?: number;
  readonly played?: number;
  readonly wins?: number;
  readonly draws?: number;
  readonly losses?: number;
  readonly scoresStr?: string;
  readonly pts?: number;
  readonly idx?: number;
}

interface RawXgRow {
  readonly id?: number;
  readonly pts?: number;
  readonly xPoints?: number;
  readonly xPointsDiff?: number;
  readonly xPosition?: number;
}

interface RawFixtureItem {
  readonly id?: number;
  readonly status?: { readonly finished?: boolean };
  readonly tournament?: { readonly name?: string };
  readonly home?: { readonly id?: number; readonly name?: string; readonly score?: number };
  readonly away?: { readonly id?: number; readonly name?: string; readonly score?: number };
}

interface RawFotMobTeamPayload {
  readonly stats?: {
    readonly teams?: readonly RawStatItem[];
  };
  readonly table?: ReadonlyArray<{
    readonly data?: {
      readonly table?: {
        readonly all?: readonly RawSplitRow[];
        readonly home?: readonly RawSplitRow[];
        readonly away?: readonly RawSplitRow[];
        readonly xg?: readonly RawXgRow[];
      };
    };
  }>;
  readonly fixtures?: {
    readonly allFixtures?: {
      readonly fixtures?: readonly RawFixtureItem[];
    };
  };
}

interface FotMobSeasonStatsCatalog {
  readonly tournamentSeasons?: ReadonlyArray<{
    readonly name?: string;
    readonly tournamentId?: string | number;
  }>;
  readonly teams?: ReadonlyArray<{
    readonly name?: string;
    readonly fetchAllUrl?: string;
  }>;
}

interface FotMobStatLeaderboardResponse {
  readonly TopLists?: ReadonlyArray<{
    readonly StatName?: string;
    readonly StatList?: ReadonlyArray<{
      readonly TeamId?: number;
      readonly StatValue?: number;
      readonly Rank?: number;
    }>;
  }>;
}

export type StatMetricEntry = { readonly val: number; readonly rank: number | null };

function parseSplit(row?: RawSplitRow): TeamSeasonStatsSplit {
  const scores = (row?.scoresStr ?? "0-0").split("-");
  const goalsFor = parseInt(scores[0] ?? "0", 10) || 0;
  const goalsAgainst = parseInt(scores[1] ?? "0", 10) || 0;

  return {
    played: row?.played ?? 0,
    wins: row?.wins ?? 0,
    draws: row?.draws ?? 0,
    losses: row?.losses ?? 0,
    goalsFor,
    goalsAgainst,
    points: row?.pts ?? 0,
    rank: row?.idx ?? 0,
  };
}

function isLeagueFixture(fixture: RawFixtureItem): boolean {
  return fixture.tournament?.name?.includes("LaLiga") ?? false;
}

function computeSplitRank(
  standings: readonly DomainStandingRow[],
  side: "home" | "away"
): number {
  const withSplit = standings
    .map((row) => ({
      isSporting: row.isSporting,
      split: side === "home" ? row.home : row.away,
    }))
    .filter((item): item is { isSporting: boolean; split: DomainStandingSplit } => Boolean(item.split));

  withSplit.sort((a, b) => {
    const ptsDiff = b.split.points - a.split.points;
    if (ptsDiff !== 0) return ptsDiff;
    const gdDiff =
      b.split.goalsFor - b.split.goalsAgainst - (a.split.goalsFor - a.split.goalsAgainst);
    if (gdDiff !== 0) return gdDiff;
    return b.split.goalsFor - a.split.goalsFor;
  });

  const idx = withSplit.findIndex((item) => item.isSporting);
  return idx >= 0 ? idx + 1 : 0;
}

function toSeasonSplit(
  split: DomainStandingSplit | undefined,
  rank: number
): TeamSeasonStatsSplit {
  if (!split) {
    return {
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      points: 0,
      rank: 0,
    };
  }
  return {
    played: split.played,
    wins: split.won,
    draws: split.drawn,
    lostOrDrawsGuard: undefined,
    losses: split.lost,
    goalsFor: split.goalsFor,
    goalsAgainst: split.goalsAgainst,
    points: split.points,
    rank,
  } as TeamSeasonStatsSplit;
}

function computeLeaguePatterns(
  seasonMatches: readonly DomainMatchSummary[]
): { readonly finishedLeague: readonly DomainMatchSummary[]; readonly patterns: TeamSeasonPatterns } {
  const finishedLeague = seasonMatches.filter(
    (m) => m.competition !== COPA_COMPETITION_NAME && m.status === "finished"
  );

  let cleanSheetsCount = 0;
  let withoutScoringCount = 0;
  let bothTeamsScoredCount = 0;
  let highScoringMatchesCount = 0;
  let tightMatchesCount = 0;

  for (const m of finishedLeague) {
    if (m.homeScore === null || m.awayScore === null) continue;
    const gf = m.homeTeam.isSporting ? m.homeScore : m.awayScore;
    const ga = m.homeTeam.isSporting ? m.awayScore : m.homeScore;

    if (ga === 0) cleanSheetsCount++;
    if (gf === 0) withoutScoringCount++;
    if (gf > 0 && ga > 0) bothTeamsScoredCount++;
    if (gf + ga >= 3) highScoringMatchesCount++;
    else tightMatchesCount++;
  }

  return {
    finishedLeague,
    patterns: {
      cleanSheetsCount,
      withoutScoringCount,
      bothTeamsScoredCount,
      highScoringMatchesCount,
      tightMatchesCount,
    },
  };
}

/**
 * Combines FotMob's open `data.fotmob.com` team metrics with ESPN standings splits,
 * league match patterns, and average home attendance into a complete `TeamSeasonStats`.
 *
 * @param statMap Map of FotMob team stat keys to `{ val, rank }`.
 * @param standings Full league standings with home/away splits from ESPN.
 * @param seasonMatches Full Sporting season calendar from ESPN.
 * @param computedHomeAttendance Average attendance at El Molinón computed from ESPN match summaries.
 * @returns Clean `TeamSeasonStats` object, or `null` when both metrics and standings are missing.
 */
export function buildTeamSeasonStatsFromOpenFeeds(
  statMap: ReadonlyMap<string, StatMetricEntry>,
  standings: readonly DomainStandingRow[],
  seasonMatches: readonly DomainMatchSummary[],
  computedHomeAttendance: number = 0
): TeamSeasonStats | null {
  if (statMap.size === 0 && standings.length === 0) {
    return null;
  }

  const getMetric = (key: string): StatMetricEntry => statMap.get(key) ?? { val: 0, rank: null };
  const sportingRow = standings.find((r) => r.isSporting) ?? null;
  const { finishedLeague, patterns } = computeLeaguePatterns(seasonMatches);
  const matchesPlayed = sportingRow?.played ?? finishedLeague.length;

  const homeSplit = toSeasonSplit(sportingRow?.home, computeSplitRank(standings, "home"));
  const awaySplit = toSeasonSplit(sportingRow?.away, computeSplitRank(standings, "away"));

  const fallbackGoalsPerMatch =
    matchesPlayed > 0 && sportingRow ? sportingRow.goalsFor / matchesPlayed : 0;
  const fallbackConcededPerMatch =
    matchesPlayed > 0 && sportingRow ? sportingRow.goalsAgainst / matchesPlayed : 0;

  return {
    seasonYear: getCurrentSeasonYear(),
    competition: "LaLiga Hypermotion",
    matchesPlayed,
    rating: getMetric("rating_team").val,
    ratingRank: getMetric("rating_team").rank,
    seasonGoals: [],
    actualPoints: sportingRow?.points ?? 0,
    actualStandingsRank: sportingRow?.position ?? null,
    expectedPoints: 0,
    expectedPointsDiff: 0,
    expectedStandingsRank: null,
    patterns,
    goalsPerMatch: getMetric("goals_team_match").val || fallbackGoalsPerMatch,
    goalsPerMatchRank: getMetric("goals_team_match").rank,
    expectedGoals: getMetric("expected_goals_team").val,
    expectedGoalsRank: getMetric("expected_goals_team").rank,
    shotsOnTargetPerMatch: getMetric("ontarget_scoring_att_team").val,
    shotsOnTargetRank: getMetric("ontarget_scoring_att_team").rank,
    bigChances: getMetric("big_chance_team").val,
    bigChancesRank: getMetric("big_chance_team").rank,
    touchesInOppBox: getMetric("touches_in_opp_box_team").val,
    touchesInOppBoxRank: getMetric("touches_in_opp_box_team").rank,
    setPieceGoals: getMetric("_set_piece_goals_team").val,
    setPieceGoalsRank: getMetric("_set_piece_goals_team").rank,
    cornersTaken: getMetric("corner_taken_team").val,
    cornersTakenRank: getMetric("corner_taken_team").rank,
    averagePossession: getMetric("possession_percentage_team").val,
    possessionRank: getMetric("possession_percentage_team").rank,
    accuratePassesPerMatch: getMetric("accurate_pass_team").val,
    accuratePassesRank: getMetric("accurate_pass_team").rank,
    accurateLongBallsPerMatch: getMetric("accurate_long_balls_team").val,
    accurateLongBallsRank: getMetric("accurate_long_balls_team").rank,
    accurateCrossesPerMatch: getMetric("accurate_cross_team").val,
    accurateCrossesRank: getMetric("accurate_cross_team").rank,
    goalsConcededPerMatch: getMetric("goals_conceded_team_match").val || fallbackConcededPerMatch,
    goalsConcededRank: getMetric("goals_conceded_team_match").rank,
    expectedGoalsConceded: getMetric("expected_goals_conceded_team").val,
    xGConcededRank: getMetric("expected_goals_conceded_team").rank,
    cleanSheets: statMap.has("clean_sheet_team")
      ? getMetric("clean_sheet_team").val
      : patterns.cleanSheetsCount,
    cleanSheetsRank: getMetric("clean_sheet_team").rank,
    interceptionsPerMatch: getMetric("interception_team").val,
    interceptionsRank: getMetric("interception_team").rank,
    tacklesPerMatch: getMetric("total_tackle_team").val,
    tacklesRank: getMetric("total_tackle_team").rank,
    clearancesPerMatch: getMetric("effective_clearance_team").val,
    clearancesRank: getMetric("effective_clearance_team").rank,
    setPieceGoalsConceded: getMetric("_set_piece_goals_conceded_team").val,
    setPieceGoalsConcededRank: getMetric("_set_piece_goals_conceded_team").rank,
    penaltiesConceded: getMetric("penalty_conceded_team").val,
    penaltiesConcededRank: getMetric("penalty_conceded_team").rank,
    possessionWonAttackingThirdPerMatch: getMetric("poss_won_att_3rd_team").val,
    savesPerMatch: getMetric("saves_team").val,
    savesRank: getMetric("saves_team").rank,
    homeAttendance: getMetric("home_attendance_team").val || computedHomeAttendance || 0,
    attendanceRank: getMetric("home_attendance_team").rank,
    yellowCards: getMetric("total_yel_card_team").val,
    yellowCardsRank: getMetric("total_yel_card_team").rank,
    redCards: getMetric("total_red_card_team").val,
    redCardsRank: getMetric("total_red_card_team").rank,
    foulsPerMatch: getMetric("fk_foul_lost_team").val,
    foulsRank: getMetric("fk_foul_lost_team").rank,
    homeSplit,
    awaySplit,
  };
}

/**
 * Transforms a legacy FotMob team payload into a clean Domain TeamSeasonStats model.
 * Kept for backwards compatibility with unit suites and cached snapshots.
 *
 * @param payload Raw FotMob team details payload
 * @param seasonGoals Aggregated league season goals
 * @param tacticalSpatial Aggregated tactical zones, pass territory, and heatmap SVG
 * @param computedHomeAttendance Fallback average home attendance computed from league matchDetails
 * @returns Clean TeamSeasonStats or null if unparseable
 */
export function transformFotMobTeamStats(
  payload: RawFotMobTeamPayload,
  seasonGoals: readonly TeamSeasonGoalItem[] = [],
  tacticalSpatial?: {
    attackingZones?: { left: number; center: number; right: number };
    passTerritory?: { ownHalfPasses: number; oppHalfPasses: number; ownHalfPct: number; oppHalfPct: number };
    heatmapCirclesSvg?: string;
  },
  computedHomeAttendance?: number
): TeamSeasonStats | null {
  const teamsStats = payload.stats?.teams ?? [];
  if (teamsStats.length === 0) return null;

  const statMap = new Map<string, StatMetricEntry>();
  for (const s of teamsStats) {
    const key = s.participant?.stat?.name || s.header?.toLowerCase().trim() || "";
    const val = s.participant?.value ?? s.participant?.stat?.value ?? 0;
    const rank = s.participant?.rank ?? null;
    statMap.set(key, { val, rank });
  }

  const getMetric = (key: string): StatMetricEntry => statMap.get(key) ?? { val: 0, rank: null };

  const tableData = payload.table?.[0]?.data?.table;
  const sportingHome = tableData?.home?.find((r) => r.id === FOTMOB_SPORTING_ID);
  const sportingAway = tableData?.away?.find((r) => r.id === FOTMOB_SPORTING_ID);
  const sportingAll = tableData?.all?.find((r) => r.id === FOTMOB_SPORTING_ID);
  const sportingXg = tableData?.xg?.find((r) => r.id === FOTMOB_SPORTING_ID);

  const leagueFixtures = (payload.fixtures?.allFixtures?.fixtures ?? []).filter(
    (f) => f.status?.finished && isLeagueFixture(f)
  );

  let cleanSheetsCount = 0;
  let withoutScoringCount = 0;
  let bothTeamsScoredCount = 0;
  let highScoringMatchesCount = 0;
  let tightMatchesCount = 0;

  for (const f of leagueFixtures) {
    const isHome = f.home?.id === FOTMOB_SPORTING_ID;
    const gf = isHome ? f.home?.score : f.away?.score;
    const ga = isHome ? f.away?.score : f.home?.score;
    if (gf === undefined || ga === undefined) continue;

    if (ga === 0) cleanSheetsCount++;
    if (gf === 0) withoutScoringCount++;
    if (gf > 0 && ga > 0) bothTeamsScoredCount++;
    if (gf + ga >= 3) highScoringMatchesCount++;
    else tightMatchesCount++;
  }

  return {
    seasonYear: getCurrentSeasonYear(),
    competition: "LaLiga Hypermotion",
    matchesPlayed: sportingAll?.played ?? 0,
    rating: getMetric("rating_team").val || 0,
    ratingRank: getMetric("rating_team").rank,
    seasonGoals,
    actualPoints: sportingXg?.pts ?? sportingAll?.pts ?? 0,
    actualStandingsRank: sportingAll?.idx ?? null,
    expectedPoints: sportingXg?.xPoints ?? 0,
    expectedPointsDiff: sportingXg?.xPointsDiff ?? 0,
    expectedStandingsRank: sportingXg?.xPosition ?? null,
    patterns: {
      cleanSheetsCount,
      withoutScoringCount,
      bothTeamsScoredCount,
      highScoringMatchesCount,
      tightMatchesCount,
    },
    goalsPerMatch: getMetric("goals_team_match").val,
    goalsPerMatchRank: getMetric("goals_team_match").rank,
    expectedGoals: getMetric("expected_goals_team").val,
    expectedGoalsRank: getMetric("expected_goals_team").rank,
    shotsOnTargetPerMatch: getMetric("ontarget_scoring_att_team").val,
    shotsOnTargetRank: getMetric("ontarget_scoring_att_team").rank,
    bigChances: getMetric("big_chance_team").val,
    bigChancesRank: getMetric("big_chance_team").rank,
    touchesInOppBox: getMetric("touches_in_opp_box_team").val,
    touchesInOppBoxRank: getMetric("touches_in_opp_box_team").rank,
    setPieceGoals: getMetric("_set_piece_goals_team").val,
    setPieceGoalsRank: getMetric("_set_piece_goals_team").rank,
    cornersTaken: getMetric("corner_taken_team").val,
    cornersTakenRank: getMetric("corner_taken_team").rank,
    averagePossession: getMetric("possession_percentage_team").val,
    possessionRank: getMetric("possession_percentage_team").rank,
    accuratePassesPerMatch: getMetric("accurate_pass_team").val,
    accuratePassesRank: getMetric("accurate_pass_team").rank,
    accurateLongBallsPerMatch: getMetric("accurate_long_balls_team").val,
    accurateLongBallsRank: getMetric("accurate_long_balls_team").rank,
    accurateCrossesPerMatch: getMetric("accurate_cross_team").val,
    accurateCrossesRank: getMetric("accurate_cross_team").rank,
    goalsConcededPerMatch: getMetric("goals_conceded_team_match").val,
    goalsConcededRank: getMetric("goals_conceded_team_match").rank,
    expectedGoalsConceded: getMetric("expected_goals_conceded_team").val,
    xGConcededRank: getMetric("expected_goals_conceded_team").rank,
    cleanSheets: getMetric("clean_sheet_team").val,
    cleanSheetsRank: getMetric("clean_sheet_team").rank,
    interceptionsPerMatch: getMetric("interception_team").val,
    interceptionsRank: getMetric("interception_team").rank,
    tacklesPerMatch: getMetric("total_tackle_team").val,
    tacklesRank: getMetric("total_tackle_team").rank,
    clearancesPerMatch: getMetric("effective_clearance_team").val,
    clearancesRank: getMetric("effective_clearance_team").rank,
    setPieceGoalsConceded: getMetric("_set_piece_goals_conceded_team").val,
    setPieceGoalsConcededRank: getMetric("_set_piece_goals_conceded_team").rank,
    penaltiesConceded: getMetric("penalty_conceded_team").val,
    penaltiesConcededRank: getMetric("penalty_conceded_team").rank,
    possessionWonAttackingThirdPerMatch: getMetric("poss_won_att_3rd_team").val,
    savesPerMatch: getMetric("saves_team").val,
    savesRank: getMetric("saves_team").rank,
    homeAttendance: getMetric("home_attendance_team").val || computedHomeAttendance || 0,
    attendanceRank: getMetric("home_attendance_team").rank,
    yellowCards: getMetric("total_yel_card_team").val,
    yellowCardsRank: getMetric("total_yel_card_team").rank,
    redCards: getMetric("total_red_card_team").val,
    redCardsRank: getMetric("total_red_card_team").rank,
    foulsPerMatch: getMetric("fk_foul_lost_team").val,
    foulsRank: getMetric("fk_foul_lost_team").rank,
    homeSplit: parseSplit(sportingHome),
    awaySplit: parseSplit(sportingAway),
    attackingZones: tacticalSpatial?.attackingZones,
    passTerritory: tacticalSpatial?.passTerritory,
    heatmapCirclesSvg: tacticalSpatial?.heatmapCirclesSvg,
  };
}

async function fetchFotMobOpenTeamStatMap(): Promise<Map<string, StatMetricEntry>> {
  const statMap = new Map<string, StatMetricEntry>();

  const catalogRes = await fetch(
    `https://www.fotmob.com/api/data/teamseasonstats?teamId=${FOTMOB_SPORTING_ID}`,
    {
      headers: FOTMOB_HEADERS,
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    }
  );
  if (!catalogRes.ok) {
    return statMap;
  }

  const catalog = (await catalogRes.json()) as FotMobSeasonStatsCatalog;
  const activeTournamentId = catalog.tournamentSeasons?.[0]?.tournamentId;
  if (!activeTournamentId) {
    return statMap;
  }

  const listRes = await fetch(
    `https://www.fotmob.com/api/data/teamseasonstats?teamId=${FOTMOB_SPORTING_ID}&tournamentId=${activeTournamentId}`,
    {
      headers: FOTMOB_HEADERS,
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    }
  );
  if (!listRes.ok) {
    return statMap;
  }

  const fullCatalog = (await listRes.json()) as FotMobSeasonStatsCatalog;
  const teamStatEntries = (fullCatalog.teams ?? []).filter(
    (entry): entry is { readonly name: string; readonly fetchAllUrl: string } =>
      Boolean(entry.name && entry.fetchAllUrl?.startsWith("https://data.fotmob.com/"))
  );

  const settled = await Promise.allSettled(
    teamStatEntries.map(async (entry) => {
      const r = await fetch(entry.fetchAllUrl, {
        headers: FOTMOB_HEADERS,
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) return null;
      const json = (await r.json()) as FotMobStatLeaderboardResponse;
      const sportingEntry = json.TopLists?.[0]?.StatList?.find(
        (item) => item.TeamId === FOTMOB_SPORTING_ID
      );
      if (!sportingEntry || typeof sportingEntry.StatValue !== "number") {
        return null;
      }
      return {
        key: entry.name,
        val: sportingEntry.StatValue,
        rank: typeof sportingEntry.Rank === "number" ? sportingEntry.Rank : null,
      };
    })
  );

  for (const res of settled) {
    if (res.status === "fulfilled" && res.value) {
      statMap.set(res.value.key, { val: res.value.val, rank: res.value.rank });
    }
  }

  return statMap;
}

/**
 * Fetches collective season statistics for Real Sporting from open FotMob (`teamseasonstats` +
 * `data.fotmob.com`) and ESPN endpoints (standings splits, match patterns, and home attendance).
 * Uses L1 memory and L2 Supabase cache so navigation stays instantaneous.
 *
 * @returns TeamSeasonStats or null if upstream feeds are unavailable.
 */
export async function fetchTeamSeasonStats(): Promise<TeamSeasonStats | null> {
  if (memoryCachedTeamStats && Date.now() < memoryCachedTeamStats.expiresAt) {
    return memoryCachedTeamStats.data;
  }
  if (inFlightTeamStats) {
    return inFlightTeamStats;
  }

  inFlightTeamStats = (async () => {
    try {
      const { createPublicClient } = await import("@/lib/supabase/public");
      const { fetchMatchDetail, fetchSportingSeasonMatches, fetchStandings } = await import(
        "./client.ts"
      );

      const supabase = createPublicClient();
      const cacheKey = `sporting_team_season_stats_${getCurrentSeasonYear()}`;

      if (supabase) {
        const cached = await getCachedPayload<TeamSeasonStats>(supabase, cacheKey);
        if (cached) {
          memoryCachedTeamStats = {
            data: cached,
            expiresAt: Date.now() + TEAM_STATS_TTL_MS,
          };
          return cached;
        }
      }

      const [statMapRes, standingsRes, matchesRes] = await Promise.allSettled([
        fetchFotMobOpenTeamStatMap(),
        fetchStandings(undefined, supabase, { includeSplits: true }),
        fetchSportingSeasonMatches(supabase),
      ]);

      const statMap =
        statMapRes.status === "fulfilled" ? statMapRes.value : new Map<string, StatMetricEntry>();
      const standings = standingsRes.status === "fulfilled" ? standingsRes.value : [];
      const seasonMatches = matchesRes.status === "fulfilled" ? matchesRes.value : [];

      let computedHomeAttendance = 0;
      if (!statMap.has("home_attendance_team") && seasonMatches.length > 0) {
        const finishedHomeLeague = seasonMatches.filter(
          (m) =>
            m.competition !== COPA_COMPETITION_NAME &&
            m.status === "finished" &&
            m.homeTeam.isSporting
        );
        const detailResults = await Promise.allSettled(
          finishedHomeLeague.map((m) => fetchMatchDetail(m.externalId, supabase))
        );
        let attendanceSum = 0;
        let attendanceCount = 0;
        for (const r of detailResults) {
          if (r.status === "fulfilled" && r.value?.attendance && r.value.attendance > 0) {
            attendanceSum += r.value.attendance;
            attendanceCount++;
          }
        }
        if (attendanceCount > 0) {
          computedHomeAttendance = Math.round(attendanceSum / attendanceCount);
        }
      }

      const stats = buildTeamSeasonStatsFromOpenFeeds(
        statMap,
        standings,
        seasonMatches,
        computedHomeAttendance
      );

      if (stats) {
        memoryCachedTeamStats = {
          data: stats,
          expiresAt: Date.now() + TEAM_STATS_TTL_MS,
        };
        if (supabase) {
          await setCachedPayload(
            supabase,
            cacheKey,
            stats as unknown as Record<string, unknown>,
            TEAM_STATS_TTL_MS
          );
        }
        return stats;
      }
    } catch {
      // Return null transparently without fake data
    }

    return null;
  })().finally(() => {
    inFlightTeamStats = null;
  });

  return inFlightTeamStats;
}
