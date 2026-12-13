"use client";

import { useEffect, useRef, useState } from "react";
import { listLeads } from "@/app/actions/leads";
import { todayInMontreal, type Showings, type Weekday } from "@/data/content";
import type { Lead } from "@/lib/leads";
import { CELL, ROWS, cellsOn, sortCells, toMinutes, usualWeek, weekdayOf } from "@/lib/showingGrid";
import { freeSlots } from "@/lib/showingSlots";
import { ArrowLeftIcon } from "./AdminIcons";
import { softBtn, useNow } from "./ui";

// When are you free for showings? Press and drag over the grid to paint hours free (or, starting
// on a free half-hour, to clear them), like when2meet. "Usual week" repeats every week; "Week by
// week" changes particular dates. Each change saves right away, and the booking page follows it.

const WEEK: { key: Weekday; short: string }[] = [
  { key: "1", short: "Mon" },
  { key: "2", short: "Tue" },
  { key: "3", short: "Wed" },
  { key: "4", short: "Thu" },
  { key: "5", short: "Fri" },
  { key: "6", short: "Sat" },
  { key: "0", short: "Sun" },
];
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
const hourLabel = (t: string) => {
  const h = Number(t.slice(0, 2));
  return `${h % 12 || 12} ${h < 12 ? "a.m." : "p.m."}`;
};
const span = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

type Pos = { c: number; r: number };

export function AvailabilityGrid({ s, set }: { s: Showings; set: (patch: Partial<Showings>) => void }) {
  const today = todayInMontreal();
  const now = useNow();
  const [view, setView] = useState<"usual" | "weeks">("usual");
  const [monday, setMonday] = useState(() => mondayOf(today));
  const [drag, setDrag] = useState<{ from: Pos; to: Pos; paint: boolean } | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const grid = useRef<HTMLDivElement>(null);

  // Bookings show in the grid as they come in.
  useEffect(() => {
    const load = () => listLeads().then((l) => l && setLeads(l));
    load();
    const t = window.setInterval(load, 30e3);
    return () => window.clearInterval(t);
  }, []);

  const usual = usualWeek(s);
  const dates = WEEK.map((_, i) => addDays(monday, i));
  const columns = view === "usual" ? WEEK.map((w) => ({ id: w.key, label: w.short, sub: "", past: false })) : dates.map((d, i) => ({ id: d, label: WEEK[i].short, sub: String(Number(d.slice(8))), past: d < today }));
  const cellsOf = (c: number) => (view === "usual" ? (usual[WEEK[c].key] ?? []) : cellsOn(s, dates[c]));
  const booked = new Map(leads.filter((l) => l.showing && l.status !== "closed").map((l) => [`${l.showing!.date} ${l.showing!.time}`, l.name]));
  const bookedIn = (date: string, cell: string) => {
    const names: string[] = [];
    for (const [key, name] of booked) {
      const [d, t] = key.split(" ");
      if (d === date && toMinutes(t) >= toMinutes(cell) && toMinutes(t) < toMinutes(cell) + CELL) names.push(name);
    }
    return names;
  };

  const inDrag = (c: number, r: number) =>
    drag && c >= Math.min(drag.from.c, drag.to.c) && c <= Math.max(drag.from.c, drag.to.c) && r >= Math.min(drag.from.r, drag.to.r) && r <= Math.max(drag.from.r, drag.to.r);
  const isFree = (c: number, r: number) => (inDrag(c, r) ? drag!.paint : cellsOf(c).includes(ROWS[r]));

  const posAt = (x: number, y: number): Pos | null => {
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-cell]");
    if (!el || !grid.current?.contains(el)) return null;
    return { c: Number(el.dataset.c), r: Number(el.dataset.r) };
  };

  const commit = (d: NonNullable<typeof drag>) => {
    const cols = Array.from({ length: Math.abs(d.to.c - d.from.c) + 1 }, (_, i) => Math.min(d.from.c, d.to.c) + i).filter((c) => !columns[c].past);
    const rows = ROWS.slice(Math.min(d.from.r, d.to.r), Math.max(d.from.r, d.to.r) + 1);
    const change = (cells: string[]) => sortCells(d.paint ? [...cells, ...rows] : cells.filter((x) => !rows.includes(x)));
    if (view === "usual") {
      const weekly = { ...usual };
      for (const c of cols) {
        const next = change(weekly[WEEK[c].key] ?? []);
        if (next.length) weekly[WEEK[c].key] = next;
        else delete weekly[WEEK[c].key];
      }
      set({ weekly });
    } else {
      const own = { ...s.dates };
      let blocked = s.blocked;
      for (const c of cols) {
        const date = dates[c];
        const next = change(cellsOn(s, date));
        blocked = blocked.filter((x) => x !== date); // painting a day off opens it again
        if (same(next, usual[weekdayOf(date)] ?? [])) delete own[date];
        else own[date] = next;
      }
      set({ dates: own, blocked });
    }
  };

  const resetDay = (date: string) => {
    const own = { ...s.dates };
    delete own[date];
    set({ dates: own, blocked: s.blocked.filter((x) => x !== date) });
  };
  const useAsUsual = () => {
    const weekly: Showings["weekly"] = {};
    dates.forEach((date, i) => {
      const cells = cellsOn(s, date);
      if (cells.length) weekly[WEEK[i].key] = cells;
    });
    const own = { ...s.dates };
    for (const d of dates) delete own[d];
    set({ weekly, dates: own });
  };

  // What visitors can book, right now, in the week shown.
  const open = view === "weeks" ? freeSlots({ ...s, enabled: true }, [...booked.keys()].map((k) => ({ date: k.slice(0, 10), time: k.slice(11) })), new Date(now)).filter((d) => dates.includes(d.date)).reduce((n, d) => n + d.times.length, 0) : 0;
  const thisWeek = monday === mondayOf(today);
  const lastDay = addDays(today, s.daysAhead);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="flex overflow-hidden rounded-full ring-1 ring-sand">
          {(["usual", "weeks"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} className={`px-4 py-2 text-sm ${view === v ? "bg-brown text-cream" : "bg-white text-brown hover:bg-cream-deep"}`}>
              {v === "usual" ? "Usual week" : "Week by week"}
            </button>
          ))}
        </span>
        {view === "weeks" && (
          <>
            <button className={`${softBtn} px-3 py-2`} onClick={() => setMonday(addDays(monday, -7))} disabled={thisWeek} aria-label="Previous week">
              <ArrowLeftIcon className="size-4" />
            </button>
            <button className={`${softBtn} px-3 py-2`} onClick={() => setMonday(addDays(monday, 7))} disabled={addDays(monday, 7) > lastDay} aria-label="Next week">
              <ArrowLeftIcon className="size-4 rotate-180" />
            </button>
            <span className="font-medium text-ink">
              {thisWeek ? "This week" : `${span.format(new Date(`${monday}T00:00:00Z`))} – ${span.format(new Date(`${addDays(monday, 6)}T00:00:00Z`))}`}
            </span>
            <span className="rounded-full bg-cream-deep px-3 py-1 text-sm text-brown ring-1 ring-sand">{s.enabled ? `${open} time${open === 1 ? "" : "s"} open to book` : "Booking is off"}</span>
          </>
        )}
      </div>
      <p className="mb-3 text-brown-soft">
        {view === "usual"
          ? "Press and drag to paint the hours you’re free every week. Start on a green square to clear instead. (On a phone, scroll with the hour labels on the left.)"
          : "Change a particular week: paint extra hours or clear the ones you’re busy. Days you changed are marked; the rest follow your usual week."}
      </p>

      <div
        ref={grid}
        className="select-none overflow-hidden rounded-lg bg-white ring-1 ring-sand"
        onPointerMove={(e) => {
          if (!drag) return;
          const p = posAt(e.clientX, e.clientY);
          if (p && (p.c !== drag.to.c || p.r !== drag.to.r)) setDrag({ ...drag, to: p });
        }}
        onPointerUp={() => {
          if (drag) commit(drag);
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
        onPointerLeave={() => {
          if (drag) commit(drag);
          setDrag(null);
        }}
      >
        <div className="grid" style={{ gridTemplateColumns: `3.4rem repeat(7, minmax(0, 1fr))` }}>
          <div className="border-b border-sand" />
          {columns.map((col, c) => {
            const changed = view === "weeks" && (s.dates[col.id] !== undefined || s.blocked.includes(col.id));
            return (
              <div key={col.id} className={`border-b border-l border-sand px-1 py-2 text-center ${col.past ? "opacity-40" : ""} ${col.id === today ? "bg-gold-light/40" : ""}`}>
                <p className="text-xs uppercase tracking-wide text-brown-soft">{col.label}</p>
                {col.sub && <p className="font-display text-xl leading-none text-ink">{col.sub}</p>}
                {view === "usual" && <p className="text-[11px] text-brown-soft">{hoursLabel(cellsOf(c))}</p>}
                {changed && !col.past && (
                  <button onClick={() => resetDay(col.id)} className="mt-0.5 text-[11px] text-gold underline underline-offset-2" title="Go back to the usual week for this day">
                    Changed · undo
                  </button>
                )}
              </div>
            );
          })}
          {ROWS.map((t, r) => (
            <Row key={t} t={t} r={r}>
              {columns.map((col, c) => {
                const free = isFree(c, r);
                const names = view === "weeks" ? bookedIn(col.id, t) : [];
                return (
                  <div
                    key={col.id}
                    data-cell
                    data-c={c}
                    data-r={r}
                    title={names.length ? `Booked: ${names.join(", ")}` : `${col.label} ${col.sub} ${t}`}
                    onPointerDown={(e) => {
                      if (col.past || e.button > 0) return;
                      e.preventDefault();
                      setDrag({ from: { c, r }, to: { c, r }, paint: !cellsOf(c).includes(t) });
                    }}
                    className={`relative h-5 touch-none border-l border-sand sm:h-6 ${t.endsWith(":00") ? "border-t border-t-sand" : "border-t border-t-sand/40 border-dashed"} ${
                      col.past ? "cursor-not-allowed bg-cream-deep/50" : "cursor-pointer"
                    } ${free ? (inDrag(c, r) ? "bg-[#6f9a77]" : "bg-[#3b6b45]") : inDrag(c, r) ? "bg-[#f4e1df]" : "hover:bg-cream-deep"}`}
                  >
                    {names.length > 0 && <span className="absolute inset-0.5 flex items-center justify-center truncate rounded-sm bg-gold text-[10px] font-medium leading-none text-white">{names[0].split(" ")[0]}</span>}
                  </div>
                );
              })}
            </Row>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-brown-soft">
        <span className="inline-flex items-center gap-1.5"><span className="size-3.5 rounded-sm bg-[#3b6b45]" /> Free for showings</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-3.5 rounded-sm ring-1 ring-sand" /> Busy</span>
        {view === "weeks" && <span className="inline-flex items-center gap-1.5"><span className="size-3.5 rounded-sm bg-gold" /> Booked</span>}
        {view === "weeks" && (
          <button onClick={useAsUsual} className="ml-auto underline underline-offset-2">
            Make this week my usual week
          </button>
        )}
      </div>
    </div>
  );
}

function Row({ t, r, children }: { t: string; r: number; children: React.ReactNode }) {
  return (
    <>
      <div className={`pr-1.5 text-right text-[11px] leading-none text-brown-soft ${r ? "-translate-y-1.5" : ""}`}>{t.endsWith(":00") && r ? hourLabel(t) : ""}</div>
      {children}
    </>
  );
}

// "10–5", "10–12, 2–5", or "Off".
function hoursLabel(cells: string[]) {
  if (!cells.length) return "Off";
  const out: string[] = [];
  let start = cells[0];
  let prev = toMinutes(cells[0]);
  const short = (m: number) => {
    const h = Math.floor(m / 60);
    return `${h % 12 || 12}${m % 60 ? `:${String(m % 60).padStart(2, "0")}` : ""}`;
  };
  for (const c of [...cells.slice(1), "99:99"]) {
    const m = toMinutes(c);
    if (m !== prev + CELL) {
      out.push(`${short(toMinutes(start))}–${short(prev + CELL)}`);
      start = c;
    }
    prev = m;
  }
  return out.join(", ");
}
