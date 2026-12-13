import { ADDRESS, PHONE_MAIN_DISPLAY } from "./building";
import { layout } from "./emailDesigns";
import { EMAIL_LOGO_CID } from "./emailLogo";

// The "look for Adobe's email" reminder for lease renewals sent for e-signature (Adobe Acrobat Sign).
// One message, French then English, the same for every tenant. Sent by src/lib/adobeReminder.ts.

export const LEASING_EMAIL = "leasing@eloramtl.com";
export const ADOBE_SUBJECT = "ELORA MTL – Avis de renouvellement de bail / Lease Renewal Notice";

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

