"use client";

import { useEffect, useState } from "react";
import { adobeReminderInfo, sendAdobeReminderNow, type AdobeReminderInfo } from "@/app/actions/adobeReminder";
import { ADOBE_HTML, ADOBE_SUBJECT } from "@/data/adobeReminderEmail";
import { EMAIL_LOGO_CID, EMAIL_LOGO_PNG_BASE64 } from "@/data/emailLogo";
import { bigBtn, field } from "./ui";

const when = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Montreal" });

// Automatic emails → Adobe e-signature reminder: the email, a button to send one now (works with
// the automatic reminders on or off), recent reminders, and the values the Google script needs.
export function AdobeReminderTools({ enabled, testMode }: { enabled: boolean; testMode: boolean }) {
  const [preview, setPreview] = useState(false);
  const [info, setInfo] = useState<AdobeReminderInfo | null>(null);
  const [unit, setUnit] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState("");
  useEffect(() => {
    adobeReminderInfo().then(setInfo);
  }, []);

  const pick = (u: string) => {
    setUnit(u);
    setResult(null);
    const t = info?.tenants.find((x) => x.unit === u);
    setName(t?.name ?? "");
    setEmail(t?.email ?? "");
  };
  const send = async () => {
    setBusy(true);
    setResult(null);
    const r = await sendAdobeReminderNow({ to: email, name, unit });
    setBusy(false);
    if (!r) return setResult({ ok: false, text: "Please sign in again." });
    setInfo((i) => (i ? { ...i, recent: r.recent } : i));
    setResult(
      !r.ok
        ? { ok: false, text: r.error ?? "It couldn’t be sent." }
        : r.redirected
          ? { ok: true, text: `Test mode is on: it went to ${r.sentTo} instead of ${email.trim()}. (Automatic emails → Test mode.)` }
          : { ok: true, text: `Sent to ${r.sentTo}.` },
    );
  };
  const copy = async (label: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(label);
    setTimeout(() => setCopied(""), 2000);
  };

  return (
    <div className="mt-5">
      {testMode && <p className="rounded-md bg-gold-light/60 px-4 py-2 text-sm text-brown">Test mode is on (top of this page): reminders go to the leasing inbox, except to your test addresses.</p>}
      {!enabled && <p className="mt-2 text-sm text-brown-soft">The Google script sends nothing while this is off. “Send now” below still works.</p>}

      <button className="mt-4 text-sm font-medium text-brown underline underline-offset-4" onClick={() => setPreview(!preview)}>
        {preview ? "Hide the email" : "See the email"}
      </button>
      {preview && (
        <div className="mt-2 overflow-hidden rounded-md ring-1 ring-sand">
          <p className="bg-white px-4 py-2 text-sm text-brown"><span className="text-brown-soft">Subject:</span> {ADOBE_SUBJECT}</p>
          <iframe title="Adobe reminder email" className="h-[640px] w-full bg-[#f4f3f0]" srcDoc={ADOBE_HTML.replace(`cid:${EMAIL_LOGO_CID}`, `data:image/png;base64,${EMAIL_LOGO_PNG_BASE64}`)} />
        </div>
      )}

      <h3 className="mt-6 font-medium text-ink">Send one now</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-[12rem_1fr_1fr_auto] sm:items-end">
        <label className="block">
          <span className="text-sm text-brown-soft">Suite (or just type the email)</span>
          <select className={`${field} mt-1 py-2.5`} value={unit} onChange={(e) => pick(e.target.value)}>
            <option value="">— Pick a suite —</option>
            {info?.tenants.map((t) => (
              <option key={t.unit} value={t.unit}>
                {t.unit}
                {t.name ? ` · ${t.name}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-sm text-brown-soft">Name (for the log)</span>
          <input className={`${field} mt-1 py-2.5`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Tenant’s name" />
        </label>
        <label className="block">
          <span className="text-sm text-brown-soft">Email</span>
          <input className={`${field} mt-1 py-2.5`} type="email" value={email} onChange={(e) => (setEmail(e.target.value), setResult(null))} placeholder="tenant@example.com" />
        </label>
        <button className={`${bigBtn} py-2.5`} disabled={busy || !email.trim()} onClick={send}>
          {busy ? "Sending…" : "Send reminder now"}
        </button>
      </div>
      {unit && !email && <p className="mt-2 text-sm text-brown-soft">No email on file for suite {unit}: type it in.</p>}
      {result && <p className={`mt-3 text-sm ${result.ok ? "text-[#2f5a38]" : "text-red-800"}`}>{result.ok ? "✓ " : "⚠ "}{result.text}</p>}

      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-medium text-brown">Recent reminders {info ? `(${info.recent.length})` : ""}</summary>
        {info?.recent.length ? (
          <ul className="mt-2 divide-y divide-sand rounded-md bg-white text-sm ring-1 ring-sand">
            {info.recent.map((a) => (
              <li key={a.at + a.what} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                <span>
                  <span className="font-medium text-ink">{a.name}</span> <span className="text-brown-soft">· {a.what.replace(/^Adobe e-signature reminder /, "")}</span>
                </span>
                <span className="text-brown-soft">{when.format(new Date(a.at))}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-brown-soft">None yet. Reminders sent here or by the Google script show up in this list.</p>
        )}
      </details>
      <details className="mt-2">
        <summary className="cursor-pointer text-sm font-medium text-brown">Connect the Google script</summary>
        <div className="mt-2 space-y-2 text-sm text-brown">
          <p>In the “Adobe Reminder Email” script (script.google.com, leasing@), put these two values in CONFIG. The key is the same as the Rent roll script’s.</p>
          <p className="flex flex-wrap items-center gap-2">
            <code className="rounded bg-white px-2 py-1 ring-1 ring-sand">BACKEND_URL</code>
            <button className="underline underline-offset-2" onClick={() => copy("url", `${window.location.origin}/api/adobe-reminder`)}>{copied === "url" ? "✓ Copied" : "Copy the address"}</button>
            <code className="rounded bg-white px-2 py-1 ring-1 ring-sand">BACKEND_KEY</code>
            <button className="underline underline-offset-2" disabled={!info} onClick={() => info && copy("key", info.key)}>{copied === "key" ? "✓ Copied" : "Copy the key"}</button>
          </p>
          <p className="text-brown-soft">Keep the key private. Making a new key in Rent roll means pasting it in both scripts again.</p>
        </div>
      </details>
    </div>
  );
}
