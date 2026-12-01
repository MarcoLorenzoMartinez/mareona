// Pure helper for building monthly calendar grid cells in GameArchiveModal
import type { ArchiveCalendarCell } from "./game-archive-grid";
import type { ChallengeDayStatus } from "./game-archive-modal";

export interface YearMonth {
  readonly viewYear: number;
  /** Zero-based month index (0 = January, 11 = December). */
  readonly viewMonth: number;
}

interface ResolveArchiveMonthParams {
  readonly selectedDate: string;
  readonly todayDate: string;
  readonly epochDate: string;
}

/**
 * Parses an ISO date (`YYYY-MM-DD`) into `{ viewYear, viewMonth }` (0-based month),
 * or returns `null` when malformed.
 *
 * @param isoDate ISO calendar date string.
 * @returns Parsed year and 0-based month, or null if invalid.
 */
export function parseIsoYearMonth(isoDate: string): YearMonth | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const viewYear = Number(match[1]);
  const monthOneBased = Number(match[2]);
  if (monthOneBased < 1 || monthOneBased > 12) return null;
  return { viewYear, viewMonth: monthOneBased - 1 };
}

/**
 * Resolves the initial month/year displayed when opening the archive calendar.
 * Defaults to `selectedDate`'s month when valid and inside `[epochDate, todayDate]`,
 * and falls back to `todayDate`'s month (current real month) otherwise.
 *
 * @param params Selected challenge date, current Madrid today date, and epoch lower bound.
 * @returns Initial `{ viewYear, viewMonth }` for the calendar header and grid.
 */
export function resolveInitialArchiveMonth({
  selectedDate,
  todayDate,
  epochDate,
}: ResolveArchiveMonthParams): YearMonth {
  const todayParsed = parseIsoYearMonth(todayDate);
  const fallback: YearMonth = todayParsed ?? {
    viewYear: new Date().getUTCFullYear(),
    viewMonth: new Date().getUTCMonth(),
  };

  const selectedParsed = parseIsoYearMonth(selectedDate);
  if (!selectedParsed) return fallback;
  if (selectedDate < epochDate || selectedDate > todayDate) return fallback;

  return selectedParsed;
}

interface BuildArchiveCellsParams {
  readonly viewYear: number;
  readonly viewMonth: number;
  readonly todayDate: string;
  readonly epochDate: string;
  readonly getStatusForDate: (dateStr: string) => ChallengeDayStatus;
}

export function buildArchiveCalendarCells({
  viewYear,
  viewMonth,
  todayDate,
  epochDate,
  getStatusForDate,
}: BuildArchiveCellsParams): (ArchiveCalendarCell | null)[] {
  const firstDayOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
  const dayOfWeek = (firstDayOfMonth.getUTCDay() + 6) % 7;
  const totalDays = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();

  const result: (ArchiveCalendarCell | null)[] = [];
  for (let i = 0; i < dayOfWeek; i++) {
    result.push(null);
  }

  for (let day = 1; day <= totalDays; day++) {
    const monthPadded = String(viewMonth + 1).padStart(2, "0");
    const dayPadded = String(day).padStart(2, "0");
    const dateStr = `${viewYear}-${monthPadded}-${dayPadded}`;
    const isFuture = dateStr > todayDate;
    const isPastEpoch = dateStr < epochDate;

    let status: ChallengeDayStatus = "UNPLAYED";
    if (!isFuture && !isPastEpoch) {
      status = getStatusForDate(dateStr);
    }

    result.push({
      day,
      dateStr,
      status,
      isFuture,
      isPastEpoch,
    });
  }

  return result;
}
