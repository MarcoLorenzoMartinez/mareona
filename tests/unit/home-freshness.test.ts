import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const homeSource = readFileSync(new URL("../../src/app/(main)/page.tsx", import.meta.url), "utf8");
const loadingSource = readFileSync(new URL("../../src/app/(main)/loading.tsx", import.meta.url), "utf8");
const partidosSource = readFileSync(new URL("../../src/app/(main)/temporada/partidos/page.tsx", import.meta.url), "utf8");
const partidosLoadingSource = readFileSync(new URL("../../src/app/(main)/temporada/partidos/loading.tsx", import.meta.url), "utf8");
const matchDetailSource = readFileSync(new URL("../../src/app/(main)/temporada/partidos/[id]/page.tsx", import.meta.url), "utf8");
const matchDetailActionsSource = readFileSync(new URL("../../src/app/(main)/temporada/partidos/[id]/actions.ts", import.meta.url), "utf8");

describe("Home page freshness", () => {
  it("is not frozen by the Next.js cache, so the hero never shows a stale match", () => {
    assert.doesNotMatch(homeSource, /["']use cache["']/);
    assert.doesNotMatch(homeSource, /cacheLife\(/);
  });

  it("excludes match-dependent content from the static shell via connection()", () => {
    assert.match(homeSource, /import \{ connection \} from "next\/server"/);
    const connectionIndex = homeSource.indexOf("await connection()");
    assert.ok(connectionIndex > -1, "HomePage must await connection()");
    for (const dataCall of ["fetchSpotlightFixture(", "fetchNextFixture(", "fetchStandings(", "getMadridMonthDay("]) {
      const callIndex = homeSource.indexOf(`${dataCall}`, homeSource.indexOf("export default async function"));
      assert.ok(callIndex > connectionIndex, `${dataCall} must run after await connection()`);
    }
  });

  it("reads the shared L2 sports cache through the cookie-free client", () => {
    assert.match(homeSource, /createPublicClient\(\)/);
    assert.match(homeSource, /fetchSpotlightFixture\(supabase\)/);
    assert.match(homeSource, /fetchNextFixture\(supabase\)/);
  });

  it("ships a skeleton fallback while the dynamic home resolves", () => {
    assert.match(loadingSource, /aria-busy="true"/);
  });
});

describe("Season matches page freshness", () => {
  it("is not frozen by the Next.js cache, so match statuses reflect live/finished results", () => {
    assert.doesNotMatch(partidosSource, /["']use cache["']/);
    assert.doesNotMatch(partidosSource, /cacheLife\(/);
  });

  it("excludes match list fetching from the static shell via connection() and uses the shared L2 cache", () => {
    assert.match(partidosSource, /import \{ connection \} from "next\/server"/);
    const connectionIndex = partidosSource.indexOf("await connection()");
    const fetchIndex = partidosSource.indexOf("fetchSportingSeasonMatches(supabase)");
    assert.ok(connectionIndex > -1, "PartidosPage must await connection()");
    assert.ok(fetchIndex > connectionIndex, "fetchSportingSeasonMatches(supabase) must run after await connection()");
    assert.match(partidosSource, /createPublicClient\(\)/);
  });

  it("ships a skeleton fallback while the dynamic matches list resolves", () => {
    assert.match(partidosLoadingSource, /aria-busy="true"/);
  });
});

describe("Match detail freshness and L2 cache wiring", () => {
  it("reads the shared L2 sports cache via createPublicClient() in page and live action", () => {
    assert.match(matchDetailSource, /createPublicClient\(\)/);
    assert.match(matchDetailSource, /fetchMatchDetail\(id,\s*supabase\)/);
    assert.match(matchDetailSource, /fetchNextFixture\(supabase\)/);
    assert.match(matchDetailActionsSource, /createPublicClient\(\)/);
    assert.match(matchDetailActionsSource, /fetchMatchDetail\(matchId,\s*supabase\)/);
  });
});
