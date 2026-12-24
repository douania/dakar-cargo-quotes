import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { captureEngine, type FixtureRow } from "./zone-fixture.ts";
const oldFlag = Deno.env.get("QUOTATION_ENGINE_DISABLE_SERVE");
Deno.env.set("QUOTATION_ENGINE_DISABLE_SERVE", "1");
const { handleRequest } = await import("./index.ts");
if (oldFlag === undefined) Deno.env.delete("QUOTATION_ENGINE_DISABLE_SERVE");
else Deno.env.set("QUOTATION_ENGINE_DISABLE_SERVE", oldFlag);

// Montants fictifs : aucun tarif réel.
const history = (destination: string, data: FixtureRow = {}, row: FixtureRow = {}): FixtureRow => ({
  id: `synthetic-${destination}`, category: "tarif", is_validated: true, confidence: 0.95,
  name: `Transport Mali ${destination}`, description: `Transport ${destination}`,
  created_at: new Date().toISOString(), usage_count: 0,
  data: { destination, container_type: "40HC", montant: 123456, devise: "XOF", ...data }, ...row,
});
async function quote(finalDestination: string, knowledge: FixtureRow[], tables: Record<string, FixtureRow[]> = {}) {
  const result = await captureEngine(handleRequest, {
    request: { finalDestination, containers: [{ type: "40HC", quantity: 3 }] },
    tables: { learned_knowledge: knowledge, ...tables },
  });
  assertEquals(result.status, 200);
  const lines = result.body.lines.filter((line: FixtureRow) => line.category === "Transport Mali");
  return { ...result, lines };
}

// "Gao, Mali" : zone livrée comme inaccessible, donc sans calcul normatif.
for (const [source, requested, data] of [
  ["Bamako", "Bamako", {}],
  ["Kayes, Mali", "Bamako, Mali", {}],
  ["Sikasso, Mali", "Bamako, Mali", {}],
  ["Bamako, Mali", "Gao, Mali", {}],
  ["Bamako", "Bamako", { montant: 2500, devise: "EUR" }],
] as const) {
  Deno.test(`Mali : historique ${source} ${JSON.stringify(data)} ne chiffre jamais ${requested}`, async () => {
    const without = await quote(requested, []);
    const withHistory = await quote(requested, [history(source, data)]);
    assertEquals(withHistory.lines.length, 1);
    assertEquals(withHistory.lines[0].amount, null);
    assertEquals(withHistory.lines[0].source.type, "TO_CONFIRM");
    assertEquals(withHistory.body.totals, without.body.totals, "L'historique ne change aucun total");
  });
}
Deno.test("Mali : même ville, l'historique reste une information non chiffrante", async () => {
  const { lines, body, calls } = await quote("Bamako, Mali", [history("BAMAKO", {}, { name: "Transport Mali Bamako 123456 FCFA" })]);
  assert(lines[0].notes.includes("Information non chiffrante"));
  assert(!JSON.stringify([lines, body.warnings]).includes("123456"), "Aucun montant historique restitué");
  assert(!calls.some((call) => call.path.endsWith("/learned_knowledge") && call.method !== "GET"));
});
Deno.test("Mali : une autre ville n'est pas citée comme historique", async () => {
  for (const other of ["Kayes, Mali", "Mali", "Bamako Sikasso"]) {
    const { lines } = await quote("Bamako, Mali", [history(other)]);
    assert(!lines[0].notes.includes("Information non chiffrante"), other);
  }
});
Deno.test("Mali : le calcul normatif par zone reste chiffré et inchangé", async () => {
  const { lines } = await quote("Bamako, Mali", [history("Bamako")], {
    mali_transport_zones: [{ zone_name: "Bamako", is_accessible: true, distance_from_dakar_km: 1000, security_level: "LOW", security_surcharge_percent: 0, estimated_transit_days: 2 }],
    transport_rate_formula: [{ corridor: "DAKAR_MALI", container_type: "40HC", base_rate_per_km: "10", fixed_costs: "500", is_active: true, effective_date: "2024-01-01" }],
  });
  assertEquals(lines[0].source.type, "CALCULATED");
  assertEquals(lines[0].amount, 31500); // 3 × (1000 km × 10 + 500), valeurs fictives.
});
