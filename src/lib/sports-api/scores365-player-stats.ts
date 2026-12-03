import {
  normalizeAthleteName,
  type DomainPlayerMatchStats,
} from "./types.ts";
import type { PlayerSeasonMatchLog } from "./fotmob-player-profile-types.ts";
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

/**
 * Extracts a single player's season match log entry from a 365Scores game payload.
 */
export function extractPlayerMatchLogFrom365ScoresGame(
  game: Scores365GameDetail,
  playerName: string,
  shirtNumber: number | null,
  fullName?: string | null
): PlayerSeasonMatchLog | null {
  const isHome = game.homeCompetitor.id === SCORES365_SPORTING_ID;
  const sportingComp = isHome ? game.homeCompetitor : game.awayCompetitor;
  const oppComp = isHome ? game.awayCompetitor : game.homeCompetitor;

  if (sportingComp.id !== SCORES365_SPORTING_ID && !isHome && game.awayCompetitor.id !== SCORES365_SPORTING_ID) {
    return null;
  }

  const membersMap = new Map<number, Scores365MemberMeta>();
  for (const m of game.members ?? []) {
    if (typeof m.id === "number") {
      membersMap.set(m.id, m);
    }
  }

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

  let minutesPlayed = 0;
  let goals = 0;
  let assists = 0;
  let yellowCards = 0;
  let redCards = 0;
  let rating: number | null = null;
  let isTopRating = false;
  let onBench = false;
  let playedInMatch = false;

  if (matchedMember && bestScore >= 40) {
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
            (e) => e.eventType?.id === 1 && e.playerId === matchedMember?.id
          ).length;
      assists = statMap.has(26)
        ? parseNumericStat(statMap.get(26))
        : (game.events ?? []).filter(
            (e) => e.eventType?.id === 1 && (e.extraPlayers ?? []).includes(matchedMember?.id ?? -1)
          ).length;
      yellowCards = (game.events ?? []).filter(
        (e) => e.eventType?.id === 2 && e.playerId === matchedMember?.id
      ).length;
      redCards = (game.events ?? []).filter(
        (e) => e.eventType?.id === 3 && e.playerId === matchedMember?.id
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

  return {
    matchId: game.id,
    date: game.startTime ?? "",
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
