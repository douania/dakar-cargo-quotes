/** Exécute le vrai handler `build-case-puzzle` (gelé, inchangé) sur un e-mail sans contenu métier,
 * et rapporte les écritures du fait `client.code`. Base, Auth et IA synthétiques. */
import { type Call, HOST, post, type Row, withEdgeFixture } from "./edge-handler-fixture.ts";

const flag = Deno.env.get("BUILD_CASE_PUZZLE_DISABLE_SERVE");
Deno.env.set("BUILD_CASE_PUZZLE_DISABLE_SERVE", "1");
const module = "../build-case-puzzle/index.ts";
const { buildCasePuzzleHandler } = await import(module);
if (flag === undefined) Deno.env.delete("BUILD_CASE_PUZZLE_DISABLE_SERVE");
else Deno.env.set("BUILD_CASE_PUZZLE_DISABLE_SERVE", flag);

export async function resolveClientCodeFor(sender: string, contacts: Row[], existing: Row[] = []) {
  const tables: Record<string, Row[]> = {
    quote_cases: [{ id: "case", thread_id: "thread", status: "FACTS_PARTIAL", request_type: "UNKNOWN",
      email_threads: { id: "thread", client_email: sender, subject_normalized: "Merci" } }],
    emails: [{ id: "mail", thread_ref: "thread", from_address: sender, to_addresses: ["operator@example.invalid"],
      subject: "Merci", body_text: "Merci reçu.", sent_at: "2026-10-18T12:00:00Z" }],
    known_business_contacts: contacts,
    quote_facts: existing,
  };
  const reply = (call: Call): Response => {
    if (call.path.endsWith("/case_document_analysis_inspect")) {
      return Response.json({ contract: 1, scope: "manual_case_documents", context_hash: "a".repeat(32), documents: [], readable_email_count: 0, latest: null });
    }
    if (call.path.endsWith("/supersede_fact")) return Response.json("new-fact");
    if (call.path.includes("/rpc/")) return Response.json([]);
    if (call.method === "HEAD") return new Response(null, { headers: { "Content-Range": "*/0" } });
    if (call.method !== "GET") return Response.json([]);
    const key = call.params.get("fact_key");
    const rows = (tables[call.path.split("/").pop()!] ?? []).filter((row) => !key?.startsWith("eq.") || row.fact_key === key.slice(3));
    return Response.json(rows);
  };
  // Une lecture « objet unique » attend un objet : la base synthétique renvoie une liste, convertie ici.
  return await withEdgeFixture({ intercept: reply, ai: {} }, async ({ calls }) => {
    const fixtureFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input as Request, init), response = await fixtureFetch(request.clone());
      if (!request.url.startsWith(`${HOST}/rest/v1/`) || !request.headers.get("accept")?.includes("vnd.pgrst.object")) return response;
      const data = await response.json();
      return Response.json(Array.isArray(data) ? data[0] ?? null : data, { status: response.status });
    };
    try {
      const response = await buildCasePuzzleHandler(post({ case_id: "case" }));
      return {
        status: response.status, body: await response.json(),
        writes: calls.filter((call) => call.path.endsWith("/supersede_fact")).map((call) => call.body as Row)
          .filter((fact) => fact.p_fact_key === "client.code"),
      };
    } finally { globalThis.fetch = fixtureFetch; }
  });
}
