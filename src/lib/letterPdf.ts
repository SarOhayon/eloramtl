import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { ADDRESS, PHONE_MAIN_DISPLAY } from "@/data/building";

// A letter on ELORA MTL letterhead (renewal offers and similar), from plain text or simple Markdown.

const INK = rgb(0.11, 0.09, 0.08);
const BROWN = rgb(0.31, 0.24, 0.2);
const SOFT = rgb(0.49, 0.42, 0.36);
const GOLD = rgb(0.66, 0.53, 0.35);

// The standard PDF fonts only know Western European characters.
const SAFE = /[ -~ -ÿ‘’“”–—•…€]/;
const clean = (s: string) => [...s.replace(/→/g, "->").replace(/\t/g, "  ")].map((c) => (SAFE.test(c) ? c : "")).join("");

export async function letterPdf(text: string, title = "Renewal letter") {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Elora MTL · ${clean(title)}`);
  const body = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const W = 612;
  const H = 792;
  const M = 64;
  let page = pdf.addPage([W, H]);
  let y = H - M;

  const header = () => {
    page.drawText("ELORA MTL", { x: M, y: y - 22, size: 22, font: serif, color: INK });
    const right = clean(`${ADDRESS}  ·  ${PHONE_MAIN_DISPLAY}`);
    page.drawText(right, { x: W - M - body.widthOfTextAtSize(right, 8), y: y - 18, size: 8, font: body, color: SOFT });
    y -= 34;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: GOLD });
    y -= 28;
  };
  header();

  const wrap = (line: string, font: PDFFont, size: number, width: number) => {
    const out: string[] = [];
    let cur = "";
    for (const word of line.split(/\s+/)) {
      const next = cur ? `${cur} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width && cur) {
        out.push(cur);
        cur = word;
      } else cur = next;
    }
    out.push(cur);
    return out;
  };

  for (const raw of text.replace(/\r/g, "").split("\n").map(clean)) {
    // Simple Markdown: "# Title", "**bold line**", "- bullet".
    const heading = /^#{1,3}\s+/.test(raw);
    const strong = heading || /^\*\*[^*]+\*\*$/.test(raw.trim());
    const bullet = /^\s*[-*•]\s+/.test(raw);
    const line = raw.replace(/^#{1,3}\s+/, "").replace(/\*\*/g, "").replace(/^\s*[-*•]\s+/, "");
    const size = heading ? 13 : 10.5;
    const font = strong ? bold : body;
    const indent = bullet ? 14 : 0;
    if (!line.trim()) {
      y -= 8;
      continue;
    }
    for (const [i, part] of wrap(line, font, size, W - 2 * M - indent).entries()) {
      if (y < M + 30) {
        page = pdf.addPage([W, H]);
        y = H - M;
        header();
      }
      if (bullet && i === 0) page.drawText("•", { x: M + 2, y: y - size, size, font: body, color: GOLD });
      page.drawText(part, { x: M + indent, y: y - size, size, font, color: heading ? INK : BROWN });
      y -= size + 5;
    }
    if (heading) y -= 4;
  }

  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(clean(`Elora MTL${pages.length > 1 ? `  ·  ${i + 1}/${pages.length}` : ""}`), { x: M, y: 32, size: 7.5, font: body, color: SOFT }));
  return pdf.save();
}
