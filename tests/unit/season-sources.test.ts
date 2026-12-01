import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { composeSeasonMatches } from "../../src/lib/sports-api/season-sources.ts";
import { fetchEspnSportingSeasonMatches } from "../../src/lib/sports-api/espn.ts";
import { fetchSportingCopaMatches, COPA_COMPETITION_NAME } from "../../src/lib/sports-api/copa.ts";
import { getCachedSnapshot } from "../../src/lib/sports-api/cache.ts";
import type { DomainMatchSummary } from "../../src/lib/sports-api/types.ts";

function match(id: string, kickoffAt: string, competition = "LaLiga Hypermotion"): DomainMatchSummary {
  return {
    externalId: id,
    competition,
    season: "2026/27",
    matchday: null,
    kickoffAt,
    status: "finished",
    isTimeConfirmed: true,
    homeTeam: { externalId: "3788", name: "Real Sporting", crestUrl: null, isSporting: true },
    awayTeam: { externalId: "1", name: "Rival", crestUrl: null, isSporting: false },
    venue: null,
    homeScore: 1,
    awayScore: 0,
  };
}

const league = [match("l1", "2026-09-01T18:00:00Z"), match("l2", "2026-09-08T18:00:00Z")];
const copa = [match("c1", "2026-09-05T18:00:00Z", COPA_COMPETITION_NAME)];
const ok = <T>(value: T): PromiseSettledResult<T> => ({ status: "fulfilled", value });
const fail = (): PromiseSettledResult<never> => ({ status: "rejected", reason: new Error("down") });

describe("composeSeasonMatches", () => {
  it("merges league and cup chronologically and reports a complete season", () => {
    const result = composeSeasonMatches({ league: ok(league), copa: ok(copa), stale: null });
    assert.ok(result);
    assert.equal(result.isComplete, true);
    assert.deepEqual(result.matches.map((m) => m.externalId), ["l1", "c1", "l2"]);
  });

  it("reuses the last known cup matches when the cup provider fails", () => {
    const result = composeSeasonMatches({ league: ok(league), copa: fail(), stale: [...league, ...copa] });
    assert.ok(result);
    assert.equal(result.isComplete, false);
    assert.deepEqual(result.matches.map((m) => m.externalId), ["l1", "c1", "l2"]);
  });

  it("never reports an empty cup as success when the cup provider failed without a snapshot", () => {
    const result = composeSeasonMatches({ league: ok(league), copa: fail(), stale: null });
    assert.ok(result);
    assert.equal(result.isComplete, false);
    assert.deepEqual(result.matches.map((m) => m.externalId), ["l1", "l2"]);
  });

  it("reuses the last known league matches when the league provider fails", () => {
    const result = composeSeasonMatches({ league: fail(), copa: ok(copa), stale: [...league, ...copa] });
    assert.ok(result);
    assert.equal(result.isComplete, false);
    assert.deepEqual(result.matches.map((m) => m.externalId), ["l1", "c1", "l2"]);
  });

  it("returns null when the league provider fails and there is nothing to reuse", () => {
    assert.equal(composeSeasonMatches({ league: fail(), copa: ok(copa), stale: null }), null);
  });
});

describe("provider failures are surfaced instead of masked", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("ESPN season fetch throws when one of its two requests fails", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) throw new Error("network");
      return new Response(JSON.stringify({ events: [] }), { status: 200 });
    }) as typeof fetch;
    await assert.rejects(() => fetchEspnSportingSeasonMatches(), /ESPN/);
  });

  it("ESPN season fetch accepts an empty upcoming list as a legitimate response", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ events: [] }), { status: 200 })) as typeof fetch;
    assert.deepEqual(await fetchEspnSportingSeasonMatches(), []);
  });

  it("FotMob cup fetch throws on non-2xx instead of returning an empty list", async () => {
    globalThis.fetch = (async () => new Response("", { status: 503 })) as typeof fetch;
    await assert.rejects(() => fetchSportingCopaMatches(), /FotMob/);
  });

  it("FotMob cup fetch returns an empty list when the provider has no cup fixtures", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ fixtures: { allFixtures: { fixtures: [] } } }), {
        status: 200,
      })) as typeof fetch;
    assert.deepEqual(await fetchSportingCopaMatches(), []);
  });
});

describe("getCachedSnapshot", () => {
  function fakeSupabase(row: { payload: unknown; expires_at: string } | null) {
    return {
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => ({ data: row, error: row ? null : { message: "none" } }),
          }),
        }),
      }),
    } as unknown as Parameters<typeof getCachedSnapshot>[0];
  }

  it("flags expired rows as stale instead of discarding them", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const snapshot = await getCachedSnapshot<string[]>(fakeSupabase({ payload: ["a"], expires_at: past }), "k");
    assert.deepEqual(snapshot, { payload: ["a"], isFresh: false });
  });

  it("flags unexpired rows as fresh and returns null for missing rows", async () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    const fresh = await getCachedSnapshot<string[]>(fakeSupabase({ payload: ["a"], expires_at: future }), "k");
    assert.deepEqual(fresh, { payload: ["a"], isFresh: true });
    assert.equal(await getCachedSnapshot(fakeSupabase(null), "k"), null);
  });
});
