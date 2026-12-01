import { COPA_COMPETITION_NAME } from "./copa.ts";
import type { DomainMatchSummary } from "./types.ts";

export interface ComposedSeason {
  readonly matches: readonly DomainMatchSummary[];
  /** False when any provider failed and its slice came from a snapshot (or is missing). */
  readonly isComplete: boolean;
}

interface ComposeInput {
  readonly league: PromiseSettledResult<readonly DomainMatchSummary[]>;
  readonly copa: PromiseSettledResult<readonly DomainMatchSummary[]>;
  /** Last known season list, even if expired. */
  readonly stale: readonly DomainMatchSummary[] | null;
}

function byKickoff(a: DomainMatchSummary, b: DomainMatchSummary): number {
  return new Date(a.kickoffAt).getTime() - new Date(b.kickoffAt).getTime();
}

/**
 * Builds the season list from the league and cup providers without ever
 * mistaking a provider outage for "no matches". A failed provider keeps the
 * slice from the last known snapshot so a partial response can never replace
 * a complete cached calendar.
 *
 * @param input Settled provider results plus the last known season snapshot.
 * @returns The merged list, or null when the league is unavailable and no snapshot exists.
 */
export function composeSeasonMatches({ league, copa, stale }: ComposeInput): ComposedSeason | null {
  const staleLeague = stale?.filter((m) => m.competition !== COPA_COMPETITION_NAME) ?? [];
  const staleCopa = stale?.filter((m) => m.competition === COPA_COMPETITION_NAME) ?? [];

  if (league.status === "rejected" && staleLeague.length === 0) return null;

  const leagueMatches = league.status === "fulfilled" ? league.value : staleLeague;
  const copaMatches = copa.status === "fulfilled" ? copa.value : staleCopa;

  return {
    matches: [...leagueMatches, ...copaMatches].sort(byKickoff),
    isComplete: league.status === "fulfilled" && copa.status === "fulfilled",
  };
}
