import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { type FixtureOptions, loadHandler, post, type Row, withEdgeFixture } from "./edge-handler-fixture.ts";

const handler = await loadHandler(() => import("../analyze-pricing-patterns/index.ts"));
const EXPERT = "expert@example.invalid";
const ai = {
  quotation_structure: { postes: ["nouveau"] }, pricing_patterns: { ratio: 9 }, margin_analysis: { marge: 9 },
  templates_identified: [{ nom: "nouveau" }], calculation_formulas: [{ formule: "nouvelle" }], confidence: 0.99,
};
const NAMES = [
  ["quotation_style", "Quotation_Structure_expert"], ["pricing_pattern", "Pricing_Ratios_expert"],
  ["business_process", "Margin_Integration_expert"], ["quotation_style", "Quotation_Templates_expert"],
  ["pricing_pattern", "Pricing_Formulas_expert"],
];
const known = (extra: Row = {}): Row[] => NAMES.map(([category, name], i) => ({
  id: `known-${i}`, category, name, description: "Texte approuvé", data: { montant: 100 }, confidence: 0.5, is_validated: true, ...extra,
}));

const analyze = (options: FixtureOptions & { knowledge?: Row[]; force?: boolean; runs?: number }) =>
  withEdgeFixture({
    ai, ...options,
    tables: { learned_knowledge: options.knowledge ?? [], expert_profiles: [{ id: "expert", email: EXPERT, quotation_templates: ["ancien"] }] },
  }, async ({ tables }) => {
    const responses = await Promise.all(Array.from({ length: options.runs ?? 1 }, () => handler(post({ expertEmail: EXPERT, forceReanalyze: options.force }))));
    const bodies = await Promise.all(responses.map((response) => response.json()));
    return { status: responses[0].status, body: bodies[0], bodies, rows: tables.learned_knowledge, profile: tables.expert_profiles[0] };
  });

for (const force of [false, true]) {
  Deno.test(`analyse des prix: connaissances validées intactes (relance forcée : ${force})`, async () => {
    const { status, body, rows } = await analyze({ knowledge: known(), force });
    assertEquals(rows, known());
    assertEquals([status, body.success, body.knowledge_saved, body.knowledge_protected], [200, true, 0, 5]);
  });

  Deno.test(`analyse des prix: approbation humaine pendant l'écriture (relance forcée : ${force})`, async () => {
    const { body, rows } = await analyze({
      knowledge: known({ is_validated: false }), force,
      intercept: (call, tables) => {
        // L'opérateur approuve juste après la lecture et avant l'écriture.
        if (call.method === "PATCH" && call.path.endsWith("/learned_knowledge")) for (const row of tables.learned_knowledge) row.is_validated = true;
        return undefined;
      },
    });
    assertEquals(rows, known());
    assertEquals([body.knowledge_saved, body.knowledge_protected], [0, 5]);
  });
}

Deno.test("analyse des prix: un statut de validation inconnu est protégé", async () => {
  const { rows, body } = await analyze({ knowledge: known({ is_validated: null }), force: true });
  assertEquals([rows, body.knowledge_protected], [known({ is_validated: null }), 5]);
});

Deno.test("analyse des prix: créations toujours candidates, même avec une confiance de 0,99", async () => {
  const { body, rows, profile } = await analyze({});
  assertEquals(rows.map((row) => [row.category, row.name]), NAMES);
  assertEquals(rows.every((row) => row.is_validated === false && row.source_type === "pattern_analysis"), true);
  assertEquals([body.success, body.knowledge_saved, body.knowledge_failed], [true, 5, 0]);
  assertEquals(profile.quotation_templates, ai.templates_identified);
});

Deno.test("analyse des prix: une candidate suit la confiance, sauf relance forcée", async () => {
  const weak = await analyze({ knowledge: known({ is_validated: false, confidence: 0.5 }) });
  assertEquals([weak.body.knowledge_saved, weak.rows.every((row) => row.confidence === 0.99 && row.is_validated === false)], [5, true]);
  const strong = known({ is_validated: false, confidence: 1 });
  const kept = await analyze({ knowledge: strong });
  assertEquals([kept.body.knowledge_saved, kept.body.knowledge_kept, kept.rows], [0, 5, strong]);
  const forced = await analyze({ knowledge: strong, force: true });
  assertEquals([forced.body.knowledge_saved, forced.rows.every((row) => row.is_validated === false)], [5, true]);
});

Deno.test("analyse des prix: deux analyses simultanées ne créent aucun doublon", async () => {
  const { bodies, rows } = await analyze({ runs: 2, force: true });
  assertEquals([rows.length, bodies.every((body) => body.success)], [5, true]);
});

Deno.test("analyse des prix: d'anciens doublons ne sont pas modifiés", async () => {
  const twins = [...known({ is_validated: false }), ...known({ is_validated: false }).map((row) => ({ ...row, id: `${row.id}-bis` }))];
  const { body, rows } = await analyze({ knowledge: twins, force: true });
  assertEquals([body.knowledge_duplicates, body.knowledge_saved, rows], [5, 0, twins]);
});

for (const method of ["GET", "POST"]) {
  Deno.test(`analyse des prix: une erreur de ${method === "GET" ? "lecture" : "création"} n'est plus annoncée comme enregistrée`, async () => {
    const { status, body, rows, profile } = await analyze({
      intercept: (call) => call.method === method && call.path.endsWith("/learned_knowledge") && !call.params.get("category")?.startsWith("in.")
        ? Response.json({ message: "synthetic" }, { status: 400 }) : undefined,
    });
    assertEquals([status, body.success, body.knowledge_saved, body.knowledge_failed, rows], [500, false, 0, 5, []]);
    assertEquals(profile.quotation_templates, ["ancien"]);
  });
}
