import type {
  DomainLineupPlayer,
  DomainTacticalLineup,
  DomainTacticalStarter,
} from "./types.ts";

/**
 * Standard relative longitudinal Y positions (0 = bottom goal, 1 = top goal).
 */
const Y_GOALKEEPER = 0.1;
const Y_DEFENDERS = 0.29;
const Y_DEF_MIDFIELDERS = 0.48;
const Y_ATT_MIDFIELDERS = 0.68;
const Y_STRIKERS = 0.88;

/**
 * Generates normalized lateral X positions for a row of N players ordered left-to-right.
 * Pitch coordinate convention maps x ~ 0.88..0.96 to left flank and x ~ 0.04..0.12 to right flank.
 * Central 2-player and 3-player rows use narrower spans so strikers/pivots sit inside the flanks.
 */
function getRowXPositions(count: number): number[] {
  if (count <= 1) return [0.5];
  if (count === 2) return [0.68, 0.32];
  if (count === 3) return [0.76, 0.5, 0.24];
  const minX = count >= 5 ? 0.04 : 0.12;
  const maxX = count >= 5 ? 0.96 : 0.88;
  const step = (maxX - minX) / (count - 1);
  return Array.from({ length: count }, (_, i) => +(maxX - i * step).toFixed(3));
}

/**
 * Computes a stable ordering score for outfield starters so fallback formations place
 * defenders before midfielders (DM -> CM/wide -> AM) before forwards, preserving lateral order.
 */
function getOutfieldOrderRank(player: DomainLineupPlayer): number {
  const posBase =
    player.position === "defender"
      ? 200
      : player.position === "midfielder"
      ? 300
      : 400;

  const sub = (player.subposition ?? "").toUpperCase();
  if (player.position === "defender") {
    if (sub === "LI") return 210;
    if (sub === "LD") return 250;
    return 230;
  }
  if (player.position === "midfielder") {
    if (sub === "MCD") return 315;
    if (sub === "MI") return 340;
    if (sub === "MC") return 350;
    if (sub === "MD") return 360;
    if (sub === "MP" || sub === "MCO") return 385;
    return 350;
  }
  if (sub === "EI") return 410;
  if (sub === "ED") return 450;
  return posBase + 30;
}

/**
 * Parses a formation string like "4-2-3-1" or "4-4-2" into row counts [4, 2, 3, 1].
 */
function parseFormationRows(formation: string): number[] {
  const parts = formation
    .split("-")
    .map((p) => parseInt(p.trim(), 10))
    .filter((n) => !Number.isNaN(n) && n > 0);

  if (parts.length > 0 && parts.reduce((a, b) => a + b, 0) === 10) {
    return parts;
  }
  return [4, 2, 3, 1]; // Default fallback
}

/**
 * Generates a DomainTacticalLineup with spatial (x, y) coordinates for any team
 * that has official starters, even when advanced provider coordinates are absent.
 *
 * @param starters Official domain lineup players
 * @param formation Formation string (e.g. "4-2-3-1")
 * @param isSporting Whether the team is Real Sporting
 * @returns DomainTacticalLineup or null if starters is insufficient (< 7)
 */
export function generateFallbackTacticalLineup(
  starters: readonly DomainLineupPlayer[],
  formation: string = "4-2-3-1",
  isSporting: boolean = false
): DomainTacticalLineup | null {
  if (!starters || starters.length < 7) return null;

  const rows = parseFormationRows(formation);
  const rowYCoordinates: number[] = [];

  if (rows.length === 3) {
    rowYCoordinates.push(Y_DEFENDERS, (Y_DEF_MIDFIELDERS + Y_ATT_MIDFIELDERS) / 2, Y_STRIKERS);
  } else if (rows.length === 4) {
    rowYCoordinates.push(Y_DEFENDERS, Y_DEF_MIDFIELDERS, Y_ATT_MIDFIELDERS, Y_STRIKERS);
  } else {
    const minY = Y_DEFENDERS;
    const maxY = Y_STRIKERS;
    const step = (maxY - minY) / (rows.length - 1);
    rows.forEach((_, idx) => rowYCoordinates.push(+(minY + idx * step).toFixed(3)));
  }

  // Separate GK and field players, ensuring position-tier ordering even on legacy cached lineups
  const gk = starters.find((p) => p.position === "goalkeeper") ?? starters[0];
  const fieldPlayers = starters
    .filter((p) => p.id !== gk.id)
    .map((player, index) => ({ player, index, rank: getOutfieldOrderRank(player) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((item) => item.player);

  const tacticalStarters: DomainTacticalStarter[] = [
    {
      id: parseInt(gk.id, 10) || 1,
      name: gk.name,
      shirtNumber: String(gk.jersey ?? ""),
      x: 0.5,
      y: Y_GOALKEEPER,
      photoUrl:
        isSporting && gk.jersey
          ? `/images/players/${gk.jersey}.png`
          : gk.photoUrl ?? "",
    },
  ];

  let playerIndex = 0;
  rows.forEach((rowCount, rowIndex) => {
    const y = rowYCoordinates[rowIndex] ?? Y_DEF_MIDFIELDERS;
    const xPositions = getRowXPositions(rowCount);

    xPositions.forEach((x) => {
      const p = fieldPlayers[playerIndex];
      if (p) {
        tacticalStarters.push({
          id: parseInt(p.id, 10) || playerIndex + 2,
          name: p.name,
          shirtNumber: String(p.jersey ?? ""),
          x,
          y,
          photoUrl:
            isSporting && p.jersey
              ? `/images/players/${p.jersey}.png`
              : p.photoUrl ?? "",
        });
        playerIndex++;
      }
    });
  });

  // If any remaining players weren't mapped into the formation, append them
  while (playerIndex < fieldPlayers.length) {
    const p = fieldPlayers[playerIndex];
    tacticalStarters.push({
      id: parseInt(p.id, 10) || playerIndex + 2,
      name: p.name,
      shirtNumber: String(p.jersey ?? ""),
      x: 0.5,
      y: Y_DEF_MIDFIELDERS,
      photoUrl:
        isSporting && p.jersey
          ? `/images/players/${p.jersey}.png`
          : p.photoUrl ?? "",
    });
    playerIndex++;
  }

  return {
    formation,
    starters: tacticalStarters,
  };
}
