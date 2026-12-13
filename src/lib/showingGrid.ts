import type { ShowingHours, Showings, Weekday } from "@/data/content";

// Showing availability as half-hour cells ("10:00" = free from 10:00 to 10:30), painted in the
// admin like a when2meet grid: a usual week, plus changes for particular dates.

export const CELL = 30;
export const GRID_START = 7 * 60; // first row: 7:00
export const GRID_END = 22 * 60; // last row ends at 22:00
const pad = (n: number) => String(n).padStart(2, "0");
export const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const toHhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
export const ROWS: string[] = Array.from({ length: (GRID_END - GRID_START) / CELL }, (_, i) => toHhmm(GRID_START + i * CELL));
export const isCell = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):(00|30)$/.test(v);

// "10:00"–"17:00" → the cells in between (rounded to whole cells).
export function cellsOfRange(h: ShowingHours): string[] {
  const out: string[] = [];
  const start = Math.ceil(toMinutes(h.from) / CELL) * CELL;
  for (let m = start; m + CELL <= toMinutes(h.to); m += CELL) out.push(toHhmm(m));
  return out;
}

export const sortCells = (cells: Iterable<string>) => [...new Set(cells)].filter(isCell).sort();
export const weekdayOf = (date: string) => String(new Date(`${date}T00:00:00Z`).getUTCDay()) as Weekday;

// The usual week (older settings kept one from–to range per day).
export function usualWeek(s: Partial<Pick<Showings, "weekly" | "hours">>): Partial<Record<Weekday, string[]>> {
  if (s.weekly) return s.weekly;
  const out: Partial<Record<Weekday, string[]>> = {};
  for (const [day, h] of Object.entries(s.hours ?? {})) if (h) out[day as Weekday] = cellsOfRange(h);
  return out;
}

// The free cells on a date: its own change if it has one, otherwise the usual week; none on a day off.
export function cellsOn(s: Partial<Pick<Showings, "weekly" | "hours" | "dates">> & Pick<Showings, "blocked">, date: string): string[] {
  if (s.blocked.includes(date)) return [];
  return s.dates?.[date] ?? usualWeek(s)[weekdayOf(date)] ?? [];
}

// Free cells → from–to ranges in minutes, e.g. 10:00–12:00 and 14:00–17:00.
export function rangesOf(cells: string[]): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (const m of sortCells(cells).map(toMinutes)) {
    const last = out[out.length - 1];
    if (last && last.to === m) last.to = m + CELL;
    else out.push({ from: m, to: m + CELL });
  }
  return out;
}
