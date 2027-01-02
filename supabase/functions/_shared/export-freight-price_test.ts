import { assertEquals, assertRejects, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { assertFreightOfferCurrent, compareToCost, decideFreightSale, freightUnit, type FreightPurchase, type FreightReader, hasExportFreight, resolveFreightPurchase } from "./export-freight-price.ts";

const request = (id: string, extra = {}) => ({ id, purpose: "freight_rate", purpose_detail: "Fret maritime", related_lot_index: null, is_selected: false, ...extra });
const fact = (request_id: string, excerpt: string, amount: number | null, currency: string | null, extra = {}) =>
  ({ id: `f-${request_id}`, request_id, fact_key: "cargo.freight_cost", validation_status: "validated", validated_at: null, source_excerpt: excerpt, proposed_value_number: amount, proposed_value_text: null, currency, ...extra });
const one = (excerpt: string, amount: number | null, currency: string | null, extra = {}) => resolveFreightPurchase({ requests: [request("a")], facts: [fact("a", excerpt, amount, currency, extra)] }, null);

Deno.test("unité écrite par le partenaire : reconnue sans être supposée", () => {
  for (const [wording, unit] of [["forfait 300 000 FCFA", "total"], ["1200 USD / TEU", "teu"], ["1200/TEU, 20DV", "teu"], ["1200 USD par conteneur", "container"], ["1200 USD / 40HC", "container"],
    ["3 USD/kg", "kg"], ["40 USD par tonne", "tonne"], ["40 USD W/M ou 1200/40HC", "unspecified"], ["forfait 1200 par conteneur", "container"], ["forfait global 1200 par conteneur", "unspecified"], ["1200 USD", "unspecified"], ["", "unspecified"]] as const) assertEquals(freightUnit("cargo.freight_cost", wording), unit, wording);
  assertEquals(freightUnit("cargo.freight_rate_per_kg", "3 USD"), "kg");
});
Deno.test("devise : enregistrée ou seule écrite ; absente, multiple ou contredite : inconnue", async () => {
  for (const [excerpt, currency, expected] of [["Fret maritime forfait 1200 USD", "USD", "USD"], ["Fret maritime forfait 1200", "FCFA", "XOF"], ["Fret maritime forfait 1200 EUR", null, "EUR"],
    ["Fret maritime forfait 1200 USD", "XOF", null], ["Fret maritime forfait 1200 USD ou EUR", null, null], ["Fret maritime forfait 1200", null, null]] as const) assertEquals((await one(excerpt, 1200, currency)).currency, expected, `${excerpt} / ${currency}`);
});
Deno.test("offres : aucune, concurrente ou à plusieurs montants — jamais de choix arbitraire", async () => {
  const facts = [fact("a", "Fret maritime forfait 100 USD", 100, "USD"), fact("b", "Fret maritime forfait 90 USD", 90, "USD")];
  assertEquals((await resolveFreightPurchase({ requests: [], facts: [] }, null)).status, "missing");
  const several = await resolveFreightPurchase({ requests: [request("a"), request("b")], facts }, null); assertEquals([several.status, several.amount], ["unselected", null]);
  assertEquals((await resolveFreightPurchase({ requests: [request("a", { is_selected: true }), request("b", { is_selected: true })], facts }, null)).status, "unselected");
  const chosen = await resolveFreightPurchase({ requests: [request("a"), request("b", { is_selected: true })], facts }, null); assertEquals([chosen.status, chosen.amount], ["known", 90]);
  const twice = await resolveFreightPurchase({ requests: [request("a")], facts: [facts[0], { ...facts[0], id: "f2", proposed_value_number: 120 }] }, null); assertEquals([twice.status, twice.amount], ["ambiguous", null]);
});
Deno.test("empreinte : stable quel que soit l'ordre des lignes, changée par toute modification utile", async () => {
  const requests = [request("a", { is_selected: true }), request("b")], facts = [fact("a", "Fret maritime forfait 100 USD", 100, "USD"), fact("b", "Fret maritime forfait 90 USD", 90, "USD")];
  const { fingerprint } = await resolveFreightPurchase({ requests, facts }, null);
  assertEquals((await resolveFreightPurchase({ requests: [...requests].reverse(), facts: [...facts].reverse() }, null)).fingerprint, fingerprint);
  for (const other of [{ requests, facts: [facts[0], { ...facts[1], proposed_value_number: 91 }] }, { requests: [requests[0], request("b", { related_lot_index: 1 })], facts }, { requests: [requests[0]], facts }]) {
    assertEquals((await resolveFreightPurchase(other, null)).fingerprint === fingerprint, false);
  }
});
const purchase = (changes: Partial<FreightPurchase> = {}): FreightPurchase => ({ schema_version: 1, status: "known", lot_index: null, coverage: "case", request_id: "a", fact_id: "f", amount: 100, currency: "XOF", unit: "total",
  validated_at: null, note: null, fingerprint: "x", catalogue: null, contract: null, ...changes });
Deno.test("marge : seulement entre deux totaux en francs CFA ; sous le prix d'une unité, toujours sous le coût", () => {
  assertEquals(compareToCost(purchase(), 150), { comparison: "above", margin_xof: 50, margin_rate: 0.5, reason: null });
  assertEquals(compareToCost(purchase(), 100).comparison, "equal"); assertEquals(compareToCost(purchase(), 99).comparison, "below");
  for (const p of [purchase({ currency: "USD" }), purchase({ currency: null }), purchase({ unit: "container" }), purchase({ unit: "unspecified" }), purchase({ amount: null, status: "ambiguous" })]) {
    const result = compareToCost(p, 150); assertEquals([result.comparison, result.margin_xof, result.margin_rate], ["unavailable", null, null]);
  }
  assertEquals(compareToCost(purchase({ unit: "container" }), 99).comparison, "below"); assertEquals(compareToCost(purchase({ unit: "tonne" }), 99).comparison, "unavailable");
});
Deno.test("vente : refusée sans offre retenue, et le contrat n'échappe pas au contrôle du coût", () => {
  assertThrows(() => decideFreightSale(purchase({ status: "missing", amount: null, note: "Aucune offre." }), 150, "unknown", { origin: "sale_price", comparison_unavailable: true }), Error, "Aucune offre");
  const contract = { override_id: "o", client_code: "C", pricing_mode: "FIXED" as const, base_price: 80, min_price: 0, currency: "XOF", mode_scope: null, valid_from: null, valid_to: null };
  assertThrows(() => decideFreightSale(purchase({ contract }), 80, "unknown", { origin: "contract", contract: { override_id: "o", quantity: 1, unit: "forfait", reference: "Contrat", validated: true, applicable: true } }), Error, "sous le coût");
});
Deno.test("contrôle de fraîcheur : aucune lecture sans fret export, panne signalée, import historique ignoré", async () => {
  const reader = { from: () => { throw new Error("lecture inattendue"); } } as unknown as FreightReader, imported = [{ category: "SEA_FREIGHT", amount: 5, source: { type: "catalogue_sodatra", reference: "P5" } }];
  assertEquals(hasExportFreight(imported), false); await assertFreightOfferCurrent(reader, "case", imported);
  await assertRejects(() => assertFreightOfferCurrent(reader, "case", [{ category: "SEA_FREIGHT", source: { sea_freight: purchase() } }]), Error, "lecture inattendue");
});
Deno.test("contre-revue V2 : devise contredite ou qualifiée autrement, jamais ramenée au dollar ni au franc CFA", async () => {
  for (const [excerpt, currency, expected] of [["Total USD1,200.00", "USD", "USD"], ["US$ 1200 total", "USD", "USD"], ["C$ 1200 total", "USD", null], ["HK$ 1200 total", "USD", null], ["1200 francs suisses", "XOF", null], ["1200 francs CFA", "XOF", "XOF"], ["1200 PLN", "XOF", null],
    ["1200 dirhams", null, null], ["1200 FCFA (soit 1,83 EUR)", "XOF", "XOF"], ["1200 FCFA (soit 1,83 EUR)", "EUR", null], ["Prix : 1200", "XOF", "XOF"]] as const) assertEquals((await one(excerpt, 1200, currency)).currency, expected, `${excerpt} / ${currency}`);
});
Deno.test("contre-revue V2 : m³, W/M, pièce et unité inconnue ne sont ni une tonne ni un forfait", () => {
  for (const [wording, unit] of [["1200 USD / m³", "m3"], ["1200 USD/CBM", "m3"], ["1200 USD W/M", "freight_ton"], ["1200 USD / WM", "freight_ton"], ["1200 USD par palette", "unit"], ["1200 USD le lot", "unit"], ["1200 USD / XYZ", "unspecified"], ["1200 USD/conteneur/jour", "unspecified"],
    ["1200 FCFA/TC20", "container"], ["forfait 1200 FCFA pour 25 tonnes", "total"], ["forfait 1200 FCFA, manutention 5 FCFA/tonne", "unspecified"]] as const) assertEquals(freightUnit("cargo.freight_cost", wording), unit, wording);
  for (const unit of ["m3", "freight_ton", "tonne"] as const) assertEquals(compareToCost(purchase({ unit }), 99).comparison, "unavailable", unit);
});
