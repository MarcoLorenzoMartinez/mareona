import { normalizePlayerSearchKey } from "./player-stats-matcher.ts";
import {
  fetchOpenSportingPlayerStatsMap,
  findOpenPlayerIdByName,
} from "./fotmob-open-player-stats.ts";

const FOTMOB_SPORTING_ID = 9869;
const FOTMOB_SPORTING_B_ID = 161746;
const FOTMOB_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36",
};

interface SearchSuggestion {
  readonly type: string;
  readonly id: string | number;
  readonly name?: string;
  readonly teamName?: string;
  readonly teamId?: number;
}

interface SearchSuggestGroup {
  readonly suggestions?: readonly SearchSuggestion[];
}

/**
 * Canonical FotMob player IDs for Sporting Gijón canteranos and edge cases
 * where provider names or filial assignments (Sporting B) differ.
 */
export const CANONICAL_FOTMOB_SPORTING_PLAYERS: Readonly<Record<string, number>> = {
  "guillermo rosas": 1120109,
  "guille rosas": 1120109,
  "nacho martin": 1305626,
  "ignacio martin": 1305626,
  "mata": 1971125,
  "diego matabuena": 1971125,
  "alex diego": 1847867,
  "alex diego garcia": 1847867,
  "enol prendes": 1748414,
  "christian ferreres": 2144593,
  "ferreres": 2144593,
  "miguel conde": 1833800,
  "bruno rubio": 2144594,
  "iker martinez": 1670129,
  "andres cuenca": 1665439,
};

/**
 * Resolves the FotMob player ID for a Real Sporting player.
 * Uses a 3-tier resolution strategy over open endpoints (`200 OK`):
 * 1. Canonical academy dictionary (handles nicknames like Mata and filial-registered players).
 * 2. Open `data.fotmob.com` seasonal player leaderboards (`mins_played`, `rating`, etc.).
 * 3. Dynamic search suggestion fallback (`/api/data/search/suggest`).
 *
 * @param _shirtNumber - Shirt number of the player (retained for signature compatibility).
 * @param playerName - Display name of the player.
 * @param fullName - Optional full federative name of the player.
 * @returns FotMob player ID or null if unresolvable.
 */
export async function resolveSportingPlayerId(
  _shirtNumber: number | null,
  playerName: string,
  fullName?: string | null
): Promise<number | null> {
  // Tier 1: Canonical academy mapping
  const searchKey = normalizePlayerSearchKey(playerName);
  if (CANONICAL_FOTMOB_SPORTING_PLAYERS[searchKey]) {
    return CANONICAL_FOTMOB_SPORTING_PLAYERS[searchKey];
  }

  const fullKey = fullName ? normalizePlayerSearchKey(fullName) : "";
  if (fullKey && CANONICAL_FOTMOB_SPORTING_PLAYERS[fullKey]) {
    return CANONICAL_FOTMOB_SPORTING_PLAYERS[fullKey];
  }

  // Tier 2: Open `data.fotmob.com` squad seasonal records
  try {
    const playersMap = await fetchOpenSportingPlayerStatsMap();
    const openId = findOpenPlayerIdByName(playersMap, playerName, fullName);
    if (openId !== null) {
      return openId;
    }
  } catch {
    // Graceful fallback to search tier
  }

  // Tier 3: Search suggest API fallback (`200 OK`)
  try {
    const queryTerm = fullName?.trim() || playerName.trim();
    const searchRes = await fetch(
      `https://www.fotmob.com/api/data/search/suggest?term=${encodeURIComponent(queryTerm)}`,
      { headers: FOTMOB_HEADERS, next: { revalidate: 3600 } }
    );

    if (searchRes.ok) {
      const suggestData = (await searchRes.json()) as readonly SearchSuggestGroup[];
      for (const grp of suggestData) {
        for (const s of grp.suggestions ?? []) {
          if (
            s.type === "player" &&
            (s.teamId === FOTMOB_SPORTING_ID ||
              s.teamId === FOTMOB_SPORTING_B_ID ||
              s.teamName?.toLowerCase().includes("sporting"))
          ) {
            const parsedId = typeof s.id === "number" ? s.id : parseInt(s.id, 10);
            if (!Number.isNaN(parsedId)) return parsedId;
          }
        }
      }
    }
  } catch {
    // Unresolvable
  }

  return null;
}
