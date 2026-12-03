import type { DomainPlayerProfile } from "./fotmob-player-profile-types.ts";
import type { DomainPlayerMatchStats } from "./types.ts";
import {
  build365ScoresPlayerSeasonProfile,
  fetch365ScoresPlayerSingleMatchStats,
} from "./scores365-player-stats.ts";

export {
  resolveSportingPlayerId,
  CANONICAL_FOTMOB_SPORTING_PLAYERS,
} from "./fotmob-player-resolver.ts";

/**
 * Fetches a uniform player profile aggregated strictly from 365Scores LaLiga Hypermotion
 * match data, alongside the full official season match log (Liga + Copa del Rey).
 *
 * @param playerId FotMob player ID (or 0 when unresolved), preserved for profile metadata.
 * @param options ESPN display name, full name, and shirt number used to match the 365Scores squad member.
 * @returns DomainPlayerProfile or null when no player name is provided or loading fails.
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
    if (!playerName) {
      return null;
    }

    return await build365ScoresPlayerSeasonProfile(
      playerName,
      options?.shirtNumber ?? null,
      options?.fullName,
      playerId
    );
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
