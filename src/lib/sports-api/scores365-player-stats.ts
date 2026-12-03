import {
  normalizeAthleteName,
  type DomainPlayerMatchStats,
} from "./types.ts";
import type {
  DomainPlayerProfile,
  PlayerProfileStatGroup,
  PlayerProfileStatItem,
  PlayerSeasonMatchLog,
} from "./fotmob-player-profile-types.ts";
import { normalizePlayerSearchKey, lookupPlayerStats } from "./player-stats-matcher.ts";
import {
  fetch365ScoresGameDetail,
  fetch365ScoresSportingSeasonGames,
  SCORES365_SPORTING_ID,
  type Scores365GameDetail,
  type Scores365LineupMember,
  type Scores365MemberMeta,
} from "./scores365.ts";
import { build365ScoresCrestUrl, resolveTeamCrestUrl } from "./team-crests.ts";

const NAME_ALIAS_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["mata", "matabuena"],
  ["nacho", "ignacio"],
  ["guille", "guillermo"],
  ["jorge", "jorge saenz"],
];

function parseNumericStat(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[^0-9.-]/g, "");
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseNullableFloatStat(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^0-9.-]/g, "");
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function parseMinutesValue(raw: string | undefined, status?: number): number {
  if (raw) {
    const mins = parseInt(raw.replace(/\D/g, ""), 10);
    if (!Number.isNaN(mins) && mins >= 0) return mins;
  }
  return status === 1 ? 90 : 0;
}

function parseRatioStat(raw: string | undefined): { readonly won: number; readonly total: number } {
  if (!raw) return { won: 0, total: 0 };
  const match = raw.match(/(\d+)\s*\/\s*(\d+)/);
  if (!match) {
    const single = parseNumericStat(raw);
    return { won: single, total: single };
  }
  const won = parseInt(match[1] ?? "0", 10) || 0;
  const total = parseInt(match[2] ?? "0", 10) || won;
  return { won, total };
}

function expandNameVariants(name: string): string[] {
  const base = normalizePlayerSearchKey(name);
  if (!base) return [];
  const variants = new Set<string>([base]);
  for (const [shortForm, longForm] of NAME_ALIAS_PAIRS) {
    if (base.includes(shortForm)) {
      variants.add(base.replace(shortForm, longForm));
    }
    if (base.includes(longForm)) {
      variants.add(base.replace(longForm, shortForm));
    }
  }
  return [...variants];
}

function scoreMemberMatch(
  candidateName: string,
  candidateJersey: string,
  targetName: string,
  targetShirtNumber: number | null,
  targetFullName?: string | null
): number {
  const candKey = normalizePlayerSearchKey(candidateName);
  const candTokens = candKey.split(/\s+/).filter((t) => t.length >= 2);
  const candLast = candTokens[candTokens.length - 1] ?? "";

  const targetVariants = [
    ...expandNameVariants(targetName),
    ...(targetFullName ? expandNameVariants(targetFullName) : []),
  ];

  let bestNameScore = 0;
  for (const variant of targetVariants) {
    if (!variant) continue;
    if (candKey === variant) {
      bestNameScore = Math.max(bestNameScore, 100);
      continue;
    }
    const targetTokens = variant.split(/\s+/).filter((t) => t.length >= 2);
    const targetLast = targetTokens[targetTokens.length - 1] ?? "";
    if (targetTokens.length > 0 && targetTokens.every((t) => candTokens.includes(t))) {
      bestNameScore = Math.max(bestNameScore, 85);
      continue;
    }
    if (candTokens.length > 0 && candTokens.every((t) => targetTokens.includes(t))) {
      bestNameScore = Math.max(bestNameScore, 80);
      continue;
    }
    if (candLast && targetLast && candLast === targetLast && candLast.length >= 3) {
      bestNameScore = Math.max(bestNameScore, 55);
    }
  }

  const jerseyMatches =
    targetShirtNumber !== null &&
    candidateJersey !== "" &&
    String(targetShirtNumber) === candidateJersey;

  if (bestNameScore >= 80) return bestNameScore + (jerseyMatches ? 10 : 0);
  if (bestNameScore >= 55 && jerseyMatches) return 75;
  if (jerseyMatches && bestNameScore === 0) {
    // Guard against reserve dorsal collisions (e.g. #34 Alex Diego vs #34 Diego Matabuena)
    const targetWords = normalizePlayerSearchKey(targetFullName || targetName).split(/\s+/);
    const hasConflictingSurname =
      targetWords.length >= 2 &&
      candTokens.length >= 2 &&
      !targetWords.some((w) => w === candLast) &&
      !NAME_ALIAS_PAIRS.some(
        ([a, b]) =>
          (targetWords.includes(a) && candKey.includes(b)) ||
          (targetWords.includes(b) && candKey.includes(a))
      );
    return hasConflictingSurname ? 0 : 40;
  }

  return bestNameScore;
}

function mapMemberToMatchStats(
  member: Scores365LineupMember,
  meta: Scores365MemberMeta | undefined,
  events: Scores365GameDetail["events"]
): DomainPlayerMatchStats | null {
  const rawStats = member.stats ?? [];
  if (rawStats.length === 0 && member.status !== 1) {
    return null;
  }

  const statMap = new Map<number, string>();
  for (const s of rawStats) {
    statMap.set(s.type, s.value);
  }

  const minutesPlayed = parseMinutesValue(statMap.get(30), member.status ?? undefined);
  if (member.status !== 1 && minutesPlayed === 0) {
    return null;
  }

  const isGk = member.position?.id === 1 || member.position?.shortName === "Goalkeeper";
  const passes = parseRatioStat(statMap.get(19));
  const longBalls = parseRatioStat(statMap.get(53));
  const tackles = parseRatioStat(statMap.get(39));
  const groundDuels = parseRatioStat(statMap.get(55));
  const aerialDuels = parseRatioStat(statMap.get(56));
  const clearances = parseNumericStat(statMap.get(40));
  const interceptions = parseNumericStat(statMap.get(41));
  const blocks = parseNumericStat(statMap.get(59) ?? statMap.get(6));
  const rawGoals = statMap.has(27)
    ? parseNumericStat(statMap.get(27))
    : (events ?? []).filter((e) => e.eventType?.id === 1 && e.playerId === member.id).length;
  const rawAssists = statMap.has(26)
    ? parseNumericStat(statMap.get(26))
    : (events ?? []).filter(
        (e) => e.eventType?.id === 1 && (e.extraPlayers ?? []).includes(member.id)
      ).length;

  const rating =
    typeof member.ranking === "number" && Number.isFinite(member.ranking) && member.ranking > 0
      ? Math.round(member.ranking * 10) / 10
      : null;

  const rawName = meta?.name || meta?.shortName || "";
  const norm = normalizeAthleteName({
    id: String(meta?.athleteId ?? member.id),
    displayName: rawName,
    shortName: meta?.shortName ?? undefined,
  });

  const duelsWon = groundDuels.won + aerialDuels.won;
  const duelsTotal = groundDuels.total + aerialDuels.total;

  return {
    id: meta?.athleteId ?? member.id,
    name: norm.name || rawName || "Jugador",
    shirtNumber:
      meta?.jerseyNumber !== undefined && meta?.jerseyNumber !== null
        ? String(meta.jerseyNumber)
        : undefined,
    isGoalkeeper: isGk,
    rating,
    minutesPlayed,
    goals: rawGoals,
    assists: rawAssists,
    expectedGoals: parseNullableFloatStat(statMap.get(76)),
    expectedGoalsOnTarget: parseNullableFloatStat(statMap.get(79)),
    chancesCreated: parseNumericStat(statMap.get(46)),
    totalShots: parseNumericStat(statMap.get(3)),
    shotsOnTarget: parseNumericStat(statMap.get(4)),
    touchesInBox: parseNumericStat(statMap.get(84)),
    passesFinalThird: parseNumericStat(statMap.get(80)),
    touches: parseNumericStat(statMap.get(45)),
    dispossessed: parseNumericStat(statMap.get(73)),
    accuratePasses: passes.won,
    totalPasses: passes.total,
    accurateLongBalls: longBalls.won,
    totalLongBalls: longBalls.total,
    defensiveActions: tackles.won + interceptions + clearances + blocks,
    tacklesWon: tackles.won,
    interceptions,
    recoveries: parseNumericStat(statMap.get(86)),
    clearances,
    blocks,
    dribbledPast: parseNumericStat(statMap.get(60)),
    duelsWon,
    duelsLost: Math.max(0, duelsTotal - duelsWon),
    groundDuelsWon: groundDuels.won,
    totalGroundDuels: groundDuels.total,
    aerialDuelsWon: aerialDuels.won,
    totalAerialDuels: aerialDuels.total,
    wasFouled: parseNumericStat(statMap.get(37)),
    foulsCommitted: parseNumericStat(statMap.get(42)),
    saves: isGk ? parseNumericStat(statMap.get(23)) : undefined,
    savesInsideBox: isGk ? 0 : undefined,
    goalsConceded: isGk ? parseNumericStat(statMap.get(35)) : undefined,
    xgotFaced: isGk ? parseNullableFloatStat(statMap.get(82)) : undefined,
    goalsPrevented: isGk ? parseNullableFloatStat(statMap.get(83)) : undefined,
    highClaims: isGk ? parseNumericStat(statMap.get(57)) : undefined,
    punches: isGk ? parseNumericStat(statMap.get(43)) : undefined,
  };
}

/**
 * Parses all player match statistics from a 365Scores game detail payload into
 * a lookup map compatible with `lookupPlayerStats`.
 *
 * @param game Validated 365Scores game detail payload.
 * @returns Dictionary of DomainPlayerMatchStats keyed by normalized names, IDs, and shirt numbers.
 */
export function parse365ScoresPlayerStatsRecord(
  game: Scores365GameDetail
): Record<string, DomainPlayerMatchStats> {
  const result: Record<string, DomainPlayerMatchStats> = {};
  const membersMap = new Map<number, Scores365MemberMeta>();
  for (const m of game.members ?? []) {
    if (typeof m.id === "number") {
      membersMap.set(m.id, m);
    }
  }

  for (const competitor of [game.homeCompetitor, game.awayCompetitor]) {
    const isSporting = competitor.id === SCORES365_SPORTING_ID;
    for (const member of competitor.lineups?.members ?? []) {
      const meta = membersMap.get(member.id);
      const parsed = mapMemberToMatchStats(member, meta, game.events);
      if (!parsed) continue;

      const lower = parsed.name.toLowerCase();
      result[lower] = parsed;
      const ascii = normalizePlayerSearchKey(parsed.name);
      if (ascii !== lower) {
        result[ascii] = parsed;
      }
      result[String(parsed.id)] = parsed;
      result[String(member.id)] = parsed;
      if (parsed.shirtNumber) {
        result[`${competitor.id}_${parsed.shirtNumber}`] = parsed;
        if (isSporting) {
          result[`jersey_${parsed.shirtNumber}`] = parsed;
        }
      }
    }
  }

  return result;
}

function findSportingMemberMatchInGame(
  game: Scores365GameDetail,
  playerName: string,
  shirtNumber: number | null,
  fullName?: string | null
): {
  readonly isHome: boolean;
  readonly sportingComp: Scores365GameDetail["homeCompetitor"];
  readonly oppComp: Scores365GameDetail["homeCompetitor"];
  readonly membersMap: ReadonlyMap<number, Scores365MemberMeta>;
  readonly matchedMember: Scores365LineupMember | null;
  readonly bestScore: number;
} | null {
  const isHome = game.homeCompetitor.id === SCORES365_SPORTING_ID;
  const sportingComp = isHome ? game.homeCompetitor : game.awayCompetitor;
  const oppComp = isHome ? game.awayCompetitor : game.homeCompetitor;

  if (
    sportingComp.id !== SCORES365_SPORTING_ID &&
    !isHome &&
    game.awayCompetitor.id !== SCORES365_SPORTING_ID
  ) {
    return null;
  }

  const membersMap = new Map<number, Scores365MemberMeta>();
  for (const m of game.members ?? []) {
    if (typeof m.id === "number") {
      membersMap.set(m.id, m);
    }
  }

  let matchedMember: Scores365LineupMember | null = null;
  let bestScore = 0;

  for (const m of sportingComp.lineups?.members ?? []) {
    const meta = membersMap.get(m.id);
    const candName = meta?.name || meta?.shortName || "";
    const candJersey =
      meta?.jerseyNumber !== undefined && meta?.jerseyNumber !== null
        ? String(meta.jerseyNumber)
        : "";
    const score = scoreMemberMatch(candName, candJersey, playerName, shirtNumber, fullName);
    if (score > bestScore) {
      bestScore = score;
      matchedMember = m;
    }
  }

  return {
    isHome,
    sportingComp,
    oppComp,
    membersMap,
    matchedMember: bestScore >= 40 ? matchedMember : null,
    bestScore,
  };
}

/**
 * Extracts a single player's season match log entry from a 365Scores game payload.
 */
export function extractPlayerMatchLogFrom365ScoresGame(
  game: Scores365GameDetail,
  playerName: string,
  shirtNumber: number | null,
  fullName?: string | null
): PlayerSeasonMatchLog | null {
  const match = findSportingMemberMatchInGame(game, playerName, shirtNumber, fullName);
  if (!match) return null;

  const { isHome, sportingComp, oppComp, matchedMember } = match;
  const homeScore = Math.max(0, Math.round(game.homeCompetitor.score ?? 0));
  const awayScore = Math.max(0, Math.round(game.awayCompetitor.score ?? 0));
  const sportingScore = isHome ? homeScore : awayScore;
  const oppScore = isHome ? awayScore : homeScore;
  const result: "W" | "D" | "L" =
    sportingScore > oppScore ? "W" : sportingScore === oppScore ? "D" : "L";

  const oppName = oppComp.name ?? "Rival";
  const opponentCrestUrl = resolveTeamCrestUrl(
    build365ScoresCrestUrl(oppComp.id, oppComp.imageVersion ?? 1),
    oppName,
    false
  );

  let minutesPlayed = 0;
  let goals = 0;
  let assists = 0;
  let yellowCards = 0;
  let redCards = 0;
  let rating: number | null = null;
  let isTopRating = false;
  let onBench = false;
  let playedInMatch = false;

  if (matchedMember) {
    const statMap = new Map<number, string>();
    for (const s of matchedMember.stats ?? []) {
      statMap.set(s.type, s.value);
    }

    minutesPlayed = parseMinutesValue(statMap.get(30), matchedMember.status ?? undefined);
    onBench = matchedMember.status === 2;
    playedInMatch = matchedMember.status === 1 || minutesPlayed > 0;

    if (playedInMatch) {
      goals = statMap.has(27)
        ? parseNumericStat(statMap.get(27))
        : (game.events ?? []).filter(
            (e) => e.eventType?.id === 1 && e.playerId === matchedMember.id
          ).length;
      assists = statMap.has(26)
        ? parseNumericStat(statMap.get(26))
        : (game.events ?? []).filter(
            (e) => e.eventType?.id === 1 && (e.extraPlayers ?? []).includes(matchedMember.id)
          ).length;
      yellowCards = (game.events ?? []).filter(
        (e) => e.eventType?.id === 2 && e.playerId === matchedMember.id
      ).length;
      redCards = (game.events ?? []).filter(
        (e) => e.eventType?.id === 3 && e.playerId === matchedMember.id
      ).length;

      if (
        typeof matchedMember.ranking === "number" &&
        Number.isFinite(matchedMember.ranking) &&
        matchedMember.ranking > 0
      ) {
        rating = Math.round(matchedMember.ranking * 10) / 10;
        const maxSportingRating = Math.max(
          0,
          ...(sportingComp.lineups?.members ?? []).map((m) =>
            typeof m.ranking === "number" && m.ranking > 0 ? m.ranking : 0
          )
        );
        isTopRating = maxSportingRating > 0 && matchedMember.ranking >= maxSportingRating;
      }
    }
  }

  const compLower = (game.competitionDisplayName ?? "").toLowerCase();
  const competition = compLower.includes("copa") ? "Copa del Rey" : "LaLiga Hypermotion";

  return {
    matchId: game.id,
    date: game.startTime ?? "",
    competition,
    opponentName: oppName,
    opponentTeamId: oppComp.id,
    opponentCrestUrl,
    isHome,
    homeScore,
    awayScore,
    result,
    minutesPlayed,
    goals,
    assists,
    yellowCards,
    redCards,
    rating,
    isTopRating,
    onBench,
    playedInMatch,
  };
}

/**
 * Builds the chronological season match log for a Real Sporting player from 365Scores.
 *
 * @param playerName Display name of the player.
 * @param shirtNumber Jersey number of the player.
 * @param fullName Optional full federative name for disambiguation.
 * @returns Chronological PlayerSeasonMatchLog array (oldest to newest).
 */
export async function build365ScoresPlayerSeasonMatchLogs(
  playerName: string,
  shirtNumber: number | null,
  fullName?: string | null
): Promise<readonly PlayerSeasonMatchLog[]> {
  try {
    const seasonGames = await fetch365ScoresSportingSeasonGames();
    if (seasonGames.length === 0) return [];

    const settled = await Promise.allSettled(
      seasonGames.map((g) => fetch365ScoresGameDetail(g.id))
    );

    const logs: PlayerSeasonMatchLog[] = [];
    for (const item of settled) {
      if (item.status !== "fulfilled" || !item.value) continue;
      const log = extractPlayerMatchLogFrom365ScoresGame(
        item.value,
        playerName,
        shirtNumber,
        fullName
      );
      if (log) {
        logs.push(log);
      }
    }

    return logs.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  } catch {
    return [];
  }
}

/**
 * Fetches detailed match statistics for a single player in a specific 365Scores game.
 */
export async function fetch365ScoresPlayerSingleMatchStats(
  matchId: number,
  playerName: string,
  shirtNumber?: number | null,
  fullName?: string | null
): Promise<DomainPlayerMatchStats | null> {
  const game = await fetch365ScoresGameDetail(matchId);
  if (!game) return null;

  const statsRecord = parse365ScoresPlayerStatsRecord(game);
  const direct = lookupPlayerStats(
    { name: playerName, jersey: shirtNumber ?? null },
    statsRecord
  );
  if (direct) return direct;

  if (fullName && fullName !== playerName) {
    return lookupPlayerStats({ name: fullName, jersey: shirtNumber ?? null }, statsRecord);
  }
  return null;
}

/**
 * Aggregates strictly LaLiga Hypermotion match stats from 365Scores into uniform
 * `statsGroups` and `summary`, while preserving all official matches (Liga + Copa)
 * in `recentMatches`.
 */
export function aggregate365ScoresLigaSeasonProfile(
  games: readonly Scores365GameDetail[],
  playerName: string,
  shirtNumber: number | null,
  fullName?: string | null,
  fotmobId: number = 0
): DomainPlayerProfile {
  const recentMatches: PlayerSeasonMatchLog[] = [];

  let ligaMatches = 0;
  let ligaMinutes = 0;
  let ratingSum = 0;
  let ratingCount = 0;
  let isGoalkeeper = false;

  let goals = 0;
  let xG = 0;
  let xGOT = 0;
  let totalShots = 0;
  let shotsOnTarget = 0;
  let assists = 0;
  let xA = 0;
  let chancesCreated = 0;
  let accuratePasses = 0;
  let totalPasses = 0;
  let accurateLongBalls = 0;
  let totalLongBalls = 0;
  let passesFinalThird = 0;
  let dribblesWon = 0;
  let dribblesTotal = 0;
  let duelsWon = 0;
  let duelsTotal = 0;
  let touches = 0;
  let dispossessed = 0;
  let wasFouled = 0;
  let tacklesWon = 0;
  let interceptions = 0;
  let clearances = 0;
  let blocks = 0;
  let recoveries = 0;
  let possWonFinalThird = 0;
  let yellowCards = 0;
  let redCards = 0;
  let foulsCommitted = 0;
  let saves = 0;
  let goalsConceded = 0;
  let goalsPrevented = 0;
  let hasGoalsPrevented = false;
  let cleanSheets = 0;
  let highClaims = 0;
  let punches = 0;
  let sweeperActions = 0;

  for (const game of games) {
    const log = extractPlayerMatchLogFrom365ScoresGame(game, playerName, shirtNumber, fullName);
    if (!log) continue;
    recentMatches.push(log);

    // Strictly LaLiga Hypermotion for season summary & statsGroups
    if (log.competition !== "LaLiga Hypermotion" || !log.playedInMatch) {
      continue;
    }

    const match = findSportingMemberMatchInGame(game, playerName, shirtNumber, fullName);
    const member = match?.matchedMember;
    if (!member) continue;

    ligaMatches += 1;
    ligaMinutes += log.minutesPlayed;
    if (log.rating !== null) {
      ratingSum += log.rating;
      ratingCount += 1;
    }

    if (member.position?.id === 1 || member.position?.shortName === "Goalkeeper") {
      isGoalkeeper = true;
    }

    const statMap = new Map<number, string>();
    for (const s of member.stats ?? []) {
      statMap.set(s.type, s.value);
    }

    const passRatio = parseRatioStat(statMap.get(19));
    const longRatio = parseRatioStat(statMap.get(53));
    const dribbleRatio = parseRatioStat(statMap.get(54));
    const tackleRatio = parseRatioStat(statMap.get(39));
    const groundRatio = parseRatioStat(statMap.get(55));
    const aerialRatio = parseRatioStat(statMap.get(56));

    goals += log.goals;
    assists += log.assists;
    yellowCards += log.yellowCards;
    redCards += log.redCards;

    xG += parseNumericStat(statMap.get(76));
    xGOT += parseNumericStat(statMap.get(79));
    totalShots += parseNumericStat(statMap.get(3));
    shotsOnTarget += parseNumericStat(statMap.get(4));
    xA += parseNumericStat(statMap.get(78));
    chancesCreated += parseNumericStat(statMap.get(46));
    accuratePasses += passRatio.won;
    totalPasses += passRatio.total;
    accurateLongBalls += longRatio.won;
    totalLongBalls += longRatio.total;
    passesFinalThird += parseNumericStat(statMap.get(80));
    dribblesWon += dribbleRatio.won;
    dribblesTotal += dribbleRatio.total;
    duelsWon += groundRatio.won + aerialRatio.won;
    duelsTotal += groundRatio.total + aerialRatio.total;
    touches += parseNumericStat(statMap.get(45));
    dispossessed += parseNumericStat(statMap.get(73));
    wasFouled += parseNumericStat(statMap.get(37));
    tacklesWon += tackleRatio.won;
    interceptions += parseNumericStat(statMap.get(41));
    clearances += parseNumericStat(statMap.get(40));
    blocks += parseNumericStat(statMap.get(59) ?? statMap.get(6));
    recoveries += parseNumericStat(statMap.get(86));
    possWonFinalThird += parseNumericStat(statMap.get(84));
    foulsCommitted += parseNumericStat(statMap.get(42));

    if (isGoalkeeper) {
      const mSaves = parseNumericStat(statMap.get(23));
      const mConceded = parseNumericStat(statMap.get(35));
      saves += mSaves;
      goalsConceded += mConceded;
      if (statMap.has(83)) {
        goalsPrevented += parseNumericStat(statMap.get(83));
        hasGoalsPrevented = true;
      }
      if (log.minutesPlayed >= 60 && mConceded === 0) {
        cleanSheets += 1;
      }
      highClaims += parseNumericStat(statMap.get(57));
      punches += parseNumericStat(statMap.get(43));
      sweeperActions += parseNumericStat(statMap.get(85));
    }
  }

  recentMatches.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const per90 = (val: number): number =>
    ligaMinutes >= 90 ? Math.round((val / (ligaMinutes / 90)) * 100) / 100 : 0;
  const pct = (part: number, total: number): string | null =>
    total > 0 ? `${((part / total) * 100).toFixed(1)}%` : null;

  const statsGroups: PlayerProfileStatGroup[] = [];

  if (ligaMatches > 0) {
    if (isGoalkeeper) {
      const savePct = pct(saves, saves + goalsConceded);
      const gkItems: PlayerProfileStatItem[] = [
        { title: "Paradas", statValue: String(saves), per90: per90(saves) },
        ...(savePct
          ? [{ title: "Eficacia en paradas (%)", statValue: savePct, per90: 0 }]
          : []),
        { title: "Goles encajados", statValue: String(goalsConceded), per90: per90(goalsConceded) },
        ...(hasGoalsPrevented
          ? [
              {
                title: "Goles evitados",
                statValue: `${goalsPrevented > 0 ? "+" : ""}${goalsPrevented.toFixed(2)}`,
                per90: 0,
              },
            ]
          : []),
        { title: "Porterías a cero", statValue: String(cleanSheets), per90: per90(cleanSheets) },
        { title: "Salidas por alto", statValue: String(highClaims), per90: per90(highClaims) },
        { title: "Despejes de puños", statValue: String(punches), per90: per90(punches) },
        { title: "Acciones de líbero", statValue: String(sweeperActions), per90: per90(sweeperActions) },
      ];
      statsGroups.push({ title: "Portería", items: gkItems });
    } else {
      const shotPct = pct(shotsOnTarget, totalShots);
      statsGroups.push({
        title: "Remates",
        items: [
          { title: "Goles", statValue: String(goals), per90: per90(goals) },
          { title: "Goles esperados (xG)", statValue: xG.toFixed(2), per90: per90(xG) },
          { title: "xG a puerta (xGOT)", statValue: xGOT.toFixed(2), per90: per90(xGOT) },
          { title: "Tiros totales", statValue: String(totalShots), per90: per90(totalShots) },
          { title: "Tiros a puerta", statValue: String(shotsOnTarget), per90: per90(shotsOnTarget) },
          ...(shotPct
            ? [{ title: "Eficacia de tiro (%)", statValue: shotPct, per90: 0 }]
            : []),
        ],
      });
    }

    const passPct = pct(accuratePasses, totalPasses);
    const longPct = pct(accurateLongBalls, totalLongBalls);
    statsGroups.push({
      title: "Pases",
      items: [
        ...(!isGoalkeeper || assists > 0
          ? [{ title: "Asistencias", statValue: String(assists), per90: per90(assists) }]
          : []),
        { title: "Asistencias esperadas (xA)", statValue: xA.toFixed(2), per90: per90(xA) },
        { title: "Ocasiones creadas", statValue: String(chancesCreated), per90: per90(chancesCreated) },
        { title: "Pases precisos", statValue: String(accuratePasses), per90: per90(accuratePasses) },
        ...(passPct ? [{ title: "Precisión de pases (%)", statValue: passPct, per90: 0 }] : []),
        { title: "Balones largos precisos", statValue: String(accurateLongBalls), per90: per90(accurateLongBalls) },
        ...(longPct ? [{ title: "Precisión balones largos (%)", statValue: longPct, per90: 0 }] : []),
        { title: "Pases al último tercio", statValue: String(passesFinalThird), per90: per90(passesFinalThird) },
      ],
    });

    if (!isGoalkeeper) {
      const dribblePct = pct(dribblesWon, dribblesTotal);
      const duelPct = pct(duelsWon, duelsTotal);
      statsGroups.push({
        title: "Posesión",
        items: [
          { title: "Regates", statValue: String(dribblesWon), per90: per90(dribblesWon) },
          ...(dribblePct
            ? [{ title: "Éxito en regates (%)", statValue: dribblePct, per90: 0 }]
            : []),
          { title: "Duelos ganados", statValue: String(duelsWon), per90: per90(duelsWon) },
          ...(duelPct ? [{ title: "Duelos ganados (%)", statValue: duelPct, per90: 0 }] : []),
          { title: "Toques", statValue: String(touches), per90: per90(touches) },
          { title: "Pérdidas de balón", statValue: String(dispossessed), per90: per90(dispossessed) },
          { title: "Faltas recibidas", statValue: String(wasFouled), per90: per90(wasFouled) },
        ],
      });
    }

    const defensiveActions = tacklesWon + interceptions + clearances + blocks;
    statsGroups.push({
      title: "Defensa",
      items: [
        { title: "Acciones defensivas", statValue: String(defensiveActions), per90: per90(defensiveActions) },
        { title: "Entradas con éxito", statValue: String(tacklesWon), per90: per90(tacklesWon) },
        { title: "Intercepciones", statValue: String(interceptions), per90: per90(interceptions) },
        { title: "Despejes", statValue: String(clearances), per90: per90(clearances) },
        { title: "Bloqueos", statValue: String(blocks), per90: per90(blocks) },
        { title: "Recuperaciones", statValue: String(recoveries), per90: per90(recoveries) },
        ...(!isGoalkeeper
          ? [
              {
                title: "Recuperaciones en 3/4",
                statValue: String(possWonFinalThird),
                per90: per90(possWonFinalThird),
              },
            ]
          : []),
      ],
    });

    statsGroups.push({
      title: "Disciplina",
      items: [
        { title: "Tarjetas amarillas", statValue: String(yellowCards), per90: 0 },
        { title: "Tarjetas rojas", statValue: String(redCards), per90: 0 },
        { title: "Faltas cometidas", statValue: String(foulsCommitted), per90: per90(foulsCommitted) },
      ],
    });
  }

  const averageRating =
    ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 100) / 100 : null;

  return {
    fotmobId,
    name: playerName,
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
    recentMatches,
    summary: {
      matchesPlayed: ligaMatches,
      minutesPlayed: ligaMinutes,
      averageRating,
    },
  };
}

/**
 * Fetches all official 365Scores Sporting matches and builds a uniform Liga-only
 * statistical profile paired with the full official match history (Liga + Copa).
 */
export async function build365ScoresPlayerSeasonProfile(
  playerName: string,
  shirtNumber: number | null,
  fullName?: string | null,
  fotmobId: number = 0
): Promise<DomainPlayerProfile | null> {
  try {
    const seasonGames = await fetch365ScoresSportingSeasonGames();
    if (seasonGames.length === 0) return null;

    const settled = await Promise.allSettled(
      seasonGames.map((g) => fetch365ScoresGameDetail(g.id))
    );

    const games: Scores365GameDetail[] = [];
    for (const item of settled) {
      if (item.status === "fulfilled" && item.value) {
        games.push(item.value);
      }
    }

    if (games.length === 0) return null;
    return aggregate365ScoresLigaSeasonProfile(games, playerName, shirtNumber, fullName, fotmobId);
  } catch {
    return null;
  }
}
