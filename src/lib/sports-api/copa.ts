import {
  CANONICAL_COPA_NAME,
  formatCopaRound,
  type DomainMatchSummary,
} from "./types.ts";
import {
  ESPN_COPA_LEAGUE_SLUG,
  ESPN_REQUEST_HEADERS,
  ESPN_SPORTING_GIJON_ID,
  transformEspnEvent,
  type EspnEvent,
} from "./espn.ts";

/** Canonical competition label; also used to split cup matches out of cached season lists. */
export const COPA_COMPETITION_NAME = CANONICAL_COPA_NAME;

export { formatCopaRound };

/**
 * Maps a single ESPN Copa del Rey event to a canonical DomainMatchSummary.
 *
 * @param event Raw ESPN schedule event from `esp.copa_del_rey`.
 * @returns Normalized DomainMatchSummary with Copa competition and round label, or null if invalid.
 */
export function mapEspnCopaEventToDomain(event: EspnEvent): DomainMatchSummary | null {
  const base = transformEspnEvent(event, 0);
  if (!base) {
    return null;
  }

  const rawRound = event.seasonType?.name ?? event.seasonType?.abbreviation ?? null;

  return {
    ...base,
    competition: COPA_COMPETITION_NAME,
    roundName: formatCopaRound(rawRound),
    matchday: null,
  };
}

/**
 * Fetches Real Sporting's Copa del Rey matches from ESPN's public `esp.copa_del_rey` schedule.
 * Queries both past results and upcoming fixtures with `cache: "no-store"` so live transitions
 * and final scores propagate immediately without stale Data Cache entries.
 *
 * @returns Chronologically ordered DomainMatchSummary items for Copa del Rey fixtures.
 * @throws Error when either ESPN request fails, so callers can fall back to the last known snapshot.
 */
export async function fetchSportingCopaMatches(): Promise<readonly DomainMatchSummary[]> {
  const baseUrl = `https://site.api.espn.com/apis/site/v2/sports/soccer/${ESPN_COPA_LEAGUE_SLUG}/teams/${ESPN_SPORTING_GIJON_ID}/schedule`;

  const [pastRes, upcomingRes] = await Promise.allSettled([
    fetch(baseUrl, {
      method: "GET",
      headers: ESPN_REQUEST_HEADERS,
      cache: "no-store",
    }),
    fetch(`${baseUrl}?fixture=true`, {
      method: "GET",
      headers: ESPN_REQUEST_HEADERS,
      cache: "no-store",
    }),
  ]);

  if (pastRes.status !== "fulfilled" || !pastRes.value.ok) {
    throw new Error("ESPN Copa del Rey schedule request failed (past fixtures)");
  }
  if (upcomingRes.status !== "fulfilled" || !upcomingRes.value.ok) {
    throw new Error("ESPN Copa del Rey schedule request failed (upcoming fixtures)");
  }

  const pastData = (await pastRes.value.json()) as { events?: EspnEvent[] };
  const upcomingData = (await upcomingRes.value.json()) as { events?: EspnEvent[] };

  const pastEvents = pastData.events ? [...pastData.events].reverse() : [];
  const upcomingEvents = upcomingData.events ?? [];

  // Deduplicate by event ID because ESPN can briefly list an active match in both feeds.
  const deduped = new Map<string, EspnEvent>();
  for (const ev of [...pastEvents, ...upcomingEvents]) {
    if (ev?.id) {
      deduped.set(ev.id, ev);
    }
  }

  const matches: DomainMatchSummary[] = [];
  for (const ev of deduped.values()) {
    const mapped = mapEspnCopaEventToDomain(ev);
    if (mapped) {
      matches.push(mapped);
    }
  }

  return matches.sort(
    (a, b) => new Date(a.kickoffAt).getTime() - new Date(b.kickoffAt).getTime()
  );
}
