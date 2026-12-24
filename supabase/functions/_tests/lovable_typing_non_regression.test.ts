/** Non-régression des six fonctions retouchées par le commit Lovable 3a0d485 (deux autres suites couvrent la recherche de tarif). */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import process from "node:process";
import { HOST, loadHandler, post, type Row, USER_ID, withEdgeFixture } from "./edge-handler-fixture.ts";

// Hors Windows, ExcelJS lit `umask` au chargement : Deno le refuse sans --allow-sys.
// Valeur neutre le temps des imports ; la suite garde les permissions minimales de la CI.
const umask = process.umask;
process.umask = (() => 0o022) as typeof process.umask;
const ExcelJS = await import("https://esm.sh/exceljs@4.4.0");
const handlers = {
  "create-pad-v5-classification-candidate": await loadHandler(() => import("../create-pad-v5-classification-candidate/index.ts")),
  "data-admin": await loadHandler(() => import("../data-admin/index.ts")),
  "data-query": await loadHandler(() => import("../data-query/index.ts")),
  "generate-excel-quotation": await loadHandler(() => import("../generate-excel-quotation/index.ts")),
  "generate-reply-draft": await loadHandler(() => import("../generate-reply-draft/index.ts")),
  "generate-scenario-quotation-version": await loadHandler(() => import("../generate-scenario-quotation-version/index.ts")),
};
process.umask = umask;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

for (const [name, handler] of Object.entries(handlers)) {
  Deno.test(`${name}: sans session valide → 401 et aucune écriture`, async () => {
    for (const [token, authenticated] of [[null, true], ["invalide", false]] as [string | null, boolean][]) {
      await withEdgeFixture({ authenticated }, async ({ writes }) => {
        const response = await handler(post({}, token));
        await response.body?.cancel();
        assertEquals([response.status, writes().length], [401, 0]);
      });
    }
  });
}

Deno.test("generate-excel-quotation: le vrai ExcelJS produit un classeur relisible aux montants exacts", async () => {
  const uploads: Uint8Array[] = [];
  const lines = [
    { category: "Port", service: "Manutention", unit: "TC", rate: 1500.5, quantity: 2, amount: 3001, source: "OFFICIEL" },
    { category: "Transport", service: "Livraison", unit: "TC", rate: 100, quantity: 3, amount: 0, source: "HISTORIQUE" },
  ];
  await withEdgeFixture({
    intercept: (call) => {
      if (call.path.startsWith("/storage/v1/object/sign/")) return Response.json({ signedURL: "/object/sign/fixture?token=synthetic" });
      if (call.path.startsWith("/storage/v1/object/")) { uploads.push(call.bytes); return Response.json({ Key: "fixture", Id: "fixture" }); }
      return undefined;
    },
  }, async () => {
    const response = await handlers["generate-excel-quotation"](post({
      reference: "TEST-1", client: "Client fictif", destination: "Bamako", currency: "XOF", marginPercent: 10, lines,
      scenarios: [{ name: "2x40", containerType: "40DV", lines: [lines[0]], total: 3001 }],
    }));
    const body = await response.json();
    assertEquals([response.status, body.success, body.summary.subtotal, body.summary.total, body.summary.country], [200, true, 3301, 3631.1, "MALI"]);
    assertEquals([uploads.length, uploads[0].byteLength], [1, body.file.size]);
    assert(body.file.url.startsWith(HOST));

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(uploads[0].buffer as ArrayBuffer);
    assertEquals(workbook.worksheets.map((sheet) => sheet.name), ["Cotation", "Détail par Conteneur", "CGV - Conditions", "Exclusions"]);
    assertEquals(workbook.worksheets.map((sheet) => sheet.name), body.file.tabs);
    const cells: unknown[] = [];
    workbook.getWorksheet("Cotation")!.eachRow((row) => row.eachCell((cell) => cells.push(cell.value)));
    for (const expected of ["TEST-1", "Client fictif", "  Manutention", 1500.5, 3001, 300, 3301, 330.1, 3631.1]) assert(cells.includes(expected), `absent : ${expected}`);
  });
});

Deno.test("generate-excel-quotation: demande incomplète → 400 ; échec du dépôt → 500, sans lien", async () => {
  await withEdgeFixture({ intercept: (call) => call.path.startsWith("/storage/") ? Response.json({ message: "synthetic" }, { status: 400 }) : undefined }, async () => {
    const incomplete = await handlers["generate-excel-quotation"](post({ client: "X" }));
    await incomplete.body?.cancel();
    const failed = await handlers["generate-excel-quotation"](post({ client: "X", destination: "Dakar", lines: [{ category: "A", service: "B", unit: "U", rate: 1, quantity: 1, amount: 1, source: "OFFICIEL" }] }));
    const body = await failed.json();
    assertEquals([incomplete.status, failed.status, body.file], [400, 500, undefined]);
  });
});

Deno.test("generate-reply-draft: brouillon IA enregistré une fois, puis réponse idempotente", async () => {
  const draft = { subject: "Votre demande", body: "Bonjour, nous avons bien reçu votre demande et revenons vers vous." };
  await withEdgeFixture({
    ai: draft,
    tables: {
      quote_cases: [{ id: "case", thread_id: null, request_type: "SEA_FCL_IMPORT" }],
      case_timeline_events: [{ id: "action", case_id: "case", event_type: "manual_action", related_email_id: null, event_data: { dedupe_key: "key", action_code: "PREPARE_CLIENT_REPLY_DRAFT" } }],
    },
  }, async ({ tables }) => {
    const request = () => handlers["generate-reply-draft"](post({ case_id: "case", action_dedupe_key: "key" }));
    const first = await (await request()).json(), second = await (await request()).json();
    assertEquals([first.ok, first.idempotent, first.draft], [true, false, draft]);
    assertEquals([second.ok, second.idempotent, second.draft], [true, true, draft]);
    assertEquals(tables.case_timeline_events.length, 2);
  });
});

Deno.test("generate-reply-draft: la demande d'information au client garde l'identité de l'utilisateur", async () => {
  await withEdgeFixture({
    tables: {
      quote_cases: [{ id: "case", thread_id: null, request_type: "SEA_FCL_IMPORT" }],
      quote_gaps: [{ id: uuid(9), case_id: "case", gap_key: "routing.destination_city", is_blocking: true, status: "open" }],
      case_timeline_events: [{ id: "action", case_id: "case", event_type: "manual_action", related_email_id: null, event_data: { dedupe_key: "key", action_code: "REQUEST_CLIENT_INFO_FOR_GAPS", status: "open", requested_gap_keys: ["routing.destination_city"] } }],
    },
    // Marqueur posé en base par le déclencheur de verrou des demandes client.
    intercept: (call) => {
      if (call.method === "POST" && call.path.endsWith("/case_timeline_events")) (call.body as { event_data: Row }).event_data.client_gap_fence_version = 1;
      return undefined;
    },
  }, async ({ tables }) => {
    const response = await handlers["generate-reply-draft"](post({ case_id: "case", action_dedupe_key: "key" }));
    const body = await response.json();
    assertEquals([response.status, body.ok, body.deterministic], [200, true, true]);
    assertEquals(tables.client_gap_requests.map((row) => [row.gap_key, row.status, row.created_by]), [["routing.destination_city", "drafted", USER_ID]]);
  });
});

const scope = "a".repeat(64);
const scenarioRequest = { case_id: uuid(1), scenario_id: uuid(2), scenario_pricing_run_id: uuid(3), expected_scope_hash: scope, idempotency_key: "synthetic-key" };
const scenario = (rpc: () => Response) => withEdgeFixture({
  tables: {
    quote_scenarios: [{ id: uuid(2), case_id: uuid(1), scope_hash: scope }],
    quote_scenario_pricing_runs: [{ id: uuid(3), case_id: uuid(1), scenario_id: uuid(2), status: "success", qualification: "provisional", scenario_scope_hash: scope }],
  },
  intercept: (call) => call.path.endsWith("/rpc/create_scenario_quotation_version") ? rpc() : undefined,
}, async ({ tables }) => {
  const response = await handlers["generate-scenario-quotation-version"](post(scenarioRequest));
  await response.body?.cancel();
  return { status: response.status, events: tables.runtime_events.map((row) => [row.status, row.error_code ?? null, row.http_status]) };
});

Deno.test("generate-scenario-quotation-version: chaque issue est journalisée avec un statut accepté par la base", async () => {
  assertEquals(await scenario(() => Response.json({ version_id: "v" })), { status: 200, events: [["ok", null, 200]] });
  // Contrainte runtime_events : ok / retryable_error / fatal_error. L'ancien `validation_error` était refusé.
  for (const [message, code, status] of [
    ["SCENARIO_STALE", "CONFLICT_INVALID_STATE", 409], ["FORBIDDEN_CROSS_CASE", "FORBIDDEN_OWNER", 403], ["VALIDATION_FAILED", "VALIDATION_FAILED", 400],
  ] as [string, string, number][]) {
    assertEquals(await scenario(() => Response.json({ message }, { status: 400 })), { status, events: [["fatal_error", code, status]] });
  }
});

Deno.test("create-pad-v5-classification-candidate: suggestion à accepter, reprise idempotente, conflit et refus d'accès", async () => {
  const shadow = { id: uuid(2), row_key: "row", nstr3_code: "011", nstr_label: "Blé", v5_pad_category: "t02", v5_decision: "AUTO_SAFE", v5_confidence: 90, source_version: "v", source_hash: "h", is_active: true };
  let writable = true;
  await withEdgeFixture({
    tables: { pad_cn2008_mapping_v5_shadow: [shadow, { ...shadow, id: uuid(3), row_key: "other" }] },
    intercept: (call) => call.path.endsWith("/rpc/has_case_write_access") ? Response.json(writable) : undefined,
  }, async ({ tables }) => {
    const send = async (shadow_id: string) => {
      const response = await handlers["create-pad-v5-classification-candidate"](post({ case_id: uuid(1), shadow_id }));
      return { status: response.status, body: await response.json() };
    };
    const created = await send(uuid(2)), replay = await send(uuid(2)), conflict = await send(uuid(3));
    assertEquals([created.status, created.body.idempotent, created.body.candidate.status, created.body.candidate.pad_category, created.body.candidate.confidence], [200, false, "suggested", "T02", 0.9]);
    assertEquals([replay.status, replay.body.idempotent, conflict.status], [200, true, 409]);
    writable = false;
    assertEquals((await send(uuid(2))).status, 403);
    assertEquals(tables.commodity_classification_candidates.length, 1);
  });
});
