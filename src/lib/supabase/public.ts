import "server-only";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";

/**
 * Creates a cookie-free anonymous Supabase client for reading public data from
 * contexts that cannot touch request cookies, such as `"use cache"` pages.
 * It never carries a user session, so it only sees what RLS exposes to `anon`
 * (e.g. `external_api_cache` reads); writes to that cache go through the
 * service-role writer inside `setCachedPayload`.
 *
 * @returns Typed anon client, or `null` when the public Supabase env vars are missing.
 */
export function createPublicClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    return null;
  }

  return createSupabaseClient<Database>(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
