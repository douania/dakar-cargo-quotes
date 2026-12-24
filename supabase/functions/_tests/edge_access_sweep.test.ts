/**
 * Balayage d'accès : chaque Edge Function déployable est chargée et appelée réellement.
 * Sans jeton, avec un jeton refusé hors de l'espace interne ou si le contrôle est en panne, elle doit refuser sans rien écrire.
 * La liste vient du dossier : une nouvelle fonction sans contrôle d'accès fait échouer ce test.
 * Auth et base synthétiques : les politiques RLS elles-mêmes ne sont pas prouvées ici.
 */
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import process from "node:process";
import { type EdgeHandler, loadHandler, post, withEdgeFixture } from "./edge-handler-fixture.ts";

/** Répondent sans authentification, par décision : aucune donnée, aucune écriture. */
const PUBLIC: Record<string, number> = {
  healthz: 200,
  "calculate-duties": 410, "learn-from-contact": 410, "suggest-regime": 410,
  "generate-case-outputs": 410, "get-active-exchange-rate": 410,
};
/** Non chargeables ici ; la lacune est inscrite dans docs/GARANTIES.md (garantie 8). */
const NOT_LOADABLE = new Set(["create-quotation-email-draft"]);

// Deno ne prépare les paquets npm que pour un import littéral.
const LITERAL: Record<string, () => Promise<unknown>> = {
  "analyze-attachments": () => import("../analyze-attachments/index.ts"),
  "create-pad-v5-classification-candidate": () => import("../create-pad-v5-classification-candidate/index.ts"),
  "export-quotation-version-pdf": () => import("../export-quotation-version-pdf/index.ts"),
  "generate-excel-quotation": () => import("../generate-excel-quotation/index.ts"),
  "get-commodity-classification-candidates": () => import("../get-commodity-classification-candidates/index.ts"),
  "parse-document": () => import("../parse-document/index.ts"),
  "parse-packing-list": () => import("../parse-packing-list/index.ts"),
  "update-commodity-classification-candidate": () => import("../update-commodity-classification-candidate/index.ts"),
};

const root = new URL("../", import.meta.url), names: string[] = [];
for await (const entry of Deno.readDir(root)) {
  if (!entry.isDirectory || entry.name.startsWith("_")) continue;
  try { await Deno.stat(new URL(`${entry.name}/index.ts`, root)); names.push(entry.name); } catch { /* pas une fonction */ }
}
names.sort();

async function load(name: string): Promise<EdgeHandler> {
  let exported: Record<string, unknown> = {};
  try {
    return await loadHandler(async () => {
      exported = await (LITERAL[name]?.() ?? import(`../${name}/index.ts`)) as Record<string, unknown>;
    });
  } catch (error) {
    // Fonctions qui ne démarrent leur serveur que sous `import.meta.main` : le handler est exporté.
    const handler = Object.entries(exported).find(([key, value]) => typeof value === "function" && /^handle|Handler$/i.test(key));
    if (!handler) throw error;
    return handler[1] as EdgeHandler;
  }
}

// Jeton en forme de JWT, distinct de la clé de service synthétique que certaines fonctions acceptent.
const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, "");
const TOKEN = `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: "operator", exp: 4102444800 })}.c3ludGhldGlj`;
const REQUEST = { case_id: "22222222-2222-4222-8222-222222222222", action: "read" };

Deno.test("balayage : toutes les fonctions du dossier sont couvertes ou exclues nommément", () => {
  assert(names.length >= 100, `${names.length} fonctions trouvées`);
  for (const name of [...Object.keys(PUBLIC), ...NOT_LOADABLE, ...Object.keys(LITERAL)]) assert(names.includes(name), `${name} n'existe plus`);
});

Deno.test("chargement : `umask` est neutre pendant l'import et toujours restauré, même en échec", async () => {
  const umask = process.umask;
  await assertRejects(() => loadHandler(() => { assertEquals(process.umask(), 0o022); return Promise.reject(new Error("import refusé")); }), Error, "import refusé");
  assert(process.umask === umask);
});

for (const name of names.filter((name) => !NOT_LOADABLE.has(name))) {
  Deno.test({ name: `accès : ${name}`, sanitizeOps: false, sanitizeResources: false, fn: async () => {
    // D'autres suites du même processus désactivent le démarrage ; ici le handler doit être capté.
    const flags = Object.entries(Deno.env.toObject()).filter(([key]) => key.endsWith("_DISABLE_SERVE"));
    for (const [key] of flags) Deno.env.delete(key);
    const handler = await load(name).finally(() => flags.forEach(([key, value]) => Deno.env.set(key, value)));
    for (const [options, token, expected] of [
      [{}, null, 401],
      [{ authenticated: false }, TOKEN, 401],
      [{ workspaceAccess: false }, TOKEN, 403],
      [{ workspaceAccess: "unavailable" }, TOKEN, 503],
    ] as const) {
      await withEdgeFixture({ ...options, tables: { runtime_events: [] } }, async ({ writes }) => {
        const response = await handler(post(REQUEST, token));
        const text = await response.text();
        assertEquals(response.status, PUBLIC[name] ?? expected, text.slice(0, 300));
        assertEquals(writes().map((call) => call.path).filter((path) => !/\/(runtime_events|rpc\/has_workspace_access)$/.test(path)), []);
      });
    }
  } });
}
