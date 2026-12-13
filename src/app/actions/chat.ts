"use server";

import Anthropic from "@anthropic-ai/sdk";
import { claude } from "@/lib/claude";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { headers } from "next/headers";
import { z } from "zod";
import { recordAiUsage } from "@/lib/aiUsage";
import { ADDRESS, PHONE_MAIN_DISPLAY } from "@/data/building";
import { liveUnits, scheduleState, todayInMontreal } from "@/data/content";
import { dictionaries } from "@/i18n/dictionaries";
import { isAdmin } from "@/lib/adminAuth";
import { readFaqSuggestions, saveFaqSuggestions, suggestFaqAnswers, type FaqSuggestion } from "@/lib/briefs";
import { readChatLog, removeChat, logChat, type ChatEntry } from "@/lib/chatLog";
import { getContent } from "@/lib/content";
import { getOfficeHours } from "@/lib/officeHours";
import { countEvent, recentCounts } from "@/lib/stats";

// The website's chat assistant: answers from the FAQ written in the admin plus live facts (suites
// available, prices, promotion, hours). Uses Claude; needs ANTHROPIC_API_KEY.

export type ChatTurn = { role: "user" | "assistant"; text: string };
export type ChatAction = "none" | "book" | "contact" | "apply";
export type ChatResult = { ok: true; reply: string; action: ChatAction } | { ok: false; error: "off" | "busy" | "limit" | "failed" };

const Reply = z.object({
  reply: z.string().describe("The answer to show the visitor: short, friendly, in the visitor's language. Plain text, no markdown."),
  action: z
    .enum(["none", "book", "contact", "apply"])
    .describe("A button to show under the answer: book = request a showing (opens the inquiry form; they then get an email with their booking link), contact = send a question to the leasing team, apply = apply now, none = no button."),
  answered: z.boolean().describe("false if the FAQ and facts didn't contain the answer."),
});

const MAX_TURNS = 12; // visitor messages per conversation
const MAX_CHARS = 600; // per message
const PER_IP = 30; // messages per visitor per hour
const PER_DAY = 600; // messages per day for the whole site (keeps the cost bounded)

// Best effort per-visitor limit (resets when the server restarts).
const recent = new Map<string, number[]>();
function tooMany(ip: string) {
  const now = Date.now();
  const list = (recent.get(ip) ?? []).filter((t) => now - t < 3600e3);
  list.push(now);
  recent.set(ip, list);
  if (recent.size > 5000) recent.clear();
  return list.length > PER_IP;
}

export async function askElora(history: ChatTurn[], lang: "fr" | "en"): Promise<ChatResult> {
  const content = await getContent();
  if (!content.faq.enabled || !process.env.ANTHROPIC_API_KEY) return { ok: false, error: "off" };
  lang = lang === "fr" ? "fr" : "en";

  // Only keep a clean, short conversation that starts and ends with the visitor.
  const turns = (Array.isArray(history) ? history : [])
    .filter((t) => (t?.role === "user" || t?.role === "assistant") && typeof t.text === "string" && t.text.trim())
    .slice(-2 * MAX_TURNS)
    .map((t) => ({ role: t.role, text: t.text.trim().slice(0, MAX_CHARS) }));
  while (turns.length && turns[0].role !== "user") turns.shift();
  const question = turns.at(-1);
  if (!question || question.role !== "user") return { ok: false, error: "failed" };
  if (turns.filter((t) => t.role === "user").length > MAX_TURNS) return { ok: false, error: "limit" };

  const ip = ((await headers()).get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (tooMany(ip)) return { ok: false, error: "busy" };
  const [today] = await recentCounts(1);
  if ((today?.counts.chat ?? 0) >= PER_DAY) return { ok: false, error: "busy" };

  try {
    const client = claude();
    const response = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 2000,
      // If the request is ever declined, the API retries it on a fallback model by itself.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      cache_control: { type: "ephemeral" },
      system: await systemPrompt(),
      output_config: { effort: "low", format: betaZodOutputFormat(Reply) },
      messages: turns.map((t) => ({ role: t.role, content: t.text })),
    });
    await recordAiUsage("chat", response.usage);
    const out = response.parsed_output;
    if (response.stop_reason === "refusal" || !out) return { ok: false, error: "failed" };
    await Promise.all([
      countEvent("chat"),
      logChat({ at: new Date().toISOString(), lang, question: question.text, reply: out.reply, answered: out.answered }),
    ]);
    return { ok: true, reply: out.reply, action: out.action };
  } catch (err) {
    console.error("[chat] failed", err);
    return { ok: false, error: err instanceof Anthropic.RateLimitError ? "busy" : "failed" };
  }
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hhmm = (h: number, m: number) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;

// The rules, the FAQ and today's facts. Built from the admin's content, so edits apply right away.
async function systemPrompt() {
  const content = await getContent();
  const types = dictionaries.en.types;
  const faq = content.faq.items
    .filter((f) => (f.q.en || f.q.fr) && (f.a.en || f.a.fr))
    .map((f) => `Q (EN): ${f.q.en}\nQ (FR): ${f.q.fr}\nA (EN): ${f.a.en}\nA (FR): ${f.a.fr}`)
    .join("\n\n");
  const open = liveUnits(content.suites).filter((u) => ["available", "soon"].includes(content.suites[u.id]?.status ?? ""));
  const suites = open
    .map((u) => {
      const s = content.suites[u.id] ?? {};
      const price = s.price ? `$${s.price}/month` : `from $${content.prices[u.type]}/month`;
      const when = s.status === "soon" ? "coming soon" : s.availableOn && s.availableOn > todayInMontreal() ? `free from ${s.availableOn}` : "free now";
      return `- Suite ${u.id}: ${types[u.type]}, ${u.beds} bed / ${u.baths} bath, ${u.sqft} sq ft, floor ${u.floor}, ${price}, ${when}`;
    })
    .join("\n");
  const p = content.promo;
  const promo = scheduleState(p) === "live" ? `${p.kicker.en} ${p.big.en} ${p.sub.en}${p.fine.en ? ` (${p.fine.en})` : ""}${p.end ? `, until ${p.end}` : ""}` : "none right now";
  const hours = (await getOfficeHours()).periods.map((x) => `${DAYS[x.open.day]} ${hhmm(x.open.hour, x.open.minute)}-${x.close ? hhmm(x.close.hour, x.close.minute) : "?"}`).join(", ");

  return `You are the assistant on the website of Elora MTL, a new rental building at ${ADDRESS}. You answer visitors' questions about the building, the suites and the neighbourhood, in a warm, brief, professional way.

Rules:
- Answer only from the FAQ and the facts below. If they don't contain the answer, say you don't have that information and offer to pass the question to the leasing team (action "contact"); set answered to false. Never guess or invent details, prices, policies or availability.
- Never promise anything that isn't written below (discounts, approvals, exceptions, legal or lease terms). For those, offer the leasing team.
- Answer in the language the visitor writes in (French or English). Keep answers to 1-3 short sentences, plain text without markdown.
- When someone shows interest in visiting, explain that they send the inquiry form and get an email with a button to book their showing (action "book"). Showings can only be booked from that email. When they want to rent, "apply". Otherwise "none", unless the leasing team is needed ("contact").
- Stay on topic. If asked about unrelated things, politely bring the conversation back to Elora.

Contact: phone and WhatsApp ${PHONE_MAIN_DISPLAY}. Office hours: ${hours || "by appointment"} (evenings and weekends by appointment).
Today is ${todayInMontreal()}.

Suites available now or soon (other suites are rented):
${suites || "- none listed right now; the leasing team can tell them about upcoming availability"}
Starting prices by type: ${Object.entries(content.prices).map(([k, v]) => `${types[k as keyof typeof types]} from $${v}/month`).join(", ")}.
Current promotion: ${promo}.

Building features (true for the building; use them to answer): ${Object.values(dictionaries.en.amenities.items).map((a) => `${a.title.replace(/\s*:$/, "")}: ${a.text}`).join(" ")}
In every suite: ${dictionaries.en.amenities.suiteItems.join("; ")}.

FAQ:
${faq}`;
}

// ---- Admin ----

export async function chatStatus(): Promise<{ aiReady: boolean } | null> {
  if (!(await isAdmin())) return null;
  return { aiReady: Boolean(process.env.ANTHROPIC_API_KEY) };
}

// Admin "Test the chat": one tiny request to Claude, with the reason in plain English if it fails.
export async function testChat(): Promise<{ ok: boolean; message: string } | null> {
  if (!(await isAdmin())) return null;
  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, message: "No AI key on the server. Add ANTHROPIC_API_KEY in Amplify (Hosting → Environment variables), then redeploy." };
  try {
    const client = claude();
    const response = await client.messages.create({ model: "claude-opus-5-5", max_tokens: 16, messages: [{ role: "user", content: "Reply with OK." }] });
    await recordAiUsage("test", response.usage);
    return { ok: true, message: "The AI answered. The chat is working." };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const why =
      err instanceof Anthropic.AuthenticationError
        ? "Anthropic didn't accept the AI key. If your key starts with sk-ant-usr, add ANTHROPIC_WORKSPACE_ID (your workspace ID, wrkspc_…) in Amplify and redeploy. Otherwise copy the key again from console.anthropic.com (API keys), paste it in Amplify without spaces, and redeploy."
        : /credit balance|billing/i.test(raw)
          ? "Your Anthropic account has no credit. Add credit at console.anthropic.com → Billing (it can take a few minutes to start working)."
          : err instanceof Anthropic.PermissionDeniedError
            ? "This key isn't allowed to use the AI model. Check the key's workspace and limits in console.anthropic.com."
            : err instanceof Anthropic.NotFoundError
              ? "The AI model isn't available to this account."
              : err instanceof Anthropic.RateLimitError
                ? "Too many requests right now, or a spending limit was reached. Check Limits in console.anthropic.com."
                : err instanceof Anthropic.APIConnectionError
                  ? "The server couldn't reach the AI service. Try again in a minute."
                  : "The AI service returned an error.";
    return { ok: false, message: `${why} (Details: ${raw.slice(0, 300)})` };
  }
}

// Suggested FAQ answers (drafted each Monday from the questions the chat couldn't answer).
export async function listFaqSuggestions(): Promise<FaqSuggestion[] | null> {
  if (!(await isAdmin())) return null;
  return readFaqSuggestions();
}

export async function draftFaqNow(): Promise<{ added: number; list: FaqSuggestion[] } | { error: string } | null> {
  if (!(await isAdmin())) return null;
  if (!process.env.ANTHROPIC_API_KEY) return { error: "The AI key isn't set up yet." };
  try {
    const added = await suggestFaqAnswers();
    return { added, list: await readFaqSuggestions() };
  } catch (err) {
    console.error("[chat] FAQ drafts", err);
    return { error: "The AI didn't answer. Try again in a moment." };
  }
}

// Removes a suggestion once approved (added to the FAQ in the admin) or dismissed, along with the
// unanswered questions it covered.
export async function closeFaqSuggestion(id: string): Promise<{ list: FaqSuggestion[]; log: ChatEntry[] } | null> {
  if (!(await isAdmin())) return null;
  const list = await readFaqSuggestions();
  const done = list.find((s) => s.id === String(id));
  const rest = list.filter((s) => s.id !== String(id));
  await saveFaqSuggestions(rest);
  let log = await readChatLog();
  for (const f of done?.from ?? []) log = await removeChat(f.at);
  return { list: rest, log };
}

export async function listChats(): Promise<ChatEntry[] | null> {
  if (!(await isAdmin())) return null;
  return readChatLog();
}

export async function dismissChat(at: string): Promise<ChatEntry[] | null> {
  if (!(await isAdmin())) return null;
  return removeChat(String(at));
}
