/**
 * Protections tarifaires exécutées sur les vrais `price-service-lines`, `run-pricing`,
 * `generate-quotation-version` et `quotation-engine`. Tarifs et base synthétiques.
 */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fact, fixture, type Row, type State } from "./pricing-recipe-fixture.ts";
import { captureEngine } from "../quotation-engine/zone-fixture.ts";

const flag = Deno.env.get("QUOTATION_ENGINE_DISABLE_SERVE");
Deno.env.set("QUOTATION_ENGINE_DISABLE_SERVE", "1");
const engine = "../quotation-engine/index.ts";
const { handleRequest } = await import(engine);
if (flag === undefined) Deno.env.delete("QUOTATION_ENGINE_DISABLE_SERVE");
else Deno.env.set("QUOTATION_ENGINE_DISABLE_SERVE", flag);

const line = (service: string, extra: Row = {}): Row => ({ id: service, service, unit: "forfait", quantity: 1, currency: "XOF", ...extra });
async function priceService(state: State, service: Row): Promise<Row> {
  const result = await state.invoke("price-service-lines", { case_id: "fixture-case", service_lines: [service] });
  assertEquals(result.status, 200, JSON.stringify(result.body));
  assertEquals(result.body.data.priced_lines.length, 1);
  return result.body.data.priced_lines[0];
}

const override = (extra: Row): Row => ({ id: "o", client_code: "ACME", service_code: "TRUCKING", mode_scope: "AIR", active: true,
  pricing_mode: "FIXED", base_price: 55, min_price: 0, currency: "XOF", valid_from: null, valid_to: null, ...extra });
for (const [name, extra, rate, source] of [
  ["applicable : retenu", {}, 55, "client_override"],
  ["expiré : écarté", { valid_to: "2020-12-31" }, 200, "catalogue_sodatra"],
  ["pas encore valable : écarté", { valid_from: "2999-01-01" }, 200, "catalogue_sodatra"],
  ["d'un autre client : écarté", { client_code: "AUTRE" }, 200, "catalogue_sodatra"],
] as Array<[string, Row, number, string]>) {
  Deno.test(`tarif client ${name}`, () => fixture(async (state) => {
    state.tables.quote_facts.push(fact("client.code", "ACME"));
    state.tables.pricing_client_overrides = [override(extra)];
    const priced = await priceService(state, line("TRUCKING"));
    assertEquals([priced.rate, priced.source], [rate, source]);
  }));
}

Deno.test("un forfait connu à zéro vaut 0 ; un tarif absent reste sans montant", () => fixture(async (state) => {
  const trucking = state.tables.pricing_service_catalogue.find((row) => row.service_code === "TRUCKING")!;
  Object.assign(trucking, { pricing_mode: "FIXED", base_price: 0 });
  assertEquals((await priceService(state, line("TRUCKING"))).rate, 0);
  state.tables.pricing_service_catalogue = [];
  const absent = await priceService(state, line("TRUCKING"));
  assertEquals([absent.rate, absent.source, absent.confidence], [null, "no_match", 0]);
}));

for (const [name, service, change, source] of [
  ["devise inconnue", line("TRUCKING", { currency: "ZZZ" }), () => {}, "invalid_currency"],
  ["service inconnu", line("SERVICE_INVENTE"), () => {}, "unknown_service"],
  ["quantité négative", line("TRUCKING", { quantity: -1 }), () => {}, "invalid_quantity"],
  ["poids inconnu pour un tarif au kilo", line("AIR_HANDLING"), (s: State) => {
    s.tables.quote_facts = s.tables.quote_facts.filter((row) => !String(row.fact_key).startsWith("cargo.weight"));
  }, "missing_quantity"],
  ["deux honoraires applicables", line("AGENCY"), (s: State) => {
    s.tables.fee_rules.push({ ...s.tables.fee_rules.find((row) => row.fee_line_id === "AGENCY")!, id: "AGENCY-2", amount: 999 });
  }, "TO_CONFIRM"],
] as Array<[string, Row, (state: State) => void, string]>) {
  Deno.test(`${name} : aucun montant inventé`, () => fixture(async (state) => {
    change(state);
    const priced = await priceService(state, service);
    assertEquals([priced.rate, priced.source], [null, source]);
  }));
}

/** Dossier aérien ferme dont tous les tarifs sont connus. */
function firm(state: State) {
  state.tables.quote_cases[0].status = "ACK_READY_FOR_PRICING";
  state.tables.quote_gaps = [];
  state.tables.quote_facts.push(fact("cargo.hs_code", "1234567890"), fact("cargo.value", 10000), fact("cargo.value_currency", "XOF"), fact("customs.regime_code", "TEST"));
  state.tables.hs_codes.push({ code_normalized: "1234567890", dd: 0, rs: 1, pcs: 0.8, pcc: 0.5, cosec: 0.4, surtaxe: 0, tin: 0, t_conj: 0, tva: 18 });
  state.engineResponse = { lines: [], totals: { honoraires: 0, debours: 0, operationnel: 0, dap: 0, ddp: 0 }, currency: "XOF", duty_breakdown: [] };
}
async function firmRun(state: State): Promise<Row> {
  const result = await state.invoke("run-pricing", { case_id: "fixture-case", allow_provisional: false });
  assertEquals(result.status, 200, JSON.stringify(result.body));
  return state.tables.pricing_runs.at(-1)!;
}
const HISTORY = [{ bloc: "operationnel", category: "Transport", description: "MONTANT HISTORIQUE", suggested_amount: 7777777, amount: 7777777, currency: "XOF" }];
const KNOWLEDGE = { id: "k", category: "tarif", name: "TRUCKING", description: "Livraison 7777777 FCFA", data: { amount: 7777777 }, confidence: 1, is_validated: false };

Deno.test("run-pricing : suggestions historiques et connaissances IA n'entrent ni dans les lignes ni dans les totaux", async () => {
  const totals: unknown[] = [];
  for (const polluted of [false, true]) {
    await fixture(async (state) => {
      firm(state);
      if (polluted) {
        state.engineResponse!.historical_suggestions = { suggested_lines: HISTORY, based_on_quotations: 1 };
        state.tables.learned_knowledge = [KNOWLEDGE];
      }
      const run = await firmRun(state);
      assert(!JSON.stringify(run.tariff_lines).includes("7777777"));
      assert(!state.calls.some((call) => call.includes("learned_knowledge")));
      assert(Number(run.total_ht) > 0);
      totals.push([run.total_ht, run.total_ttc, run.tariff_lines.length]);
    });
  }
  assertEquals(totals[1], totals[0]);
});

Deno.test("quotation-engine : l'historique reste consultatif, hors lignes et totaux", async () => {
  const [plain, suggested] = [await captureEngine(handleRequest), await captureEngine(handleRequest, { historicalLines: HISTORY })];
  assert(JSON.stringify(suggested.body).includes("7777777"), "la suggestion doit rester visible à part");
  assert(!JSON.stringify([suggested.body.lines, suggested.body.totals]).includes("7777777"));
  assertEquals(suggested.body.totals, plain.body.totals);
  assertEquals(suggested.body.lines.length, plain.body.lines.length);
});

Deno.test("version : un calcul d'un autre dossier est refusé, sans version créée", () => fixture(async (state) => {
  firm(state);
  const run = await firmRun(state);
  state.tables.quote_cases.push({ ...state.tables.quote_cases[0], id: "autre-dossier", status: "PRICED_DRAFT" });
  const refused = await state.invoke("generate-quotation-version", { case_id: "autre-dossier", pricing_run_id: run.id });
  assertEquals(refused.status, 400, JSON.stringify(refused.body));
  assertEquals(state.tables.quotation_versions, []);
}));

Deno.test("version : un nouveau calcul crée une nouvelle version sans modifier la précédente", () => fixture(async (state) => {
  firm(state);
  const first = await firmRun(state);
  assertEquals((await state.invoke("generate-quotation-version", { case_id: "fixture-case", pricing_run_id: first.id })).status, 200);
  const frozen = structuredClone(state.tables.quotation_versions[0].snapshot);
  state.tables.quote_cases[0].status = "ACK_READY_FOR_PRICING";
  state.tables.pricing_service_catalogue.find((row) => row.service_code === "AIR_HANDLING")!.base_price = 500;
  const second = await firmRun(state);
  assertEquals((await state.invoke("generate-quotation-version", { case_id: "fixture-case", pricing_run_id: second.id })).status, 200);
  assertEquals(state.tables.quotation_versions.length, 2);
  assertEquals(state.tables.quotation_versions[0].snapshot, frozen);
  assert(state.tables.quotation_versions[1].snapshot.totals.total_ht !== frozen.totals.total_ht);
}));
