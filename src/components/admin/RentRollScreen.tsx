"use client";

import { useEffect, useState } from "react";
import { newRentRollKey, rentRollState, setRentRollColumn, setRentRollUseTypes, type RentRollState } from "@/app/actions/rentRoll";
import { UNITS } from "@/data/building";
import { dictionaries } from "@/i18n/dictionaries";
import { ROLL_FIELDS } from "@/lib/rentRollFields";
import { SheetIcon } from "./AdminIcons";
import { ScreenTitle, Step, Switch, field, softBtn, useNow } from "./ui";

const TYPES = dictionaries.en.types;
const dayOf = (d: string) => new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const ago = (iso: string, now: number) => {
  const min = Math.round((now - new Date(iso).getTime()) / 60000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : min < 60 * 48 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
};
const daysLeft = (end: string, now: number) => Math.round((new Date(`${end}T12:00:00Z`).getTime() - now) / 86400000);

// Québec: for a lease of 12 months or more, a change at renewal is announced 3 to 6 months before it ends.
function noticeBadge(now: number, end?: string) {
  if (!end) return null;
  const d = daysLeft(end, now);
  if (d < 0) return { text: "Ended", tone: "bg-sand/60 text-brown-soft" };
  if (d <= 91) return { text: "Under 3 months", tone: "bg-red-100 text-red-900" };
  if (d <= 183) return { text: "Renewal notice window", tone: "bg-gold-light text-brown" };
  return { text: `${Math.round(d / 30.4)} months left`, tone: "bg-white text-brown-soft ring-1 ring-sand" };
}

function script(origin: string, key: string, tab: string) {
  return `// Elora MTL: sends this sheet's rent roll to the website (admin → Rent roll).
// Runs every hour once set up, and from the "Elora website" menu.
const WEBSITE = ${JSON.stringify(`${origin}/api/rentroll`)};
const KEY = ${JSON.stringify(key)};
const TAB = ${JSON.stringify(tab)};

function sendToWebsite() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(TAB);
  if (!sheet) throw new Error('There is no tab named "' + TAB + '" in this sheet.');
  const tz = Session.getScriptTimeZone();
  const rows = sheet.getDataRange().getValues().map(function (row) {
    return row.map(function (v) {
      return v instanceof Date ? Utilities.formatDate(v, tz, "yyyy-MM-dd") : String(v);
    });
  });
  const res = UrlFetchApp.fetch(WEBSITE, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + KEY },
    payload: JSON.stringify({ tab: TAB, rows: rows }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error("The website said: " + res.getContentText());
  return res.getContentText();
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu("Elora website").addItem("Send rent roll now", "sendNow").addToUi();
}

function sendNow() {
  const result = JSON.parse(sendToWebsite());
  SpreadsheetApp.getUi().alert("Sent to the website: " + result.suites + " suites.");
}

// Run this once: it sends the rent roll now and every hour after.
function setUpHourlySync() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("sendToWebsite").timeBased().everyHours(1).create();
  sendToWebsite();
}
`;
}

export function RentRollScreen({ onRenew }: { onRenew: (unit: string) => void }) {
  const [s, setS] = useState<RentRollState | null>(null);
  const [tab, setTab] = useState("Team View");
  const [copied, setCopied] = useState(false);
  const [show, setShow] = useState<"soon" | "all">("soon");
  const [q, setQ] = useState("");
  const now = useNow();
  const load = () =>
    rentRollState().then((x) => {
      if (!x) return;
      setS(x);
      if (x.tab) setTab(x.tab);
    });
  useEffect(() => {
    load();
  }, []);
  if (!s) return <p className="text-brown-soft">Loading…</p>;

  const connected = !!s.syncedAt;
  const stale = connected && now - new Date(s.syncedAt!).getTime() > 3 * 3600000;
  const copy = async () => {
    await navigator.clipboard.writeText(script(window.location.origin, s.key, tab.trim() || "Team View"));
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };
  const needle = q.trim().toLowerCase();
  const rows = s.rows
    .filter((r) => show === "all" || (r.end && daysLeft(r.end, now) <= 183 && daysLeft(r.end, now) >= -31))
    .filter((r) => !needle || [r.unit, r.tenant, r.typeText].join(" ").toLowerCase().includes(needle))
    .sort((a, b) => (show === "soon" ? (a.end ?? "9").localeCompare(b.end ?? "9") : a.unit.localeCompare(b.unit)));
  const unreadTypes = s.rows.filter((r) => r.typeText && !r.type).length;
  const changedTypes = s.useTypes ? s.rows.filter((r) => r.type && UNITS.find((u) => u.id === r.unit)?.type !== r.type).length : 0;

  return (
    <>
      <ScreenTitle
        icon={<SheetIcon className="size-5" />}
        title="Rent roll"
        help="Your Google Sheet, linked to the website: every suite’s type and lease dates update by themselves every hour. The sheet stays private: only the tab you choose is sent, and only the admin shows tenants’ details."
      />

      <div className={`mb-6 rounded-md px-4 py-3 ${connected && !stale ? "bg-white ring-1 ring-sand" : "bg-gold-light/60"} text-brown`}>
        {connected ? (
          <p>
            <span className="mr-1">{stale ? "⚠" : "✓"}</span>
            Linked to the “{s.tab}” tab · last update {ago(s.syncedAt!, now)} · {s.rows.length} suites.
            {stale && " It should update every hour: open the sheet’s Apps Script and run setUpHourlySync again."}
          </p>
        ) : (
          <p>⚠ Not linked yet. Follow step 1 below (about 5 minutes, once).</p>
        )}
        {connected && s.map.unit === undefined && <p className="mt-1">The suite-number column wasn’t found: pick it in step 2.</p>}
      </div>

      <div className="space-y-5">
        <Step n={1} title="Link your Google Sheet" defaultOpen={!connected}>
          <ol className="list-decimal space-y-4 pl-5 text-lg text-brown">
            <li>
              Which tab holds the rent roll?
              <input className={`${field} mt-2 max-w-xs`} value={tab} onChange={(e) => setTab(e.target.value)} />
            </li>
            <li>
              <button onClick={copy} className={softBtn}>
                {copied ? "✓ Copied" : "Copy the script"}
              </button>
              <span className="ml-3 text-base text-brown-soft">It holds your website’s private key: don’t share it.</span>
            </li>
            <li>
              In the Google Sheet: <b>Extensions → Apps Script</b>. Delete what’s in the editor, paste, and click 💾 <b>Save</b>.
            </li>
            <li>
              In the menu next to <b>▷ Run</b>, pick <b>setUpHourlySync</b>, then click <b>Run</b>. Google asks for permission: choose your account, then <b>Advanced → Go to (your project)</b> and <b>Allow</b>. (It’s your own script, so Google calls it “unverified”.)
            </li>
            <li>
              Come back here and{" "}
              <button onClick={load} className="underline underline-offset-2">
                check again
              </button>
              . After that, the sheet has an <b>Elora website → Send rent roll now</b> menu for instant updates.
            </li>
          </ol>
          <p className="mt-5 text-base text-brown-soft">
            Lost or shared the key?{" "}
            <button
              onClick={() => confirm("Make a new key? The script in the sheet stops working until you paste the new one.") && newRentRollKey().then((x) => x && setS(x))}
              className="underline underline-offset-2"
            >
              Make a new one
            </button>{" "}
            and paste the script again.
          </p>
        </Step>

        {s.headers.length > 0 && (
          <Step n={2} title="Columns" help="The website guessed which column is which from the sheet’s headers. Fix any that are wrong.">
            <div className="grid gap-4 sm:grid-cols-2">
              {ROLL_FIELDS.map((f) => (
                <label key={f.key} className="block">
                  <span className="text-base text-brown-soft">{f.label}</span>
                  <select
                    className={`${field} mt-1`}
                    value={s.map[f.key] ?? -1}
                    onChange={(e) => setRentRollColumn(f.key, Number(e.target.value)).then((x) => x && setS(x))}
                  >
                    <option value={-1}>— Not in the sheet —</option>
                    {s.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {colName(i)} · {h || "(no header)"}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </Step>
        )}

        <Step n={s.headers.length ? 3 : 2} title="Unit types on the website">
          <Switch on={s.useTypes} onChange={(v) => setRentRollUseTypes(v).then((x) => x && setS(x))} label="Use the sheet’s unit types on the floor explorer and in the chat" />
          <p className="mt-3 text-base text-brown-soft">
            A 3½ shows as 1 bedroom, a 4½ as 2 bedrooms, a 5½ as 3 bedrooms; “den” or “bureau” makes it 1 bedroom + den.
            {changedTypes > 0 && ` ${changedTypes} suites now differ from the website’s old list and follow the sheet.`}
            {unreadTypes > 0 && ` ${unreadTypes} types couldn’t be read (marked “?” below) and keep the website’s.`}
          </p>
        </Step>
      </div>

      {s.rows.length > 0 && (
        <section className="mt-8">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <h2 className="font-display text-3xl text-ink">Leases</h2>
            <span className="flex overflow-hidden rounded-full ring-1 ring-sand">
              {(["soon", "all"] as const).map((v) => (
                <button key={v} onClick={() => setShow(v)} className={`px-4 py-1.5 text-sm ${show === v ? "bg-brown text-cream" : "bg-white text-brown"}`}>
                  {v === "soon" ? "Ending within 6 months" : "All suites"}
                </button>
              ))}
            </span>
            <input className={`${field} w-auto flex-1 py-2`} placeholder="Search suite or tenant" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {rows.length ? (
            <ul className="divide-y divide-sand overflow-hidden rounded-lg bg-white ring-1 ring-sand">
              {rows.map((r) => {
                const badge = noticeBadge(now, r.end);
                return (
                  <li key={r.unit} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                    <span className="w-14 font-display text-2xl text-ink">{r.unit}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-lg">{r.tenant || <span className="text-brown-soft">No tenant listed</span>}</span>
                      <span className="text-sm text-brown-soft">
                        {r.type ? TYPES[r.type] : r.typeText ? `${r.typeText} ?` : "Type not listed"}
                        {r.rent && ` · ${/^\d+(\.\d+)?$/.test(r.rent) ? `$${Math.round(Number(r.rent)).toLocaleString("en-CA")}` : r.rent}/mo`}
                        {r.start && ` · since ${dayOf(r.start)}`}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="block">{r.end ? `Ends ${dayOf(r.end)}` : <span className="text-brown-soft">No end date</span>}</span>
                      {badge && <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs ${badge.tone}`}>{badge.text}</span>}
                    </span>
                    <button onClick={() => onRenew(r.unit)} className={`${softBtn} py-1.5 text-sm`}>
                      Draft renewal
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-brown-soft">{show === "soon" ? "No lease ends in the next 6 months." : "Nothing matches."}</p>
          )}
          <p className="mt-3 text-sm text-brown-soft">“Renewal notice window”: for leases of 12 months or more, a change at renewal (like a new rent) is sent 3 to 6 months before the lease ends.</p>
        </section>
      )}
    </>
  );
}

function colName(i: number) {
  let s = "";
  for (let x = i + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}
