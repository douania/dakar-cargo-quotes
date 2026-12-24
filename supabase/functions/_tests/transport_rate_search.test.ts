import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { loadHandler, post, type Row, withEdgeFixture } from "./edge-handler-fixture.ts";

const rate = (destination: string, extra: Row = {}): Row => ({
  id: `${destination}-${JSON.stringify(extra)}`, destination, container_type: "40' Dry", cargo_category: "Dry",
  rate_amount: 100000, rate_currency: "XOF", is_active: true, evidence_level: "validated_internal",
  validity_start: null, validity_end: null, client_code: null, origin: "Dakar", ...extra,
});

// Les deux fonctions exposent la même recherche : mêmes cas, mêmes réponses.
for (const [name, load] of [["data-admin", () => import("../data-admin/index.ts")], ["data-query", () => import("../data-query/index.ts")]] as const) {
  const handler = await loadHandler(load);
  const search = (rows: Row[], data: Row, status = 200) =>
    withEdgeFixture({ tables: { local_transport_rates: rows } }, async ({ writes }) => {
      const response = await handler(post({ action: "search_transport_rate", data }));
      assertEquals(response.status, status);
      assertEquals(writes(), []);
      return await response.json();
    });
  const none = async (rows: Row[], data: Row, reason: string) => {
    const result = await search(rows, data);
    assertEquals([result.success, result.found, result.rate, result.reason], [true, false, null, reason]);
    assertStringIncludes(result.message, "à confirmer");
  };

  Deno.test(`${name}: demande Dry, tarif Reefer seul → aucun tarif (défaut reproduit par Astra)`, async () => {
    const reefer = [rate("MBOUR", { cargo_category: "Reefer", container_type: "40DV" })];
    await none(reefer, { destination: "MBOUR", containerType: "40DV", cargoCategory: "Dry" }, "NO_MATCHING_RATE");
    await none(reefer, { destination: "MBOUR" }, "NO_MATCHING_RATE");
    await none(reefer, { destination: "MBO", containerType: "40DV", cargoCategory: "Dry" }, "DESTINATION_UNKNOWN");
  });

  Deno.test(`${name}: une catégorie inconnue ou différente n'est jamais servie`, async () => {
    for (const stored of [null, "", "  "]) for (const cargoCategory of [undefined, null, "", "   ", "Dry"]) {
      await none([rate("MBOUR", { cargo_category: stored })], { destination: "MBOUR", cargoCategory }, "NO_MATCHING_RATE");
    }
    await none([rate("MBOUR")], { destination: "MBOUR", cargoCategory: "DG" }, "NO_MATCHING_RATE");
  });

  Deno.test(`${name}: une catégorie demandée vide vaut Dry`, async () => {
    for (const cargoCategory of ["", "   ", " dry "]) {
      const rows = [rate("MBOUR"), rate("MBOUR", { cargo_category: "Reefer", rate_amount: 2 }), rate("MBOUR", { cargo_category: " ", rate_amount: 3 })];
      assertEquals((await search(rows, { destination: "MBOUR", cargoCategory })).rate.rate_amount, 100000);
    }
  });

  Deno.test(`${name}: réponse tronquée ou total inconnu → refus, jamais un tarif`, async () => {
    for (const [range, status] of [["0-0/2", 206], ["0-0/*", 200], [null, 200]] as [string | null, number][]) {
      await withEdgeFixture({
        intercept: (call) => call.path.endsWith("/local_transport_rates")
          ? Response.json([rate("MBOUR")], { status, headers: range ? { "content-range": range } : {} }) : undefined,
      }, async () => {
        const response = await handler(post({ action: "search_transport_rate", data: { destination: "MBOUR" } }));
        const body = await response.json();
        assertEquals([response.status, body.success, body.rate], [500, false, undefined]);
        assertStringIncludes(body.error, "Lecture incomplète");
      });
    }
  });

  Deno.test(`${name}: destination absente → même format de réponse`, async () => {
    for (const destination of [undefined, "", "   "]) {
      const result = await search([rate("MBOUR")], { destination });
      assertEquals([result.success, result.found, result.rate, result.reason], [true, false, null, "DESTINATION_MISSING"]);
    }
  });

  Deno.test(`${name}: tarif unique trouvé par libellé complet, composant ou code conteneur usuel`, async () => {
    const rows = [rate("THIES / POPONGUINE"), rate("MBOUR", { rate_amount: 175000 }), rate("MBOUR", { container_type: "20' Dry", rate_amount: 125000 })];
    for (const [data, amount] of [
      [{ destination: "mbour" }, 175000], [{ destination: "MBOUR", containerType: "40' Dry", cargoCategory: "dry" }, 175000],
      [{ destination: "MBOUR", containerType: "20DV" }, 125000], [{ destination: "Thiès", containerType: "40HC" }, 100000],
    ] as [Row, number][]) {
      const result = await search(rows, data);
      assertEquals([result.found, result.rate.rate_amount, result.reason], [true, amount, null]);
      assertStringIncludes(result.message, `${amount} XOF`);
    }
    // Le barème 20' dépend du seuil de 22 t : la réserve accompagne le montant.
    assertStringIncludes((await search(rows, { destination: "MBOUR", containerType: "20DV" })).message, "22 t");
  });

  Deno.test(`${name}: aucun rapprochement géographique par morceau de nom`, async () => {
    const rows = [rate("ZIGUINCHOR VIA TAMBA"), rate("TAMBACOUNDA"), rate("MBOUR"), rate("MBACKE")];
    await none(rows, { destination: "ZIGUINCHOR" }, "NO_MATCHING_RATE");
    for (const destination of ["TAMBA", "MB", "MBO%", "MBOU_", "MBOUR, PORT"]) await none(rows, { destination }, "DESTINATION_UNKNOWN");
    await none(rows, { destination: "%" }, "DESTINATION_MISSING");
    assertEquals((await search([rate("ZIGUINCHOR", { rate_amount: 1 }), ...rows], { destination: "Ziguinchor" })).rate.rate_amount, 1);
  });

  Deno.test(`${name}: tarifs concurrents → aucun choix arbitraire`, async () => {
    await none([rate("MBOUR", { rate_amount: 1, validity_start: "2024-01-01" }), rate("MBOUR", { rate_amount: 2, validity_start: "2025-01-01" })], { destination: "MBOUR" }, "AMBIGUOUS_RATE");
  });

  Deno.test(`${name}: tarif inactif, non probant, expiré, futur ou propre à un client → non servi`, async () => {
    for (const extra of [{ is_active: false }, { evidence_level: "historical_only" }, { evidence_level: null }, { validity_end: "2020-01-01" }, { validity_start: "2999-01-01" }, { client_code: "CLIENT-X" }]) {
      await none([rate("MBOUR", extra)], { destination: "MBOUR" }, "NO_MATCHING_RATE");
    }
    await none([rate("MBOUR")], { destination: "MBOUR", containerType: "40' Reefer" }, "CONTAINER_UNSUPPORTED");
  });

  Deno.test(`${name}: une erreur de lecture n'est pas présentée comme une absence de tarif`, async () => {
    await withEdgeFixture({
      intercept: (call) => call.path.endsWith("/local_transport_rates") ? Response.json({ message: "synthetic" }, { status: 400 }) : undefined,
    }, async () => {
      const response = await handler(post({ action: "search_transport_rate", data: { destination: "MBOUR" } }));
      assertEquals([response.status, (await response.json()).success], [500, false]);
    });
  });
}
