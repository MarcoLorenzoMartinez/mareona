"use server";

import { createPublicClient } from "@/lib/supabase/public";
import { fetchSpotlightFixture, fetchSportingSeasonMatches } from "@/lib/sports-api/client";
import type { DomainMatchSummary } from "@/lib/sports-api/types";

/**
 * Server Action to fetch live updates for the spotlighted next/current fixture.
 * Uses the cookie-free client so public L2 cache reads never fail on expired user JWTs.
 */
export async function getLiveNextFixtureUpdate(): Promise<DomainMatchSummary | null> {
  const supabase = createPublicClient();
  return fetchSpotlightFixture(supabase);
}

/**
 * Server Action to fetch live updates for the full season fixtures list.
 * Automatically updates scores and live status when matches are in progress.
 */
export async function getLiveSeasonMatchesUpdate(): Promise<readonly DomainMatchSummary[]> {
  const supabase = createPublicClient();
  return fetchSportingSeasonMatches(supabase);
}
