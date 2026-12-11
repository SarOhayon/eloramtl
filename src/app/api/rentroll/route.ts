import { readRollSettings, refreshUnitTypes, rollKeyMatches, rollRows, saveRoll } from "@/lib/rentRoll";

// The rent-roll sheet's script posts its tab here: { tab, rows } with "Authorization: Bearer <key>".
// The key is shown in the admin (Rent roll). Rows are kept as sent; see src/lib/rentRoll.ts.
export async function POST(request: Request) {
  const settings = await readRollSettings();
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!rollKeyMatches(given, settings.key)) return Response.json({ ok: false, error: "Wrong key: copy the script again from the website admin (Rent roll)." }, { status: 403 });

  const body = (await request.json().catch(() => null)) as { tab?: unknown; rows?: unknown } | null;
  if (!body || !Array.isArray(body.rows)) return Response.json({ ok: false, error: "No rows were sent." }, { status: 400 });
  const rows = body.rows
    .slice(0, 3000)
    .map((r) => (Array.isArray(r) ? r.slice(0, 150).map((v) => String(v ?? "").slice(0, 500)) : []));
  const roll = await saveRoll(String(body.tab ?? "").slice(0, 100), rows);
  const types = await refreshUnitTypes(roll, settings);
  return Response.json({ ok: true, suites: rollRows(roll, settings).length, types });
}
