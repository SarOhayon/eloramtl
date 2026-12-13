"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { UNITS, UNIT_TYPES } from "@/data/building";
import { DEFAULT_CONTENT, EDITABLE_PATHS, type AmenitySlot, type AutoEmails, type Bilingual, type EmailTemplate, type Faq, type Notice, type Promo, type Showings, type SiteContent, type SuiteStatus, type SunSettings, type Weekday } from "@/data/content";
import type { Photo, PhotoCategory } from "@/data/photos";
import { checkPassword, endSession, isAdmin, startSession } from "@/lib/adminAuth";
import { getContent, saveContent } from "@/lib/content";
import { putFile } from "@/lib/storage";
import { sortCells, usualWeek } from "@/lib/showingGrid";

export type LoginState = { error?: boolean };

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  if (!checkPassword(String(formData.get("password") ?? ""))) return { error: true };
  await startSession();
  redirect("/admin");
}

export async function logout() {
  await endSession();
  redirect("/admin");
}

async function requireAdmin() {
  if (!(await isAdmin())) throw new Error("Not signed in");
}

// --- Validation: only accept what the site knows how to show. ---
const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.slice(0, max) : "");
const orDefault = (v: unknown, max: number, fallback: string) => (str(v, max).trim() ? str(v, max) : fallback);
const validSrc = (v: unknown) => typeof v === "string" && (/^\/photos\/[\w.-]+$/.test(v) || /^\/api\/media\/[\w.-]+$/.test(v));
const CATEGORIES: PhotoCategory[] = ["building", "suites", "amenities"];

function photo(v: unknown): Photo | null {
  const p = v as Partial<Photo> | null;
  if (!p || !validSrc(p.src)) return null;
  return {
    src: p.src!,
    category: CATEGORIES.includes(p.category as PhotoCategory) ? (p.category as PhotoCategory) : "building",
    alt: { fr: str(p.alt?.fr, 200), en: str(p.alt?.en, 200) },
  };
}
const photos = (v: unknown) => (Array.isArray(v) ? v.map(photo).filter((p): p is Photo => p !== null).slice(0, 80) : []);

function clean(input: SiteContent): SiteContent {
  const amenities = { ...DEFAULT_CONTENT.photos.amenities };
  for (const key of Object.keys(amenities) as AmenitySlot[]) amenities[key] = photo(input.photos?.amenities?.[key]) ?? amenities[key];

  const prices = { ...DEFAULT_CONTENT.prices };
  for (const k of UNIT_TYPES) {
    const n = Number(input.prices?.[k]);
    if (Number.isFinite(n) && n > 0 && n < 100000) prices[k] = Math.round(n);
  }

  const ids = new Set(UNITS.map((u) => u.id));
  const suites: SiteContent["suites"] = {};
  for (const [id, s] of Object.entries(input.suites ?? {})) {
    if (!ids.has(id) || !s) continue;
    const status = (["available", "leased", "soon"] as SuiteStatus[]).find((x) => x === s.status);
    const price = Number(s.price);
    suites[id] = {
      ...(status ? { status } : {}),
      ...(Number.isFinite(price) && price > 0 && price < 100000 ? { price: Math.round(price) } : {}),
      ...(/^\d{4}-\d{2}-\d{2}$/.test(String(s.availableOn)) ? { availableOn: String(s.availableOn) } : {}),
      ...(validSrc(s.plan) ? { plan: s.plan } : {}),
    };
  }

  const floorPlans: SiteContent["floorPlans"] = {};
  for (const [floor, src] of Object.entries(input.floorPlans ?? {})) if (/^[1-7]$/.test(floor) && validSrc(src)) floorPlans[floor] = src;

  const text: SiteContent["text"] = {};
  for (const [path, v] of Object.entries(input.text ?? {})) {
    if (EDITABLE_PATHS.has(path) && (str(v?.fr) || str(v?.en))) text[path] = { fr: str(v?.fr), en: str(v?.en) };
  }

  const library = Array.isArray(input.library)
    ? input.library.filter((f) => validSrc(f?.src)).map((f) => ({ src: f.src, name: str(f.name, 120), type: str(f.type, 60), uploadedAt: str(f.uploadedAt, 40) }))
    : [];

  return {
    photos: { hero: photos(input.photos?.hero), gallery: photos(input.photos?.gallery), about: photo(input.photos?.about) ?? DEFAULT_CONTENT.photos.about, amenities },
    prices,
    suites,
    floorPlans,
    text,
    promo: cleanPromo(input.promo, ids),
    notices: cleanNotices(input.notices),
    showings: cleanShowings(input.showings),
    emails: cleanEmails(input.emails),
    faq: cleanFaq(input.faq),
    sun: cleanSun(input.sun),
    inbox: { enabled: input.inbox?.enabled === true, ...(date(input.inbox?.since) ? { since: date(input.inbox?.since) } : {}) },
    ai: {
      credits: (Array.isArray(input.ai?.credits) ? input.ai.credits : [])
        .map((c) => ({ date: date(c?.date) ?? "", amount: Math.round(Number(c?.amount) * 100) / 100 }))
        .filter((c) => c.date && Number.isFinite(c.amount) && c.amount > 0 && c.amount < 100000)
        .slice(0, 100),
      ...(date(input.ai?.keyExpires) ? { keyExpires: date(input.ai?.keyExpires) } : {}),
      ...(input.ai?.balance && date(input.ai.balance.date) && Number.isFinite(Number(input.ai.balance.amount)) && Number(input.ai.balance.amount) >= 0
        ? { balance: { amount: Math.round(Number(input.ai.balance.amount) * 100) / 100, date: date(input.ai.balance.date)!, spentBefore: Math.max(0, Number(input.ai.balance.spentBefore) || 0) } }
        : {}),
    },
    library,
  };
}

const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

// Banners, soonest first. Ones that ended more than a month ago are dropped.
function cleanNotices(list: Partial<Notice>[] | undefined): Notice[] {
  const monthAgo = new Date(Date.now() - 31 * 864e5).toISOString().slice(0, 10);
  return (Array.isArray(list) ? list : [])
    .map((n, i) => {
      const start = date(n?.start);
      const end = date(n?.end);
      return {
        id: str(n?.id, 40) || `banner-${Date.now()}-${i}`,
        enabled: n?.enabled === true,
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
        text: { fr: str(n?.text?.fr, 300), en: str(n?.text?.en, 300) },
      };
    })
    .filter((n) => !n.end || n.end >= monthAgo)
    .sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""))
    .slice(0, 60);
}

const between = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

function cleanShowings(s: Partial<Showings> | undefined): Showings {
  const d = DEFAULT_CONTENT.showings;
  // Free half-hours: the usual week, and days changed on their own (past days are dropped).
  const weekly: Showings["weekly"] = {};
  const usual = s ? usualWeek({ weekly: s.weekly, hours: s.hours }) : d.weekly;
  for (const day of ["0", "1", "2", "3", "4", "5", "6"] as Weekday[]) {
    const cells = Array.isArray(usual[day]) ? sortCells(usual[day]!) : [];
    if (cells.length) weekly[day] = cells;
  }
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  const dates: Showings["dates"] = {};
  for (const [key, cells] of Object.entries(s?.dates ?? {}).sort().slice(-200)) {
    if (date(key) && key >= yesterday && Array.isArray(cells)) dates[key] = sortCells(cells);
  }
  return {
    enabled: s?.enabled === true,
    slotMinutes: [15, 30, 45, 60].includes(Number(s?.slotMinutes)) ? Number(s?.slotMinutes) : d.slotMinutes,
    weekly,
    dates,
    blocked: [...new Set((s?.blocked ?? []).map(date).filter((x): x is string => Boolean(x)))].sort().slice(-200),
    minNoticeHours: between(s?.minNoticeHours, 0, 168, d.minNoticeHours),
    daysAhead: between(s?.daysAhead, 1, 90, d.daysAhead),
    email: cleanTemplate(s?.email, d.email),
  };
}

// An emptied subject or plain text goes back to the original wording; an emptied designed (HTML)
// version stays empty, which means plain text only.
function cleanTemplate(t: Partial<EmailTemplate> | undefined, d: EmailTemplate): EmailTemplate {
  const both = (pick: (l: "fr" | "en") => string) => ({ fr: pick("fr"), en: pick("en") });
  return {
    subject: both((l) => orDefault(t?.subject?.[l], 200, d.subject[l])),
    body: both((l) => orDefault(t?.body?.[l], 4000, d.body[l])),
    html: both((l) => str(t?.html?.[l] ?? d.html[l], 60000)),
  };
}

function cleanFaq(f: Partial<Faq> | undefined): Faq {
  const items = (Array.isArray(f?.items) ? f.items : DEFAULT_CONTENT.faq.items)
    .map((it, i) => ({
      id: str(it?.id, 60) || `faq-${Date.now()}-${i}`,
      q: { fr: str(it?.q?.fr, 300), en: str(it?.q?.en, 300) },
      a: { fr: str(it?.a?.fr, 2000), en: str(it?.a?.en, 2000) },
    }))
    .slice(0, 80);
  return { enabled: f?.enabled === true, items };
}

function cleanSun(s: Partial<SunSettings> | undefined): SunSettings {
  const views: SunSettings["views"] = {};
  for (const [key, src] of Object.entries(s?.views ?? {})) if (/^(top|right|bottom|left):[1-7]$/.test(key) && validSrc(src)) views[key] = src;
  return { enabled: s?.enabled !== false, topFacing: between(s?.topFacing, 0, 359, DEFAULT_CONTENT.sun.topFacing), views };
}

function cleanEmails(e: Partial<AutoEmails> | undefined): AutoEmails {
  const d = DEFAULT_CONTENT.emails;
  return {
    autoReply: { enabled: e?.autoReply?.enabled !== false, ...cleanTemplate(e?.autoReply, d.autoReply) },
    followUp: { enabled: e?.followUp?.enabled !== false, days: between(e?.followUp?.days, 1, 14, d.followUp.days), ...cleanTemplate(e?.followUp, d.followUp) },
    weekly: { enabled: e?.weekly?.enabled !== false },
    morning: { enabled: e?.morning?.enabled !== false },
    cheatSheet: { enabled: e?.cheatSheet?.enabled !== false },
    adobeReminder: { enabled: e?.adobeReminder?.enabled !== false },
    testMode: e?.testMode !== false,
    testAddresses: [...new Set((Array.isArray(e?.testAddresses) ? e.testAddresses : []).map((x) => str(x, 200).trim().toLowerCase()).filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)))].slice(0, 20),
    emailOutsideLeads: e?.emailOutsideLeads === true,
  };
}

function cleanPromo(p: Partial<Promo> | undefined, suiteIds: Set<string>): Promo {
  const d = DEFAULT_CONTENT.promo;
  const bi = (v: Partial<Bilingual> | undefined, fallback: Bilingual): Bilingual => ({ fr: str(v?.fr, 300) || fallback.fr, en: str(v?.en, 300) || fallback.en });
  const start = date(p?.start);
  const end = date(p?.end);
  return {
    enabled: p?.enabled !== false,
    ...(start ? { start } : {}),
    ...(end ? { end } : {}),
    kicker: bi(p?.kicker, d.kicker),
    big: bi(p?.big, d.big),
    sub: bi(p?.sub, d.sub),
    fine: { fr: str(p?.fine?.fr, 300), en: str(p?.fine?.en, 300) },
    cta: bi(p?.cta, d.cta),
    tab: bi(p?.tab, d.tab),
    ...(validSrc(p?.photo) ? { photo: p!.photo } : {}),
    types: UNIT_TYPES.filter((t) => p?.types?.includes(t)),
    suites: [...new Set((p?.suites ?? []).map(String).filter((id) => suiteIds.has(id)))],
    showTab: p?.showTab !== false,
    showBand: p?.showBand === true,
  };
}

export async function saveSiteContent(content: SiteContent): Promise<{ ok: boolean; content?: SiteContent }> {
  await requireAdmin();
  try {
    const cleaned = clean(content);
    if (!cleaned.photos.hero.length) cleaned.photos.hero = DEFAULT_CONTENT.photos.hero;
    await saveContent(cleaned);
    return { ok: true, content: cleaned };
  } catch (err) {
    console.error("[admin] save failed", err);
    return { ok: false };
  }
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const MAX_UPLOAD = 15 * 1024 * 1024;

// Stores an uploaded image or PDF and records it in the library.
export async function uploadFile(formData: FormData): Promise<{ ok: boolean; src?: string; error?: string }> {
  await requireAdmin();
  const file = formData.get("file");
  if (!(file instanceof File) || !EXT[file.type]) return { ok: false, error: "Only JPG, PNG, WebP or PDF files." };
  if (file.size > MAX_UPLOAD) return { ok: false, error: "File is larger than 15 MB." };
  const name = `${Date.now()}-${randomBytes(3).toString("hex")}.${EXT[file.type]}`;
  try {
    await putFile(`media/${name}`, Buffer.from(await file.arrayBuffer()), file.type);
    const src = `/api/media/${name}`;
    const current = await getContent();
    await saveContent({ ...current, library: [{ src, name: file.name.slice(0, 120), type: file.type, uploadedAt: new Date().toISOString() }, ...current.library] });
    return { ok: true, src };
  } catch (err) {
    console.error("[admin] upload failed", err);
    return { ok: false, error: "Upload failed. Check the storage settings." };
  }
}
