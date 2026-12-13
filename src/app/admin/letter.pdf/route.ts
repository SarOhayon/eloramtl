import { isAdmin } from "@/lib/adminAuth";
import { letterPdf } from "@/lib/letterPdf";

// A letter from the renewal assistant (or saved on a tenant's card) as a branded PDF.
export async function POST(request: Request) {
  if (!(await isAdmin())) return new Response("Please sign in to the admin first.", { status: 403 });
  const form = await request.formData();
  const text = String(form.get("text") ?? "").slice(0, 30000);
  const title = String(form.get("title") ?? "Renewal letter").slice(0, 120);
  if (!text.trim()) return new Response("Nothing to print.", { status: 400 });
  const bytes = await letterPdf(text, title);
  const name = title.replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").slice(0, 60) || "letter";
  return new Response(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="Elora-${name}.pdf"`, "Cache-Control": "no-store" },
  });
}
