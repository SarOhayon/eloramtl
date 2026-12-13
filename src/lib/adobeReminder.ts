import { ADDRESS, INBOX_EMAIL, PHONE_MAIN_DISPLAY } from "@/data/building";
import { layout } from "@/data/emailDesigns";
import { EMAIL_LOGO_CID, EMAIL_LOGO_PNG_BASE64 } from "@/data/emailLogo";
import { logActivity, readActivity, type Activity } from "./activity";
import { getContent } from "./content";
import { readLeads } from "./leads";
import { sendMail } from "./mail";

// The reminder tenants get about an hour after their lease renewal is sent for e-signature in
// Adobe Acrobat Sign: Adobe's own email is easy to miss or lands in spam. The same text for everyone,
// French then English. Sent automatically by the Google script in leasing@ (through
// /api/adobe-reminder) or by hand from Lease renewals. Follows the Automatic emails Test mode.

export const LEASING_EMAIL = "leasing@eloramtl.com";
export const ADOBE_SUBJECT = "ELORA MTL – Avis de renouvellement de bail / Lease Renewal Notice";
export const ACTIVITY_PREFIX = "Adobe e-signature reminder";

const font = "font-family:Georgia,'Times New Roman',serif";
const p = (text: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#503d32;">${text}</p>`;
const h = (text: string) => `<h1 style="margin:0 0 16px;${font};font-weight:normal;font-size:26px;line-height:1.25;color:#1d1814;">${text}</h1>`;
const box = (label: string, lines: string[]) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:4px 0 20px;background-color:#503d32;">
  <tr><td style="padding:18px 22px;">
    <p style="margin:0 0 6px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#e9dcc6;">${label}</p>
    ${lines.map((l) => `<p style="margin:0;${font};font-size:17px;line-height:1.5;color:#ffffff;">${l}</p>`).join("")}
  </td></tr>
</table>`;
const rule = `<hr style="border:0;border-top:1px solid #e8e2da;margin:28px 0;">`;
const help = `<a href="mailto:${LEASING_EMAIL}" style="color:#503d32;">${LEASING_EMAIL}</a>`;

const FR = [
  h("Votre avis de renouvellement de bail est prêt à signer"),
  p("Chers locataires,"),
  p("Nous venons de vous envoyer votre avis de renouvellement de bail pour signature électronique, par l’intermédiaire d’Adobe Sign. Vous recevrez (ou avez déjà reçu) un courriel de :"),
  box("Expéditeur", ["Adobe Sign", "adobesign@adobesign.com"]),
  p("Ouvrez ce courriel et cliquez sur le lien pour consulter et signer le document. <strong>Si vous ne le trouvez pas, vérifiez vos dossiers Courrier indésirable, Pourriels ou Promotions.</strong>"),
  p(`Une question ou un problème avec la signature? Écrivez-nous à ${help}.`),
  p("Merci,<br><span style=\"color:#7d6b5d;\">L’équipe Elora MTL</span>"),
].join("\n");
const EN = [
  h("Your lease renewal notice is ready to sign"),
  p("Dear Residents,"),
  p("We have just sent you your lease renewal notice for electronic signature through Adobe Sign. You will receive (or have already received) an email from:"),
  box("Sender", ["Adobe Sign", "adobesign@adobesign.com"]),
  p("Open that email and click the link to review and sign the document. <strong>If you can’t find it, please check your Junk, Spam or Promotions folders.</strong>"),
  p(`Questions or trouble signing? Write to us at ${help}.`),
  p("Thank you,<br><span style=\"color:#7d6b5d;\">The Elora MTL team</span>"),
].join("\n");

export const ADOBE_HTML = layout({
  lang: "fr",
  title: "Renouvellement de bail · Lease renewal",
  preheader: "Cherchez le courriel d’Adobe Sign pour signer votre renouvellement · Look for Adobe Sign’s email to sign your renewal",
  body: `${FR}\n${rule}\n${EN}`,
})
  .replaceAll("{logo}", `cid:${EMAIL_LOGO_CID}`)
  .replaceAll("{address}", ADDRESS)
  .replaceAll("{phone}", PHONE_MAIN_DISPLAY);

export const ADOBE_TEXT = `Chers locataires,

Nous venons de vous envoyer votre avis de renouvellement de bail pour signature électronique, par l'intermédiaire d'Adobe Sign. Vous recevrez (ou avez déjà reçu) un courriel de Adobe Sign (adobesign@adobesign.com).

Ouvrez ce courriel et cliquez sur le lien pour consulter et signer le document. Si vous ne le trouvez pas, vérifiez vos dossiers Courrier indésirable, Pourriels ou Promotions.

Une question ou un problème avec la signature? Écrivez-nous à ${LEASING_EMAIL}.

Merci,
L'équipe Elora MTL

——————————

Dear Residents,

We have just sent you your lease renewal notice for electronic signature through Adobe Sign. You will receive (or have already received) an email from Adobe Sign (adobesign@adobesign.com).

Open that email and click the link to review and sign the document. If you can't find it, please check your Junk, Spam or Promotions folders.

Questions or trouble signing? Write to us at ${LEASING_EMAIL}.

Thank you,
The Elora MTL team

Elora MTL · ${ADDRESS} · ${PHONE_MAIN_DISPLAY}`;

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
    fromName: "Elora MTL",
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
