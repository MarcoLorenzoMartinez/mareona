import type { DomainPlayerProfile } from "./fotmob-player-profile-types.ts";
import type { DomainPlayerMatchStats } from "./types.ts";
import {
  buildPlayerProfileFromOpenStats,
  fetchOpenSportingPlayerStatsMap,
  findOpenPlayerIdByName,
} from "./fotmob-open-player-stats.ts";

export {
  resolveSportingPlayerId,
  CANONICAL_FOTMOB_SPORTING_PLAYERS,
} from "./fotmob-player-resolver.ts";

/**
 * Fetches seasonal statistics, minutes, and average rating for a Real Sporting player
 * from FotMob's open `data.fotmob.com` leaderboards (`200 OK`), avoiding gated
 * `/api/data/playerData` and `/api/data/teams` (`401`) endpoints.
 *
 * @param playerId FotMob player ID.
 * @param options Optional ESPN display name and shirt number for name fallback & enrichment.
 * @returns DomainPlayerProfile or null when no seasonal data exists for the player.
 */
export async function fetchFotMobPlayerProfile(
  playerId: number,
  options?: { readonly playerName?: string; readonly shirtNumber?: number | null }
): Promise<DomainPlayerProfile | null> {
  try {
    const playersMap = await fetchOpenSportingPlayerStatsMap();
    let record = playersMap.get(playerId);

    if (!record && options?.playerName) {
      const matchedId = findOpenPlayerIdByName(playersMap, options.playerName);
      if (matchedId !== null) {
        record = playersMap.get(matchedId);
      }
    }

    return buildPlayerProfileFromOpenStats(
      playerId,
      record,
      options?.playerName ?? "",
      options?.shirtNumber ?? null
    );
  } catch {
    return null;
  }
}

/**
 * Per-match FotMob player statistics relied on `/api/data/matchDetails`, which now
 * returns HTTP 401 to unauthenticated requests. Returns `null` immediately without
 * wasting latency on failing upstream calls.
 */
export async function fetchPlayerSingleMatchStats(): Promise<DomainPlayerMatchStats | null> {
  return null;
}
