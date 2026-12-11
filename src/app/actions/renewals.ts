"use server";

import Anthropic from "@anthropic-ai/sdk";
import { claude, detail } from "@/lib/claude";
import { logActivity } from "@/lib/activity";
import { isAdmin } from "@/lib/adminAuth";
import { changeLead, readLeads, type Lead } from "@/lib/leads";
import { readRoll, readRollSettings, rowsForUnit } from "@/lib/rentRoll";
import { UNITS } from "@/data/building";

// The lease renewal assistant in the admin: a chat with the team's own Claude agent (Managed Agents):
// the Elora renewal agent, or RENEWAL_AGENT_ID; its environment is RENEWAL_ENVIRONMENT_ID, or the
// account's only environment when that isn't set. Anthropic runs the agent;
// the page sends staff messages and checks for its replies every couple of seconds, so a long answer
// never times the website out.

export type RenewalMessage = { id: string; role: "staff" | "agent"; text: string; at: string };
export type RenewalRequest = { id: string; tool: string; detail: string }; // the agent asks to use a tool
export type RenewalTranscript = { messages: RenewalMessage[]; requests: RenewalRequest[]; status: string; error?: string };

const SESSION = /^sesn_[A-Za-z0-9]+$/;
const ELORA_RENEWAL_AGENT = "agent_01W9z5L5BSYFSstuZV2F1TQQ";
const config = () => ({ agent: process.env.RENEWAL_AGENT_ID || ELORA_RENEWAL_AGENT, environment: process.env.RENEWAL_ENVIRONMENT_ID ?? "" });

// The vault(s) holding the agent's logins (e.g. Google Drive for the rent roll). A login only works
// when its MCP server URL is one the agent uses. RENEWAL_VAULT_IDS (vlt_…, comma-separated) wins;
// otherwise every vault with a matching login, or the account's only vault.
export type DriveCheck = {
  servers: { name: string; url: string }[];
  vaults: { id: string; name: string; logins: { url: string; kind: string; matches: boolean; expired: boolean }[] }[];
  picked: string[];
  pinned: boolean;
  error?: string;
};
const sameUrl = (a: string, b: string) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();

async function driveCheck(client: Anthropic): Promise<DriveCheck> {
  const pinnedIds = (process.env.RENEWAL_VAULT_IDS ?? "").split(",").map((v) => v.trim()).filter((v) => /^vlt_\w+$/.test(v));
  const check: DriveCheck = { servers: [], vaults: [], picked: pinnedIds, pinned: pinnedIds.length > 0 };
  try {
    const agent = await client.beta.agents.retrieve(config().agent);
    check.servers = (agent.mcp_servers ?? []).map((m) => ({ name: m.name, url: m.url }));
    for await (const vault of client.beta.vaults.list()) {
      if (vault.archived_at) continue;
      const logins: DriveCheck["vaults"][number]["logins"] = [];
      for await (const cred of client.beta.vaults.credentials.list(vault.id)) {
        if (cred.archived_at) continue;
        const url = "mcp_server_url" in cred.auth ? cred.auth.mcp_server_url : "";
        const expiresAt = "expires_at" in cred.auth ? cred.auth.expires_at : null;
        const refreshable = "refresh" in cred.auth && !!cred.auth.refresh;
        logins.push({
          url,
          kind: cred.auth.type,
          matches: !!url && check.servers.some((m) => sameUrl(m.url, url)),
          expired: !!expiresAt && !refreshable && new Date(expiresAt).getTime() < Date.now(),
        });
      }
      check.vaults.push({ id: vault.id, name: vault.display_name, logins });
    }
  } catch (err) {
    console.error("[renewals] drive check", err);
    check.error = detail(err);
  }
  if (!check.pinned) {
    const matching = check.vaults.filter((v) => v.logins.some((l) => l.matches)).map((v) => v.id);
    check.picked = matching.length ? matching : check.vaults.length === 1 ? [check.vaults[0].id] : [];
  }
  return check;
}

// For the admin: which logins the agent's conversations get, in plain words.
export async function renewalConnection(): Promise<DriveCheck | null> {
  if (!(await isAdmin()) || !process.env.ANTHROPIC_API_KEY) return null;
  return driveCheck(claude());
}

// The rows of the website's copy of the rent roll for the suites a message names, so the agent
// has them even when it can't open the sheet. Added to the message; the chat doesn't show it.
const ROLL_NOTE = "[Rent roll from the website";
async function rollFor(message: string): Promise<string | null> {
  const ids = new Set(UNITS.map((u) => u.id));
  const units = [...new Set(message.match(/\b[1-7]\d{2}\b/g) ?? [])].filter((u) => ids.has(u)).slice(0, 10);
  if (!units.length) return null;
  const [roll, settings] = await Promise.all([readRoll(), readRollSettings()]);
  if (!roll) return null;
  const parts = units.flatMap((u) => rowsForUnit(roll, settings, u).map((row, i, all) => `Unit ${u}${all.length > 1 ? ` (row ${i + 1} of ${all.length})` : ""}:\n${row}`));
  if (!parts.length) return null;
  const when = new Date(roll.syncedAt).toLocaleString("en-CA", { timeZone: "America/Montreal", dateStyle: "medium", timeStyle: "short" });
  return `${ROLL_NOTE}: the "${roll.tab}" tab of the team's Google Sheet, copied ${when} (Montréal time). Each line is "column letter, header: value". Use it for these units instead of opening the sheet.]\n\n${parts.join("\n\n")}`;
}

// The environment to run sessions in: the one set in Amplify, or the account's only one.
async function environmentId(client: Anthropic): Promise<string | null> {
  const set = config().environment;
  if (set) return set;
  const found: string[] = [];
  for await (const env of client.beta.environments.list()) {
    if (!env.archived_at) found.push(env.id);
    if (found.length > 1) return null;
  }
  return found[0] ?? null;
}
const explain = (err: unknown) => `${reason(err)} (Details: ${detail(err)})`;
const reason = (err: unknown) =>
  err instanceof Anthropic.AuthenticationError
    ? "Anthropic didn't accept the AI key. If it starts with sk-ant-usr, also add ANTHROPIC_WORKSPACE_ID (wrkspc_…) in Amplify; otherwise check ANTHROPIC_API_KEY."
    : err instanceof Anthropic.NotFoundError
      ? "The agent or its environment wasn't found. Check RENEWAL_AGENT_ID and RENEWAL_ENVIRONMENT_ID (same Anthropic workspace as the AI key)."
      : err instanceof Anthropic.PermissionDeniedError
        ? "This AI key isn't allowed to use the agent. Check the key's workspace in console.anthropic.com."
        : err instanceof Anthropic.RateLimitError
          ? "Too many requests right now. Try again in a minute."
          : "The agent couldn't be reached. Try again in a moment.";

export async function renewalSetup(): Promise<{ ready: boolean; missing: string[] } | null> {
  if (!(await isAdmin())) return null;
  const { agent, environment } = config();
  const missing = [!process.env.ANTHROPIC_API_KEY && "ANTHROPIC_API_KEY", !agent && "RENEWAL_AGENT_ID"].filter(Boolean) as string[];
  // Without RENEWAL_ENVIRONMENT_ID, the account must have exactly one environment.
  if (!missing.length && !environment) {
    const found = await environmentId(claude()).catch(() => null);
    if (!found) missing.push("RENEWAL_ENVIRONMENT_ID");
  }
  return { ready: !missing.length, missing };
}

// A new conversation with the agent.
export async function startRenewalChat(): Promise<{ ok: true; sessionId: string } | { ok: false; error: string }> {
  if (!(await isAdmin())) return { ok: false, error: "Please sign in again." };
  const { agent } = config();
  try {
    const client = claude();
    const environment = await environmentId(client);
    if (!environment) return { ok: false, error: "Add RENEWAL_ENVIRONMENT_ID (env_…) in Amplify: your Anthropic account has more than one environment, or none." };
    const vaults = (await driveCheck(client)).picked;
    const session = await client.beta.sessions.create({
      agent,
      environment_id: environment,
      ...(vaults.length ? { vault_ids: vaults } : {}),
      title: `Elora renewals · ${new Date().toLocaleDateString("en-CA", { timeZone: "America/Montreal" })}`,
    });
    return { ok: true, sessionId: session.id };
  } catch (err) {
    console.error("[renewals] start", err);
    return { ok: false, error: explain(err) };
  }
}

export async function sendRenewalMessage(sessionId: string, text: string): Promise<{ ok: boolean; error?: string }> {
  if (!(await isAdmin())) return { ok: false, error: "Please sign in again." };
  const message = String(text ?? "").trim().slice(0, 8000);
  if (!SESSION.test(sessionId) || !message) return { ok: false, error: "Type a message first." };
  try {
    const roll = await rollFor(message);
    const content = [{ type: "text" as const, text: message }, ...(roll ? [{ type: "text" as const, text: roll }] : [])];
    await claude().beta.sessions.events.send(sessionId, { events: [{ type: "user.message", content }] });
    return { ok: true };
  } catch (err) {
    console.error("[renewals] send", err);
    return { ok: false, error: explain(err) };
  }
}

// The conversation so far, the agent's state, and any tool it's waiting for permission to use.
export async function renewalTranscript(sessionId: string): Promise<RenewalTranscript | null> {
  if (!(await isAdmin()) || !SESSION.test(sessionId)) return null;
  const client = claude();
  try {
    const messages: RenewalMessage[] = [];
    const asked = new Map<string, RenewalRequest>();
    const answered = new Set<string>();
    let error: string | undefined;
    for await (const e of client.beta.sessions.events.list(sessionId)) {
      if (e.type === "user.message" || e.type === "agent.message") {
        const text = e.content.map((b) => (b.type === "text" && !b.text.startsWith(ROLL_NOTE) ? b.text : "")).join("");
        if (text.trim()) messages.push({ id: e.id, role: e.type === "user.message" ? "staff" : "agent", text, at: e.processed_at ?? "" });
      } else if ((e.type === "agent.tool_use" || e.type === "agent.mcp_tool_use") && e.evaluated_permission === "ask") {
        asked.set(e.id, { id: e.id, tool: e.name, detail: JSON.stringify(e.input).slice(0, 300) });
      } else if (e.type === "user.tool_confirmation") {
        answered.add(e.tool_use_id);
      } else if (e.type === "session.error") {
        error = "The agent ran into a problem. Try again, or start a new conversation.";
      }
    }
    const session = await client.beta.sessions.retrieve(sessionId);
    return { messages, requests: [...asked.values()].filter((r) => !answered.has(r.id)), status: session.status, ...(error ? { error } : {}) };
  } catch (err) {
    console.error("[renewals] transcript", err);
    return { messages: [], requests: [], status: "error", error: explain(err) };
  }
}

// Staff allow or refuse a tool the agent asked to use.
export async function answerRenewalRequest(sessionId: string, toolUseId: string, allow: boolean): Promise<boolean> {
  if (!(await isAdmin()) || !SESSION.test(sessionId) || !/^[\w-]+$/.test(toolUseId)) return false;
  try {
    await claude().beta.sessions.events.send(sessionId, { events: [{ type: "user.tool_confirmation", tool_use_id: toolUseId, result: allow ? "allow" : "deny" }] });
    return true;
  } catch (err) {
    console.error("[renewals] confirm", err);
    return false;
  }
}

// Keeps a letter the agent wrote on a leased tenant's card.
export async function saveRenewalToTenant(leadId: string, text: string, title: string): Promise<Lead[] | null> {
  if (!(await isAdmin())) return null;
  const lead = (await readLeads()).find((l) => l.id === String(leadId));
  const body = String(text ?? "").slice(0, 20000);
  if (!lead || !body.trim()) return null;
  const entry = { at: new Date().toISOString(), title: String(title ?? "Renewal letter").slice(0, 120), text: body };
  const leads = await changeLead(lead.id, { renewals: [entry, ...(lead.renewals ?? [])].slice(0, 30) });
  if (leads) await logActivity({ leadId: lead.id, name: lead.name, what: `Saved a renewal letter (${entry.title})`, by: "you" });
  return leads;
}
