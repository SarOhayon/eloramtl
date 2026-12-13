import { ADDRESS, PHONE_MAIN_DISPLAY } from "./building";
import { EMAIL_LOGO_CID } from "./emailLogo";

// The "look for Adobe's email" reminder for lease renewals sent for e-signature (Adobe Acrobat Sign).
// The team's own wording and design (from the "Adobe Reminder Email" Google script): one message,
// French then English, the same for every tenant. Sent by src/lib/adobeReminder.ts.

export const LEASING_EMAIL = "leasing@eloramtl.com";
export const ADOBE_SENDER_NAME = "Elora - Location / Leasing";
export const ADOBE_SUBJECT = "ELORA MTL – Avis de renouvellement de bail / Lease Renewal Notice";

export const ADOBE_TEXT = `FRANÇAIS

Chers locataires,

Nous vous informons que votre avis de renouvellement de bail vous a été transmis par courriel par l’entremise de notre plateforme de signature électronique, Adobe Sign.

Nous vous invitons à surveiller votre boîte de réception pour un courriel provenant de :

- Expéditeur : Adobe Sign
- Adresse courriel : adobesign@adobesign.com

Veuillez également vérifier votre dossier de courriels indésirables (Spam/Pourriels), puisque ce type de courriel peut parfois y être dirigé automatiquement.

Nous vous invitons à ouvrir le courriel et à prendre connaissance de votre avis de renouvellement dans les meilleurs délais.

Si vous n’avez pas reçu le courriel, veuillez communiquer avec nous à leasing@eloramtl.com.

Merci de votre collaboration.

L’équipe de gestion ELORA MTL

---

ENGLISH

Dear Residents,

Please be advised that your lease renewal notice has been sent to you by email through our electronic signature platform, Adobe Sign.

Please look out for an email from:

- Sender: Adobe Sign
- Email address: adobesign@adobesign.com

Please also check your junk or spam folder, as these emails may occasionally be filtered automatically.

We kindly ask that you open the email and review your lease renewal notice at your earliest convenience.

If you have not received the email, please contact us at leasing@eloramtl.com.

Thank you for your cooperation.

ELORA MTL Management Team`;

const p = (html: string, last = false) => `<p style="margin:0 0 ${last ? 8 : 16}px;font-size:15px;line-height:1.6;color:#503d32;">${html}</p>`;
const mail = (a: string, color = "#503d32", bold = false) => `<a href="mailto:${a}" style="color:${color};${bold ? "font-weight:bold;" : ""}text-decoration:underline;">${a}</a>`;
const section = (o: { kicker: string; hello: string; intro: string; look: string; sender: string; address: string; spam: string; open: string; contact: string; thanks: string; team: string }) => `
              <p style="margin:0 0 6px;font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#a8875a;">${o.kicker}</p>
              <h1 style="margin:0 0 18px;font-family:Georgia,'Times New Roman',serif;font-weight:normal;font-size:28px;line-height:1.25;color:#1d1814;">${o.hello}</h1>
              ${p(o.intro)}
              ${p(o.look)}
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px;background-color:#503d32;">
                <tr><td style="padding:18px 24px;">
                  <p style="margin:0 0 6px;font-size:15px;color:#e9dcc6;">${o.sender} <strong style="color:#ffffff;">Adobe Sign</strong></p>
                  <p style="margin:0;font-size:15px;color:#e9dcc6;">${o.address} ${mail("adobesign@adobesign.com", "#ffffff", true)}</p>
                </td></tr>
              </table>
              ${p(o.spam)}
              ${p(o.open)}
              ${p(o.contact)}
              ${p(o.thanks, true)}
              <p style="margin:8px 0 0;font-size:15px;color:#1d1814;"><strong>${o.team}</strong></p>`;

export const ADOBE_HTML = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${ADOBE_SUBJECT}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f3f0;font-family:Arial,Helvetica,sans-serif;color:#292929;">
  <div style="display:none;max-height:0;overflow:hidden;">Votre avis de renouvellement de bail vous a été transmis par Adobe Sign. Your lease renewal notice has been sent through Adobe Sign.</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f4f3f0;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#ffffff;border-top:3px solid #a8875a;">
          <tr>
            <td align="center" style="padding:36px 32px 8px;">
              <img src="cid:${EMAIL_LOGO_CID}" width="168" height="60" alt="ELORA MTL" style="display:block;border:0;width:168px;height:60px;">
            </td>
          </tr>
          <tr>
            <td style="padding:24px 40px 28px;">${section({
              kicker: "Avis de renouvellement de bail",
              hello: "Chers locataires,",
              intro: "Nous vous informons que votre avis de renouvellement de bail vous a été transmis par courriel par l’entremise de notre plateforme de signature électronique, <strong>Adobe Sign</strong>.",
              look: "Nous vous invitons à surveiller votre boîte de réception pour un courriel provenant de :",
              sender: "Expéditeur :",
              address: "Adresse courriel :",
              spam: "<strong>Veuillez également vérifier votre dossier de courriels indésirables (Spam/Pourriels)</strong>, puisque ce type de courriel peut parfois y être dirigé automatiquement.",
              open: "Nous vous invitons à ouvrir le courriel et à prendre connaissance de votre avis de renouvellement dans les meilleurs délais.",
              contact: `Si vous n’avez pas reçu le courriel, veuillez communiquer avec nous à ${mail(LEASING_EMAIL)}.`,
              thanks: "Merci de votre collaboration.",
              team: "L’équipe de gestion ELORA MTL",
            })}
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px;"><div style="border-top:1px solid #e9dcc6;line-height:0;font-size:0;">&nbsp;</div></td>
          </tr>
          <tr>
            <td style="padding:28px 40px 28px;">${section({
              kicker: "Lease Renewal Notice",
              hello: "Dear Residents,",
              intro: "Please be advised that your lease renewal notice has been sent to you by email through our electronic signature platform, <strong>Adobe Sign</strong>.",
              look: "Please look out for an email from:",
              sender: "Sender:",
              address: "Email address:",
              spam: "<strong>Please also check your junk or spam folder</strong>, as these emails may occasionally be filtered automatically.",
              open: "We kindly ask that you open the email and review your lease renewal notice at your earliest convenience.",
              contact: `If you have not received the email, please contact us at ${mail(LEASING_EMAIL)}.`,
              thanks: "Thank you for your cooperation.",
              team: "ELORA MTL Management Team",
            })}
            </td>
          </tr>
        </table>
        <p style="margin:20px 0 0;font-size:12px;color:#7d6b5d;">Elora MTL · ${ADDRESS} · <a href="tel:+15143411212" style="color:#7d6b5d;">${PHONE_MAIN_DISPLAY}</a> · <a href="https://www.instagram.com/eloramtl/" style="color:#7d6b5d;">@eloramtl</a></p>
      </td>
    </tr>
  </table>
</body>
</html>`;
