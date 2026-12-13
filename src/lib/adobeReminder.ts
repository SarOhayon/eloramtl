import { ADOBE_HTML, ADOBE_SENDER_NAME, ADOBE_SUBJECT, ADOBE_TEXT, LEASING_EMAIL } from "@/data/adobeReminderEmail";
import { INBOX_EMAIL } from "@/data/building";
import { EMAIL_LOGO_CID, EMAIL_LOGO_PNG_BASE64 } from "@/data/emailLogo";
import { logActivity, readActivity, type Activity } from "./activity";
import { getContent } from "./content";
import { readLeads } from "./leads";
import { sendMail } from "./mail";

// Sends the reminder tenants get about an hour after their lease renewal is sent for e-signature in
// Adobe Acrobat Sign (the email itself: src/data/adobeReminderEmail.ts). Sent automatically by the Google script in leasing@ (through
// /api/adobe-reminder) or by hand from Automatic emails. Follows the Automatic emails Test mode.

export const ACTIVITY_PREFIX = "Adobe e-signature reminder";

export const isEmail = (v: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(v);

export type AdobeSendResult = { ok: boolean; sentTo: string; redirected: boolean; error?: string };

// Sends the reminder now. While Test mode is on (Automatic emails), it goes to the leasing inbox
// instead, unless `to` is one of the test addresses. Logged in the activity log either way.
export async function sendAdobeReminder({ to, name, unit, document, by }: { to: string; name?: string; unit?: string; document?: string; by: "you" | "site" }): Promise<AdobeSendResult> {
  const email = to.trim().toLowerCase();
  if (!isEmail(email)) return { ok: false, sentTo: "", redirected: false, error: "That email address doesn’t look right." };
  const inbox = process.env.MAIL_TO || INBOX_EMAIL;
  const { emails } = await getContent();
  const redirected = emails.testMode && !emails.testAddresses.includes(email);
  const sentTo = redirected ? inbox : email;
  const ok = await sendMail({
    to: sentTo,
    fromName: ADOBE_SENDER_NAME,
    replyTo: LEASING_EMAIL,
    subject: `${redirected ? `[TEST · would have gone to ${email}] ` : ""}${ADOBE_SUBJECT}`,
    text: ADOBE_TEXT,
    html: ADOBE_HTML,
    attachments: [{ filename: "elora-mtl.png", content: Buffer.from(EMAIL_LOGO_PNG_BASE64, "base64"), contentType: "image/png", cid: EMAIL_LOGO_CID }],
  });

  const lead = (await readLeads().catch(() => [])).find((l) => l.email?.trim().toLowerCase() === email);
  const who = name?.trim() || lead?.name || email;
  const detail = [unit && `suite ${unit}`, document].filter(Boolean).join(", ");
  await logActivity({
    leadId: lead?.id ?? "",
    name: who,
    what: `${ACTIVITY_PREFIX} ${ok ? "sent" : "failed"} (${by === "site" ? "automatic" : "by hand"}) to ${email}${redirected ? ` (Test mode: went to ${inbox})` : ""}${detail ? ` · ${detail}` : ""}`,
    by,
  });
  return ok ? { ok, sentTo, redirected } : { ok, sentTo, redirected, error: "The email couldn’t be sent. Check the mailbox settings (SMTP) in Amplify." };
}

export async function recentAdobeReminders(limit = 15): Promise<Activity[]> {
  return (await readActivity()).filter((a) => a.what.startsWith(ACTIVITY_PREFIX)).slice(0, limit);
}
