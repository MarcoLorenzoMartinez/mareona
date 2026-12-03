"use server";

import { fetchPlayerSingleMatchStats } from "@/lib/sports-api/fotmob-player-profile";
import type { DomainPlayerMatchStats } from "@/lib/sports-api/types";

/**
 * Server Action: Fetches detailed individual match statistics for a player in a specific match.
 *
 * @param matchId 365Scores/match identifier.
 * @param playerId FotMob player identifier (retained for caller compatibility).
 * @param playerName Player display name for stats lookup.
 * @param shirtNumber Optional jersey number for disambiguation.
 * @param fullName Optional full federative name for disambiguation.
 * @returns DomainPlayerMatchStats or null if stats are unavailable.
 */
export async function getPlayerMatchStatsAction(
  matchId: number,
  playerId: number,
  playerName?: string,
  shirtNumber?: number | null,
  fullName?: string | null
): Promise<DomainPlayerMatchStats | null> {
  void playerId;
  return fetchPlayerSingleMatchStats(matchId, playerName, shirtNumber, fullName);
}
