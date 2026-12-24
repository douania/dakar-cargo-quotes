/**
 * Exécute le véritable handler `set-case-fact` (composant gelé, source inchangée).
 * PostgREST, Auth et le RPC `supersede_fact` sont synthétiques : ces tests prouvent ce que le
 * handler demande à la base, pas ce que PostgreSQL applique (verrou, unicité, RLS).
 */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { type Call, HOST, loadHandler, post, type Row, USER_ID, withEdgeFixture } from "./edge-handler-fixture.ts";

const handler = await loadHandler(() => import("../set-case-fact/index.ts"));

const CASE = "22222222-2222-4222-8222-222222222222";
const OTHER_CASE = "33333333-3333-4333-8333-333333333333";
const FACT = "44444444-4444-4444-8444-444444444444";
const OPERATOR_TOKEN = "jeton-operateur";

interface Options {
  authenticated?: boolean;
  workspaceAccess?: boolean | "unavailable";
  cases?: Row[];
  gaps?: Row[];
  refuseWrite?: boolean;
}

/** Envoie une requête au vrai handler et rapporte tout ce qu'il a demandé à la base. */
async function send(body: unknown, options: Options = {}, token: string | null = OPERATOR_TOKEN) {
  return await withEdgeFixture({
    authenticated: options.authenticated,
    workspaceAccess: options.workspaceAccess,
    tables: {
      quote_cases: options.cases ?? [{ id: CASE }], client_gap_requests: options.gaps ?? [],
      case_timeline_events: [], runtime_events: [],
    },
    intercept: (call) => call.path !== "/rest/v1/rpc/supersede_fact" ? undefined
      : options.refuseWrite ? Response.json({ code: "P0001", message: "refus synthétique" }, { status: 400 })
      : Response.json(FACT),
  }, async ({ tables, calls, writes }) => {
    const response = await handler(post(body, token));
    const text = await response.text();
    return {
      status: response.status, json: text ? JSON.parse(text) : null, tables, calls, writes: writes(),
      facts: calls.filter((call: Call) => call.path === "/rest/v1/rpc/supersede_fact"),
    };
  });
}
const text = (fact_key: string, value_text: unknown, extra: Row = {}) => ({ case_id: CASE, fact_key, value_text, ...extra });
const json = (fact_key: string, value_json: unknown) => ({ case_id: CASE, fact_key, value_json });

// ── Authentification et accès ──────────────────────────────────────────────

for (const [name, options, token, status] of [
  ["sans jeton", {}, null, 401],
  ["jeton refusé", { authenticated: false }, OPERATOR_TOKEN, 401],
  ["hors de l'espace interne", { workspaceAccess: false }, OPERATOR_TOKEN, 403],
  ["contrôle d'accès en panne", { workspaceAccess: "unavailable" }, OPERATOR_TOKEN, 503],
] as Array<[string, Options, string | null, number]>) {
  Deno.test(`set-case-fact : ${name} -> ${status}, aucune écriture`, async () => {
    const result = await send(text("cargo.description", "Textiles"), options, token);
    assertEquals(result.status, status);
    assertEquals(result.writes, []);
  });
}

Deno.test("set-case-fact : un dossier invisible pour l'opérateur est refusé sans écrire de fait", async () => {
  const result = await send(text("cargo.description", "Textiles"), { cases: [{ id: OTHER_CASE }] });
  assertEquals(result.status, 403);
  assertEquals(result.json.error.code, "FORBIDDEN_OWNER");
  assertEquals(result.facts, []);
  assertEquals(result.tables.case_timeline_events, []);
});

Deno.test("set-case-fact : le dossier est vérifié avec le jeton de l'opérateur, avant l'écriture privilégiée", async () => {
  const { calls } = await send(text("cargo.description", "Textiles"));
  const read = calls.findIndex((call) => call.path === "/rest/v1/quote_cases");
  const write = calls.findIndex((call) => call.path === "/rest/v1/rpc/supersede_fact");
  assert(read >= 0 && read < write);
  assertEquals(calls[read].authorization, `Bearer ${OPERATOR_TOKEN}`);
  assertEquals(calls[read].params.get("id"), `eq.${CASE}`);
  assert(calls[write].authorization !== `Bearer ${OPERATOR_TOKEN}`);
});

// ── Validation des entrées ─────────────────────────────────────────────────

const REJECTED: Array<[string, unknown]> = [
  ["dossier absent", { fact_key: "cargo.description", value_text: "x" }],
  ["clé absente", { case_id: CASE, value_text: "x" }],
  ["clé hors liste", text("pricing.total_ht", "1000")],
  ["clé héritée du prototype", text("constructor", "x")],
  ["clé voisine d'une clé permise", text("cargo.weight_kg ", "x")],
  ["poids net négatif", { case_id: CASE, fact_key: "cargo.weight_net_kg", value_number: -1 }],
  ["poids net en texte", text("cargo.weight_net_kg", "151")],
  ["devise inconnue", text("cargo.value_currency", "GBP2")],
  ["dimensions sans unité", text("cargo.dimensions", "48x36x29")],
  ["mode terminal inconnu", text("routing.terminal_operation_mode", "FERRY")],
  ["mode terminal ambigu", text("routing.terminal_operation_mode", "LOLO", { value_number: 1 })],
  ["famille DTHC inconnue", text("pricing.dthc_family", "AUTRE")],
  ["famille DTHC ambiguë", text("pricing.dthc_family", "BASIC", { value_json: {} })],
  ["danger incertain", text("cargo.dangerous_goods", "peut-être")],
  ["danger numérique", { case_id: CASE, fact_key: "cargo.dangerous_goods", value_number: 0 }],
  ["classe IMDG sans division", text("cargo.imo_class", "4")],
  ["numéro ONU incomplet", text("cargo.un_number", "UN12")],
  ["conteneurs hors tableau", json("cargo.containers", { type: "40HC" })],
  ["plus de 50 conteneurs", json("cargo.containers", Array.from({ length: 51 }, () => ({ type: "40HC", quantity: 1 })))],
  ["conteneur nul", json("cargo.containers", [null])],
  ["quantité de conteneurs nulle", json("cargo.containers", [{ type: "40HC", quantity: 0 }])],
  ["nombre de conteneurs négatif", json("cargo.containers", [{ type: "40HC", count: -2 }])],
  ["type de conteneur vide", json("cargo.containers", [{ type: " ", quantity: 1 }])],
  ["articles hors tableau", json("cargo.articles_detail", "x")],
  ["plus de 50 articles", json("cargo.articles_detail", Array.from({ length: 51 }, () => ({ value: 1 })))],
  ["valeur d'article négative", json("cargo.articles_detail", [{ value: -1 }])],
  ["valeur d'article en texte", json("cargo.articles_detail", [{ value: "100" }])],
  ["code SH numérique", json("cargo.articles_detail", [{ hs_code: 8429 }])],
  ["devise d'article numérique", json("cargo.articles_detail", [{ currency: 1 }])],
];
for (const [name, body] of REJECTED) {
  Deno.test(`set-case-fact : refuse ${name}, sans toucher au dossier`, async () => {
    const result = await send(body);
    assertEquals(result.status, 400);
    assertEquals(result.json.error.code, "VALIDATION_FAILED");
    assertEquals(result.facts, []);
    assertEquals(result.tables.case_timeline_events, []);
  });
}

Deno.test("set-case-fact : un corps illisible échoue sans écrire de fait", async () => {
  await withEdgeFixture({ tables: { runtime_events: [] } }, async ({ calls }) => {
    const response = await handler(new Request(`${HOST}/functions/v1/fixture`, {
      method: "POST", headers: { Authorization: `Bearer ${OPERATOR_TOKEN}` }, body: "{",
    }));
    assert(response.status >= 400);
    await response.body?.cancel();
    assertEquals(calls.filter((call) => call.path.endsWith("/supersede_fact")), []);
  });
});

// ── Valeur écrite ──────────────────────────────────────────────────────────

for (const [key, raw, stored] of [
  ["cargo.value_currency", " fcfa ", "XOF"],
  ["cargo.dimensions", "48 x 36,5 x 29 CM x28", "48x36.5x29 cm x28"],
  ["routing.terminal_operation_mode", "roro", "RORO"],
  ["pricing.dthc_family", "reefer", "REEFER"],
  ["cargo.dangerous_goods", "oui", "YES"],
  ["cargo.dangerous_goods", "non", "NO"],
  ["cargo.un_number", "1203", "UN1203"],
  ["cargo.imo_class", "4.1", "4.1"],
]) {
  Deno.test(`set-case-fact : ${key} « ${raw} » est enregistré « ${stored} », y compris dans la trace`, async () => {
    const result = await send(text(key, raw));
    assertEquals(result.status, 200);
    assertEquals((result.facts[0].body as Row).p_value_text, stored);
    assertEquals((result.tables.case_timeline_events[0].event_data as Row).value_text, stored);
  });
}

Deno.test("set-case-fact : zéro reste zéro et ne devient pas inconnu", async () => {
  for (const key of ["cargo.freight_cost", "cargo.weight_net_kg"]) {
    const { facts } = await send({ case_id: CASE, fact_key: key, value_number: 0 });
    assertEquals((facts[0].body as Row).p_value_number, 0);
    assertEquals((facts[0].body as Row).p_value_text, null);
  }
});

Deno.test("set-case-fact : chaque famille de clé garde sa catégorie", async () => {
  for (const [key, category] of [
    ["client.code", "contacts"], ["cargo.description", "cargo"], ["routing.incoterm", "routing"],
    ["service.package", "service"], ["customs.regime_code", "customs"], ["regulatory.exemption_title", "regulatory"],
  ]) {
    const { facts } = await send(text(key, "valeur"));
    assertEquals((facts[0].body as Row).p_fact_category, category);
  }
});

// ── Provenance, traçabilité, erreurs ───────────────────────────────────────

Deno.test("set-case-fact : l'appelant ne choisit ni la provenance, ni la confiance, ni l'opérateur", async () => {
  const result = await send(text("cargo.description", "Textiles", {
    source_type: "ai_extraction", p_source_type: "ai_extraction", confidence: 0.1,
    user_id: OTHER_CASE, actor_user_id: OTHER_CASE, source_excerpt: "imposé",
  }));
  assertEquals(result.status, 200);
  assertEquals(result.json.data, { fact_id: FACT });
  assertEquals(result.facts.length, 1);
  assertEquals(result.facts[0].body, {
    p_case_id: CASE, p_fact_key: "cargo.description", p_fact_category: "cargo",
    p_value_text: "Textiles", p_value_number: null, p_value_json: null,
    p_source_type: "manual_input", p_confidence: 1,
    p_source_excerpt: "[set-case-fact] Manual injection by operator",
  });
  const [event] = result.tables.case_timeline_events;
  assertEquals(
    [event.case_id, event.event_type, event.actor_type, event.actor_user_id, event.related_fact_id],
    [CASE, "fact_injected_manual", "operator", USER_ID, FACT],
  );
  assertEquals(event.event_data, { fact_key: "cargo.description", value_text: "Textiles", source: "set-case-fact" });
});

Deno.test("set-case-fact : une écriture refusée par la base n'est ni annoncée, ni tracée, ni propagée", async () => {
  const gap = { id: "gap", case_id: CASE, gap_key: "cargo.description", status: "answered" };
  const result = await send(text("cargo.description", "Textiles"), { refuseWrite: true, gaps: [gap] });
  assertEquals(result.status, 500);
  assertEquals(result.json.ok, false);
  assertEquals(result.json.error.retryable, true);
  assertEquals(result.tables.case_timeline_events, []);
  assertEquals(result.tables.client_gap_requests, [gap]);
  assertEquals(result.tables.runtime_events.map((row) => row.status), ["retryable_error"]);
});

// ── Demandes de clarification ──────────────────────────────────────────────

Deno.test("set-case-fact : seule la réponse du même dossier et de la même clé est validée", async () => {
  const gap = (id: string, change: Row = {}) => ({ id, case_id: CASE, gap_key: "cargo.description", status: "answered", ...change });
  const untouched = [
    gap("autre-dossier", { case_id: OTHER_CASE }), gap("autre-clé", { gap_key: "routing.incoterm" }),
    gap("non-répondue", { status: "sent" }), gap("annulée", { status: "cancelled" }),
  ];
  const result = await send(text("cargo.description", "Textiles"), { gaps: [...untouched, gap("cible")] });
  assertEquals(result.status, 200);
  assertEquals(result.tables.client_gap_requests, [
    ...untouched, gap("cible", { status: "validated", validated_fact_id: FACT }),
  ]);
});
