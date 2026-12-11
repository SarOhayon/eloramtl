import { randomBytes, timingSafeEqual } from "node:crypto";
import { UNITS, type UnitType } from "@/data/building";
import { getFile, putFile } from "./storage";

// The team's rent roll (the Google Sheet), sent here by a small script inside the sheet
// (Extensions → Apps Script) every hour and on demand. The sheet stays private: only the tab the
// script sends reaches the website, and it is stored with the rest of the admin data.
// Unit types from it feed the public floor explorer; lease dates stay in the admin.

import { ROLL_FIELDS, type RollField } from "./rentRollFields";
export { ROLL_FIELDS, type RollField };
export type RollMap = Partial<Record<RollField, number>>; // field -> column index

export type RentRoll = { syncedAt: string; tab: string; rows: string[][] };
export type RollSettings = { key: string; map: RollMap; useTypes: boolean };
export type RollRow = { unit: string; type?: UnitType; typeText: string; tenant: string; start?: string; end?: string; rent: string; row: number };

const ROLL = "rentroll/roll.json";
const SETTINGS = "rentroll/settings.json";
const TYPES = "rentroll/types.json";

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await getFile(key);
    return raw ? (JSON.parse(raw.toString("utf8")) as T) : null;
  } catch {
    return null;
  }
}
const writeJson = (key: string, value: unknown) => putFile(key, JSON.stringify(value), "application/json");

export const readRoll = () => readJson<RentRoll>(ROLL);

// The sheet's script signs in with this key. Made the first time it's needed.
export async function readRollSettings(): Promise<RollSettings> {
  const saved = await readJson<Partial<RollSettings>>(SETTINGS);
  if (saved?.key) return { key: saved.key, map: saved.map ?? {}, useTypes: saved.useTypes ?? true };
  const fresh: RollSettings = { key: randomBytes(24).toString("base64url"), map: saved?.map ?? {}, useTypes: saved?.useTypes ?? true };
  await writeJson(SETTINGS, fresh);
  return fresh;
}
export const saveRollSettings = (s: RollSettings) => writeJson(SETTINGS, s);
export const newRollKey = () => randomBytes(24).toString("base64url");

export function rollKeyMatches(given: string, key: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return !!key && a.length === b.length && timingSafeEqual(a, b);
}

// ---- Reading the sheet ----

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const UNIT_HEADER = /^(unit|suite|apt|apartment|appartement|logement|unite|door|porte|#|no\.?|numero)\b|\b(unit|suite|logement|apt) ?(#|no|number|numero)\b/;
const IDS = new Set(UNITS.map((u) => u.id));

// The header row: the first row (of the first 15) that names a suite column and has a few labels.
export function headerRow(rows: string[][]): number {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cells = rows[i].map(norm);
    if (cells.filter(Boolean).length >= 3 && cells.some((c) => UNIT_HEADER.test(c) && !/type/.test(c))) return i;
  }
  return 0;
}

export function detectMap(headers: string[]): RollMap {
  const h = headers.map(norm);
  const find = (test: (c: string) => boolean) => {
    const i = h.findIndex((c) => c && test(c));
    return i < 0 ? undefined : i;
  };
  const leaseFirst = (re: RegExp) => find((c) => re.test(c) && /lease|bail/.test(c)) ?? find((c) => re.test(c));
  const map: RollMap = {
    type: find((c) => /type|layout|typolog|bedroom|chambres?$|format|size/.test(c) && !/park|stationn|locker|casier/.test(c)),
    unit: find((c) => UNIT_HEADER.test(c) && !/type/.test(c)),
    end: leaseFirst(/\b(end|fin|expir|echeance|ends)\b|expiry|expiration/),
    start: leaseFirst(/\b(start|debut|begin|commencement|starts)\b/),
    tenant: find((c) => /tenant|locataire|resident|\bname\b|\bnom\b/.test(c) && !/mail|courriel|phone|tel/.test(c)),
    rent: find((c) => /\b(rent|loyer)\b/.test(c) && !/new|nouveau|propos|increase|hausse|augment|%/.test(c)),
  };
  return Object.fromEntries(Object.entries(map).filter(([, v]) => v !== undefined)) as RollMap;
}

// "3 1/2", "3½", "1 bdr + den", "2 chambres", "Studio"… → the website's unit types.
// In Québec, a 3½ has one bedroom, a 4½ two, a 5½ three.
export function parseType(text: string): UnitType | undefined {
  const s = norm(text).replace(/½/g, " 1/2").replace(/\s+/g, " ");
  if (!s) return undefined;
  const den = /\bden\b|bureau|office|\+ ?d\b/.test(s);
  const pick = (beds: number): UnitType => (beds <= 0 ? "studio" : beds === 1 ? (den ? "1br-den" : "1br") : beds === 2 ? "2br" : "3br");
  if (/studio|bachelor|loft|\b[12] ?(1\/2|\.5)\b/.test(s)) return "studio";
  const half = s.match(/\b([3-7]) ?(1\/2|\.5)/);
  if (half) return pick(Number(half[1]) - 2);
  const beds = s.match(/\b([1-5]) ?(br|bd|bdr|bdrm|bed|beds|bedroom|bedrooms|chambres?|cc|ch|cac|cad)\b/) ?? s.match(/^([1-5])(\b|br|bd)/);
  if (beds) return pick(Number(beds[1]));
  if (/\bone\b|\bune\b/.test(s)) return pick(1);
  if (/\btwo\b|\bdeux\b/.test(s)) return pick(2);
  if (/\bthree\b|\btrois\b/.test(s)) return pick(3);
  return undefined;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, fev: 2, mar: 3, apr: 4, avr: 4, may: 5, mai: 5, jun: 6, juin: 6, jul: 7, juil: 7, aug: 8, aou: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const iso = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return y > 1990 && y < 2100 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : undefined;
};

// The script sends date cells as YYYY-MM-DD; typed text dates are read too.
export function parseDate(text: string): string | undefined {
  const s = norm(text);
  if (!s) return undefined;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    const [a, b] = [+m[1], +m[2]];
    return a > 12 ? iso(y, b, a) : iso(y, a, b); // day first only when it can't be a month
  }
  const month = (w: string) => MONTHS[w.slice(0, 4)] ?? MONTHS[w.slice(0, 3)];
  m = s.match(/^(\d{1,2}) ([a-z]+)\.? (\d{4})$/); // 30 juin 2027
  if (m && month(m[2])) return iso(+m[3], month(m[2]), +m[1]);
  m = s.match(/^([a-z]+)\.? (\d{1,2}),? (\d{4})$/); // June 30, 2027
  if (m && month(m[1])) return iso(+m[3], month(m[1]), +m[2]);
  return undefined;
}

const unitOf = (text: string) => {
  const found = norm(text).match(/\b([1-7]\d{2})\b/);
  return found && IDS.has(found[1]) ? found[1] : undefined;
};

// One row per suite: its current lease (or, when none is running today, the latest one).
export function rollRows(roll: RentRoll, settings: RollSettings, today = new Date().toISOString().slice(0, 10)): RollRow[] {
  const top = headerRow(roll.rows);
  const map = { ...detectMap(roll.rows[top] ?? []), ...settings.map };
  if (map.unit === undefined) return [];
  const cell = (r: string[], f: RollField) => (map[f] === undefined ? "" : String(r[map[f]!] ?? "").trim());
  const all: RollRow[] = [];
  roll.rows.forEach((r, i) => {
    if (i <= top) return;
    const unit = unitOf(cell(r, "unit"));
    if (!unit) return;
    const typeText = cell(r, "type");
    all.push({ unit, typeText, type: parseType(typeText), tenant: cell(r, "tenant"), start: parseDate(cell(r, "start")), end: parseDate(cell(r, "end")), rent: cell(r, "rent"), row: i });
  });
  const best = new Map<string, RollRow>();
  const current = (x: RollRow) => (!x.start || x.start <= today) && (!x.end || x.end >= today);
  for (const x of all) {
    const had = best.get(x.unit);
    if (!had || (current(x) && !current(had)) || (current(x) === current(had) && (x.end ?? "") > (had.end ?? ""))) best.set(x.unit, { ...x, type: x.type ?? had?.type, typeText: x.typeText || had?.typeText || "" });
  }
  return [...best.values()].sort((a, b) => a.unit.localeCompare(b.unit));
}

// Every cell of a suite's row(s), labelled with the sheet's headers (for the renewal agent).
export function rowsForUnit(roll: RentRoll, settings: RollSettings, unit: string): string[] {
  const top = headerRow(roll.rows);
  const headers = roll.rows[top] ?? [];
  const map = { ...detectMap(headers), ...settings.map };
  if (map.unit === undefined) return [];
  const col = (n: number) => {
    let s = "";
    for (let x = n + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
    return s;
  };
  return roll.rows
    .filter((r, i) => i > top && unitOf(String(r[map.unit!] ?? "")) === unit)
    .map((r) =>
      r
        .map((v, c) => (String(v).trim() ? `${col(c)} ${String(headers[c] ?? "").trim() || "(no header)"}: ${String(v).trim()}` : ""))
        .filter(Boolean)
        .join("\n"),
    );
}

// ---- Unit types for the website ----

export type UnitTypes = Record<string, UnitType>;
export const readUnitTypes = async () => (await readJson<UnitTypes>(TYPES)) ?? {};

// Saves the types the website should use (empty when the team turned it off).
export async function refreshUnitTypes(roll: RentRoll | null, settings: RollSettings): Promise<number> {
  const types: UnitTypes = {};
  if (roll && settings.useTypes) for (const r of rollRows(roll, settings)) if (r.type) types[r.unit] = r.type;
  await writeJson(TYPES, types);
  return Object.keys(types).length;
}

export async function saveRoll(tab: string, rows: string[][]) {
  const roll: RentRoll = { syncedAt: new Date().toISOString(), tab, rows };
  await writeJson(ROLL, roll);
  return roll;
}
