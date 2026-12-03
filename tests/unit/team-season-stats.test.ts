import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildTeamSeasonStatsFromOpenFeeds,
  transformFotMobTeamStats,
  type StatMetricEntry,
} from "../../src/lib/sports-api/team-season-stats.ts";
import type { DomainMatchSummary, DomainStandingRow } from "../../src/lib/sports-api/types.ts";

describe("transformFotMobTeamStats", () => {
  it("transforms raw FotMob payload into clean TeamSeasonStats with ranks", () => {
    const raw = {
      stats: {
        teams: [
          {
            header: "Goals per match",
            participant: {
              value: 1.4,
              rank: 5,
              stat: { name: "goals_team_match", value: 1.4 },
            },
          },
          {
            header: "Expected goals",
            participant: {
              value: 18.2,
              rank: 3,
              stat: { name: "expected_goals_team", value: 18.2 },
            },
          },
          {
            header: "Average possession",
            participant: {
              value: 52.8,
              rank: 6,
              stat: { name: "possession_percentage_team", value: 52.8 },
            },
          },
          {
            header: "Attendance",
            participant: {
              value: 22100,
              rank: 2,
              stat: { name: "home_attendance_team", value: 22100 },
            },
          },
        ],
      },
      table: [
        {
          data: {
            table: {
              all: [{ id: 9869, played: 14, pts: 22 }],
              home: [{ id: 9869, played: 7, wins: 4, draws: 2, losses: 1, scoresStr: "9-4", pts: 14, idx: 4 }],
              away: [{ id: 9869, played: 7, wins: 2, draws: 2, losses: 3, scoresStr: "6-8", pts: 8, idx: 8 }],
            },
          },
        },
      ],
    };

    const stats = transformFotMobTeamStats(raw);
    assert.ok(stats);
    assert.equal(stats.goalsPerMatch, 1.4);
    assert.equal(stats.goalsPerMatchRank, 5);
    assert.equal(stats.expectedGoals, 18.2);
    assert.equal(stats.averagePossession, 52.8);
    assert.equal(stats.homeAttendance, 22100);
    assert.equal(stats.attendanceRank, 2);
    assert.equal(stats.matchesPlayed, 14);

    assert.equal(stats.homeSplit.wins, 4);
    assert.equal(stats.homeSplit.goalsFor, 9);
    assert.equal(stats.homeSplit.goalsAgainst, 4);
    assert.equal(stats.awaySplit.wins, 2);
  });

  it("falls back to computed home attendance when API omits home_attendance_team", () => {
    const raw = {
      stats: {
        teams: [
          {
            header: "Goals per match",
            participant: {
              value: 1.1,
              rank: 18,
              stat: { name: "goals_team_match", value: 1.1 },
            },
          },
        ],
      },
    };

    const stats = transformFotMobTeamStats(raw, [], undefined, 21184);
    assert.ok(stats);
    assert.equal(stats.homeAttendance, 21184);
    assert.equal(stats.attendanceRank, null);
  });

  it("returns null when teams stats are empty", () => {
    const stats = transformFotMobTeamStats({ stats: { teams: [] } });
    assert.equal(stats, null);
  });
});

describe("buildTeamSeasonStatsFromOpenFeeds", () => {
  it("merges open FotMob data metrics with ESPN standings splits, patterns, and attendance", () => {
    const statMap = new Map<string, StatMetricEntry>([
      ["rating_team", { val: 6.78, rank: 12 }],
      ["expected_goals_team", { val: 20, rank: 18 }],
      ["possession_percentage_team", { val: 50.3, rank: 10 }],
      ["clean_sheet_team", { val: 5, rank: 8 }],
      ["total_yel_card_team", { val: 47, rank: 6 }],
    ]);

    const standings: DomainStandingRow[] = [
      {
        position: 1,
        teamExternalId: "1",
        teamName: "Líder",
        crestUrl: null,
        played: 16,
        won: 10,
        drawn: 4,
        lost: 2,
        goalsFor: 28,
        goalsAgainst: 12,
        points: 34,
        isSporting: false,
        home: { played: 8, won: 6, drawn: 2, lost: 0, goalsFor: 16, goalsAgainst: 4, points: 20 },
        away: { played: 8, won: 4, drawn: 2, lost: 2, goalsFor: 12, goalsAgainst: 8, points: 14 },
      },
      {
        position: 10,
        teamExternalId: "3788",
        teamName: "Real Sporting",
        crestUrl: null,
        played: 16,
        won: 6,
        drawn: 5,
        lost: 5,
        goalsFor: 16,
        goalsAgainst: 15,
        points: 23,
        isSporting: true,
        home: { played: 8, won: 4, drawn: 3, lost: 1, goalsFor: 10, goalsAgainst: 5, points: 15 },
        away: { played: 8, won: 2, drawn: 2, lost: 4, goalsFor: 6, goalsAgainst: 10, points: 8 },
      },
    ];

    const matches: DomainMatchSummary[] = [
      {
        externalId: "1",
        competition: "LaLiga Hypermotion",
        season: "2026/27",
        matchday: 1,
        kickoffAt: "2026-08-17T17:00Z",
        status: "finished",
        venue: "El Molinón",
        homeTeam: { externalId: "3788", name: "Real Sporting", crestUrl: null, isSporting: true },
        awayTeam: { externalId: "1", name: "Rival A", crestUrl: null, isSporting: false },
        homeScore: 2,
        awayScore: 0,
      },
      {
        externalId: "2",
        competition: "LaLiga Hypermotion",
        season: "2026/27",
        matchday: 2,
        kickoffAt: "2026-08-24T17:00Z",
        status: "finished",
        venue: "Estadio B",
        homeTeam: { externalId: "2", name: "Rival B", crestUrl: null, isSporting: false },
        awayTeam: { externalId: "3788", name: "Real Sporting", crestUrl: null, isSporting: true },
        homeScore: 2,
        awayScore: 1,
      },
      {
        externalId: "3",
        competition: "Copa del Rey",
        season: "2026/27",
        matchday: null,
        kickoffAt: "2026-10-29T19:00Z",
        status: "finished",
        venue: "Guijuelo",
        homeTeam: { externalId: "3", name: "Guijuelo", crestUrl: null, isSporting: false },
        awayTeam: { externalId: "3788", name: "Real Sporting", crestUrl: null, isSporting: true },
        homeScore: 1,
        awayScore: 3,
      },
    ];

    const stats = buildTeamSeasonStatsFromOpenFeeds(statMap, standings, matches, 21400);
    assert.ok(stats);
    assert.equal(stats.actualPoints, 23);
    assert.equal(stats.actualStandingsRank, 10);
    assert.equal(stats.matchesPlayed, 16);
    assert.equal(stats.expectedGoals, 20);
    assert.equal(stats.expectedGoalsRank, 18);
    assert.equal(stats.averagePossession, 50.3);
    assert.equal(stats.cleanSheets, 5);
    assert.equal(stats.yellowCards, 47);
    assert.equal(stats.homeAttendance, 21400);
    assert.equal(stats.homeSplit.rank, 2);
    assert.equal(stats.awaySplit.rank, 2);
    assert.equal(stats.patterns.cleanSheetsCount, 1);
    assert.equal(stats.patterns.bothTeamsScoredCount, 1);
    assert.equal(stats.patterns.tightMatchesCount, 1);
    assert.equal(stats.patterns.highScoringMatchesCount, 1);
  });

  it("returns null when both FotMob stats and ESPN standings are empty", () => {
    assert.equal(buildTeamSeasonStatsFromOpenFeeds(new Map(), [], []), null);
  });
});
