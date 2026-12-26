import { requireWorkspaceToken } from "../_shared/auth.ts";
import { operatorBasisText } from "../_shared/operator-quotation-basis.ts";
/**
 * Phase 17C: export-quotation-version-pdf
 * Generates a DRAFT PDF from quotation_versions.snapshot
 * 
 * Runtime Contract (Phase 14-16):
 * - verify_jwt = false (config.toml) — auth validated in-function via inline JWT check
 * - respondOk / respondError / logRuntimeEvent / correlationId
 * - Idempotence on (quotation_version_id, document_type='pdf')
 * - Guard FSM: quote_cases.status = QUOTED_VERSIONED
 * - Mapping: quotation_id = case_id, root_quotation_id = case_id
 * - Insert bloquant (no best-effort)
 * - Hash SHA-256 for audit trail
 */

import { createClient } from "jsr:@supabase/supabase-js@2";
import { PDFDocument, rgb, StandardFonts } from "https://esm.sh/pdf-lib@1.17.1";
import { handleCors } from "../_shared/cors.ts";
import { resolveCommercialTotalPresentation } from "../_shared/commercial-total-presentation.ts";
import { withCustomsEstimateQualification } from "../_shared/customs-basis.ts";
import { quotationWeightNotices } from "../_shared/quotation-weight-basis.ts";
import { distinctLotRoutes } from "../_shared/lot-destination.ts";
import { isToConfirmLine, lotSubtotalLabel } from "../_shared/quotation-line-status.ts";
import { classifyClientLine, clientLineLabel, createRawLineLookup, projectClientQuote } from "../_shared/client-quote-projection.ts";
import {
  isScenarioOutputSnapshot,
  readScenarioOutputContext,
} from "../_shared/scenario-output.ts";
import {
  getCorrelationId, respondOk, respondError, logRuntimeEvent,
  getStatusFromErrorCode, type ErrorCode,
} from "../_shared/runtime.ts";

const FUNCTION_NAME = "export-quotation-version-pdf";

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Sanitize text for WinAnsi encoding (pdf-lib limitation).
 * Replaces non-WinAnsi characters with ASCII equivalents.
 */
function sanitize(text: string): string {
  return text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u202F\u00A0]/g, ' ')  // narrow no-break space, no-break space
    .replace(/\u2192/g, '->')          // → arrow
    .replace(/\u2190/g, '<-')          // ← arrow
    .replace(/\u00E9/g, 'e')           // é
    .replace(/\u00E8/g, 'e')           // è
    .replace(/\u00EA/g, 'e')           // ê
    .replace(/\u00E0/g, 'a')           // à
    .replace(/\u00E2/g, 'a')           // â
    .replace(/\u00F4/g, 'o')           // ô
    .replace(/\u00EE/g, 'i')           // î
    .replace(/\u00FB/g, 'u')           // û
    .replace(/\u00E7/g, 'c')           // ç
    // eslint-disable-next-line no-control-regex -- intentional: rejects chars outside Latin-1 range for PDF safety
    .replace(/[^\x00-\xFF]/g, '?');    // catch-all: replace anything outside Latin-1
}

function wrapPdfText(text: string, maxChars = 92): string[] {
  const words = sanitize(text).trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const originalWord of words) {
    let word = originalWord;
    if (current && current.length + 1 + word.length > maxChars) {
      lines.push(current);
      current = "";
    }
    while (word.length > maxChars) {
      lines.push(word.slice(0, maxChars));
      word = word.slice(maxChars);
    }
    current = current ? `${current} ${word}` : word;
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

function formatAmount(amount: number): string {
  return sanitize(new Intl.NumberFormat('fr-FR').format(amount));
}

function formatDate(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

async function sha256(data: Uint8Array): Promise<string> {
  const arrayBuffer = new ArrayBuffer(data.length);
  const view = new Uint8Array(arrayBuffer);
  view.set(data);
  const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

// ============================================================================
// QUALIFICATION HELPERS (Lot 3B — historical fallback)
// ============================================================================

interface QuoteQualification {
  level: "firm" | "provisional" | "partial";
  reasons: Array<{ code: string; message: string; field?: string }>;
  firmTotalPolicy: "all_included" | "excludes_reserved_items";
}

const REASON_LABELS: Record<string, string> = {
  MISSING_CARGO_VALUE: "Valeur marchandise en attente",
  MISSING_HS_CODE: "Code HS a confirmer",
  PAD_CATEGORY_UNRESOLVED: "Categorie PAD a confirmer",
  PARTNER_COST_PENDING: "Cout partenaire en attente",
  RATE_PENDING_CONFIRMATION: "Certains tarifs restent a confirmer",
};

const RATE_PENDING_REASON = {
  code: "RATE_PENDING_CONFIRMATION",
  message: "Certains tarifs restent a confirmer",
};

// deno-lint-ignore no-explicit-any
function hasToConfirmRawLines(snapshot: any): boolean {
  const rawLines = Array.isArray(snapshot?.raw_lines) ? snapshot.raw_lines : [];
  // deno-lint-ignore no-explicit-any
  return rawLines.some((line: any) => {
    const src = line?.source;
    if (typeof src === "string") return src === "TO_CONFIRM";
    if (src && typeof src === "object") return src.type === "TO_CONFIRM";
    return false;
  });
}

function mergeReasonIfMissing(
  reasons: QuoteQualification["reasons"] | undefined,
  reason: QuoteQualification["reasons"][number],
): QuoteQualification["reasons"] {
  const list = Array.isArray(reasons) ? [...reasons] : [];
  if (list.some((r) => r?.code === reason.code)) return list;
  list.push(reason);
  return list;
}

/**
 * Lot 3D-2 — Garde legacy.
 * Si meta.quoteQualification.level === "firm" mais raw_lines contient TO_CONFIRM,
 * on upgrade en provisional pour couvrir les versions historiques persistees avant Lot 3D-1.
 * partial / provisional preserves : merge RATE_PENDING_CONFIRMATION si TO_CONFIRM present.
 */
// deno-lint-ignore no-explicit-any
function resolveQuoteQualification(snapshot: any): QuoteQualification {
  snapshot={...snapshot,meta:{...snapshot?.meta,quoteQualification:withCustomsEstimateQualification(snapshot?.meta?.quoteQualification,snapshot?.customs_basis)}};
  const notices = quotationWeightNotices(Array.isArray(snapshot?.raw_lines) ? snapshot.raw_lines : []);
  const meta = notices.length ? { ...snapshot?.meta, quoteQualification: {
    ...snapshot?.meta?.quoteQualification,
    level: snapshot?.meta?.quoteQualification?.level === "partial" ? "partial" : "provisional",
    reasons: [...(snapshot?.meta?.quoteQualification?.reasons ?? []).filter((r: {code: string}) => r.code !== "PROVISIONAL_WEIGHT_BASIS"),
      { code: "PROVISIONAL_WEIGHT_BASIS", message: "Poids retenus sous réserve ; détail ci-dessous." }],
  } } : snapshot?.meta;
  const hasToConfirm = hasToConfirmRawLines(snapshot);

  if (
    meta?.quoteQualification &&
    typeof meta.quoteQualification.level === "string" &&
    ["firm", "provisional", "partial"].includes(meta.quoteQualification.level)
  ) {
    const incoming = meta.quoteQualification as QuoteQualification;

    if (incoming.level === "firm" && hasToConfirm) {
      return {
        level: "provisional",
        reasons: mergeReasonIfMissing(incoming.reasons, RATE_PENDING_REASON),
        firmTotalPolicy: "excludes_reserved_items",
      };
    }

    if (incoming.level === "provisional") {
      return {
        level: "provisional",
        reasons: hasToConfirm
          ? mergeReasonIfMissing(incoming.reasons, RATE_PENDING_REASON)
          : (Array.isArray(incoming.reasons) ? incoming.reasons : []),
        firmTotalPolicy: hasToConfirm
          ? "excludes_reserved_items"
          : (incoming.firmTotalPolicy === "excludes_reserved_items"
              ? "excludes_reserved_items"
              : "all_included"),
      };
    }

    if (incoming.level === "partial") {
      return {
        level: "partial",
        reasons: hasToConfirm
          ? mergeReasonIfMissing(incoming.reasons, RATE_PENDING_REASON)
          : (Array.isArray(incoming.reasons) ? incoming.reasons : []),
        firmTotalPolicy: incoming.firmTotalPolicy === "excludes_reserved_items"
          ? "excludes_reserved_items"
          : "all_included",
      };
    }

    return incoming;
  }

  if (hasToConfirm) {
    return {
      level: "provisional",
      reasons: [RATE_PENDING_REASON],
      firmTotalPolicy: "excludes_reserved_items",
    };
  }
  return { level: "firm", reasons: [], firmTotalPolicy: "all_included" };
}

function getTotalLabel(q: QuoteQualification): string {
  if (q.reasons.some(r => r.code === "PROVISIONAL_WEIGHT_BASIS")) return "TOTAL HT INDICATIF (poids sous reserve)";
  if (q.level === "firm") return "TOTAL HT";
  if (q.level === "partial") return "TOTAL HT PARTIEL";
  if (q.reasons.some(r=>r.code==='CUSTOMS_OPERATOR_ESTIMATE')) return "TOTAL HT PROVISOIRE";
  // provisional
  if (q.firmTotalPolicy === "excludes_reserved_items") return "TOTAL HT FERME (hors elements en reserve)";
  return "TOTAL HT (sous reserve)";
}

// ============================================================================
// PDF GENERATION (pure projection from snapshot)
// ============================================================================

/**
 * Service column of a quotation line, mono-lot or multi-lot. Lines were stored with the generic
 * code "LINE" (lots) or "LINE_n" (mono-lot) when the priced line carried no service code: show the business information already
 * in the snapshot (category, then canonical service key) instead, never an invented code. Older
 * snapshots without either keep an empty cell; a real service code is shown unchanged.
 */
export function lineServiceLabel(line: unknown): string {
  const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? v as Record<string, unknown> : {});
  const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
  const code = text(rec(line).service_code);
  if (code && !/^LINE(_\d+)?$/i.test(code)) return code;
  return text(rec(line).category) || text(rec(rec(line).canonical).service_key);
}

/**
 * Splits a label into lines no wider than `maxWidth` (measured with the real font), breaking
 * only between words. `keepTogether` (the amount and currency ending the label) stays whole on
 * the last line; no character is dropped. A single token wider than `maxWidth` keeps its own line.
 */
export function wrapToWidth(text: string, measure: (s: string) => number, maxWidth: number, keepTogether = ""): string[] {
  const suffix = keepTogether && text.endsWith(keepTogether) ? keepTogether : "";
  const head = suffix ? text.slice(0, text.length - suffix.length) : text;
  const tokens = head.split(" ").filter(Boolean);
  if (suffix) tokens.push(suffix);
  const lines: string[] = [];
  let current = "";
  for (const token of tokens) {
    const candidate = current ? `${current} ${token}` : token;
    if (!current || measure(candidate) <= maxWidth) current = candidate;
    else { lines.push(current); current = token; }
  }
  if (current) lines.push(current);
  return lines;
}

// deno-lint-ignore no-explicit-any
export async function generateDraftPdf(snapshot: any, caseId: string): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const PAGE_W = 595;
  const PAGE_H = 842;
  const margin = 50;
  const lineHeight = 18;
  const sectionGap = 25;
  const bottomReserve = 80; // space for footer on last page

  const black = rgb(0, 0, 0);
  const gray = rgb(0.4, 0.4, 0.4);
  const primary = rgb(0.1, 0.3, 0.6);
  const draftRed = rgb(0.8, 0.2, 0.2);
  const lotBg = rgb(0.93, 0.95, 0.98);
  const operatorNotices = operatorBasisText(snapshot.operator_basis);
  const scenarioContext = readScenarioOutputContext(snapshot);
  // Client quotation versions use the shared client projection; scenario work outputs keep
  // their documented working layout. Amounts, totals and the snapshot are read unchanged.
  const projection = scenarioContext ? null : projectClientQuote(snapshot);
  // Lines are matched to their raw line by content (lots[].lines are separate objects after JSON).
  const rawLineFor = projection ? createRawLineLookup(snapshot) : null;

  // Column positions for services table
  const colService = margin;
  const colDesc = margin + 100;
  const colQty = margin + 280;
  const colRate = margin + 330;
  const colAmount = margin + 400;

  // --- Pagination helpers ---
  let currentPage = pdfDoc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - margin;
  let pageNum = 1;

  function ensureSpace(needed: number) {
    if (y < margin + needed) {
      // Add page number to outgoing page
      currentPage.drawText(sanitize(`Page ${pageNum}`), {
        x: PAGE_W - margin - 40, y: margin - 15, size: 8, font, color: gray,
      });
      currentPage = pdfDoc.addPage([PAGE_W, PAGE_H]);
      pageNum++;
      y = PAGE_H - margin;
      // Continuation header
      currentPage.drawText('SODATRA SHIPPING & LOGISTICS', {
        x: margin, y, size: 10, font: fontBold, color: primary,
      });
      y -= lineHeight;
      currentPage.drawLine({
        start: { x: margin, y: y + 5 }, end: { x: PAGE_W - margin, y: y + 5 },
        thickness: 0.5, color: primary,
      });
      y -= lineHeight;
    }
  }

  function drawColumnHeaders() {
    ensureSpace(lineHeight * 2);
    currentPage.drawText('Service', { x: colService, y, size: 9, font: fontBold, color: gray });
    currentPage.drawText('Description', { x: colDesc, y, size: 9, font: fontBold, color: gray });
    currentPage.drawText('Qte', { x: colQty, y, size: 9, font: fontBold, color: gray });
    currentPage.drawText('Tarif', { x: colRate, y, size: 9, font: fontBold, color: gray });
    currentPage.drawText('Montant', { x: colAmount, y, size: 9, font: fontBold, color: gray });
    y -= lineHeight;
    currentPage.drawLine({
      start: { x: margin, y: y + 10 }, end: { x: PAGE_W - margin, y: y + 10 },
      thickness: 0.5, color: gray,
    });
    y -= 5;
  }

  /**
   * Client versions: full description wrapped to the column width (3 lines at most, then "...").
   * Scenario work outputs keep their documented single truncated line.
   */
  function descriptionLines(description: string): string[] {
    if (!projection) return [sanitize(description.substring(0, 25))];
    const width = colQty - colDesc - 8;
    const measure = (text: string) => font.widthOfTextAtSize(text, 9);
    const words = sanitize(clientLineLabel(description)).split(/\s+/).flatMap(word => {
      const chunks: string[] = [];
      let current = "";
      for (const char of word) {
        if (current && measure(current + char) > width) { chunks.push(current); current = ""; }
        current += char;
      }
      if (current) chunks.push(current);
      return chunks;
    });
    const wrapped = wrapToWidth(words.join(" "), measure, width);
    if (wrapped.length <= 3) return wrapped;
    let last = wrapped[2];
    while (last.includes(" ") && measure(`${last} ...`) > width) last = last.replace(/\s+\S+$/, "");
    return [wrapped[0], wrapped[1], `${last} ...`];
  }

  // deno-lint-ignore no-explicit-any
  function drawLine(line: any) {
    const serviceText = sanitize(lineServiceLabel(line).substring(0, 15));
    const descLines = descriptionLines(String(line.description || ''));
    const extraDescHeight = (descLines.length - 1) * 11;
    ensureSpace(lineHeight + 5 + extraDescHeight);
    const amount = line.amount || 0;
    // Lot 4-A: detect "À confirmer" / reserve lines and never render "0 FCFA" for them.
    // Covers canonical TO_CONFIRM (Lot 3D) + provisional_reserve / CUSTOMS_RESERVE (Lot 4 DDP guard).
    const isToConfirm = isToConfirmLine(line);
    // Status read from this saved line and its recorded qualification (raw line matched by content).
    const status = projection && rawLineFor ? classifyClientLine(line, rawLineFor(line)) : null;
    const statusNote = status && !["firm", "to_confirm", "unqualified"].includes(status.status)
      ? status.label : ""; // same wording as the screen and the e-mail
    if (statusNote) ensureSpace(lineHeight + 15 + extraDescHeight);
    currentPage.drawText(serviceText, { x: colService, y, size: 9, font, color: black });
    descLines.forEach((text, i) => {
      currentPage.drawText(text, { x: colDesc, y: y - i * 11, size: 9, font, color: black });
    });
    const quantityText = isToConfirm && line.quantity === null ? '?' : (line.quantity ?? 1).toString();
    currentPage.drawText(quantityText, { x: colQty, y, size: 9, font, color: black });
    if (isToConfirm) {
      currentPage.drawText(sanitize('—'), { x: colRate, y, size: 9, font, color: gray });
      currentPage.drawText(sanitize('À confirmer'), { x: colAmount, y, size: 9, font, color: gray });
    } else if (status?.amountText) {
      // A zero always states its meaning (franchise, SOC without return, client obligation).
      currentPage.drawText(sanitize('—'), { x: colRate, y, size: 9, font, color: gray });
      currentPage.drawText(sanitize(status.amountText), { x: colAmount, y, size: 9, font, color: gray });
    } else {
      currentPage.drawText(formatAmount(line.unit_price || 0), { x: colRate, y, size: 9, font, color: black });
      currentPage.drawText(formatAmount(amount), { x: colAmount, y, size: 9, font, color: black });
    }
    y -= lineHeight + extraDescHeight;
    if (statusNote) {
      currentPage.drawText(sanitize(statusNote).substring(0, 75), { x: colDesc, y: y + 6, size: 7, font, color: gray });
      y -= 8;
    }
  }

  /** Client sections after the price table: bases, particular conditions, general conditions. */
  function drawClientSection(heading: string, values: string[], last = false) {
    if (values.length === 0) return;
    // Keep useful content with the last-page footer; never create a page for the footer alone.
    ensureSpace(lineHeight * 3 + (last ? 64 : 0));
    currentPage.drawText(sanitize(heading), { x: margin, y, size: 10, font: fontBold, color: primary });
    y -= lineHeight;
    // Wrapped with the real font width (a long word is split), so no text crosses the margins.
    const width = PAGE_W - 2 * margin - 10;
    const measure = (text: string) => font.widthOfTextAtSize(text, 9);
    const splitLongWords = (text: string) => text.split(/\s+/).flatMap(word => {
      const chunks: string[] = [];
      let current = "";
      for (const char of word) {
        if (current && measure(current + char) > width) { chunks.push(current); current = ""; }
        current += char;
      }
      if (current) chunks.push(current);
      return chunks;
    }).join(" ");
    for (const value of values) {
      const wrapped = wrapToWidth(splitLongWords(sanitize(`- ${value}`)), measure, width);
      ensureSpace(lineHeight * Math.min(wrapped.length, 3) + (last ? 64 : 0));
      wrapped.forEach((text, i) => {
        ensureSpace(lineHeight + (last ? 64 : 0));
        currentPage.drawText(i === 0 ? text : `  ${text}`, { x: margin, y, size: 9, font, color: black });
        y -= 14;
      });
    }
    y -= sectionGap / 2;
  }

  // === HEADER ===
  currentPage.drawText('SODATRA SHIPPING & LOGISTICS', {
    x: margin, y, size: 16, font: fontBold, color: primary,
  });
  y -= lineHeight;
  currentPage.drawLine({
    start: { x: margin, y: y + 5 }, end: { x: PAGE_W - margin, y: y + 5 },
    thickness: 1, color: primary,
  });
  y -= lineHeight;

  const shortId = caseId.substring(0, 8).toUpperCase();
  const documentTitle = scenarioContext
    ? `ESTIMATION DE SCENARIO ${scenarioContext.reference}`
    : `DEVIS N° QC-${shortId}`;
  currentPage.drawText(sanitize(documentTitle), {
    x: margin, y, size: 14, font: fontBold, color: black,
  });

  if (!scenarioContext) {
    const versionText = `v${snapshot.meta?.version_number || 1}`;
    currentPage.drawText(`[${versionText}]`, {
      x: PAGE_W - margin - 140, y, size: 10, font: fontBold, color: primary,
    });
  }
  currentPage.drawText(scenarioContext ? '[TRAVAIL]' : '[DRAFT]', {
    x: PAGE_W - margin - 80, y, size: 12, font: fontBold, color: draftRed,
  });
  y -= lineHeight;

  currentPage.drawText(sanitize(`Date: ${formatDate(snapshot.meta?.created_at || new Date().toISOString())}`), {
    x: margin, y, size: 10, font, color: gray,
  });
  y -= lineHeight;

  // === QUALIFICATION BLOCK (Lot 3B) ===
  const qualification = resolveQuoteQualification(snapshot);
  if (operatorNotices.length) {
    qualification.level = qualification.level === "partial" ? "partial" : "provisional";
    qualification.firmTotalPolicy = "all_included";
  }
  const amberColor = rgb(0.85, 0.55, 0.0);
  const qualGray = rgb(0.45, 0.45, 0.55);

  if (scenarioContext) {
    ensureSpace(lineHeight * 3 + 10);
    currentPage.drawRectangle({
      x: margin, y: y - lineHeight * 2 - 5, width: PAGE_W - 2 * margin, height: lineHeight * 2 + 10,
      color: rgb(1, 0.93, 0.86),
    });
    currentPage.drawText(
      scenarioContext.qualification === "partial"
        ? 'ESTIMATION DE SCENARIO PARTIELLE - NON FERME'
        : 'ESTIMATION DE SCENARIO PROVISOIRE - NON FERME',
      { x: margin + 5, y, size: 11, font: fontBold, color: draftRed },
    );
    y -= lineHeight;
    currentPage.drawText('Document de travail : ne constitue pas une offre definitive.', {
      x: margin + 5, y, size: 9, font, color: draftRed,
    });
    y -= sectionGap;
  } else if (qualification.level === "provisional") {
    ensureSpace(lineHeight * 3 + 10);
    currentPage.drawRectangle({
      x: margin, y: y - lineHeight * 2 - 5, width: PAGE_W - 2 * margin, height: lineHeight * 2 + 10,
      color: rgb(1, 0.97, 0.88), // light amber bg
    });
    currentPage.drawText('DEVIS PROVISOIRE', { x: margin + 5, y, size: 11, font: fontBold, color: amberColor });
    y -= lineHeight;
    currentPage.drawText('Certaines composantes restent sous reserve :', { x: margin + 5, y, size: 9, font, color: amberColor });
    y -= lineHeight;
    const reasonTexts = projection
      ? ['voir les conditions particulieres apres le detail des prix']
      : qualification.reasons.slice(0, 3).map(
        (r: { code: string; message: string }) => REASON_LABELS[r.code] || r.message || r.code
      );
    currentPage.drawText(sanitize(reasonTexts.join(' / ')), { x: margin + 10, y, size: 8, font, color: amberColor });
    y -= sectionGap;
  } else if (qualification.level === "partial") {
    ensureSpace(lineHeight * 2 + 10);
    currentPage.drawRectangle({
      x: margin, y: y - lineHeight - 5, width: PAGE_W - 2 * margin, height: lineHeight + 10,
      color: rgb(0.93, 0.93, 0.96), // light slate bg
    });
    currentPage.drawText('OFFRE PARTIELLE', { x: margin + 5, y, size: 11, font: fontBold, color: qualGray });
    y -= lineHeight;
    currentPage.drawText('Le montant couvre uniquement le perimetre explicitement chiffre.', { x: margin + 5, y, size: 9, font, color: qualGray });
    y -= sectionGap;
  } else {
    // firm — discreet label
    currentPage.drawText('Qualification : Devis ferme', { x: margin, y, size: 8, font, color: gray });
    y -= sectionGap;
  }

  if (scenarioContext) {
    ensureSpace(lineHeight * 8);
    currentPage.drawText('SCENARIO ET RESERVES', {
      x: margin, y, size: 11, font: fontBold, color: primary,
    });
    y -= lineHeight;
    currentPage.drawText(sanitize(`${scenarioContext.title} - revision ${scenarioContext.revisionNo} - calcul ${scenarioContext.runSeq}`), {
      x: margin, y, size: 9, font, color: black,
    });
    y -= lineHeight;

    const drawScenarioList = (heading: string, values: string[], preserveLines = false) => {
      if (values.length === 0) return;
      ensureSpace(lineHeight * 2);
      currentPage.drawText(sanitize(heading), { x: margin, y, size: 9, font: fontBold, color: gray });
      y -= lineHeight;
      for (const value of values) {
        if (preserveLines) ensureSpace(lineHeight * 3);
        const wrapped = preserveLines ? value.split('\n').flatMap((part, i) => wrapPdfText(`${i === 0 ? '- ' : ''}${part}`)) : wrapPdfText(`- ${value}`);
        for (const line of wrapped) {
          ensureSpace(lineHeight);
          currentPage.drawText(line, { x: margin + 10, y, size: 8, font, color: black });
          y -= lineHeight;
        }
      }
    };
    drawScenarioList('Hypotheses appliquees', scenarioContext.assumptions);
    drawScenarioList('Elements sous reserve', scenarioContext.reservations);
    drawScenarioList('Franchises, tranches et exemples de sejour - informatifs, non fermes', scenarioContext.stayInformation ?? [], true);
    drawScenarioList('Elements exclus du socle documente', scenarioContext.exclusions);
    y -= sectionGap / 2;
  }

  if (!projection && operatorNotices.length) {
    ensureSpace(lineHeight * 3);
    currentPage.drawText('BASES RETENUES - COTATION REVISABLE', { x: margin, y, size: 10, font: fontBold, color: primary });
    y -= lineHeight;
    const width = PAGE_W - 2 * margin;
    const measure = (text: string) => font.widthOfTextAtSize(text, 9);
    const splitLongWords = (text: string) => sanitize(text).split(/\s+/).flatMap(word => {
      const chunks: string[] = [];
      let current = "";
      for (const char of word) {
        if (current && measure(current + char) > width) { chunks.push(current); current = ""; }
        current += char;
      }
      if (current) chunks.push(current);
      return chunks;
    }).join(" ");
    for (const notice of operatorNotices) for (const line of wrapToWidth(splitLongWords(notice), measure, width)) {
      ensureSpace(lineHeight);
      currentPage.drawText(line, { x: margin, y, size: 9, font, color: black });
      y -= lineHeight;
    }
    y -= sectionGap / 2;
    ensureSpace(lineHeight * 6);
  }
  const weightNotices = quotationWeightNotices(Array.isArray(snapshot.raw_lines) ? snapshot.raw_lines : []);
  if (!projection && weightNotices.length) {
    ensureSpace(lineHeight * 3);
    currentPage.drawText('BASES DE POIDS RETENUES - COTATION REVISABLE', { x: margin, y, size: 10, font: fontBold, color: amberColor });
    y -= lineHeight;
    for (const notice of weightNotices) for (const line of wrapPdfText(notice)) {
      ensureSpace(lineHeight);
      currentPage.drawText(line, { x: margin, y, size: 9, font, color: black });
      y -= lineHeight;
    }
    y -= sectionGap / 2;
  }

  // === CLIENT ===
  if (scenarioContext?.stayInformation?.length) ensureSpace(lineHeight * 5 + sectionGap);
  currentPage.drawLine({
    start: { x: margin, y: y + 10 }, end: { x: PAGE_W - margin, y: y + 10 },
    thickness: 0.5, color: gray,
  });
  y -= 5;
  currentPage.drawText('CLIENT', { x: margin, y, size: 11, font: fontBold, color: primary });
  y -= lineHeight;
  if (snapshot.client?.email) {
    currentPage.drawText(sanitize(`Email: ${snapshot.client.email}`), { x: margin, y, size: 10, font, color: black });
    y -= lineHeight;
  }
  if (snapshot.client?.company) {
    currentPage.drawText(sanitize(`Societe: ${snapshot.client.company}`), { x: margin, y, size: 10, font, color: black });
    y -= lineHeight;
  }
  y -= sectionGap / 2;

  // === ROUTE ===
  if (scenarioContext?.stayInformation?.length) ensureSpace(lineHeight * 5 + sectionGap);
  currentPage.drawLine({
    start: { x: margin, y: y + 10 }, end: { x: PAGE_W - margin, y: y + 10 },
    thickness: 0.5, color: gray,
  });
  y -= 5;
  currentPage.drawText('ROUTE', { x: margin, y, size: 11, font: fontBold, color: primary });
  y -= lineHeight;
    const routeParts = [snapshot.inputs?.origin, snapshot.inputs?.destination].filter(Boolean)
      .filter((place, i, places) => i === 0 || String(place).trim().toLowerCase() !== String(places[i - 1]).trim().toLowerCase());
  // Lot 2.2 bis (F10) : des lots livrés à des endroits différents ont chacun leur trajet.
  const lotRoutes = distinctLotRoutes(snapshot.lots);
  for (const route of lotRoutes.length ? lotRoutes.map(r => `${r.label} : ${[r.origin, r.destination].filter(Boolean).join(' -> ')}`) : [routeParts.join(' -> ') || 'Non specifie']) {
    ensureSpace(lineHeight);
    currentPage.drawText(sanitize(route), {
      x: margin, y, size: 10, font, color: black,
    });
    y -= lineHeight;
  }
  if (snapshot.inputs?.incoterm) {
    currentPage.drawText(sanitize(`Incoterm: ${snapshot.inputs.incoterm}`), {
      x: margin, y, size: 10, font, color: black,
    });
    y -= lineHeight;
  }
  y -= sectionGap / 2;

  // === PRESTATIONS ===
  if (scenarioContext?.stayInformation?.length) ensureSpace(lineHeight * 4);
  currentPage.drawLine({
    start: { x: margin, y: y + 10 }, end: { x: PAGE_W - margin, y: y + 10 },
    thickness: 0.5, color: gray,
  });
  y -= 5;
  currentPage.drawText('PRESTATIONS', { x: margin, y, size: 11, font: fontBold, color: primary });
  y -= lineHeight + 5;

  // --- Multi-lot or flat rendering ---
  const isMultiLot = snapshot.is_multi_lot === true && Array.isArray(snapshot.lots) && snapshot.lots.length > 0;

  // Legacy fallback: group from raw_lines if lots[] absent but lot tags present
  // deno-lint-ignore no-explicit-any
  let effectiveLots: any[] | null = null;
  if (isMultiLot) {
    effectiveLots = snapshot.lots;
  } else if (Array.isArray(snapshot.raw_lines) && snapshot.raw_lines.some((r: any) => r.lot_index != null)) {
    // Build fallback lots from raw_lines + lines
    const lotMap = new Map<number, { label: string; lines: any[]; ht: number }>();
    const lines = snapshot.lines || [];
    for (let i = 0; i < lines.length; i++) {
      const raw = snapshot.raw_lines[i];
      const lotIdx = raw?.lot_index ?? 0;
      const lotLabel = raw?.lot_label ?? `Lot ${lotIdx}`;
      if (!lotMap.has(lotIdx)) lotMap.set(lotIdx, { label: lotLabel, lines: [], ht: 0 });
      const entry = lotMap.get(lotIdx)!;
      entry.lines.push(lines[i]);
      entry.ht += lines[i].amount || 0;
    }
    if (lotMap.size > 1) {
      effectiveLots = Array.from(lotMap.entries()).map(([idx, v]) => ({
        lot_index: idx, label: v.label, lines: v.lines,
        totals: { ht: v.ht, ttc: v.ht, currency: snapshot.totals?.currency || 'XOF' },
      }));
    }
  }

  if (effectiveLots && effectiveLots.length > 1) {
    // Render per-lot sections
    for (const lot of effectiveLots) {
      ensureSpace(lineHeight * 3);
      // Lot header with background
      currentPage.drawRectangle({
        x: margin, y: y - 4, width: PAGE_W - 2 * margin, height: lineHeight + 2,
        color: lotBg,
      });
      currentPage.drawText(sanitize(`Lot ${lot.lot_index} - ${lot.label}`), {
        x: margin + 5, y, size: 10, font: fontBold, color: primary,
      });
      y -= lineHeight + 5;

      drawColumnHeaders();

      const lotLines = lot.lines || [];
      for (const line of lotLines) {
        drawLine(line);
      }

      // Lot subtotal: right-aligned on the right margin, wrapped with the real font width so the
      // amount, the currency and the "à confirmer" mention are never cut; the whole block is
      // reserved before a page break.
      const lotTotal = lot.totals?.ht ?? 0;
      const lotCurrency = lot.totals?.currency ?? 'XOF';
      const rightEdge = PAGE_W - margin;
      const subtotalSize = 10;
      const measureSubtotal = (s: string) => fontBold.widthOfTextAtSize(s, subtotalSize);
      const subtotalLines = wrapToWidth(
        sanitize(lotSubtotalLabel(formatAmount(lotTotal), lotCurrency, lotLines)),
        measureSubtotal,
        rightEdge - margin,
        sanitize(`${formatAmount(lotTotal)} ${lotCurrency}`),
      );
      ensureSpace(lineHeight * subtotalLines.length + 10);
      currentPage.drawLine({
        start: { x: colRate, y: y + 10 }, end: { x: rightEdge, y: y + 10 },
        thickness: 0.5, color: gray,
      });
      y -= 5;
      subtotalLines.forEach((text, i) => {
        if (i > 0) y -= lineHeight;
        currentPage.drawText(text, {
          x: Math.max(margin, rightEdge - measureSubtotal(text)), y, size: subtotalSize, font: fontBold, color: black,
        });
      });
      y -= sectionGap;
    }
  } else {
    // Flat rendering (mono-lot or legacy without lot tags)
    drawColumnHeaders();
    const lines = snapshot.lines || [];
    for (const line of lines) {
      drawLine(line);
    }
  }

  y -= sectionGap / 2;

  // === TOTAL ===
  const totalPresentation = resolveCommercialTotalPresentation(snapshot.totals);
  ensureSpace(bottomReserve + lineHeight * (totalPresentation.isDetailed ? 9 : 6));
  currentPage.drawLine({
    start: { x: margin, y: y + 10 }, end: { x: PAGE_W - margin, y: y + 10 },
    thickness: 1, color: primary,
  });
  y -= 5;
  if (scenarioContext) {
    currentPage.drawText(sanitize(`SOCLE DOCUMENTE HT: ${formatAmount(scenarioContext.firmTotalHt)} ${scenarioContext.currency}`), {
      x: margin, y, size: 10, font: fontBold, color: black,
    });
    y -= lineHeight;
    currentPage.drawText(sanitize(`SOCLE DOCUMENTE TTC: ${formatAmount(scenarioContext.firmTotalTtc)} ${scenarioContext.currency}`), {
      x: margin, y, size: 10, font: fontBold, color: black,
    });
    y -= lineHeight;
    currentPage.drawText(sanitize(`TOTAL INDICATIF HT (NON FERME): ${formatAmount(scenarioContext.indicativeTotalHt)} ${scenarioContext.currency}`), {
      x: margin, y, size: 11, font: fontBold, color: draftRed,
    });
    y -= lineHeight;
    currentPage.drawText(sanitize(`TOTAL INDICATIF TTC (NON FERME): ${formatAmount(scenarioContext.indicativeTotalTtc)} ${scenarioContext.currency}`), {
      x: margin, y, size: 12, font: fontBold, color: draftRed,
    });
  } else if (!totalPresentation.hasPayable) {
    currentPage.drawText(sanitize('TOTAL A PAYER : A CONFIRMER - AUCUN TOTAL CHIFFRE'), {x:margin,y,size:11,font:fontBold,color:draftRed});
  } else if (totalPresentation.isDetailed) {
    const subtotalLabel = getTotalLabel(qualification).replace('TOTAL HT', 'SOUS-TOTAL AVANT TVA SODATRA');
    currentPage.drawText(sanitize(`${subtotalLabel}: ${formatAmount(totalPresentation.subtotalBeforeSodatraVat)} ${totalPresentation.currency}`), {
      x: margin, y, size: 10, font: fontBold, color: black,
    });
    y -= lineHeight;
    currentPage.drawText(sanitize(`TVA SODATRA SUR HONORAIRES: ${formatAmount(totalPresentation.honorairesVat || 0)} ${totalPresentation.currency}`), {
      x: margin, y, size: 10, font: font, color: black,
    });
    y -= lineHeight;
    const payableLabel = getTotalLabel(qualification).replace('TOTAL HT', 'TOTAL A PAYER');
    currentPage.drawText(sanitize(`${payableLabel}: ${formatAmount(totalPresentation.totalPayable)} ${totalPresentation.currency}`), {
      x: margin, y, size: 14, font: fontBold, color: primary,
    });
  } else {
    const totalLabel = getTotalLabel(qualification);
    const totalText = sanitize(`${totalLabel}: ${formatAmount(snapshot.totals?.total_ht || 0)} ${snapshot.totals?.currency || 'XOF'}`);
    currentPage.drawText(totalText, { x: margin, y, size: 14, font: fontBold, color: primary });
  }
  y -= sectionGap;

  // === CLIENT CONDITIONS (projection of the saved snapshot) ===
  if (projection) {
    // Detailed cargo and reservations form one readable block when they fit on a page.
    // If they do not fit after the prices, move them together, not a lone footer/general note.
    const detailLots = snapshot.inputs?.cargo_basis?.lots;
    if (Array.isArray(detailLots) && detailLots.some((lot: { recorded_details?: unknown }) => lot.recorded_details)) {
      const sections = [projection.bases, projection.conditions, projection.general].filter(v => v.length);
      const measure = (text: string) => font.widthOfTextAtSize(text, 9);
      const required = sections.reduce((height, values) => height + lineHeight + sectionGap / 2 + values.reduce(
        (h, value) => h + 14 * wrapToWidth(sanitize(`- ${value}`), measure, PAGE_W - 2 * margin - 10).length, 0), 64);
      if (required <= PAGE_H - 2 * margin - 2 * lineHeight) ensureSpace(required);
    }
    drawClientSection('BASES DE COTATION', projection.bases, !projection.conditions.length && !projection.general.length);
    drawClientSection('CONDITIONS PARTICULIERES', projection.conditions, !projection.general.length);
    drawClientSection('CONDITIONS GENERALES', projection.general, true);
  }

  // === DRAFT FOOTER ===
  ensureSpace(5 + lineHeight * 3); // exact footer height (59 pt), not a 90 pt overestimate
  currentPage.drawLine({
    start: { x: margin, y: y + 10 }, end: { x: PAGE_W - margin, y: y + 10 },
    thickness: 2, color: draftRed,
  });
  y -= 5;
  currentPage.drawText(scenarioContext
    ? '*** ESTIMATION DE SCENARIO - DOCUMENT DE TRAVAIL ***'
    : '*** DRAFT - DOCUMENT DE TRAVAIL ***', {
    x: margin, y, size: 12, font: fontBold, color: draftRed,
  });
  y -= lineHeight;
  currentPage.drawText(scenarioContext
    ? 'Non contractuel - Ne pas presenter comme une offre ferme'
    : 'Non contractuel - A valider avant envoi au client', {
    x: margin, y, size: 10, font: fontBold, color: draftRed,
  });
  y -= lineHeight;
  currentPage.drawLine({
    start: { x: margin, y: y + 10 }, end: { x: PAGE_W - margin, y: y + 10 },
    thickness: 2, color: draftRed,
  });
  y -= lineHeight;
  currentPage.drawText(`Genere le ${formatDate(new Date().toISOString())}`, {
    x: margin, y, size: 8, font, color: gray,
  });

  // Final page number
  currentPage.drawText(sanitize(`Page ${pageNum}`), {
    x: PAGE_W - margin - 40, y: margin - 15, size: 8, font, color: gray,
  });

  return await pdfDoc.save();
}

// ============================================================================
// HANDLER
// ============================================================================

export async function handlePdfExportRequest(req: Request): Promise<Response> {
  const corsResponse = handleCors(req);
  if (corsResponse) return corsResponse;

  const t0 = Date.now();
  const correlationId = getCorrelationId(req);
  let userId: string | undefined;

  try {
    // --- Auth (verify_jwt=true guarantees JWT present) ---
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      // Unreachable with verify_jwt=true, but defensive
      return respondError({ code: 'AUTH_INVALID_JWT', message: 'Unauthorized', correlationId });
    }

    const userClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await userClient.auth.getUser(token);
    if (authError || !user) {
      await logRuntimeEvent(
        createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!),
        {
          correlationId, functionName: FUNCTION_NAME, op: 'auth',
          status: 'fatal_error', errorCode: 'AUTH_INVALID_JWT',
          httpStatus: 401, durationMs: Date.now() - t0,
        },
      );
      return respondError({ code: 'AUTH_INVALID_JWT', message: 'Invalid or expired token', correlationId });
    }
    const admission = await requireWorkspaceToken(token);
    if (admission instanceof Response) return admission;

    userId = user.id;

    const serviceClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // --- Parse body ---
    const { version_id, download_existing } = await req.json();
    if (download_existing !== undefined && typeof download_existing !== 'boolean') {
      return respondError({ code: 'VALIDATION_FAILED', message: 'download_existing must be boolean', correlationId });
    }
    if (!version_id) {
      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'validate',
        userId, status: 'fatal_error', errorCode: 'VALIDATION_FAILED',
        httpStatus: 400, durationMs: Date.now() - t0,
      });
      return respondError({ code: 'VALIDATION_FAILED', message: 'version_id is required', correlationId });
    }

    // --- Load version via userClient (RLS ownership check) ---
    const { data: version, error: versionError } = await userClient
      .from('quotation_versions')
      .select('id, case_id, version_number, status, snapshot, source_kind, scenario_pricing_run_id')
      .eq('id', version_id)
      .maybeSingle();

    if (versionError || !version) {
      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'load_version',
        userId, status: 'fatal_error', errorCode: 'VALIDATION_FAILED',
        httpStatus: 404, durationMs: Date.now() - t0,
        meta: { error: versionError?.message ?? 'not_found' },
      });
      return respondError({ code: 'VALIDATION_FAILED', message: 'Quotation version not found or access denied', correlationId });
    }

    // --- Guard: version must be draft ---
    if (version.status !== 'draft') {
      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'guard_version_status',
        userId, status: 'fatal_error', errorCode: 'CONFLICT_INVALID_STATE',
        httpStatus: 409, durationMs: Date.now() - t0,
        meta: { version_status: version.status },
      });
      return respondError({ code: 'CONFLICT_INVALID_STATE', message: `Version status must be draft, got ${version.status}`, correlationId });
    }

    // --- Guard FSM: quote_cases.status = QUOTED_VERSIONED (micro-fix 2: userClient for RLS) ---
    const { data: caseData, error: caseError } = await userClient
      .from('quote_cases')
      .select('status')
      .eq('id', version.case_id)
      .maybeSingle();

    if (caseError || !caseData) {
      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'guard_fsm',
        userId, status: 'fatal_error', errorCode: 'VALIDATION_FAILED',
        httpStatus: 404, durationMs: Date.now() - t0,
      });
      return respondError({ code: 'VALIDATION_FAILED', message: 'Quote case not found', correlationId });
    }

    const scenarioContext = readScenarioOutputContext(version.snapshot);
    const isScenarioOutput = version.source_kind === 'scenario';
    if (isScenarioOutput !== isScenarioOutputSnapshot(version.snapshot) ||
        (isScenarioOutput && !scenarioContext)) {
      return respondError({
        code: 'CONFLICT_INVALID_STATE',
        message: 'Scenario output provenance or snapshot is invalid',
        correlationId,
      });
    }

    // Canonical PDF keeps its historical FSM. A scenario output stays outside
    // that FSM, but must still point to the latest live successful scenario run.
    const ALLOWED_EXPORT_STATUSES = ['QUOTED_VERSIONED', 'SENT'];
    if (!isScenarioOutput && !ALLOWED_EXPORT_STATUSES.includes(caseData.status)) {
      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'guard_fsm',
        userId, status: 'fatal_error', errorCode: 'CONFLICT_INVALID_STATE',
        httpStatus: 409, durationMs: Date.now() - t0,
        meta: { current_status: caseData.status, required: ALLOWED_EXPORT_STATUSES },
      });
      return respondError({
        code: 'CONFLICT_INVALID_STATE',
        message: `Case status must be one of ${ALLOWED_EXPORT_STATUSES.join(', ')}, got ${caseData.status}`,
        correlationId,
      });
    }

    if (isScenarioOutput) {
      const { error: scenarioCurrentError } = await serviceClient
        .rpc('assert_scenario_quotation_version_current', { p_version_id: version.id });
      if (scenarioCurrentError) {
        return respondError({
          code: 'CONFLICT_INVALID_STATE',
          message: 'Scenario output is stale, superseded, changed or no longer selected',
          correlationId,
        });
      }
    }

    // --- Snapshot check ---
    // deno-lint-ignore no-explicit-any
    const snapshot = version.snapshot as any;
    if (!snapshot) {
      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'validate_snapshot',
        userId, status: 'fatal_error', errorCode: 'UPSTREAM_DB_ERROR',
        httpStatus: 500, durationMs: Date.now() - t0,
      });
      return respondError({ code: 'UPSTREAM_DB_ERROR', message: 'Version snapshot is empty', correlationId });
    }

    // --- Idempotence: check existing PDF for this version ---
    const { data: existingDoc, error: existingDocError } = await serviceClient
      .from('quotation_documents')
      .select('id, file_path, file_hash, file_size')
      .eq('quotation_version_id', version_id)
      .eq('document_type', 'pdf')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingDocError) {
      return respondError({ code: 'UPSTREAM_DB_ERROR', message: 'Unable to read existing PDF', correlationId });
    }

    if (existingDoc) {
      // Micro-fix 1: handle signedUrl failure explicitly
      const { data: existingSignedData, error: signedErr } = await serviceClient.storage
        .from('quotation-attachments')
        .createSignedUrl(existingDoc.file_path, 3600, download_existing
          ? { download: `devis-v${version.version_number}.pdf` }
          : undefined);

      if (signedErr || !existingSignedData?.signedUrl) {
        return respondError({ code: 'UPSTREAM_DB_ERROR', message: 'Unable to prepare existing PDF download', correlationId });
      }

      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'idempotent_hit',
        userId, status: 'ok', httpStatus: 200,
        durationMs: Date.now() - t0,
        meta: {
          document_id: existingDoc.id,
          version_id,
          signed_url_error: null,
        },
      });

      return respondOk({
        case_id: version.case_id,
        version_id: version.id,
        document_id: existingDoc.id,
        file_path: existingDoc.file_path,
        file_hash: existingDoc.file_hash,
        file_size: existingDoc.file_size,
        url: existingSignedData?.signedUrl ?? null,
        idempotent: true,
        delivery: download_existing ? 'attachment' : 'inline',
      }, correlationId);
    }

    // Download is read-only for documents: never fall through to generation.
    if (download_existing) {
      return respondError({ code: 'CONFLICT_INVALID_STATE', message: 'Existing PDF is unavailable; generate it explicitly first', correlationId });
    }

    // Phase 19B C3-A: SENT without existing doc = cannot generate new PDF
    if (!isScenarioOutput && caseData.status === 'SENT') {
      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'guard_sent_generation',
        userId, status: 'fatal_error', errorCode: 'CONFLICT_INVALID_STATE',
        httpStatus: 409, durationMs: Date.now() - t0,
      });
      return respondError({
        code: 'CONFLICT_INVALID_STATE',
        message: 'Cannot generate new PDF after sending',
        correlationId,
      });
    }

    // --- Generate PDF (pure projection) ---
    const pdfBytes = await generateDraftPdf(snapshot, version.case_id);
    const fileHash = await sha256(pdfBytes);
    const fileSize = pdfBytes.length;

    // Storage path (versioned, non-overwriting)
    const timestamp = Date.now();
    const safeScenarioRef = scenarioContext?.reference.replace(/[^A-Za-z0-9_-]/g, '_');
    const filePath = scenarioContext
      ? `QC-${version.case_id}/scenarios/${safeScenarioRef}/draft-${timestamp}.pdf`
      : `QC-${version.case_id}/v${version.version_number}/draft-${timestamp}.pdf`;

    // --- Upload to storage ---
    const { error: uploadError } = await serviceClient.storage
      .from('quotation-attachments')
      .upload(filePath, pdfBytes, {
        contentType: 'application/pdf',
        upsert: false,
      });

    if (uploadError) {
      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'upload_storage',
        userId, status: 'fatal_error', errorCode: 'UPSTREAM_DB_ERROR',
        httpStatus: 500, durationMs: Date.now() - t0,
        meta: { error: uploadError.message },
      });
      return respondError({ code: 'UPSTREAM_DB_ERROR', message: `Storage upload failed: ${uploadError.message}`, correlationId });
    }

    // --- Insert quotation_documents (BLOCKING) ---
    // Phase 17C: quotation_version_id is the primary link
    // quotation_id/root_quotation_id = null (no legacy quotation_history record)
    // Micro-fix 3: maybeSingle() + check docRecord.id
    const { data: docRecord, error: insertError } = await serviceClient
      .from('quotation_documents')
      .insert({
        quotation_id: null,
        root_quotation_id: null,
        quotation_version_id: version.id,
        version: version.version_number,
        status: 'generated',
        document_type: 'pdf',
        file_path: filePath,
        file_size: fileSize,
        file_hash: fileHash,
        created_by: user.id,
      })
      .select('id')
      .maybeSingle();

    if (insertError || !docRecord?.id) {
      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'insert_document',
        userId, status: 'fatal_error', errorCode: 'UPSTREAM_DB_ERROR',
        httpStatus: 500, durationMs: Date.now() - t0,
        meta: { error: insertError?.message ?? 'no_id_returned' },
      });
      return respondError({ code: 'UPSTREAM_DB_ERROR', message: 'Failed to create document record', correlationId });
    }

    // --- Signed URL ---
    const { data: signedData, error: signError } = await serviceClient.storage
      .from('quotation-attachments')
      .createSignedUrl(filePath, 3600);

    if (signError) {
      await logRuntimeEvent(serviceClient, {
        correlationId, functionName: FUNCTION_NAME, op: 'sign_url',
        userId, status: 'fatal_error', errorCode: 'UPSTREAM_DB_ERROR',
        httpStatus: 500, durationMs: Date.now() - t0,
        meta: { error: signError.message },
      });
      return respondError({ code: 'UPSTREAM_DB_ERROR', message: 'Failed to create signed URL', correlationId });
    }

    // --- Success ---
    await logRuntimeEvent(serviceClient, {
      correlationId, functionName: FUNCTION_NAME, op: 'export_pdf',
      userId, status: 'ok', httpStatus: 200,
      durationMs: Date.now() - t0,
      meta: { document_id: docRecord.id, version_id: version.id, file_size: fileSize },
    });

    return respondOk({
      case_id: version.case_id,
      version_id: version.id,
      document_id: docRecord.id,
      file_path: filePath,
      file_hash: fileHash,
      file_size: fileSize,
      url: signedData.signedUrl,
    }, correlationId);

  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Internal error';
    try {
      const sc = createClient(
        Deno.env.get('SUPABASE_URL')!,
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
      );
      await logRuntimeEvent(sc, {
        correlationId, functionName: FUNCTION_NAME, op: 'unhandled',
        userId, status: 'fatal_error', errorCode: 'UNKNOWN',
        httpStatus: 500, durationMs: Date.now() - t0,
      });
    } catch (_) { /* best-effort */ }
    return respondError({ code: 'UNKNOWN', message: errMsg, correlationId });
  }
}

if (import.meta.main) Deno.serve(handlePdfExportRequest);
