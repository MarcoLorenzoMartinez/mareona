import test from "node:test";
import assert from "node:assert/strict";
import {
  build365ScoresAthletePhotoUrl,
  enrichLineupPhotosFrom365Scores,
  parse365ScoresTacticalLineups,
  SCORES365_SPORTING_ID,
  type Scores365GameDetail,
} from "../../src/lib/sports-api/scores365.ts";
import type { DomainMatchLineup } from "../../src/lib/sports-api/types.ts";
import { calculateVerticalPitchCoordinates } from "../../src/app/(main)/temporada/partidos/[id]/tactical-vertical-math.ts";

test("parse365ScoresTacticalLineups maps yardFormation coordinates, ratings, and Sporting cutouts", () => {
  const sampleGame: Scores365GameDetail = {
    id: 4899385,
    homeCompetitor: {
      id: 999,
      name: "CE Sabadell",
      lineups: {
        formation: "4-4-2",
        members: [
          { id: 1, status: 1, ranking: 6.8, yardFormation: { fieldLine: 0, fieldSide: 50 } },
          { id: 2, status: 1, ranking: 6.4, yardFormation: { fieldLine: 33, fieldSide: 0 } },
          { id: 3, status: 1, ranking: 6.5, yardFormation: { fieldLine: 33, fieldSide: 33 } },
          { id: 4, status: 1, ranking: 6.2, yardFormation: { fieldLine: 33, fieldSide: 66 } },
          { id: 5, status: 1, ranking: 6.7, yardFormation: { fieldLine: 33, fieldSide: 100 } },
          { id: 6, status: 1, ranking: 6.9, yardFormation: { fieldLine: 66, fieldSide: 0 } },
          { id: 7, status: 1, ranking: 6.1, yardFormation: { fieldLine: 66, fieldSide: 33 } },
          { id: 8, status: 1, ranking: 6.3, yardFormation: { fieldLine: 66, fieldSide: 66 } },
          { id: 9, status: 1, ranking: 6.0, yardFormation: { fieldLine: 66, fieldSide: 100 } },
          { id: 10, status: 1, ranking: 6.4, yardFormation: { fieldLine: 99, fieldSide: 25 } },
          { id: 11, status: 1, ranking: 6.5, yardFormation: { fieldLine: 99, fieldSide: 75 } },
        ],
      },
    },
    awayCompetitor: {
      id: SCORES365_SPORTING_ID,
      name: "Sporting de Gijón",
      lineups: {
        formation: "5-3-2",
        members: [
          { id: 21, status: 1, ranking: null, yardFormation: { fieldLine: 0, fieldSide: 50 } },
          { id: 22, status: 1, ranking: null, yardFormation: { fieldLine: 33, fieldSide: 0 } },
          { id: 23, status: 1, ranking: null, yardFormation: { fieldLine: 33, fieldSide: 25 } },
          { id: 24, status: 1, ranking: null, yardFormation: { fieldLine: 33, fieldSide: 50 } },
          { id: 25, status: 1, ranking: null, yardFormation: { fieldLine: 33, fieldSide: 75 } },
          { id: 26, status: 1, ranking: null, yardFormation: { fieldLine: 33, fieldSide: 100 } },
          { id: 27, status: 1, ranking: null, yardFormation: { fieldLine: 66, fieldSide: 20 } },
          { id: 28, status: 1, ranking: null, yardFormation: { fieldLine: 66, fieldSide: 50 } },
          { id: 29, status: 1, ranking: null, yardFormation: { fieldLine: 66, fieldSide: 80 } },
          { id: 30, status: 1, ranking: null, yardFormation: { fieldLine: 99, fieldSide: 25 } },
          { id: 31, status: 1, ranking: null, yardFormation: { fieldLine: 99, fieldSide: 75 } },
        ],
      },
    },
    members: [
      { id: 1, athleteId: 101, name: "Marc Vidal", jerseyNumber: 25, imageVersion: 17 },
      { id: 2, athleteId: 102, name: "Miki Codina", jerseyNumber: 4, imageVersion: 3 },
      { id: 3, athleteId: 103, name: "Edgar González", jerseyNumber: 6 },
      { id: 4, athleteId: 104, name: "José Luis Català", jerseyNumber: 27 },
      { id: 5, athleteId: 105, name: "Pipa Ávila", jerseyNumber: 2 },
      { id: 6, athleteId: 106, name: "Javi López", jerseyNumber: 11 },
      { id: 7, athleteId: 107, name: "Eneko Aguilar", jerseyNumber: 24 },
      { id: 8, athleteId: 108, name: "Óscar Sanz", jerseyNumber: 14 },
      { id: 9, athleteId: 109, name: "Joel Priego", jerseyNumber: 23 },
      { id: 10, athleteId: 110, name: "Gastón Valles", jerseyNumber: 12 },
      { id: 11, athleteId: 111, name: "Ángel Baena", jerseyNumber: 10 },
      { id: 21, athleteId: 201, name: "Egoitz Arana", jerseyNumber: 13 },
      { id: 22, athleteId: 202, name: "Gaspar Campos", jerseyNumber: 7 },
      { id: 23, athleteId: 203, name: "Diego Sanchez", jerseyNumber: 5 },
      { id: 24, athleteId: 204, name: "Pablo Vázquez", jerseyNumber: 15 },
      { id: 25, athleteId: 205, name: "Emanuel Gularte", jerseyNumber: 4 },
      { id: 26, athleteId: 206, name: "Guille Rosas", jerseyNumber: 2 },
      { id: 27, athleteId: 207, name: "Enol Prendes", jerseyNumber: 27 },
      { id: 28, athleteId: 208, name: "Hugo Guillamon", jerseyNumber: 22 },
      { id: 29, athleteId: 209, name: "Mamadou Loum", jerseyNumber: 21 },
      { id: 30, athleteId: 210, name: "Diego Matabuena", jerseyNumber: 34 },
      { id: 31, athleteId: 211, name: "Alejo Sarco", jerseyNumber: 16 },
    ],
  };

  const parsed = parse365ScoresTacticalLineups(sampleGame);
  assert.ok(parsed);
  assert.equal(parsed.home.formation, "4-4-2");
  assert.equal(parsed.away.formation, "5-3-2");

  // Home 4-back LB (fieldSide=0) -> left flank (pitchX < 35); RB (fieldSide=100) -> right flank (pitchX > 65)
  const homeGk = parsed.home.starters[0];
  const homeLb = parsed.home.starters[1];
  const homeRb = parsed.home.starters[4];
  assert.equal(homeGk.photoUrl, build365ScoresAthletePhotoUrl(101, 17));
  assert.equal(homeLb.rating, 6.4);
  assert.equal(homeLb.photoUrl, build365ScoresAthletePhotoUrl(102, 3));
  assert.ok(calculateVerticalPitchCoordinates(homeLb.x, homeLb.y).pitchX < 35);
  assert.ok(calculateVerticalPitchCoordinates(homeRb.x, homeRb.y).pitchX > 65);

  const mockRivalLineup: DomainMatchLineup = {
    teamId: "999",
    teamName: "CE Sabadell",
    isSporting: false,
    formation: "4-4-2",
    starters: [
      {
        id: "esp-1",
        name: "Marc Vidal",
        shortName: "M. Vidal",
        jersey: 25,
        position: "goalkeeper",
        positionLabel: "Portero",
        formationPlace: 1,
        isStarter: true,
        photoUrl: null,
      },
    ],
    substitutes: [],
  };
  const enrichedRival = enrichLineupPhotosFrom365Scores(mockRivalLineup, sampleGame, "home");
  assert.equal(enrichedRival?.starters[0].photoUrl, build365ScoresAthletePhotoUrl(101, 17));

  // Away 5-back spreads from 0.96 (left) to 0.04 (right) with local Sporting photo paths
  const campos = parsed.away.starters[1];
  const rosas = parsed.away.starters[5];
  assert.equal(campos.x, 0.96);
  assert.equal(rosas.x, 0.04);
  assert.equal(campos.photoUrl, "/images/players/7.png");
  assert.equal(campos.rating, null);

  // Goalkeeper near bottom goal, forwards near top goal
  const gk = parsed.away.starters[0];
  const fwd = parsed.away.starters[9];
  assert.equal(gk.y, 0.1);
  assert.ok(fwd.y > 0.85);
});

test("parse365ScoresTacticalLineups returns null when lineups have fewer than 7 starters", () => {
  const incompleteGame: Scores365GameDetail = {
    id: 1,
    homeCompetitor: { id: 1, lineups: { formation: "4-4-2", members: [] } },
    awayCompetitor: { id: SCORES365_SPORTING_ID, lineups: { formation: "4-4-2", members: [] } },
  };
  assert.equal(parse365ScoresTacticalLineups(incompleteGame), null);
});
