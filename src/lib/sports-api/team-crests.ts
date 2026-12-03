import { z } from "zod";
import { getCanonicalCrestEntries, getHistoricalCrestUrl } from "../historical/crests.ts";
import rivalsGeoData from "../../data/historical/rivals-geo.json" with { type: "json" };
import type { DomainMatchDetail, DomainMatchSummary } from "./types.ts";

const SPORTING_CANONICAL_CREST_URL = "https://a.espncdn.com/i/teamlogos/soccer/500/3788.png";
const SCORES365_BASE_URL = "https://webws.365scores.com";
const SCORES365_SPORTING_ID = 153;
const SCORES365_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
};

/**
 * High-resolution crest overrides for modern lower-division / Copa del Rey rivals
 * whose logos are omitted by ESPN's API.
 */
const MODERN_CLUB_CREST_OVERRIDES: Readonly<Record<string, string>> = {
  guijuelo:
    "https://imagecache.365scores.com/image/upload/f_png,w_120,h_120,c_limit,q_auto:eco,dpr_2/v1/Competitors/9251",
  "cd guijuelo":
    "https://imagecache.365scores.com/image/upload/f_png,w_120,h_120,c_limit,q_auto:eco,dpr_2/v1/Competitors/9251",
};

function normalizeCrestLookupKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripSpanishClubPrefixes(normalized: string): string {
  return normalized
    .replace(/^(real|cd|ud|sd|ad|cf|fc|rc|rcd|ce|ue|ca|cp|club)\s+/g, "")
    .replace(/\s+(cf|fc|ud|sad|b)$/g, "")
    .trim();
}

function toSlug(name: string): string {
  return normalizeCrestLookupKey(name).replace(/\s+/g, "-");
}

const canonicalStrippedCrestMap = new Map<string, string>();
for (const [slug, url] of getCanonicalCrestEntries()) {
  const asWords = slug.replace(/-/g, " ");
  const stripped = stripSpanishClubPrefixes(asWords);
  if (stripped && !canonicalStrippedCrestMap.has(stripped)) {
    canonicalStrippedCrestMap.set(stripped, url);
  }
}

const rivalsGeoCrestMap = new Map<string, string>();
for (const entry of rivalsGeoData as ReadonlyArray<{
  readonly name?: string;
  readonly crestUrl?: string;
}>) {
  if (entry.name && entry.crestUrl) {
    const key = normalizeCrestLookupKey(entry.name);
    rivalsGeoCrestMap.set(key, entry.crestUrl);
    const stripped = stripSpanishClubPrefixes(key);
    if (stripped && !rivalsGeoCrestMap.has(stripped)) {
      rivalsGeoCrestMap.set(stripped, entry.crestUrl);
    }
  }
}

const dynamicCrestMemoryCache = new Map<string, string | null>();

/**
 * Resolves the best available crest URL for a club synchronously without network calls.
 * Preserves any valid upstream URL and falls back across canonical club mappings
 * and the historical Spanish rivals directory when ESPN omits logos.
 *
 * @param rawCrestUrl Upstream logo URL provided by the sports API (may be null or empty).
 * @param teamName Team display name.
 * @param isSporting Whether the team is Real Sporting.
 * @returns Resolved crest URL or null if unmapped synchronously.
 */
export function resolveTeamCrestUrl(
  rawCrestUrl: string | null | undefined,
  teamName: string,
  isSporting: boolean = false
): string | null {
  const trimmed = rawCrestUrl?.trim();
  if (trimmed) {
    return trimmed;
  }

  if (isSporting) {
    return SPORTING_CANONICAL_CREST_URL;
  }

  const normalized = normalizeCrestLookupKey(teamName);
  const stripped = stripSpanishClubPrefixes(normalized);

  const override = MODERN_CLUB_CREST_OVERRIDES[normalized] ?? MODERN_CLUB_CREST_OVERRIDES[stripped];
  if (override) {
    return override;
  }

  const fromCanonical =
    getHistoricalCrestUrl(toSlug(teamName)) ??
    (stripped ? getHistoricalCrestUrl(toSlug(stripped)) : null) ??
    canonicalStrippedCrestMap.get(stripped);
  if (fromCanonical) {
    return fromCanonical;
  }

  const fromRivalsGeo = rivalsGeoCrestMap.get(normalized) ?? rivalsGeoCrestMap.get(stripped);
  if (fromRivalsGeo) {
    return fromRivalsGeo;
  }

  const fromDynamicCache =
    dynamicCrestMemoryCache.get(normalized) ?? dynamicCrestMemoryCache.get(stripped);
  if (fromDynamicCache) {
    return fromDynamicCache;
  }

  return null;
}

/**
 * Hydrates missing team crest URLs on a DomainMatchSummary synchronously.
 *
 * @param match Match summary to hydrate.
 * @returns Match summary with resolved crests where available.
 */
export function hydrateMatchSummaryCrests(match: DomainMatchSummary): DomainMatchSummary {
  const homeCrest = resolveTeamCrestUrl(
    match.homeTeam.crestUrl,
    match.homeTeam.name,
    match.homeTeam.isSporting
  );
  const awayCrest = resolveTeamCrestUrl(
    match.awayTeam.crestUrl,
    match.awayTeam.name,
    match.awayTeam.isSporting
  );

  if (homeCrest === match.homeTeam.crestUrl && awayCrest === match.awayTeam.crestUrl) {
    return match;
  }

  return {
    ...match,
    homeTeam: { ...match.homeTeam, crestUrl: homeCrest },
    awayTeam: { ...match.awayTeam, crestUrl: awayCrest },
  };
}

/**
 * Hydrates missing team crest URLs across a list of DomainMatchSummary items synchronously.
 */
export function hydrateMatchSummariesCrests(
  matches: readonly DomainMatchSummary[]
): readonly DomainMatchSummary[] {
  return matches.map(hydrateMatchSummaryCrests);
}

/**
 * Hydrates missing team crest URLs on a DomainMatchDetail synchronously.
 */
export function hydrateMatchDetailCrests(detail: DomainMatchDetail): DomainMatchDetail {
  const homeCrest = resolveTeamCrestUrl(
    detail.homeTeam.crestUrl,
    detail.homeTeam.name,
    detail.homeTeam.isSporting
  );
  const awayCrest = resolveTeamCrestUrl(
    detail.awayTeam.crestUrl,
    detail.awayTeam.name,
    detail.awayTeam.isSporting
  );

  if (homeCrest === detail.homeTeam.crestUrl && awayCrest === detail.awayTeam.crestUrl) {
    return detail;
  }

  return {
    ...detail,
    homeTeam: { ...detail.homeTeam, crestUrl: homeCrest },
    awayTeam: { ...detail.awayTeam, crestUrl: awayCrest },
  };
}

const scores365CompetitorCrestSchema = z.object({
  id: z.number(),
  name: z.string().optional(),
  imageVersion: z.number().optional(),
  countryId: z.number().optional(),
});

const scores365GamesCrestFeedSchema = z.object({
  games: z
    .array(
      z.object({
        homeCompetitor: scores365CompetitorCrestSchema,
        awayCompetitor: scores365CompetitorCrestSchema,
      })
    )
    .optional(),
});

const scores365SearchSchema = z.object({
  competitors: z.array(scores365CompetitorCrestSchema).optional(),
});

/**
 * Builds the public 365Scores PNG crest URL for a competitor ID.
 */
export function build365ScoresCrestUrl(competitorId: number, imageVersion: number = 1): string {
  return `https://imagecache.365scores.com/image/upload/f_png,w_120,h_120,c_limit,q_auto:eco,dpr_2/v${imageVersion}/Competitors/${competitorId}`;
}

function teamNamesMatch(a: string, b: string): boolean {
  const normA = stripSpanishClubPrefixes(normalizeCrestLookupKey(a));
  const normB = stripSpanishClubPrefixes(normalizeCrestLookupKey(b));
  if (!normA || !normB) return false;
  return normA === normB || normA.includes(normB) || normB.includes(normA);
}

/**
 * Queries 365Scores dynamically for clubs whose crests are missing after synchronous fallbacks.
 * Returns immediately with zero network requests when every team already has a crest.
 *
 * @param teamNames Team names missing a crest URL.
 * @returns Map of normalized team name -> resolved 365Scores PNG crest URL.
 */
async function fetch365ScoresCrestsForMissingTeams(
  teamNames: readonly string[]
): Promise<ReadonlyMap<string, string>> {
  const resolved = new Map<string, string>();
  const pending = teamNames.filter((name) => {
    const key = normalizeCrestLookupKey(name);
    if (!key) return false;
    if (dynamicCrestMemoryCache.has(key)) {
      const cached = dynamicCrestMemoryCache.get(key);
      if (cached) resolved.set(key, cached);
      return false;
    }
    return true;
  });

  if (pending.length === 0) {
    return resolved;
  }

  const competitors: Array<z.infer<typeof scores365CompetitorCrestSchema>> = [];
  const feedUrls = [
    `${SCORES365_BASE_URL}/web/games/results/?appTypeId=5&langId=14&competitors=${SCORES365_SPORTING_ID}`,
    `${SCORES365_BASE_URL}/web/games/current/?appTypeId=5&langId=14&competitors=${SCORES365_SPORTING_ID}`,
    `${SCORES365_BASE_URL}/web/games/fixtures/?appTypeId=5&langId=14&competitors=${SCORES365_SPORTING_ID}`,
  ];

  const feedResults = await Promise.allSettled(
    feedUrls.map(async (url) => {
      const res = await fetch(url, {
        headers: SCORES365_HEADERS,
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return [];
      const parsed = scores365GamesCrestFeedSchema.safeParse(await res.json());
      return parsed.success ? parsed.data.games ?? [] : [];
    })
  );

  for (const r of feedResults) {
    if (r.status !== "fulfilled") continue;
    for (const g of r.value) {
      competitors.push(g.homeCompetitor, g.awayCompetitor);
    }
  }

  for (const teamName of pending) {
    const key = normalizeCrestLookupKey(teamName);
    const fromSchedule = competitors.find((c) => c.name && teamNamesMatch(c.name, teamName));
    if (fromSchedule) {
      const url = build365ScoresCrestUrl(fromSchedule.id, fromSchedule.imageVersion ?? 1);
      dynamicCrestMemoryCache.set(key, url);
      resolved.set(key, url);
      continue;
    }

    // Fallback: search 365Scores directly for new/upcoming Copa opponents
    try {
      const searchUrl = `${SCORES365_BASE_URL}/web/search/?appTypeId=5&langId=14&query=${encodeURIComponent(teamName)}`;
      const res = await fetch(searchUrl, {
        headers: SCORES365_HEADERS,
        cache: "no-store",
        signal: AbortSignal.timeout(3500),
      });
      if (res.ok) {
        const parsed = scores365SearchSchema.safeParse(await res.json());
        const candidates = parsed.success ? parsed.data.competitors ?? [] : [];
        const match =
          candidates.find((c) => c.countryId === 2 && c.name && teamNamesMatch(c.name, teamName)) ??
          candidates.find((c) => c.name && teamNamesMatch(c.name, teamName));
        if (match) {
          const url = build365ScoresCrestUrl(match.id, match.imageVersion ?? 1);
          dynamicCrestMemoryCache.set(key, url);
          resolved.set(key, url);
          continue;
        }
      }
    } catch {
      // Graceful miss
    }

    dynamicCrestMemoryCache.set(key, null);
  }

  return resolved;
}

/**
 * Hydrates crests across season matches synchronously first, then queries 365Scores
 * only for any opponent that still lacks a crest URL.
 */
export async function enrichMatchSummariesCrests(
  matches: readonly DomainMatchSummary[]
): Promise<readonly DomainMatchSummary[]> {
  const hydrated = hydrateMatchSummariesCrests(matches);
  const missingNames = new Set<string>();

  for (const m of hydrated) {
    if (!m.homeTeam.crestUrl) missingNames.add(m.homeTeam.name);
    if (!m.awayTeam.crestUrl) missingNames.add(m.awayTeam.name);
  }

  if (missingNames.size === 0) {
    return hydrated;
  }

  const fetched = await fetch365ScoresCrestsForMissingTeams([...missingNames]);
  if (fetched.size === 0) {
    return hydrated;
  }

  return hydrated.map((m) => {
    const homeCrest =
      m.homeTeam.crestUrl ?? fetched.get(normalizeCrestLookupKey(m.homeTeam.name)) ?? null;
    const awayCrest =
      m.awayTeam.crestUrl ?? fetched.get(normalizeCrestLookupKey(m.awayTeam.name)) ?? null;

    if (homeCrest === m.homeTeam.crestUrl && awayCrest === m.awayTeam.crestUrl) {
      return m;
    }

    return {
      ...m,
      homeTeam: { ...m.homeTeam, crestUrl: homeCrest },
      awayTeam: { ...m.awayTeam, crestUrl: awayCrest },
    };
  });
}

/**
 * Hydrates crests on a match detail synchronously first, then queries 365Scores
 * only if either team still lacks a crest URL.
 */
export async function enrichMatchDetailCrests(
  detail: DomainMatchDetail
): Promise<DomainMatchDetail> {
  const hydrated = hydrateMatchDetailCrests(detail);
  const missing: string[] = [];
  if (!hydrated.homeTeam.crestUrl) missing.push(hydrated.homeTeam.name);
  if (!hydrated.awayTeam.crestUrl) missing.push(hydrated.awayTeam.name);

  if (missing.length === 0) {
    return hydrated;
  }

  const fetched = await fetch365ScoresCrestsForMissingTeams(missing);
  if (fetched.size === 0) {
    return hydrated;
  }

  return {
    ...hydrated,
    homeTeam: {
      ...hydrated.homeTeam,
      crestUrl:
        hydrated.homeTeam.crestUrl ??
        fetched.get(normalizeCrestLookupKey(hydrated.homeTeam.name)) ??
        null,
    },
    awayTeam: {
      ...hydrated.awayTeam,
      crestUrl:
        hydrated.awayTeam.crestUrl ??
        fetched.get(normalizeCrestLookupKey(hydrated.awayTeam.name)) ??
        null,
    },
  };
}
