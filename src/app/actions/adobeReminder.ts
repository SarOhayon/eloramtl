"use server";

import { isAdmin } from "@/lib/adminAuth";
import { recentAdobeReminders, sendAdobeReminder, type AdobeSendResult } from "@/lib/adobeReminder";
import type { Activity } from "@/lib/activity";
import { readLeads } from "@/lib/leads";
import { headerRow, readRoll, readRollSettings, rollRows } from "@/lib/rentRoll";

export type AdobeTenant = { unit: string; name: string; email: string };
export type AdobeReminderInfo = { tenants: AdobeTenant[]; recent: Activity[]; key: string };

// Who can get a reminder: each suite's tenant from the rent roll (with the email from the sheet's
// email column when there is one) and everyone marked Leased in Inquiries.
export async function adobeReminderInfo(): Promise<AdobeReminderInfo | null> {
  if (!(await isAdmin())) return null;
  const [roll, settings, leads, recent] = await Promise.all([readRoll(), readRollSettings(), readLeads(), recentAdobeReminders()]);
  const byUnit = new Map<string, AdobeTenant>();
  if (roll) {
    const emailCol = (roll.rows[headerRow(roll.rows)] ?? []).findIndex((c) => /e-?mail|courriel/i.test(String(c)));
    for (const r of rollRows(roll, settings)) {
      const raw = emailCol >= 0 ? String(roll.rows[r.row]?.[emailCol] ?? "") : "";
      const email = raw.match(/[^\s,;<>]+@[^\s,;<>]+\.[a-z]{2,}/i)?.[0] ?? "";
      byUnit.set(r.unit, { unit: r.unit, name: r.tenant, email });
    }
  }
  for (const l of leads) {
    if (l.status !== "leased" || !l.leasedUnit) continue;
    const had = byUnit.get(l.leasedUnit);
    if (!had?.email) byUnit.set(l.leasedUnit, { unit: l.leasedUnit, name: had?.name || l.name, email: l.email ?? "" });
  }
  return { tenants: [...byUnit.values()].sort((a, b) => a.unit.localeCompare(b.unit)), recent, key: settings.key };
}

// The manual button: works even when the automatic reminders are off.
export async function sendAdobeReminderNow(input: { to: string; name?: string; unit?: string }): Promise<(AdobeSendResult & { recent: Activity[] }) | null> {
  if (!(await isAdmin())) return null;
  const result = await sendAdobeReminder({ to: String(input.to ?? "").slice(0, 200), name: String(input.name ?? "").slice(0, 120), unit: String(input.unit ?? "").slice(0, 10), by: "you" });
  return { ...result, recent: await recentAdobeReminders() };
}
