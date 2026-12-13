import { connection } from "next/server";
import { UNITS } from "@/data/building";
import { DEFAULT_CONTENT, type EmailTemplate, type SiteContent } from "@/data/content";
import { withLogo } from "@/data/emailDesigns";
import { readUnitTypes } from "./rentRoll";
import { usualWeek } from "./showingGrid";
import { getFile, putFile } from "./storage";

const KEY = "content/site.json";

// Short in-memory copy so a busy page doesn't read storage on every request.
let memo: { at: number; value: SiteContent } | null = null;
const MEMO_MS = 3000;

// Puts the logo image into designed emails saved before it existed.
const logoUp = <T extends EmailTemplate>(t: T): T => ({ ...t, html: { fr: withLogo(t.html.fr), en: withLogo(t.html.en) } });
// Booking used to open from a link to the website; it now goes through each person's own link.
const toBookingLink = (v: string) => v.replaceAll("{website}#visit", "{booking}");
const bookingUp = <T extends EmailTemplate>(t: T): T => ({
  ...t,
  body: { fr: toBookingLink(t.body.fr), en: toBookingLink(t.body.en) },
  html: { fr: toBookingLink(t.html.fr), en: toBookingLink(t.html.en) },
});

type Saved = Partial<SiteContent> & { offer?: { enabled?: boolean }; notice?: Omit<SiteContent["notices"][number], "id"> };

function merge(saved: Saved): SiteContent {
  const d = DEFAULT_CONTENT;
  return {
    photos: {
      hero: saved.photos?.hero?.length ? saved.photos.hero : d.photos.hero,
      gallery: saved.photos?.gallery ?? d.photos.gallery,
      about: saved.photos?.about ?? d.photos.about,
      amenities: { ...d.photos.amenities, ...saved.photos?.amenities },
    },
    prices: { ...d.prices, ...saved.prices },
    // Saved settings win; the built-in list fills in apartments not yet touched in the admin.
    suites: { ...d.suites, ...saved.suites },
    floorPlans: saved.floorPlans ?? d.floorPlans,
    text: saved.text ?? d.text,
    promo: mergePromo(saved),
    // Earlier saves had a single banner.
    notices: saved.notices ?? (saved.notice ? [{ ...saved.notice, id: "banner-1" }] : d.notices),
    showings: {
      ...d.showings,
      ...saved.showings,
      // Settings saved before the grid: their from–to hours become the usual week.
      weekly: saved.showings?.weekly ?? (saved.showings?.hours ? usualWeek({ hours: saved.showings.hours }) : d.showings.weekly),
      dates: saved.showings?.dates ?? {},
      email: logoUp({ ...d.showings.email, ...saved.showings?.email }),
    },
    emails: {
      autoReply: bookingUp(logoUp({ ...d.emails.autoReply, ...saved.emails?.autoReply })),
      followUp: logoUp({ ...d.emails.followUp, ...saved.emails?.followUp }),
      weekly: { ...d.emails.weekly, ...saved.emails?.weekly },
      morning: { ...d.emails.morning, ...saved.emails?.morning },
      cheatSheet: { ...d.emails.cheatSheet, ...saved.emails?.cheatSheet },
      adobeReminder: { ...d.emails.adobeReminder, ...saved.emails?.adobeReminder },
      testMode: saved.emails?.testMode ?? d.emails.testMode,
      testAddresses: saved.emails?.testAddresses ?? d.emails.testAddresses,
      emailOutsideLeads: saved.emails?.emailOutsideLeads ?? d.emails.emailOutsideLeads,
    },
    faq: { ...d.faq, ...saved.faq },
    sun: { ...d.sun, ...saved.sun },
    inbox: { ...d.inbox, ...saved.inbox },
    ai: { ...d.ai, ...saved.ai },
    library: saved.library ?? d.library,
  };
}

// Older saves had an on/off offer and its wording in the text overrides.
function mergePromo(saved: Saved): SiteContent["promo"] {
  const d = DEFAULT_CONTENT.promo;
  if (saved.promo) return { ...d, ...saved.promo };
  const t = saved.text ?? {};
  const pick = (path: string, fallback: SiteContent["promo"]["kicker"]) => ({ fr: t[path]?.fr || fallback.fr, en: t[path]?.en || fallback.en });
  return {
    ...d,
    enabled: saved.offer?.enabled ?? d.enabled,
    showBand: saved.offer ? true : d.showBand,
    kicker: pick("offerBand.kicker", d.kicker),
    big: pick("offerBand.big", d.big),
    sub: pick("offerBand.sub", d.sub),
    fine: pick("offerBand.fine", d.fine),
    cta: pick("offerBand.cta", d.cta),
    tab: pick("offer", d.tab),
  };
}

// The site's current content. Read per request so admin changes show up right away.
export async function getContent(): Promise<SiteContent> {
  await connection();
  if (memo && Date.now() - memo.at < MEMO_MS) return memo.value;
  let value = DEFAULT_CONTENT;
  try {
    const raw = await getFile(KEY);
    if (raw) value = merge(JSON.parse(raw.toString("utf8")) as Saved);
  } catch (err) {
    console.error("[content] could not read, using defaults", err);
  }
  value = await withRollTypes(value);
  memo = { at: Date.now(), value };
  return value;
}

export async function saveContent(content: SiteContent) {
  await putFile(KEY, JSON.stringify(content, null, 2), "application/json");
  memo = { at: Date.now(), value: await withRollTypes(content) };
}

// Unit types from the rent roll (when the team uses them), with the bedrooms and bathrooms that go with them.
const BEDS = { studio: 0, "1br": 1, "1br-den": 1, "2br": 2, "3br": 3 } as const;
async function withRollTypes(content: SiteContent): Promise<SiteContent> {
  const types = await readUnitTypes().catch(() => ({}) as Awaited<ReturnType<typeof readUnitTypes>>);
  if (!Object.keys(types).length) return content;
  const suites = { ...content.suites };
  for (const [id, type] of Object.entries(types)) {
    const unit = UNITS.find((u) => u.id === id);
    if (!unit || unit.type === type) continue;
    suites[id] = { ...suites[id], type, beds: BEDS[type], baths: type === "2br" || type === "3br" ? 2 : 1 };
  }
  return { ...content, suites };
}
