import { connection } from "next/server";
import type { Metadata } from "next";
import { fetchSportingSeasonMatches } from "@/lib/sports-api/client";
import { getSeasonLabel } from "@/lib/sports-api/types";
import { createPublicClient } from "@/lib/supabase/public";
import { getDictionary } from "@/i18n";
import { MatchesList } from "./matches-list";

export function generateMetadata(): Metadata {
  const dict = getDictionary();
  return {
    title: dict.season.matchesList.title,
    description: dict.season.description,
  };
}

/**
 * Season matches calendar. Kept dynamic per request via `connection()` so live and
 * recently finished results render directly from the shared L2 sports cache.
 */
export default async function PartidosPage() {
  await connection();
  const dict = getDictionary();
  const supabase = createPublicClient();
  const matches = await fetchSportingSeasonMatches(supabase);
  const seasonLabel = getSeasonLabel();

  return (
    <div className="flex flex-col gap-5">
      <h1 className="sr-only">
        {dict.season.matchesList.title} — {dict.season.competitionName} {seasonLabel}
      </h1>

      {matches.length > 0 ? (
        <MatchesList matches={matches} />
      ) : (
        <div className="rounded-xl border border-[var(--border)] bg-white p-12 text-center shadow-2xs">
          <p className="text-sm text-[var(--foreground-muted)]">
            {dict.season.matchesList.noCalendar}
          </p>
        </div>
      )}
    </div>
  );
}
