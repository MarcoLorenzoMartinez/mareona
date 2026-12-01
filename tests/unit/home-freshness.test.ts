import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const homeSource = readFileSync(new URL("../../src/app/(main)/page.tsx", import.meta.url), "utf8");
const loadingSource = readFileSync(new URL("../../src/app/(main)/loading.tsx", import.meta.url), "utf8");
const partidosSource = readFileSync(new URL("../../src/app/(main)/temporada/partidos/page.tsx", import.meta.url), "utf8");
const partidosLoadingSource = readFileSync(new URL("../../src/app/(main)/temporada/partidos/loading.tsx", import.meta.url), "utf8");

describe("Home page freshness", () => {
  it("is not frozen by the Next.js cache, so the hero never shows a stale match", () => {
    assert.doesNotMatch(homeSource, /["']use cache["']/);
    assert.doesNotMatch(homeSource, /cacheLife\(/);
  });

  it("excludes match-dependent content from the static shell via io()", () => {
    assert.match(homeSource, /import \{ io \} from "next\/cache"/);
    const ioIndex = homeSource.indexOf("await io()");
    assert.ok(ioIndex > -1, "HomePage must await io()");
    for (const dataCall of ["fetchSpotlightFixture(", "fetchNextFixture(", "fetchStandings(", "getMadridMonthDay("]) {
      const callIndex = homeSource.indexOf(`${dataCall}`, homeSource.indexOf("export default async function"));
      assert.ok(callIndex > ioIndex, `${dataCall} must run after await io()`);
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

  it("excludes match list fetching from the static shell via io() and uses the shared L2 cache", () => {
    assert.match(partidosSource, /import \{ io \} from "next\/cache"/);
    const ioIndex = partidosSource.indexOf("await io()");
    const fetchIndex = partidosSource.indexOf("fetchSportingSeasonMatches(supabase)");
    assert.ok(ioIndex > -1, "PartidosPage must await io()");
    assert.ok(fetchIndex > ioIndex, "fetchSportingSeasonMatches(supabase) must run after await io()");
    assert.match(partidosSource, /createPublicClient\(\)/);
  });

  it("ships a skeleton fallback while the dynamic matches list resolves", () => {
    assert.match(partidosLoadingSource, /aria-busy="true"/);
  });
});
