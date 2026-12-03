import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregate365ScoresLigaSeasonProfile,
  extractPlayerMatchLogFrom365ScoresGame,
  parse365ScoresPlayerStatsRecord,
} from "../../src/lib/sports-api/scores365-player-stats.ts";
import {
  SCORES365_SPORTING_ID,
  type Scores365GameDetail,
} from "../../src/lib/sports-api/scores365.ts";
import { lookupPlayerStats } from "../../src/lib/sports-api/player-stats-matcher.ts";
import { formatHeightToCm } from "../../src/lib/sports-api/types.ts";

const sampleGame: Scores365GameDetail = {
  id: 4751335,
  startTime: "2026-11-29T20:00:00+00:00",
  competitionDisplayName: "LaLiga 2",
  statusGroup: 4,
  homeCompetitor: {
    id: 300,
    name: "UD Almería",
    score: 1,
    imageVersion: 2,
    lineups: {
      formation: "4-2-3-1",
      members: [],
    },
  },
  awayCompetitor: {
    id: SCORES365_SPORTING_ID,
    name: "Sporting de Gijón",
    score: 2,
    imageVersion: 1,
    lineups: {
      formation: "4-4-2",
      members: [
        {
          id: 1001,
          status: 1,
          ranking: 6.5,
          position: { id: 1, shortName: "Goalkeeper" },
          stats: [
            { type: 30, value: "90'" },
            { type: 23, value: "3" },
            { type: 35, value: "1" },
            { type: 82, value: "0.95" },
            { type: 83, value: "-0.05" },
            { type: 57, value: "1" },
            { type: 43, value: "2" },
            { type: 19, value: "11/16 (69%)" },
            { type: 53, value: "2/5 (40%)" },
            { type: 45, value: "29" },
          ],
        },
        {
          id: 1002,
          status: 1,
          ranking: 7.8,
          position: { id: 4, shortName: "Attacker" },
          stats: [
            { type: 30, value: "90'" },
            { type: 27, value: "1" },
            { type: 26, value: "1" },
            { type: 76, value: "0.42" },
            { type: 79, value: "0.69" },
            { type: 3, value: "3" },
            { type: 4, value: "2" },
            { type: 46, value: "2" },
            { type: 80, value: "5" },
            { type: 19, value: "32/39 (82%)" },
            { type: 53, value: "3/5 (60%)" },
            { type: 45, value: "60" },
            { type: 73, value: "10" },
            { type: 39, value: "2/3 (67%)" },
            { type: 40, value: "1" },
            { type: 41, value: "2" },
            { type: 86, value: "6" },
            { type: 59, value: "1" },
            { type: 55, value: "4/7 (57%)" },
            { type: 56, value: "1/2 (50%)" },
            { type: 37, value: "2" },
            { type: 42, value: "1" },
          ],
        },
        {
          id: 1003,
          status: 2,
          ranking: -1,
          position: { id: 2, shortName: "Defender" },
          stats: [{ type: 30, value: "8'" }],
        },
        {
          id: 1004,
          status: 2,
          ranking: null,
          position: { id: 3, shortName: "Midfielder" },
          stats: [],
        },
      ],
    },
  },
  members: [
    { id: 1001, athleteId: 14628, name: "Rubén Yáñez", jerseyNumber: 1 },
    { id: 1002, athleteId: 22222, name: "Diego Matabuena", jerseyNumber: 34 },
    { id: 1003, athleteId: 33333, name: "Diego Sánchez", jerseyNumber: 5 },
    { id: 1004, athleteId: 44444, name: "Jesús Bernal", jerseyNumber: 8 },
  ],
  events: [
    { eventType: { id: 2, name: "Tarjeta amarilla" }, gameTime: 44, playerId: 1002 },
  ],
};

test("parse365ScoresPlayerStatsRecord maps GK and outfield metrics into DomainPlayerMatchStats", () => {
  const record = parse365ScoresPlayerStatsRecord(sampleGame);

  const gk = lookupPlayerStats({ name: "Rubén Yáñez", jersey: 1 }, record);
  assert.ok(gk);
  assert.equal(gk.isGoalkeeper, true);
  assert.equal(gk.rating, 6.5);
  assert.equal(gk.saves, 3);
  assert.equal(gk.goalsConceded, 1);
  assert.equal(gk.xgotFaced, 0.95);
  assert.equal(gk.goalsPrevented, -0.05);
  assert.equal(gk.highClaims, 1);
  assert.equal(gk.punches, 2);

  const mata = lookupPlayerStats({ name: "Diego Matabuena", jersey: 34 }, record);
  assert.ok(mata);
  assert.equal(mata.isGoalkeeper, false);
  assert.equal(mata.rating, 7.8);
  assert.equal(mata.goals, 1);
  assert.equal(mata.assists, 1);
  assert.equal(mata.expectedGoals, 0.42);
  assert.equal(mata.expectedGoalsOnTarget, 0.69);
  assert.equal(mata.accuratePasses, 32);
  assert.equal(mata.totalPasses, 39);
  assert.equal(mata.duelsWon, 5);
  assert.equal(mata.duelsLost, 4);
  assert.equal(mata.defensiveActions, 6);
});

test("extractPlayerMatchLogFrom365ScoresGame maps starter, sub without rating, unused bench, and dorsal collision", () => {
  const mataLog = extractPlayerMatchLogFrom365ScoresGame(
    sampleGame,
    "Mata",
    34,
    "Diego Matabuena"
  );
  assert.ok(mataLog);
  assert.equal(mataLog.playedInMatch, true);
  assert.equal(mataLog.minutesPlayed, 90);
  assert.equal(mataLog.goals, 1);
  assert.equal(mataLog.assists, 1);
  assert.equal(mataLog.yellowCards, 1);
  assert.equal(mataLog.rating, 7.8);
  assert.equal(mataLog.isTopRating, true);
  assert.equal(mataLog.result, "W");
  assert.ok(mataLog.opponentCrestUrl?.includes("/Competitors/300"));

  // Late substitute with ranking=-1 has playedInMatch=true and rating=null
  const sanchezLog = extractPlayerMatchLogFrom365ScoresGame(sampleGame, "Diego Sánchez", 5);
  assert.ok(sanchezLog);
  assert.equal(sanchezLog.playedInMatch, true);
  assert.equal(sanchezLog.onBench, true);
  assert.equal(sanchezLog.minutesPlayed, 8);
  assert.equal(sanchezLog.rating, null);

  // Unused substitute
  const bernalLog = extractPlayerMatchLogFrom365ScoresGame(sampleGame, "Jesús Bernal", 8);
  assert.ok(bernalLog);
  assert.equal(bernalLog.playedInMatch, false);
  assert.equal(bernalLog.onBench, true);
  assert.equal(bernalLog.minutesPlayed, 0);

  // Dorsal #34 collision: Alex Diego must NOT inherit Diego Matabuena's match stats
  const alexDiegoLog = extractPlayerMatchLogFrom365ScoresGame(
    sampleGame,
    "Alex Diego",
    34,
    "Alex Diego García"
  );
  assert.ok(alexDiegoLog);
  assert.equal(alexDiegoLog.playedInMatch, false);
  assert.equal(alexDiegoLog.minutesPlayed, 0);
});

test("formatHeightToCm converts imperial and metric heights to centimeters", () => {
  assert.equal(formatHeightToCm(`6' 3"`), "191 cm");
  assert.equal(formatHeightToCm("5' 10\""), "178 cm");
  assert.equal(formatHeightToCm("1.90 m"), "190 cm");
  assert.equal(formatHeightToCm("185 cm"), "185 cm");
  assert.equal(formatHeightToCm(null), null);
});

test("aggregate365ScoresLigaSeasonProfile restricts summary and statsGroups to Liga while keeping Copa in recentMatches", () => {
  const copaGame: Scores365GameDetail = {
    id: 4899385,
    startTime: "2026-12-03T19:00:00+00:00",
    competitionDisplayName: "Copa del Rey",
    statusGroup: 4,
    homeCompetitor: {
      id: 400,
      name: "CE Sabadell",
      score: 0,
      imageVersion: 1,
      lineups: { formation: "4-4-2", members: [] },
    },
    awayCompetitor: {
      id: SCORES365_SPORTING_ID,
      name: "Sporting de Gijón",
      score: 2,
      imageVersion: 1,
      lineups: {
        formation: "4-4-2",
        members: [
          {
            id: 2001,
            status: 1,
            ranking: null,
            position: { id: 1, shortName: "Goalkeeper" },
            stats: [
              { type: 30, value: "90'" },
              { type: 23, value: "4" },
              { type: 35, value: "0" },
            ],
          },
          {
            id: 1002,
            status: 1,
            ranking: null,
            position: { id: 4, shortName: "Attacker" },
            stats: [
              { type: 30, value: "90'" },
              { type: 27, value: "2" },
              { type: 26, value: "0" },
            ],
          },
        ],
      },
    },
    members: [
      { id: 2001, athleteId: 55555, name: "Egoitz Arana", jerseyNumber: 26 },
      { id: 1002, athleteId: 22222, name: "Diego Matabuena", jerseyNumber: 34 },
    ],
    events: [
      { eventType: { id: 2, name: "Tarjeta amarilla" }, gameTime: 80, playerId: 1002 },
    ],
  };

  // Player who played both Liga (sampleGame) and Copa (copaGame):
  // summary & statsGroups must reflect ONLY Liga (90', 1 goal, 1 yellow card, rating 7.8)
  const mataProfile = aggregate365ScoresLigaSeasonProfile(
    [copaGame, sampleGame],
    "Mata",
    34,
    "Diego Matabuena",
    12345
  );

  assert.equal(mataProfile.fotmobId, 12345);
  assert.deepEqual(mataProfile.summary, {
    matchesPlayed: 1,
    minutesPlayed: 90,
    averageRating: 7.8,
  });

  const rematesGroup = mataProfile.statsGroups.find((g) => g.title === "Remates");
  assert.ok(rematesGroup);
  assert.equal(rematesGroup.items.find((i) => i.title === "Goles")?.statValue, "1");
  assert.equal(
    rematesGroup.items.find((i) => i.title === "Goles esperados (xG)")?.statValue,
    "0.42"
  );

  const disciplinaGroup = mataProfile.statsGroups.find((g) => g.title === "Disciplina");
  assert.ok(disciplinaGroup);
  assert.equal(
    disciplinaGroup.items.find((i) => i.title === "Tarjetas amarillas")?.statValue,
    "1"
  );

  assert.equal(mataProfile.recentMatches.length, 2);
  assert.equal(mataProfile.recentMatches[0].competition, "LaLiga Hypermotion");
  assert.equal(mataProfile.recentMatches[1].competition, "Copa del Rey");
  assert.equal(mataProfile.recentMatches[1].goals, 2);

  // Copa-only player must still show 0 Liga matches/minutes and empty statsGroups (no Copa fallback)
  const aranaProfile = aggregate365ScoresLigaSeasonProfile(
    [sampleGame, copaGame],
    "Egoitz Arana",
    26,
    "Egoitz Arana"
  );
  assert.deepEqual(aranaProfile.summary, {
    matchesPlayed: 0,
    minutesPlayed: 0,
    averageRating: null,
  });
  assert.equal(aranaProfile.statsGroups.length, 0);
  const aranaCopaLog = aranaProfile.recentMatches.find((m) => m.competition === "Copa del Rey");
  assert.ok(aranaCopaLog);
  assert.equal(aranaCopaLog.playedInMatch, true);
  assert.equal(aranaCopaLog.minutesPlayed, 90);
});
