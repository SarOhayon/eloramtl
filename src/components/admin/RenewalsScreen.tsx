"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { answerRenewalRequest, renewalConnection, renewalSetup, renewalTranscript, saveRenewalToTenant, sendRenewalMessage, startRenewalChat, type DriveCheck, type RenewalTranscript } from "@/app/actions/renewals";
import { listLeads } from "@/app/actions/leads";
import type { Lead } from "@/lib/leads";
import { RenewIcon } from "./AdminIcons";
import { ScreenTitle, field, softBtn, type Update } from "./ui";
import type { SiteContent } from "@/data/content";
import { AdobeReminderCard } from "./AdobeReminderCard";

const KEY = "elora-renewal-session";
const EXAMPLES = [
  "Draft a renewal offer letter for suite 304, starting July 1, with a 3% increase.",
  "Which leases end in the next 6 months?",
  "Rédige la lettre de renouvellement en français pour le logement 211.",
];
const when = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Montreal" });

// A letter as a branded PDF (POSTed so long letters fit). On phones it opens the share sheet.
export async function downloadLetter(text: string, title: string) {
  const form = new FormData();
  form.set("text", text);
  form.set("title", title);
  const res = await fetch("/admin/letter.pdf", { method: "POST", body: form });
  if (!res.ok) throw new Error(String(res.status));
  const file = new File([await res.blob()], `Elora-${title.replace(/[^\w.-]+/g, "-").slice(0, 60)}.pdf`, { type: "application/pdf" });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title }).catch(() => {});
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// A title for the letter: its first heading or line.
const titleOf = (text: string) => (text.split("\n").find((l) => l.trim())?.replace(/^#+\s*|\*\*/g, "").trim().slice(0, 80) || "Renewal letter");

// The team's lease renewal agent, as a chat in the admin.
export function RenewalsScreen({ start = "", content, update }: { start?: string; content: SiteContent; update: Update }) {
  const [setup, setSetup] = useState<{ ready: boolean; missing: string[] } | null>(null);
  // The conversation in progress on this computer (its id is all the page keeps).
  const [sessionId, setSessionId] = useState(() => {
    try {
      return typeof window === "undefined" ? "" : (localStorage.getItem(KEY) ?? "");
    } catch {
      return "";
    }
  });
  const [chat, setChat] = useState<RenewalTranscript | null>(null);
  const [draft, setDraft] = useState(start);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const [tenants, setTenants] = useState<Lead[]>([]);
  const bottom = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async (id: string) => {
    const t = await renewalTranscript(id);
    if (t) {
      setChat(t);
      if (t.error) setError(t.error);
    }
    return t;
  }, []);

  useEffect(() => {
    renewalSetup().then(setSetup);
    listLeads().then((l) => l && setTenants(l.filter((x) => x.status === "leased")));
    if (sessionId)
      renewalTranscript(sessionId).then((t) => {
        if (!t) return;
        setChat(t);
        if (t.error) setError(t.error);
        if (t.status === "running") setWaiting(true);
      });
    // Only when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While the agent works, check for its reply every 2 seconds.
  useEffect(() => {
    if (!waiting || !sessionId) return;
    const timer = window.setInterval(async () => {
      const t = await refresh(sessionId);
      if (t && t.status !== "running" && t.status !== "rescheduling") setWaiting(false);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [waiting, sessionId, refresh]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chat?.messages.length, waiting]);

  const send = async (text: string) => {
    if (!text.trim()) return;
    setBusy(true);
    setError("");
    let id = sessionId;
    if (!id) {
      const res = await startRenewalChat();
      if (!res.ok) {
        setError(res.error);
        setBusy(false);
        return;
      }
      id = res.sessionId;
      setSessionId(id);
      try {
        localStorage.setItem(KEY, id);
      } catch {}
    }
    setChat((c) => ({ messages: [...(c?.messages ?? []), { id: `local-${Date.now()}`, role: "staff", text, at: new Date().toISOString() }], requests: c?.requests ?? [], status: "running" }));
    const res = await sendRenewalMessage(id, text);
    if (res.ok) {
      setDraft("");
      setWaiting(true);
    } else setError(res.error ?? "Couldn't send it.");
    setBusy(false);
  };

  const fresh = () => {
    try {
      localStorage.removeItem(KEY);
    } catch {}
    setSessionId("");
    setChat(null);
    setError("");
    setWaiting(false);
  };

  return (
    <>
      <ScreenTitle
        icon={<RenewIcon className="size-5" />}
        title="Lease renewals"
        help="Your renewal agent, for the whole team. Ask it to draft renewal offer letters (French or English), then download each one as a PDF on the ELORA MTL letterhead or save it on the tenant’s card. Always read a letter before sending it."
      />
      <AdobeReminderCard
        enabled={content.emails.adobeReminder.enabled}
        testMode={content.emails.testMode}
        onEnabled={(on) => update((c) => ({ ...c, emails: { ...c.emails, adobeReminder: { enabled: on } } }))}
      />
      {setup && !setup.ready && (
        <p className="mb-4 rounded-md bg-gold-light/60 px-4 py-3 text-brown">
          To connect your renewal agent, add {setup.missing.map((m) => <code key={m} className="mx-1 rounded bg-white px-1.5 py-0.5 text-sm ring-1 ring-sand">{m}</code>)} in Amplify (Hosting → Environment variables), then redeploy. The agent ID starts with “agent_”, the environment ID with “env_” (both in console.anthropic.com → Managed Agents).
        </p>
      )}
      {setup?.ready && <DriveStatus />}

      <section className="overflow-hidden rounded-lg bg-cream shadow-xl shadow-brown/10 ring-1 ring-sand">
        <div className="flex items-center justify-between gap-3 border-t-2 border-gold bg-brown px-5 py-4 text-cream">
          <div>
            <p className="font-display text-2xl leading-none tracking-[0.2em]">ELORA</p>
            <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-cream/70">Lease renewal assistant</p>
          </div>
          <button onClick={fresh} className="rounded-full px-4 py-2 text-sm ring-1 ring-cream/30 transition hover:bg-white/10">
            New conversation
          </button>
        </div>

        <div className="max-h-[62svh] min-h-[340px] space-y-4 overflow-y-auto bg-cream-deep px-4 py-5 sm:px-6">
          {!chat?.messages.length && (
            <div className="py-6 text-center">
              <p className="font-display text-2xl text-ink">What renewal do you need?</p>
              <p className="mt-1 text-sm text-brown-soft">Try one of these, or write your own.</p>
              <div className="mx-auto mt-4 flex max-w-2xl flex-wrap justify-center gap-2">
                {EXAMPLES.map((e) => (
                  <button key={e} onClick={() => setDraft(e)} className="rounded-full bg-cream px-4 py-2 text-left text-sm text-brown ring-1 ring-sand transition hover:ring-gold">
                    {e}
                  </button>
                ))}
              </div>
            </div>
          )}
          {chat?.messages.map((m) =>
            m.role === "staff" ? (
              <div key={m.id} className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-lg rounded-tr-sm bg-action px-4 py-3 text-white">
                {m.text}
              </div>
            ) : (
              <AgentReply key={m.id} text={m.text} at={m.at} tenants={tenants} onTenants={setTenants} />
            ),
          )}
          {chat?.requests.map((r) => (
            <div key={r.id} className="max-w-[85%] rounded-lg bg-gold-light/60 px-4 py-3 text-sm text-brown ring-1 ring-gold/50">
              <p className="font-medium">The agent wants to use “{r.tool}”.</p>
              <p className="mt-1 break-all text-xs text-brown-soft">{r.detail}</p>
              <div className="mt-2 flex gap-2">
                {[true, false].map((allow) => (
                  <button
                    key={String(allow)}
                    className={allow ? "rounded-md bg-action px-3 py-1.5 text-white" : "rounded-md bg-white px-3 py-1.5 ring-1 ring-brown/20"}
                    onClick={async () => {
                      await answerRenewalRequest(sessionId, r.id, allow);
                      setWaiting(true);
                      refresh(sessionId);
                    }}
                  >
                    {allow ? "Allow" : "Deny"}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {waiting && (
            <div className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-3 text-sm text-brown-soft ring-1 ring-sand">
              {[0, 1, 2].map((d) => (
                <span key={d} className="size-1.5 animate-bounce rounded-full bg-gold" style={{ animationDelay: `${d * 0.15}s` }} />
              ))}
              <span className="ml-1">The agent is working…</span>
            </div>
          )}
          <div ref={bottom} />
        </div>

        <form
          className="flex items-end gap-2 border-t border-sand bg-cream p-3 sm:p-4"
          onSubmit={(e) => {
            e.preventDefault();
            send(draft);
          }}
        >
          <textarea
            rows={2}
            className={`${field} min-h-12 flex-1 resize-y`}
            placeholder="e.g. Draft the renewal offer for suite 304 (Julien Tremblay), new rent $2,800 from July 1…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(draft);
            }}
            disabled={setup?.ready === false}
          />
          <button disabled={busy || waiting || !draft.trim() || setup?.ready === false} className="rounded-md bg-action px-5 py-3 font-medium text-white transition hover:bg-action-deep disabled:opacity-40">
            {busy ? "Sending…" : "Send"}
          </button>
        </form>
        {error && <p className="border-t border-sand bg-[#f4e1df] px-4 py-2 text-sm text-red-900">{error}</p>}
      </section>
      <p className="mt-2 text-xs text-brown-soft">Ctrl/⌘ + Enter sends. The conversation stays here until you start a new one.</p>
    </>
  );
}

// One reply from the agent, with simple formatting and its actions.
function AgentReply({ text, at, tenants, onTenants }: { text: string; at: string; tenants: Lead[]; onTenants: (l: Lead[]) => void }) {
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const title = titleOf(text);
  return (
    <div className="max-w-[92%] rounded-lg rounded-tl-sm bg-white px-5 py-4 text-brown shadow-sm ring-1 ring-sand">
      <Formatted text={text} />
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-sand pt-3 text-sm">
        <button
          className={softBtn}
          onClick={() => downloadLetter(text, title).catch(() => setMsg("The PDF couldn't be made. Try again."))}
        >
          📄 Download PDF
        </button>
        <select
          className="max-w-xs rounded-md bg-white px-3 py-2 text-sm ring-1 ring-brown/20 focus:outline-none focus:ring-2 focus:ring-gold"
          value=""
          disabled={saving || !tenants.length}
          onChange={async (e) => {
            const id = e.target.value;
            if (!id) return;
            setSaving(true);
            const leads = await saveRenewalToTenant(id, text, title);
            setSaving(false);
            if (leads) {
              onTenants(leads.filter((l) => l.status === "leased"));
              setMsg(`Saved on ${leads.find((l) => l.id === id)?.name}’s card.`);
            } else setMsg("Couldn't save it. Try again.");
          }}
          aria-label="Save to a tenant's card"
        >
          <option value="">{tenants.length ? "Save to tenant’s card…" : "No leased tenants yet"}</option>
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.leasedUnit ? ` · Suite ${t.leasedUnit}` : ""}
            </option>
          ))}
        </select>
        <button className="text-brown-soft underline underline-offset-4" onClick={() => navigator.clipboard?.writeText(text).then(() => setMsg("Copied."))}>
          Copy
        </button>
        {msg && <span className="text-brown">{msg}</span>}
        {at && <span className="ml-auto text-xs text-brown-soft">{when.format(new Date(at))}</span>}
      </div>
    </div>
  );
}

// Headings, bold lines and bullets from the agent's Markdown, without a library.
function Formatted({ text }: { text: string }) {
  const bold = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : p));
  return (
    <div className="space-y-1.5 leading-relaxed">
      {text.split("\n").map((line, i) =>
        /^#{1,3}\s/.test(line) ? (
          <p key={i} className="pt-1 font-display text-xl text-ink">
            {line.replace(/^#{1,3}\s/, "")}
          </p>
        ) : /^\s*[-*•]\s/.test(line) ? (
          <p key={i} className="flex gap-2 pl-1">
            <span className="text-gold">•</span>
            <span>{bold(line.replace(/^\s*[-*•]\s/, ""))}</span>
          </p>
        ) : line.trim() ? (
          <p key={i}>{bold(line)}</p>
        ) : (
          <div key={i} className="h-2" />
        ),
      )}
    </div>
  );
}

// Whether the agent's new conversations get the Google Drive login (kept in a Console vault).
function DriveStatus() {
  const [check, setCheck] = useState<DriveCheck | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const run = () => {
    setCheck(undefined);
    renewalConnection().then(setCheck);
  };
  useEffect(() => {
    renewalConnection().then(setCheck);
  }, []);
  if (check === null) return null;
  if (check === undefined) return <p className="mb-4 text-sm text-brown-soft">Checking the Google Drive connection…</p>;

  const picked = check.vaults.filter((v) => check.picked.includes(v.id));
  const good = picked.some((v) => v.logins.some((l) => l.matches && !l.expired));
  const expired = picked.some((v) => v.logins.some((l) => l.matches && l.expired));
  const message = check.error
    ? `The check couldn’t finish (${check.error}).`
    : good
      ? "Google Drive is connected. New conversations get the login."
      : expired
        ? "The Google Drive login in your vault has expired. Reconnect Google Drive in that vault (console.anthropic.com → Managed Agents → Vaults), then start a new conversation."
        : !check.vaults.length
          ? "No vault was found for this AI key, so the agent has no saved Google Drive login. In console.anthropic.com → Managed Agents → Vaults, create a vault in the same workspace as the key and connect Google Drive in it (the agent’s Drive address is below)."
          : check.vaults.some((v) => v.logins.length)
            ? "Your vault has a login, but not for the Drive address your agent uses (see below). Reconnect Google Drive in the vault using that exact address, or add RENEWAL_VAULT_IDS in Amplify."
            : "Your vault is empty: Google Drive was never connected in it. Open it in console.anthropic.com → Managed Agents → Vaults and connect Google Drive.";

  return (
    <div className={`mb-4 rounded-md px-4 py-3 text-sm ${good ? "bg-white text-brown ring-1 ring-sand" : "bg-gold-light/60 text-brown"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          <span className="mr-1">{good ? "✓" : "⚠"}</span>
          {message}
          {!good && " Or skip Drive: once the Rent roll screen is linked to your sheet, the agent gets each suite’s row with your message."}
        </p>
        <span className="flex gap-3">
          <button onClick={() => setOpen(!open)} className="underline underline-offset-2">{open ? "Hide details" : "Details"}</button>
          <button onClick={run} className="underline underline-offset-2">Check again</button>
        </span>
      </div>
      {open && (
        <div className="mt-3 space-y-2 break-all text-xs text-brown-soft">
          <p>
            <b>Agent’s tools:</b> {check.servers.length ? check.servers.map((m) => `${m.name} (${m.url})`).join(", ") : "none found"}
          </p>
          {check.vaults.length ? (
            check.vaults.map((v) => (
              <p key={v.id}>
                <b>{v.name}</b> <code>{v.id}</code> {check.picked.includes(v.id) ? "· used" : "· not used"}
                {check.pinned && check.picked.includes(v.id) ? " (RENEWAL_VAULT_IDS)" : ""}:{" "}
                {v.logins.length
                  ? v.logins.map((l) => `${l.url || l.kind}${l.matches ? " ✓ matches" : " ✗ no match"}${l.expired ? " (expired)" : ""}`).join(", ")
                  : "no logins"}
              </p>
            ))
          ) : (
            <p>No vaults visible to this AI key.</p>
          )}
          <p>After fixing it, click “New conversation”: a conversation keeps the logins it started with.</p>
        </div>
      )}
    </div>
  );
}
