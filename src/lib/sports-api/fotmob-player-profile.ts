import type { DomainPlayerProfile } from "./fotmob-player-profile-types.ts";
import type { DomainPlayerMatchStats } from "./types.ts";
import {
  buildPlayerProfileFromOpenStats,
  fetchOpenSportingPlayerStatsMap,
  findOpenPlayerIdByName,
} from "./fotmob-open-player-stats.ts";
import {
  build365ScoresPlayerSeasonMatchLogs,
  fetch365ScoresPlayerSingleMatchStats,
} from "./scores365-player-stats.ts";

export {
  resolveSportingPlayerId,
  CANONICAL_FOTMOB_SPORTING_PLAYERS,
} from "./fotmob-player-resolver.ts";

/**
 * Fetches seasonal statistics from FotMob's open `data.fotmob.com` leaderboards
 * and enriches the player profile with match-by-match logs and ratings from 365Scores.
 *
 * @param playerId FotMob player ID (or 0 when unresolved).
 * @param options Optional ESPN display name, full name, and shirt number for matching.
 * @returns DomainPlayerProfile or null when no seasonal or match data exists.
 */
export async function fetchFotMobPlayerProfile(
  playerId: number,
  options?: {
    readonly playerName?: string;
    readonly fullName?: string | null;
    readonly shirtNumber?: number | null;
  }
): Promise<DomainPlayerProfile | null> {
  try {
    const playerName = options?.playerName ?? "";
    const shirtNumber = options?.shirtNumber ?? null;

    const [playersMap, recentMatches] = await Promise.all([
      fetchOpenSportingPlayerStatsMap(),
      playerName
        ? build365ScoresPlayerSeasonMatchLogs(playerName, shirtNumber, options?.fullName)
        : Promise.resolve([]),
    ]);

    let record = playerId > 0 ? playersMap.get(playerId) : undefined;

    if (!record && playerName) {
      const matchedId = findOpenPlayerIdByName(playersMap, playerName, options?.fullName);
      if (matchedId !== null) {
        record = playersMap.get(matchedId);
      }
    }

    const baseProfile = buildPlayerProfileFromOpenStats(
      playerId,
      record,
      playerName,
      shirtNumber
    );

    if (baseProfile) {
      return {
        ...baseProfile,
        recentMatches,
      };
    }

    const playedMatches = recentMatches.filter((m) => m.playedInMatch);
    if (playedMatches.length === 0) {
      return null;
    }

    const ratedMatches = playedMatches.filter((m) => m.rating !== null);
    const averageRating =
      ratedMatches.length > 0
        ? Math.round(
            (ratedMatches.reduce((acc, m) => acc + (m.rating ?? 0), 0) / ratedMatches.length) *
              100
          ) / 100
        : null;

    return {
      fotmobId: playerId,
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
      statsGroups: [],
      recentMatches,
      summary: {
        matchesPlayed: playedMatches.length,
        minutesPlayed: playedMatches.reduce((acc, m) => acc + m.minutesPlayed, 0),
        averageRating,
      },
    };
  } catch {
    return null;
  }
}

/**
 * Fetches detailed individual match statistics for a player in a specific match
 * from 365Scores' cached game detail endpoint.
 */
export async function fetchPlayerSingleMatchStats(
  matchId: number,
  playerName?: string,
  shirtNumber?: number | null,
  fullName?: string | null
): Promise<DomainPlayerMatchStats | null> {
  if (!matchId || !playerName) return null;
  return fetch365ScoresPlayerSingleMatchStats(matchId, playerName, shirtNumber, fullName);
}
