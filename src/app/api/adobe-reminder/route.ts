import { getContent } from "@/lib/content";
import { sendAdobeReminder } from "@/lib/adobeReminder";
import { readRollSettings, rollKeyMatches } from "@/lib/rentRoll";

// For the "Adobe Reminder Email" Google script in leasing@ (same key as the rent-roll script):
//   GET  → { enabled }: whether the automatic reminders are on (Automatic emails → Adobe e-signature reminder).
//   POST { to, name?, unit?, document? } → sends the reminder; refused with { ok: false, skipped: true } when off.
async function authorized(request: Request) {
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  return rollKeyMatches(given, (await readRollSettings()).key);
}
const forbidden = () => Response.json({ ok: false, error: "Wrong key: copy it again from the admin (Automatic emails → Adobe e-signature reminder)." }, { status: 403 });

export async function GET(request: Request) {
  if (!(await authorized(request))) return forbidden();
  const { emails } = await getContent();
  return Response.json({ enabled: emails.adobeReminder.enabled, testMode: emails.testMode });
}

export async function POST(request: Request) {
  if (!(await authorized(request))) return forbidden();
  const { emails } = await getContent();
  if (!emails.adobeReminder.enabled) return Response.json({ ok: false, skipped: true, error: "Automatic Adobe reminders are turned off in the admin." });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const field = (k: string, max: number) => String(body?.[k] ?? "").trim().slice(0, max);
  const result = await sendAdobeReminder({ to: field("to", 200), name: field("name", 120), unit: field("unit", 10), document: field("document", 200), by: "site" });
  return Response.json(result, { status: result.ok ? 200 : result.error?.includes("doesn’t look right") ? 400 : 502 });
}
