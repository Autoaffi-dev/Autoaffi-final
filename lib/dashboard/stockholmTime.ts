/** Calendar helpers for Europe/Stockholm. Jobs are not activated by this module. */

export const DASHBOARD_TIME_ZONE = "Europe/Stockholm";

export type StockholmParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

export function stockholmParts(date: Date): StockholmParts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: DASHBOARD_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
  };
}

export function stockholmDayKey(date = new Date()): string {
  const parts = stockholmParts(date);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function isoWeekFromYmd(year: number, month: number, day: number): { year: number; week: number } {
  const utc = new Date(Date.UTC(year, month - 1, day));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const isoYear = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: isoYear, week };
}

export function stockholmWeekKey(date = new Date()): string {
  const parts = stockholmParts(date);
  const iso = isoWeekFromYmd(parts.year, parts.month, parts.day);
  return `${iso.year}-W${String(iso.week).padStart(2, "0")}`;
}
