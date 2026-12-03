import { z } from "zod";
import {
  normalizeAthleteName,
  type DomainLineupPlayer,
  type DomainTacticalLineup,
  type DomainTacticalStarter,
} from "./types.ts";

export const SCORES365_SPORTING_ID = 153;
const SCORES365_BASE_URL = "https://webws.365scores.com";
const SCORES365_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
};

const scores365YardFormationSchema = z.object({
  line: z.number().optional(),
  fieldPosition: z.number().optional(),
  fieldLine: z.number(),
  fieldSide: z.number(),
});

const scores365LineupMemberSchema = z.object({
  id: z.number(),
  status: z.number().optional(),
  ranking: z.number().nullable().optional(),
  yardFormation: scores365YardFormationSchema.optional(),
});

const scores365CompetitorSchema = z.object({
  id: z.number(),
  name: z.string().optional(),
  lineups: z
    .object({
      formation: z.string().optional(),
      members: z.array(scores365LineupMemberSchema).optional(),
    })
    .optional(),
});

const scores365MemberMetaSchema = z.object({
  id: z.number(),
  athleteId: z.number().optional(),
  name: z.string().optional(),
  shortName: z.string().optional(),
  jerseyNumber: z.union([z.number(), z.string()]).optional(),
});

const scores365GameDetailSchema = z.object({
  game: z.object({
    id: z.number(),
    homeCompetitor: scores365CompetitorSchema,
    awayCompetitor: scores365CompetitorSchema,
    members: z.array(scores365MemberMetaSchema).optional(),
  }),
});

const scores365GamesFeedSchema = z.object({
  games: z
    .array(
      z.object({
        id: z.number(),
        startTime: z.string(),
        homeCompetitor: z.object({ id: z.number(), name: z.string().optional() }),
        awayCompetitor: z.object({ id: z.number(), name: z.string().optional() }),
      })
    )
    .optional(),
});

export type Scores365GameDetail = z.infer<typeof scores365GameDetailSchema>["game"];

export interface TacticalLineupEnrichOptions {
  readonly homeStarters?: readonly DomainLineupPlayer[];
  readonly awayStarters?: readonly DomainLineupPlayer[];
  readonly homeIsSporting?: boolean;
  readonly awayIsSporting?: boolean;
}

function normalizeTeamTokens(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !["real", "club", "futbol", "deportivo", "sporting"].includes(t));
}

function isSameMatchFixture(
  candidate: {
    readonly startTime: string;
    readonly homeName: string;
    readonly awayName: string;
  },
  kickoffAt: string,
  targetHomeName: string,
  targetAwayName: string
): boolean {
  const targetMs = new Date(kickoffAt).getTime();
  const candMs = new Date(candidate.startTime).getTime();
  if (Number.isNaN(targetMs) || Number.isNaN(candMs)) return false;

  if (Math.abs(candMs - targetMs) > 24 * 60 * 60 * 1000) return false;

  const targetTokens = new Set([
    ...normalizeTeamTokens(targetHomeName),
    ...normalizeTeamTokens(targetAwayName),
  ]);
  const candTokens = [
    ...normalizeTeamTokens(candidate.homeName),
    ...normalizeTeamTokens(candidate.awayName),
  ];

  return candTokens.some((token) => targetTokens.has(token));
}

function resolveStarterPhotoUrl(
  name: string,
  shirtNumber: string,
  isSporting: boolean,
  espnStarters?: readonly DomainLineupPlayer[]
): string {
  if (isSporting && shirtNumber) {
    return `/images/players/${shirtNumber}.png`;
  }
  if (!espnStarters || espnStarters.length === 0) return "";

  const normalized = name.toLowerCase();
  const match = espnStarters.find(
    (s) =>
      (shirtNumber && s.jersey !== null && String(s.jersey) === shirtNumber) ||
      s.name.toLowerCase() === normalized
  );
  return match?.photoUrl ?? "";
}

function mapCompetitorToTacticalLineup(
  competitor: z.infer<typeof scores365CompetitorSchema>,
  membersMap: ReadonlyMap<number, z.infer<typeof scores365MemberMetaSchema>>,
  isSporting: boolean,
  espnStarters?: readonly DomainLineupPlayer[]
): DomainTacticalLineup | null {
  const rawMembers = competitor.lineups?.members ?? [];
  const startersWithYard = rawMembers.filter(
    (m): m is z.infer<typeof scores365LineupMemberSchema> & {
      readonly yardFormation: z.infer<typeof scores365YardFormationSchema>;
    } => m.status === 1 && Boolean(m.yardFormation)
  );

  if (startersWithYard.length < 7) return null;

  // Count how many players share each tactical line so 5-player lines spread wider
  const lineCounts = new Map<number, number>();
  for (const member of startersWithYard) {
    const lineKey = Math.round(member.yardFormation.fieldLine);
    lineCounts.set(lineKey, (lineCounts.get(lineKey) ?? 0) + 1);
  }

  const starters: DomainTacticalStarter[] = startersWithYard.map((member) => {
    const meta = membersMap.get(member.id);
    const rawName = meta?.name || meta?.shortName || "";
    const norm = normalizeAthleteName({
      id: String(meta?.athleteId ?? member.id),
      displayName: rawName,
      shortName: meta?.shortName,
    });
    const shirt =
      meta?.jerseyNumber !== undefined && meta.jerseyNumber !== null
        ? String(meta.jerseyNumber)
        : "";

    const clampedLine = Math.max(0, Math.min(100, member.yardFormation.fieldLine));
    const clampedSide = Math.max(0, Math.min(100, member.yardFormation.fieldSide));
    const rowCount = lineCounts.get(Math.round(clampedLine)) ?? 4;

    // 365Scores fieldSide runs 0 (left) -> 100 (right); domain x runs ~0.88..0.96 (left) -> ~0.04..0.12 (right)
    const minX = rowCount >= 5 ? 0.04 : 0.12;
    const maxX = rowCount >= 5 ? 0.96 : 0.88;
    const x = +(maxX - (clampedSide / 100) * (maxX - minX)).toFixed(3);
    const y = +(0.1 + (clampedLine / 100) * 0.78).toFixed(3);

    const rating =
      typeof member.ranking === "number" && Number.isFinite(member.ranking) && member.ranking > 0
        ? member.ranking
        : null;

    return {
      id: meta?.athleteId ?? member.id,
      name: norm.name || rawName || "Jugador",
      shirtNumber: shirt,
      x,
      y,
      photoUrl: resolveStarterPhotoUrl(norm.name || rawName, shirt, isSporting, espnStarters),
      rating,
    };
  });

  return {
    formation: competitor.lineups?.formation || "4-2-3-1",
    starters,
  };
}

/**
 * Parses a validated 365Scores game payload into home and away DomainTacticalLineup objects
 * using exact yardFormation pitch coordinates.
 *
 * @param game Validated 365Scores game detail payload.
 * @param options Optional ESPN starter rosters and Sporting flags for photo enrichment.
 * @returns Pair of home/away tactical lineups, or null when coordinates are unavailable.
 */
export function parse365ScoresTacticalLineups(
  game: Scores365GameDetail,
  options?: TacticalLineupEnrichOptions
): { readonly home: DomainTacticalLineup; readonly away: DomainTacticalLineup } | null {
  const membersMap = new Map<number, z.infer<typeof scores365MemberMetaSchema>>();
  for (const m of game.members ?? []) {
    membersMap.set(m.id, m);
  }

  const isHomeSporting =
    options?.homeIsSporting ?? game.homeCompetitor.id === SCORES365_SPORTING_ID;
  const isAwaySporting =
    options?.awayIsSporting ?? game.awayCompetitor.id === SCORES365_SPORTING_ID;

  const home = mapCompetitorToTacticalLineup(
    game.homeCompetitor,
    membersMap,
    isHomeSporting,
    options?.homeStarters
  );
  const away = mapCompetitorToTacticalLineup(
    game.awayCompetitor,
    membersMap,
    isAwaySporting,
    options?.awayStarters
  );

  if (!home || !away) return null;
  return { home, away };
}

/**
 * Fetches exact tactical lineup coordinates (yardFormation) and per-match ratings
 * from 365Scores' public web feed for a Real Sporting fixture.
 *
 * @param kickoffAt Match kickoff ISO timestamp.
 * @param homeTeamName Normalized home team name.
 * @param awayTeamName Normalized away team name.
 * @param options Optional ESPN starter rosters for photoUrl inheritance.
 * @returns Tactical lineups for home and away teams, or null if unavailable.
 */
export async function fetch365ScoresTacticalLineups(
  kickoffAt: string,
  homeTeamName: string,
  awayTeamName: string,
  options?: TacticalLineupEnrichOptions
): Promise<{ readonly home: DomainTacticalLineup; readonly away: DomainTacticalLineup } | null> {
  try {
    const feedUrls = [
      `${SCORES365_BASE_URL}/web/games/results/?appTypeId=5&langId=14&competitors=${SCORES365_SPORTING_ID}`,
      `${SCORES365_BASE_URL}/web/games/current/?appTypeId=5&langId=14&competitors=${SCORES365_SPORTING_ID}`,
    ];

    let matchedGameId: number | null = null;

    for (const feedUrl of feedUrls) {
      const res = await fetch(feedUrl, {
        headers: SCORES365_HEADERS,
        cache: "no-store",
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;

      const parsed = scores365GamesFeedSchema.safeParse(await res.json());
      if (!parsed.success) continue;

      const found = (parsed.data.games ?? []).find((g) =>
        isSameMatchFixture(
          {
            startTime: g.startTime,
            homeName: g.homeCompetitor.name ?? "",
            awayName: g.awayCompetitor.name ?? "",
          },
          kickoffAt,
          homeTeamName,
          awayTeamName
        )
      );

      if (found) {
        matchedGameId = found.id;
        break;
      }
    }

    if (!matchedGameId) return null;

    const detailRes = await fetch(
      `${SCORES365_BASE_URL}/web/game/?appTypeId=5&langId=14&gameId=${matchedGameId}`,
      {
        headers: SCORES365_HEADERS,
        cache: "no-store",
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!detailRes.ok) return null;

    const parsedGame = scores365GameDetailSchema.safeParse(await detailRes.json());
    if (!parsedGame.success) return null;

    return parse365ScoresTacticalLineups(parsedGame.data.game, options);
  } catch {
    return null;
  }
}
