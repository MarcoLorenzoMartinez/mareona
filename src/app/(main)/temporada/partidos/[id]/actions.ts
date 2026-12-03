"use server";

import { createPublicClient } from "@/lib/supabase/public";
import { fetchMatchDetail } from "@/lib/sports-api/client";
import type { DomainMatchDetail } from "@/lib/sports-api/types";

/**
 * Server Action to fetch live match updates.
 * Uses the cookie-free client so public L2 cache reads never fail on expired user JWTs.
 *
 * @param matchId External match identifier.
 * @returns Latest DomainMatchDetail or null.
 */
export async function getLiveMatchUpdate(
  matchId: string
): Promise<DomainMatchDetail | null> {
  const supabase = createPublicClient();
  return fetchMatchDetail(matchId, supabase);
}
