"use server";

import { isAdmin } from "@/lib/adminAuth";
import { detectMap, headerRow, newRollKey, readRoll, readRollSettings, refreshUnitTypes, rollRows, saveRollSettings, ROLL_FIELDS, type RollMap, type RollRow } from "@/lib/rentRoll";

export type RentRollState = {
  key: string;
  useTypes: boolean;
  syncedAt?: string;
  tab?: string;
  headers: string[];
  map: RollMap; // in use: the team's choices over what was detected
  rows: RollRow[];
};

async function state(): Promise<RentRollState> {
  const [roll, settings] = await Promise.all([readRoll(), readRollSettings()]);
  const headers = roll ? (roll.rows[headerRow(roll.rows)] ?? []).map((h) => String(h).trim()) : [];
  return {
    key: settings.key,
    useTypes: settings.useTypes,
    syncedAt: roll?.syncedAt,
    tab: roll?.tab,
    headers,
    map: { ...detectMap(headers), ...settings.map },
    rows: roll ? rollRows(roll, settings) : [],
  };
}

export async function rentRollState(): Promise<RentRollState | null> {
  if (!(await isAdmin())) return null;
  return state();
}

// Which column holds what, when the automatic guess is wrong (index -1 = let the website guess).
export async function setRentRollColumn(field: string, column: number): Promise<RentRollState | null> {
  if (!(await isAdmin()) || !ROLL_FIELDS.some((f) => f.key === field) || !Number.isInteger(column) || column < -1 || column > 200) return null;
  const settings = await readRollSettings();
  const map: RollMap = { ...settings.map };
  if (column < 0) delete map[field as keyof RollMap];
  else map[field as keyof RollMap] = column;
  const next = { ...settings, map };
  await saveRollSettings(next);
  await refreshUnitTypes(await readRoll(), next);
  return state();
}

export async function setRentRollUseTypes(on: boolean): Promise<RentRollState | null> {
  if (!(await isAdmin())) return null;
  const next = { ...(await readRollSettings()), useTypes: !!on };
  await saveRollSettings(next);
  await refreshUnitTypes(await readRoll(), next);
  return state();
}

// A new key for the sheet's script (the old script stops working until it's updated).
export async function newRentRollKey(): Promise<RentRollState | null> {
  if (!(await isAdmin())) return null;
  await saveRollSettings({ ...(await readRollSettings()), key: newRollKey() });
  return state();
}
