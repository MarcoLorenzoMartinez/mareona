import test from "node:test";
import assert from "node:assert/strict";
import {
  build365ScoresCrestUrl,
  hydrateMatchSummaryCrests,
  resolveTeamCrestUrl,
} from "../../src/lib/sports-api/team-crests.ts";
import { mapEspnCopaEventToDomain } from "../../src/lib/sports-api/copa.ts";
import type { EspnEvent } from "../../src/lib/sports-api/espn.ts";
import type { DomainMatchSummary } from "../../src/lib/sports-api/types.ts";

test("resolveTeamCrestUrl preserves valid upstream ESPN URLs", () => {
  const url = "https://a.espncdn.com/i/teamlogos/soccer/500/11487.png";
  assert.equal(resolveTeamCrestUrl(url, "CD Sabadell", false), url);
});

test("resolveTeamCrestUrl resolves Guijuelo and historical clubs when ESPN omits logos", () => {
  const guijueloCrest = resolveTeamCrestUrl(null, "Guijuelo", false);
  assert.ok(guijueloCrest && guijueloCrest.startsWith("https://"));
  assert.equal(
    resolveTeamCrestUrl("", "CD Guijuelo", false),
    guijueloCrest
  );

  // Also resolves canonical clubs like Sabadell or Cultural Leonesa and Sporting itself
  assert.ok(resolveTeamCrestUrl(null, "CD Sabadell", false)?.includes("11487.png"));
  assert.ok(resolveTeamCrestUrl(null, "Real Sporting", true)?.includes("3788.png"));
});

test("mapEspnCopaEventToDomain populates Guijuelo crest even when ESPN omits logos", () => {
  const guijueloEvent: EspnEvent = {
    id: "401928492",
    date: "2026-10-29T19:00Z",
    name: "Sporting Gijón at Guijuelo",
    seasonType: { name: "First Round" },
    competitions: [
      {
        id: "401928492",
        status: { type: { state: "post", description: "Full Time" } },
        competitors: [
          {
            id: "6858",
            homeAway: "home",
            score: "1",
            team: { id: "6858", displayName: "Guijuelo" },
          },
          {
            id: "3788",
            homeAway: "away",
            score: "3",
            team: { id: "3788", displayName: "Sporting Gijón" },
          },
        ],
      },
    ],
  };

  const mapped = mapEspnCopaEventToDomain(guijueloEvent);
  assert.ok(mapped);
  assert.ok(mapped.homeTeam.crestUrl, "Expected Guijuelo fallback crest URL");
  assert.ok(mapped.awayTeam.crestUrl?.includes("3788.png"));
});

test("hydrateMatchSummaryCrests backfills missing crests on already-cached summaries", () => {
  const cachedMatch: DomainMatchSummary = {
    externalId: "401928492",
    competition: "Copa del Rey",
    roundName: "1ª Ronda",
    season: "2026/27",
    matchday: null,
    kickoffAt: "2026-10-29T19:00Z",
    status: "finished",
    venue: "Estadio Municipal Luis Ramos",
    isTimeConfirmed: true,
    homeTeam: { externalId: "6858", name: "Guijuelo", crestUrl: null, isSporting: false },
    awayTeam: { externalId: "3788", name: "Real Sporting", crestUrl: null, isSporting: true },
    homeScore: 1,
    awayScore: 3,
  };

  const hydrated = hydrateMatchSummaryCrests(cachedMatch);
  assert.ok(hydrated.homeTeam.crestUrl);
  assert.ok(hydrated.awayTeam.crestUrl?.includes("3788.png"));
});

test("build365ScoresCrestUrl builds valid HTTPS PNG URL", () => {
  assert.equal(
    build365ScoresCrestUrl(9251, 1),
    "https://imagecache.365scores.com/image/upload/f_png,w_120,h_120,c_limit,q_auto:eco,dpr_2/v1/Competitors/9251"
  );
});
