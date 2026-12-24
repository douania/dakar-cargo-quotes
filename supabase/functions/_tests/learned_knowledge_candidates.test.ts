import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
const previousFlag = Deno.env.get("LEARNED_KNOWLEDGE_DISABLE_SERVE");
Deno.env.set("LEARNED_KNOWLEDGE_DISABLE_SERVE", "1");
const { learnFromContentHandler } = await import("../learn-from-content/index.ts");
const { learnFromExpertHandler } = await import("../learn-from-expert/index.ts");
const { storeKnowledge, learnQuotationPuzzleHandler } = await import("../learn-quotation-puzzle/index.ts");
const { chatHandler } = await import("../chat/index.ts");
if (previousFlag === undefined) Deno.env.delete("LEARNED_KNOWLEDGE_DISABLE_SERVE");
else Deno.env.set("LEARNED_KNOWLEDGE_DISABLE_SERVE", previousFlag);

type Row = Record<string, unknown>;
type Handler = (request: Request) => Promise<Response>;
const HOST = "https://learning-fixture.invalid";
const EXPERT = "expert@example.invalid";
const extraction = { category: "tarif", name: "Transport fictif", description: "Nouveau texte IA", data: { montant: 999 }, confidence: 0.99 };
const approved = (extra: Row = {}): Row => ({ id: "known", category: "tarif", name: "Transport fictif", description: "Texte approuvé", data: { montant: 100 }, confidence: 0.8, is_validated: true, ...extra });
const candidate = (extra: Row = {}): Row => approved({ is_validated: false, ...extra });

/** Base PostgREST et IA synthétiques en mémoire : aucun réseau, secret ou dossier réel. */
async function withFixture<T>(options: { rows?: Row[]; approveBeforeWrite?: boolean | string; jobErrors?: { on: "terminal" | "progress"; times: number }; lookupError?: boolean; extractions?: Row[]; newExpert?: boolean; writeError?: boolean; ai?: Row | string | ((prompt: string) => Row); aiFailure?: boolean; job?: Row; attachments?: Row[] }, run: (state: { rows: Row[]; prompts: string[]; job: Row; marked: Row[] }) => Promise<T>) {
  const rows = structuredClone(options.rows ?? []), prompts: string[] = [], marked: Row[] = [], job: Row = { ...options.job };
  let jobErrors = options.jobErrors?.times ?? 0;
  const env: Record<string, string> = { SUPABASE_URL: HOST, SUPABASE_ANON_KEY: "synthetic", SUPABASE_SERVICE_ROLE_KEY: "synthetic", LOVABLE_API_KEY: "synthetic" };
  const old = Object.fromEntries(Object.keys(env).map((key) => [key, Deno.env.get(key)]));
  for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.hostname === "ai.gateway.lovable.dev") {
      const body = await request.json();
      prompts.push(body.messages[0].content);
      if (options.aiFailure) return new Response("synthetic", { status: 503 });
      if (options.ai !== undefined) {
        const answer = typeof options.ai === "function" ? options.ai(prompts.at(-1)!) : options.ai;
        return Response.json({ choices: [{ message: { content: typeof answer === "string" ? answer : JSON.stringify(answer) } }] });
      }
      return Response.json({ choices: [{ message: { content: JSON.stringify({ expert: {}, summary: "", extractions: options.extractions ?? [extraction] }) } }] });
    }
    if (url.origin !== HOST) throw new Error(`Unexpected external request ${url.hostname}`);
    if (url.pathname === "/auth/v1/user") return Response.json({ id: "11111111-1111-4111-8111-111111111111" });
    if (url.pathname.endsWith("/rpc/has_workspace_access")) return Response.json(true);
    if (url.pathname.includes("/rpc/")) return Response.json(1);
    const table = url.pathname.split("/").pop()!;
    const one = request.headers.get("accept")?.includes("vnd.pgrst.object");
    if (["emails", "expert_profiles", "puzzle_jobs"].includes(table) && request.method === "PATCH") {
      const change = await request.json();
      if (table === "puzzle_jobs" && jobErrors > 0 && (options.jobErrors!.on === "terminal") === ["failed", "completed"].includes(change.status)) {
        jobErrors--;
        return Response.json({ message: "synthetic job write failure" }, { status: 500 });
      }
      if (table === "puzzle_jobs") Object.assign(job, change);
      else marked.push({ table, ...change });
      return Response.json([]);
    }
    if (table === "puzzle_jobs" && request.method === "POST") return Response.json(Object.assign(job, { id: "job" }, await request.json()), { status: 201 });
    if (table === "puzzle_jobs") return Response.json(url.searchParams.has("id") ? job : null);
    if (table === "emails") {
      const email = { id: "mail", subject: "S", from_address: EXPERT, to_addresses: [], sent_at: "2026-01-01", body_text: "Texte" };
      return Response.json(one ? email : [email]);
    }
    if (table === "expert_profiles" && options.newExpert && request.method === "GET") return Response.json([]);
    if (table === "expert_profiles") return Response.json(one ? { id: "expert", name: "Expert" } : [{ id: "expert", name: "Expert" }]);
    if (table === "email_attachments") return Response.json(options.attachments ?? []);
    if (table !== "learned_knowledge") return Response.json(one ? null : []);
    const matches = () => rows.filter((row) => [...url.searchParams].every(([key, value]) => {
      if (value.startsWith("eq.")) return String(row[key]) === value.slice(3);
      if (value.startsWith("gte.")) return Number(row[key]) >= Number(value.slice(4));
      return true;
    }));
    if (request.method === "GET") {
      if (options.lookupError) return Response.json({ message: "synthetic lookup failure" }, { status: 500 });
      const found = matches();
      if (one) return found.length === 1 ? Response.json(found[0]) : Response.json({ code: "PGRST116", details: `The result contains ${found.length} rows` }, { status: 406 });
      return Response.json(structuredClone(found));
    }
    if (options.approveBeforeWrite) rows.forEach((row) => row.is_validated ||= options.approveBeforeWrite === true || row.id === options.approveBeforeWrite);
    const payload = await request.json();
    if (request.method === "PATCH") {
      const found = matches();
      found.forEach((row) => Object.assign(row, payload));
      return Response.json(found);
    }
    if (request.method === "POST") {
      const value = Array.isArray(payload) ? payload[0] : payload;
      if (options.writeError) return Response.json({ code: "XX000", message: "synthetic write failure" }, { status: 500 });
      // Contraintes réellement présentes dans les migrations.
      if (String(value.knowledge_type ?? "").length > 20) return Response.json({ code: "22001", message: "value too long for type character varying(20)" }, { status: 400 });
      const taken = rows.some((row) => row.id === value.id || (value.source_type === "attachment" && value.source_id && ["source_type", "source_id", "category"].every((key) => row[key] === value[key])));
      if (value.id && taken) return Response.json({ code: "23505", message: "duplicate key value" }, { status: 409 });
      rows.push({ id: `new-${rows.length}`, ...value });
      return Response.json(one ? rows.at(-1) : [rows.at(-1)], { status: 201 });
    }
    throw new Error(`Unexpected ${request.method} ${table}`);
  };
  try {
    return await run({ rows, prompts, job, marked });
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(old)) value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value);
  }
}
async function call(handler: Handler, body: unknown, status = 200) {
  const response = await handler(new Request(`${HOST}/fn`, { method: "POST", headers: { Authorization: "Bearer synthetic", "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const text = await response.text();
  assertEquals(response.status, status, text);
  return JSON.parse(text);
}
const puzzle = (name = "Transport fictif") => ({
  tariff_lines: [], contacts: [], cargo: {}, routing: { destination_port: "Dakar" }, timing: {}, negotiation: {}, matching_criteria: {}, carrier: null, puzzle_completeness: 90,
  ...(name ? { tariff_lines: [{ service: name, category: "X", amount: 999, currency: "XOF" }], matching_criteria: { destination_port: "Dakar" } } : {}),
});
type Writer = { label: string; run: (force?: boolean, status?: number) => Promise<Row>; name: string };
const writers: Writer[] = [
  { label: "learn-from-content", name: extraction.name, run: (forceRelearn = false, status) => call(learnFromContentHandler, { contentType: "email", contentId: "mail", forceRelearn }, status) },
  { label: "learn-from-expert", name: extraction.name, run: (forceRelearn = false, status) => call(learnFromExpertHandler, { expertEmail: EXPERT, forceRelearn }, status) },
  { label: "learn-quotation-puzzle", name: "Transport fictif - Dakar", run: () => storeKnowledge(createClient(HOST, "synthetic"), puzzle() as never, "thread-synthetic", ["mail"], []) as unknown as Promise<Row> },
];
for (const writer of writers) {
  Deno.test(`${writer.label} : une confiance élevée ne vaut jamais approbation`, () => withFixture({}, async ({ rows }) => {
    await writer.run();
    assert(rows.some((row) => row.name === writer.name), "La connaissance utile est conservée comme candidate");
    assert(rows.every((row) => row.is_validated === false));
  }));
  for (const force of [false, true]) {
    Deno.test(`${writer.label} : une connaissance approuvée reste intacte (relance forcée : ${force})`, () => withFixture({ rows: [approved({ name: writer.name })] }, async ({ rows }) => {
      await writer.run(force);
      assertEquals(rows.filter((row) => row.name === writer.name), [approved({ name: writer.name })]);
    }));
  }
  Deno.test(`${writer.label} : une approbation survenue pendant l'écriture est respectée`, () => withFixture({ rows: [candidate({ name: writer.name })], approveBeforeWrite: true }, async ({ rows }) => {
    await writer.run();
    assertEquals(rows.filter((row) => row.name === writer.name), [approved({ name: writer.name })]);
  }));
  Deno.test(`${writer.label} : une candidate reste actualisable et non approuvée`, () => withFixture({ rows: [candidate({ name: writer.name })] }, async ({ rows }) => {
    await writer.run();
    const row = rows.find((row) => row.name === writer.name)!;
    assertEquals(row.is_validated, false);
    assert(JSON.stringify(row.data).includes("999"));
  }));
  for (const [label, fault] of [["lecture", { lookupError: true, rows: [approved({ name: writer.name })] }], ["écriture", { writeError: true }]] as const) {
    Deno.test(`${writer.label} : ${label} défaillante, échec signalé et source non marquée traitée`, () => withFixture(fault as never, async ({ rows, marked }) => {
      const before = structuredClone(rows);
      const result = await writer.run(false, 500);
      // Le puzzle écrit deux connaissances : la ligne tarifaire et le résumé de l'échange.
      assertEquals([result.stored, result.failed], [0, writer.label === "learn-quotation-puzzle" ? 2 : 1]);
      if ("success" in result) assertEquals(result.success, false);
      assertEquals(rows, before);
      assertEquals(marked, []);
    }));
  }
  Deno.test(`${writer.label} : exécutions simultanées, une seule candidate puis relance possible`, () => withFixture({}, async ({ rows }) => {
    await Promise.all([writer.run(), writer.run(), writer.run()]);
    await writer.run(true);
    const written = rows.filter((row) => row.name === writer.name);
    assertEquals(written.length, 1);
    assert(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(String(written[0].id)), "Identifiant accepté par une colonne UUID");
  }));
  Deno.test(`${writer.label} : une approbation protège aussi en présence d'anciens doublons`, () => withFixture({ rows: [candidate({ id: "a", name: writer.name }), approved({ id: "b", name: writer.name })] }, async ({ rows }) => {
    const before = structuredClone(rows);
    await writer.run(true);
    assertEquals(rows.filter((row) => row.name === writer.name), before);
  }));
  Deno.test(`${writer.label} : anciens doublons, aucun n'est modifié même si l'autre est approuvé entre-temps`, () => withFixture({ rows: ["a", "b"].map((id) => candidate({ id, name: writer.name })), approveBeforeWrite: "b" }, async ({ rows }) => {
    const before = structuredClone(rows[0]);
    const result = await writer.run(true);
    assertEquals(rows.find((row) => row.id === "a"), before);
    assertEquals([result.duplicates, result.failed], [1, 0]);
  }));
  Deno.test(`${writer.label} : une actualisation remplace aussi toute la provenance`, () => withFixture({ rows: [candidate({ name: writer.name, source_type: "document", source_id: "old-doc", matching_criteria: { destination: "Ancienne" }, knowledge_type: "carrier_info" })] }, async ({ rows }) => {
    await writer.run(true);
    const row = rows.find((row) => row.name === writer.name)!;
    assert(JSON.stringify(row.data).includes("999"));
    assertEquals(row.source_type, writer.label === "learn-from-expert" ? "expert_learning" : "email");
    assertEquals(row.source_id, writer.label === "learn-from-expert" ? null : "mail");
    assert(!JSON.stringify(row).includes("Ancienne"));
    assert(row.knowledge_type !== "carrier_info");
    if (writer.label === "learn-from-expert") assertEquals((row.data as Row).expert_email, EXPERT);
  }));
}
Deno.test("learn-from-expert : un expert sans profil est créé puis traité", () => withFixture({ newExpert: true }, async ({ rows }) => {
  const result = await call(learnFromExpertHandler, { expertEmail: EXPERT });
  assertEquals([result.success, result.stored, rows.length], [true, 1, 1]);
}));
Deno.test("learn-from-content : sans identifiant de source, l'ancienne provenance est effacée", () => withFixture({ rows: [candidate({ source_type: "document", source_id: "old-doc" })] }, async ({ rows }) => {
  await call(learnFromContentHandler, { contentType: "email", content: "Texte", forceRelearn: true });
  assertEquals([rows[0].source_type, rows[0].source_id], ["email", null]);
}));
Deno.test("learn-from-content : une réponse IA illisible est un échec, une réponse vide n'en est pas un", async () => {
  const body = { contentType: "email", contentId: "mail" };
  for (const ai of ["illisible", {}]) {
    await withFixture({ ai }, async ({ marked }) => {
      assertEquals((await call(learnFromContentHandler, body, 500)).success, false);
      assertEquals(marked, []);
    });
  }
  await withFixture({ ai: { extractions: [] } }, async ({ marked }) => {
    const result = await call(learnFromContentHandler, body);
    assertEquals([result.success, result.stored, result.failed, marked.length], [true, 0, 0, 1]);
  });
});
Deno.test("learn-from-content : une extraction incomplète est ignorée, pas comptée en échec", () => withFixture({ extractions: [{ ...extraction, name: "" }, { ...extraction, data: null }, extraction] }, async () => {
  const result = await call(learnFromContentHandler, { contentType: "email", content: "Texte" });
  assertEquals([result.success, result.stored, result.failed, result.ignored], [true, 1, 0, 2]);
}));
Deno.test("une connaissance renommée par un humain n'empêche pas une nouvelle candidate", () => withFixture({}, async ({ rows }) => {
  await call(learnFromContentHandler, { contentType: "email", content: "Texte" });
  Object.assign(rows[0], { name: "Nom corrigé", is_validated: true });
  await Promise.all([1, 2].map(() => call(learnFromContentHandler, { contentType: "email", content: "Texte" })));
  assertEquals(rows.map((row) => [row.name, row.is_validated]), [["Nom corrigé", true], [extraction.name, false]]);
}));
const puzzleAi = { quotation_found: true, carrier: "CMA", routing: { destination_city: "Dakar" }, clarifications: [], negotiation_occurred: false, contacts: [] };
const PHASES = ["extract_request", "extract_clarifications", "extract_quotation", "extract_negotiation", "extract_contacts"];
/** Exécute le vrai mode « start » en attendant le travail d'arrière-plan. */
async function startPuzzle() {
  const work: Promise<unknown>[] = [], global = globalThis as unknown as Record<string, unknown>, old = global.EdgeRuntime;
  global.EdgeRuntime = { waitUntil: (promise: Promise<unknown>) => work.push(promise) };
  try {
    await call(learnQuotationPuzzleHandler, { mode: "start", threadId: "thread-synthetic" });
    await Promise.all(work);
  } finally {
    if (old === undefined) delete global.EdgeRuntime;
    else global.EdgeRuntime = old;
  }
}
Deno.test("learn-quotation-puzzle : arrière-plan réussi, emails marqués analysés", () => withFixture({ ai: puzzleAi }, async ({ job, rows }) => {
  await startPuzzle();
  assertEquals([job.status, job.knowledge_stored, job.emails_analyzed_ids, rows.length], ["completed", 1, ["mail"], 1]);
}));
Deno.test("learn-quotation-puzzle : échec de stockage, traitement en échec et emails à reprendre", () => withFixture({ ai: puzzleAi, writeError: true }, async ({ job }) => {
  await startPuzzle();
  assertEquals([job.status, job.error_phase, job.emails_analyzed_ids], ["failed", "knowledge_storage", []]);
  assertEquals((job.final_puzzle as Row).carrier, "CMA", "L'analyse déjà payée reste consultable");
}));
Deno.test("learn-quotation-puzzle : phase IA en échec, emails non marqués analysés", () => withFixture({ aiFailure: true }, async ({ job }) => {
  await startPuzzle();
  assertEquals([job.status, job.emails_analyzed_ids], ["failed", []]);
}));
Deno.test("learn-quotation-puzzle : une réponse vide, rejetée ou hors format n'est jamais une étape réussie", async () => {
  for (const ai of ["", {}, { error: "rejet" }, { ...puzzleAi, error: "rejet" }, { message: "désolé" }, { cargo: null, clarifications: "non", quotation_found: "?", negotiation_occurred: null, contacts: {} }]) {
    await withFixture({ ai }, async ({ job }) => {
      await startPuzzle();
      assertEquals([job.status, job.phases_completed ?? [], job.emails_analyzed_ids], ["failed", [], []], JSON.stringify(ai));
    });
    await withFixture({ ai }, async () => {
      const result = await call(learnQuotationPuzzleHandler, { threadId: "thread-synthetic" }, 500);
      assertEquals([result.success, result.phases_failed], [false, PHASES]);
    });
  }
});
Deno.test("learn-quotation-puzzle : une réponse conforme sans cotation est une réussite", () => withFixture({ ai: { cargo: {}, clarifications: [], quotation_found: false, negotiation_occurred: false, contacts: [] } }, async ({ job }) => {
  await startPuzzle();
  assertEquals([job.status, job.phases_completed, job.emails_analyzed_ids, job.error_message], ["completed", PHASES, ["mail"], null]);
}));
Deno.test("learn-quotation-puzzle : une seule étape en échec est signalée, conservée et reprise sans saut", async () => {
  const isClarification = (prompt: string) => prompt.includes("échanges de clarification");
  await withFixture({ ai: (prompt) => isClarification(prompt) ? {} : puzzleAi }, async ({ job }) => {
    await startPuzzle();
    assertEquals([job.status, job.error_phase, job.emails_analyzed_ids], ["completed", "extract_clarifications", []]);
    assert(String(job.error_message).includes("partielle"));
    assertEquals((job.final_puzzle as Row).carrier, "CMA");
  });
  const others = PHASES.filter((phase) => phase !== "extract_clarifications");
  await withFixture({ ai: puzzleAi, job: { id: "job", thread_id: "thread-synthetic", status: "running", phases_completed: others, partial_results: Object.fromEntries(others.map((phase) => [phase, puzzleAi])) } }, async (state) => {
    const result = await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" });
    assertEquals([result.phase_completed, state.prompts.map(isClarification)], ["extract_clarifications", [true]]);
  });
});
Deno.test("learn-quotation-puzzle : un état final non enregistré n'est jamais annoncé", async () => {
  for (const writeError of [true, false]) {
    const lasting = { ai: puzzleAi, writeError, jobErrors: { on: "terminal" as const, times: 99 } };
    await withFixture(lasting, async (state) => {
      await startPuzzle();
      assertEquals([state.job.status, state.job.emails_analyzed_ids], ["running", undefined]);
      const result = await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" }, 500);
      assertEquals(result.success, false);
      assertEquals(state.prompts.length, PHASES.length, "La reprise ne repaie pas l'analyse");
    });
    // Panne passagère : l'état et sa cause sont bien conservés.
    await withFixture({ ...lasting, jobErrors: { on: "terminal", times: 1 } }, async ({ job }) => {
      await startPuzzle();
      assertEquals([job.status, job.error_phase], writeError ? ["failed", "knowledge_storage"] : ["completed", null]);
      assertEquals((job.final_puzzle as Row).carrier, "CMA");
    });
  }
});
Deno.test("learn-quotation-puzzle : une étape non enregistrée n'est pas annoncée terminée", () => withFixture({ ai: puzzleAi, jobErrors: { on: "progress", times: 1 }, job: { id: "job", thread_id: "thread-synthetic", status: "running", phases_completed: [], partial_results: {} } }, async () => {
  const result = await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" });
  assertEquals([result.phase_completed, result.can_retry], [undefined, true]);
}));
const runningJob = (partial: Row, phases = PHASES): Row => ({ id: "job", thread_id: "thread-synthetic", status: "running", phases_completed: phases, partial_results: partial });
const allPhases = (value: unknown) => Object.fromEntries(PHASES.map((phase) => [phase, value]));
/** Chaque champ relu après l'analyse, avec des valeurs hors format plausibles pour une IA. */
const malformed: [string, Row][] = [
  ...[{}, "texte", 5, true, [null], ["ligne"], [[]], [{ service: "THC", amount: {} }], [{ service: "THC", amount: ["5"] }]].map((value): [string, Row] => ["extract_quotation", { tariff_lines: value }]),
  ...[{}, 5, ["CMA"], true].map((value): [string, Row] => ["extract_quotation", { carrier: value }]),
  ...["texte", 5, []].map((value): [string, Row] => ["extract_quotation", { matching_criteria: value }]),
  ...[{}, "texte", 5, null, [null], ["contact"]].map((value): [string, Row] => ["extract_contacts", { contacts: value }]),
  ...["cargo", "routing", "timing"].flatMap((field) => ["texte", 5, [{}]].map((value): [string, Row] => ["extract_request", { [field]: value }])),
  ...["texte", [], { cargo: "texte" }, { routing: [1] }, { timing: 5 }].map((value): [string, Row] => ["extract_clarifications", { puzzle_updates: value }]),
];
Deno.test("learn-quotation-puzzle : une étape mal formée n'est jamais enregistrée comme terminée", async () => {
  for (const [phase, change] of malformed) {
    const label = `${phase} ${JSON.stringify(change)}`, previous = PHASES.filter((name) => name !== phase);
    await withFixture({ ai: { ...puzzleAi, ...change }, job: runningJob(Object.fromEntries(previous.map((name) => [name, puzzleAi])), previous) }, async ({ job }) => {
      const result = await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" });
      assertEquals([result.phase_failed, result.can_retry, job.phases_completed], [phase, true, previous], label);
    });
  }
});
Deno.test("learn-quotation-puzzle : une étape invalide déjà enregistrée est refaite puis le traitement se termine", async () => {
  for (const [phase, change] of malformed) {
    const label = `${phase} ${JSON.stringify(change)}`;
    await withFixture({ ai: puzzleAi, job: runningJob({ ...allPhases(puzzleAi), [phase]: { ...puzzleAi, ...change } }) }, async (state) => {
      const redone = await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" });
      assertEquals([redone.phase_completed, state.prompts.length], [phase, 1], label);
      assertEquals([...(state.job.phases_completed as string[])].sort(), [...PHASES].sort(), label);
      const done = await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" });
      assertEquals([done.status, state.job.status, state.prompts.length], ["completed", "completed", 1], label);
    });
  }
});
Deno.test("learn-quotation-puzzle : une cotation valide aux champs facultatifs absents reste acceptée", async () => {
  for (const quotation of [{ quotation_found: true, tariff_lines: null, carrier: null, matching_criteria: null }, { quotation_found: true, tariff_lines: [{ service: "THC", amount: null }, { service: "Transport", amount: "120" }, { amount: 5 }] }, { quotation_found: false, tariff_lines: "aucune" }]) {
    await withFixture({ job: runningJob({ ...allPhases(puzzleAi), extract_quotation: quotation }) }, async ({ job, prompts }) => {
      await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" });
      assertEquals([job.status, prompts.length], ["completed", 0], JSON.stringify(quotation));
    });
  }
});
Deno.test("learn-quotation-puzzle : une pièce jointe mal formée n'empêche ni la fin ni les tarifs exploitables", async () => {
  const lines = [{}, "texte", 5, true, [null, "ligne", { service: "THC", amount: {} }, { service: "THC", amount: 5, container_types: 40 }]];
  await withFixture({ attachments: lines.map((tariff_lines, index) => ({ id: `att-${index}`, email_id: "mail", filename: "f.pdf", content_type: "application/pdf", is_analyzed: true, extracted_data: { tariff_lines } })), job: runningJob(allPhases({ ...puzzleAi, carrier: null })) }, async ({ job, rows }) => {
    await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" });
    assertEquals([job.status, rows.map((row) => (row.data as Row).montant)], ["completed", [5]]);
  });
});
/** [valeur rendue par l'IA, montant retenu] ; null : aucun tarif enregistré. */
const amounts: [unknown, number | null][] = [
  [120, 120], [12.5, 12.5], ["120", 120], [" 120 ", 120], ["12,50", 12.5], ["12.5", 12.5], ["155 000", 155000], ["1\u202f500\u00a0000", 1500000],
  ["1.500.000", 1500000], ["1,500,000", 1500000], ["1.500,50", 1500.5], ["1,500.50", 1500.5],
  ["à confirmer", null], ["", null], ["120 à confirmer", null], ["100-200", null], ["-5", null], ["1e3", null], ["0x10", null], ["Infinity", null], ["12 34", null], ["1,50,000", null],
  ["1,500", null], ["1.500", null], // 1,5 ou 1500 : ambigu, donc non retenu.
  [0, null], [-5, null], [null, null],
  [0.001, 0.001], [1e307, 1e307], ["9007199254740991", 9007199254740991], ["9".repeat(310), null], ["1" + " 000".repeat(110), null],
];
Deno.test("learn-quotation-puzzle : seul un montant numérique sans ambiguïté devient un tarif", async () => {
  for (const [amount, expected] of amounts) {
    const line = { service: "THC", amount, currency: "XOF" }, label = JSON.stringify(amount);
    for (const source of ["email", "document"]) {
      await withFixture({}, async ({ rows }) => {
        const value = { ...puzzle(""), routing: {}, tariff_lines: source === "email" ? [line] : [] };
        await storeKnowledge(createClient(HOST, "synthetic"), value as never, "thread-synthetic", ["mail"], source === "email" ? [] : [{ id: "att", filename: "f.pdf", extracted_data: { tariff_lines: [line] } }]);
        const stored = rows.filter((row) => row.category === "tarif").map((row) => (row.data as Row)[source === "email" ? "amount" : "montant"]);
        assertEquals(stored, expected === null ? [] : [expected], `${source} ${label}`);
      });
    }
  }
});
Deno.test("learn-quotation-puzzle : une ligne à confirmer ne remplace jamais un prix valide", async () => {
  const lines = [{ service: "THC", amount: 5, currency: "XOF" }, { service: "THC", amount: "à confirmer", currency: "XOF" }];
  await withFixture({ ai: { ...puzzleAi, carrier: null, tariff_lines: lines }, attachments: [{ id: "att", email_id: "mail", filename: "f.pdf", content_type: "application/pdf", is_analyzed: true, extracted_data: { tariff_lines: lines } }] }, async ({ job, rows }) => {
    await startPuzzle();
    assertEquals([job.status, job.emails_analyzed_ids], ["completed", ["mail"]], "Une ligne à confirmer est une réponse normale");
    const tariffs = rows.filter((row) => row.category === "tarif").map((row) => row.data as Row);
    assertEquals(tariffs.map((data) => data.amount ?? data.montant), [5, 5]);
    assertEquals(((job.final_puzzle as Row).tariff_lines as Row[])[1].amount, "à confirmer", "L'analyse affichée garde la mention d'origine");
  });
});
Deno.test("learn-quotation-puzzle : le total n'additionne que des nombres complets et de même devise", async () => {
  for (const [lines, total, currency] of [
    [[[5, "XOF"], ["120", "FCFA"]], 125, "XOF"],
    [[[0.1, "EUR"], [0.2, "EUR"]], 0.1 + 0.2, "EUR"], // même addition qu'auparavant, sans arrondi
    [[[0.001, "XOF"]], 0.001, "XOF"],
    [[[0.004, "XOF"], [0.004, "XOF"]], 0.008, "XOF"],
    [[[1e307, "XOF"]], 1e307, "XOF"],
    [[[9007199254740991, "XOF"]], 9007199254740991, "XOF"],
    [[[1.7e308, "XOF"], [1.7e308, "XOF"]], null, null],
    [[["9".repeat(310), "XOF"], [5, "XOF"]], null, null],
    [[[5, "XOF"], ["à confirmer", "XOF"]], null, null],
    [[[5, "XOF"], [null, "XOF"]], null, null],
    [[[5, "XOF"], [120, "EUR"]], null, null],
    [[[5, "XOF"], [120, undefined]], null, null],
    [[[5, undefined], [120, undefined]], 125, null],
  ] as [[unknown, string | undefined][], number | null, string | null][]) {
    await withFixture({}, async ({ rows }) => {
      const tariff_lines = lines.map(([amount, currency], index) => ({ service: `S${index}`, amount, currency }));
      await storeKnowledge(createClient(HOST, "synthetic"), { ...puzzle(""), routing: {}, tariff_lines } as never, "thread-synthetic", ["mail"], []);
      const quotation = rows.find((row) => row.category === "quotation_exchange")!, summary = (quotation.data as Row).tariff_summary as Row;
      assertEquals([summary.total_amount, summary.currency ?? null], [total, currency], JSON.stringify(lines));
      assertEquals(String(quotation.description).includes("total non calculable"), total === null);
      assert(currency === "EUR" || !String(quotation.description).includes("EUR"), "Aucune devise supposée");
    });
  }
});
Deno.test("learn-quotation-puzzle : une erreur imprévue à la clôture libère le traitement", () => withFixture({ attachments: [{ id: "att", email_id: "mail", filename: "f.pdf", content_type: "application/pdf", is_analyzed: true, extracted_data: { tariff_lines: [{ service: "THC", amount: 5 }] } }], job: runningJob(allPhases(puzzleAi)) }, async ({ job }) => {
  const digest = crypto.subtle.digest;
  crypto.subtle.digest = () => Promise.reject(new TypeError("synthetic unexpected error"));
  try {
    const result = await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" });
    assertEquals([result.status, job.status, job.emails_analyzed_ids], ["failed", "failed", []]);
  } finally {
    crypto.subtle.digest = digest;
  }
}));
Deno.test("provenance : un champ explicitement absent n'hérite jamais de l'ancienne valeur", async () => {
  const stale = { source_type: "document", source_id: "old-doc", description: "Ancien texte", matching_criteria: { destination: "Ancienne" }, knowledge_type: "carrier_info", valid_until: "2020-01-01" };
  const names = ["THC - ", "Cotation Dakar - Thread thread-s"];
  await withFixture({ rows: names.map((name, index) => candidate({ id: name, name, category: ["tarif", "quotation_exchange"][index], ...stale })) }, async ({ rows }) => {
    const value = { ...puzzle("THC"), matching_criteria: undefined, routing: { destination_city: "Dakar" } };
    await storeKnowledge(createClient(HOST, "synthetic"), value as never, "thread-synthetic", [], []);
    assertEquals(rows.length, 2);
    for (const row of rows) assertEquals([row.matching_criteria, row.source_id, row.valid_until], [null, null, null], String(row.name));
  });
  await withFixture({ rows: [candidate(stale)], extractions: [{ ...extraction, description: undefined, confidence: undefined }] }, async ({ rows }) => {
    await call(learnFromContentHandler, { content: "Texte", forceRelearn: true });
    assertEquals([rows[0].source_type, rows[0].source_id, rows[0].description, rows[0].matching_criteria, rows[0].confidence], [null, null, null, null, 0.5]);
  });
});
Deno.test("learn-from-content et learn-from-expert : chaque extraction est comptée dans un seul résultat", async () => {
  for (const writer of writers.slice(0, 2)) {
    for (const [confidence, expected] of [[0.5, [1, 0]], [1, [0, 1]]] as const) {
      await withFixture({ rows: [candidate({ confidence })] }, async () => {
        const result = await writer.run();
        assertEquals([result.updated, result.kept], [...expected]);
        assertEquals([result.protected, result.failed, result.ignored, result.duplicates], [0, 0, 0, 0]);
      });
    }
  }
});
Deno.test("learn-quotation-puzzle : la reprise par étapes et le mode direct signalent aussi l'échec", async () => {
  const job = { id: "job", thread_id: "thread-synthetic", status: "running", phases_completed: PHASES, partial_results: Object.fromEntries(PHASES.map((phase) => [phase, puzzleAi])) };
  await withFixture({ job, writeError: true }, async (state) => {
    const result = await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" });
    assertEquals([result.status, state.job.status, state.job.error_phase], ["failed", "failed", "knowledge_storage"]);
  });
  await withFixture({ job }, async (state) => {
    await call(learnQuotationPuzzleHandler, { mode: "tick", job_id: "job" });
    assertEquals(state.job.status, "completed");
  });
  await withFixture({ ai: puzzleAi, writeError: true }, async () => {
    const result = await call(learnQuotationPuzzleHandler, { threadId: "thread-synthetic" }, 500);
    assertEquals([result.success, result.knowledge_failed], [false, 1]);
  });
});
Deno.test("learn-quotation-puzzle : un tarif de pièce jointe respecte la limite de la base", () => withFixture({}, async ({ rows }) => {
  await storeKnowledge(createClient(HOST, "synthetic"), { ...puzzle(""), routing: {} } as never, "thread-synthetic", ["mail"], [{ id: "att", filename: "f.pdf", extracted_data: { tariff_lines: [{ service: "THC", amount: 5 }] } }]);
  assertEquals(rows.map((row) => row.name), ["THC - Export"]);
}));
Deno.test("learn-from-content : le nombre de connaissances protégées est restitué", () => withFixture({ rows: [approved()] }, async () => {
  const result = await call(learnFromContentHandler, { contentType: "email", content: "Texte" });
  assertEquals([result.stored, result.protected], [0, 1]);
}));
Deno.test("learn-quotation-puzzle : cotation, armateur et tarifs de pièce jointe approuvés restent intacts", async () => {
  const names = ["Cotation Dakar - Thread thread-s", "Armateur: CMA CGM", "THC - Dakar"];
  const categories = ["quotation_exchange", "carrier", "tarif"];
  const rows = names.map((name, index) => approved({ id: name, name, category: categories[index] }));
  await withFixture({ rows }, async (state) => {
    const value = { ...puzzle(), carrier: "CMA", routing: { destination_city: "Dakar", destination_port: "Dakar" } };
    await storeKnowledge(createClient(HOST, "synthetic"), value as never, "thread-synthetic", ["mail"], [{ id: "att", filename: "f.pdf", extracted_data: { tariff_lines: [{ service: "THC", amount: 5 }] } }]);
    for (const row of rows) assertEquals(state.rows.filter((r) => r.name === row.name), [row]);
  });
});

async function chatPrompt(rows: Row[], question = "Quel tarif pour un conteneur ?") {
  return await withFixture({ rows }, async ({ prompts }) => {
    const response = await chatHandler(new Request(`${HOST}/chat`, { method: "POST", headers: { Authorization: "Bearer synthetic" }, body: JSON.stringify({ messages: [{ role: "user", content: question }] }) }));
    await response.text();
    assertEquals(response.status, 200);
    return prompts[0];
  });
}
Deno.test("chat : aucun tarif, franchise ou honoraire figé dans les consignes", async () => {
  const prompt = await chatPrompt([]);
  for (const stale of ["133 500", "87 000", "110 000", "70 000", "150 000", "120 000", "100 000", "20 jours", "GRILLES TARIFAIRES OFFICIELLES"]) assert(!prompt.includes(stale), stale);
  assert(!/\d[\d ]*\s*(?:FCFA|XOF)/.test(prompt));
});
Deno.test("chat : une connaissance candidate n'est jamais présentée comme approuvée", async () => {
  const prompt = await chatPrompt([approved({ name: "Connue" }), candidate({ name: "Proposée" }), candidate({ name: "Statut absent", is_validated: null })]);
  const line = (name: string) => prompt.split("\n").find((text) => text.includes(`• ${name}`))!;
  assert(line("Connue").includes("[APPROUVÉE]"));
  assert(line("Proposée").includes("[CANDIDATE NON APPROUVÉE]"));
  assert(line("Statut absent").includes("[CANDIDATE NON APPROUVÉE]"));
});
