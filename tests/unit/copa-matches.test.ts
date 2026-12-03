import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  mapEspnCopaEventToDomain,
  formatCopaRound,
} from "../../src/lib/sports-api/copa.ts";
import type { EspnEvent } from "../../src/lib/sports-api/espn.ts";

describe("Copa del Rey Match Mapping", () => {
  it("formats canonical Spanish Copa del Rey round names accurately", () => {
    assert.equal(formatCopaRound("1"), "1ª Ronda");
    assert.equal(formatCopaRound("1st Round"), "1ª Ronda");
    assert.equal(formatCopaRound("First Round"), "1ª Ronda");
    assert.equal(formatCopaRound("2"), "2ª Ronda");
    assert.equal(formatCopaRound("Second Round"), "2ª Ronda");
    assert.equal(formatCopaRound("1/16"), "1/16 de final");
    assert.equal(formatCopaRound("Round of 32"), "1/16 de final");
    assert.equal(formatCopaRound("Round of 16"), "Octavos de final");
    assert.equal(formatCopaRound("Quarter-finals"), "Cuartos de final");
    assert.equal(formatCopaRound("Quarterfinals"), "Cuartos de final");
    assert.equal(formatCopaRound("Semi-finals"), "Semifinales");
    assert.equal(formatCopaRound("Semifinals"), "Semifinales");
    assert.equal(formatCopaRound("Final"), "Final");
    assert.equal(formatCopaRound(null), null);
    assert.equal(formatCopaRound(undefined), null);
  });

  it("maps scheduled away Copa match to canonical DomainMatchSummary with roundName", () => {
    const rawEvent: EspnEvent = {
      id: "401936402",
      date: "2026-12-02T19:00Z",
      name: "Sporting Gijón at CD Sabadell",
      timeValid: true,
      seasonType: { name: "Second Round", abbreviation: "Second Round" },
      competitions: [
        {
          id: "401936402",
          status: { type: { state: "pre", description: "Scheduled" } },
          venue: { fullName: "Estadi Municipal de la Nova Creu Alta" },
          competitors: [
            {
              id: "11487",
              homeAway: "home",
              team: {
                id: "11487",
                displayName: "CD Sabadell",
                logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/11487.png" }],
              },
            },
            {
              id: "3788",
              homeAway: "away",
              team: {
                id: "3788",
                displayName: "Sporting Gijón",
                logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/3788.png" }],
              },
            },
          ],
        },
      ],
    };

    const domain = mapEspnCopaEventToDomain(rawEvent);
    assert.ok(domain);

    assert.equal(domain.externalId, "401936402");
    assert.equal(domain.competition, "Copa del Rey");
    assert.equal(domain.roundName, "2ª Ronda");
    assert.equal(domain.matchday, null);
    assert.equal(domain.status, "scheduled");
    assert.equal(domain.homeScore, null);
    assert.equal(domain.awayScore, null);
    assert.equal(domain.isTimeConfirmed, true);
    assert.equal(domain.venue, "Estadi Municipal de la Nova Creu Alta");

    // Away team Sporting is normalized
    assert.equal(domain.awayTeam.name, "Real Sporting");
    assert.equal(domain.awayTeam.isSporting, true);
    assert.equal(domain.homeTeam.name, "CD Sabadell");
    assert.equal(domain.homeTeam.isSporting, false);
  });

  it("maps live and finished Copa matches with scores properly", () => {
    const liveEvent: EspnEvent = {
      id: "401936402",
      date: "2026-12-02T19:00Z",
      name: "Sporting Gijón at CD Sabadell",
      seasonType: { name: "Second Round" },
      competitions: [
        {
          id: "401936402",
          status: { type: { state: "in", description: "In Progress" } },
          competitors: [
            {
              id: "11487",
              homeAway: "home",
              score: { value: 0 },
              team: { id: "11487", displayName: "CD Sabadell" },
            },
            {
              id: "3788",
              homeAway: "away",
              score: { value: 3 },
              team: { id: "3788", displayName: "Sporting Gijón" },
            },
          ],
        },
      ],
    };

    const liveDomain = mapEspnCopaEventToDomain(liveEvent);
    assert.ok(liveDomain);
    assert.equal(liveDomain.status, "live");
    assert.equal(liveDomain.homeScore, 0);
    assert.equal(liveDomain.awayScore, 3);
    assert.equal(liveDomain.awayTeam.isSporting, true);

    const finishedEvent: EspnEvent = {
      ...liveEvent,
      competitions: [
        {
          ...liveEvent.competitions[0],
          status: { type: { state: "post", description: "Full Time" } },
        },
      ],
    };

    const finishedDomain = mapEspnCopaEventToDomain(finishedEvent);
    assert.ok(finishedDomain);
    assert.equal(finishedDomain.status, "finished");
    assert.equal(finishedDomain.homeScore, 0);
    assert.equal(finishedDomain.awayScore, 3);
  });
});
