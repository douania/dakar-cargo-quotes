/**
 * Charge une Edge Function telle quelle et appelle son handler, sans ouvrir de port.
 * Base PostgREST, Auth et Storage synthétiques : toute autre requête réseau échoue.
 */
export const HOST = "https://edge-fixture.invalid";
export const USER_ID = "11111111-1111-4111-8111-111111111111";
export type Row = Record<string, unknown>;
export type EdgeHandler = (request: Request) => Promise<Response>;
export interface Call { method: string; path: string; params: URLSearchParams; body: unknown; bytes: Uint8Array }

const ENV: Record<string, string> = {
  SUPABASE_URL: HOST, SUPABASE_ANON_KEY: "synthetic", SUPABASE_SERVICE_ROLE_KEY: "synthetic",
  LOVABLE_API_KEY: "synthetic", ADMIN_EMAIL_ALLOWLIST: "operator@example.invalid",
};

async function withEnv<T>(run: () => Promise<T>): Promise<T> {
  const old = Object.keys(ENV).map((key) => [key, Deno.env.get(key)] as const);
  for (const [key, value] of Object.entries(ENV)) Deno.env.set(key, value);
  try { return await run(); } finally {
    for (const [key, value] of old) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
}

/** `load` est un import littéral, requis par Deno pour préparer les modules npm.
 * Intercepte `Deno.serve` ainsi que le `serve` historique de std@0.177 (`Deno.listen` + `serveHttp`). */
export async function loadHandler(load: () => Promise<unknown>): Promise<EdgeHandler> {
  const runtime = Deno as unknown as Record<string, unknown>;
  const saved = { serve: runtime.serve, listen: runtime.listen, serveHttp: runtime.serveHttp };
  let direct: EdgeHandler | undefined;
  let deliver: ((conn: unknown) => void) | undefined;
  runtime.serve = (handler: EdgeHandler) => { direct = handler; return {}; };
  runtime.listen = () => ({
    addr: { transport: "tcp", hostname: "fixture", port: 0 },
    accept: () => new Promise((resolve) => { deliver = resolve; }),
    close() {},
  });
  try { await withEnv(load); } finally {
    runtime.serve = saved.serve;
    runtime.listen = saved.listen;
  }
  if (direct) return direct;
  if (!deliver) throw new Error("Handler introuvable");
  return async (request) => {
    while (!deliver) await new Promise((resolve) => setTimeout(resolve, 0));
    const response = Promise.withResolvers<Response>();
    let sent = false;
    runtime.serveHttp = () => ({
      nextRequest: () => {
        if (sent) return Promise.resolve(null);
        sent = true;
        return Promise.resolve({ request, respondWith: (value: Response) => (response.resolve(value), Promise.resolve()) });
      },
      close() {},
    });
    const accept = deliver;
    deliver = undefined;
    accept({ localAddr: {}, remoteAddr: {}, close() {} });
    try { return await response.promise; } finally {
      if (saved.serveHttp === undefined) delete runtime.serveHttp; else runtime.serveHttp = saved.serveHttp;
    }
  };
}

/** Filtres PostgREST réellement utilisés par les fonctions testées ; un filtre inconnu échoue. */
export function matchesFilters(row: Row, params: URLSearchParams): boolean {
  return [...params].every(([key, filter]) => {
    if (["select", "order", "limit", "offset", "columns", "or"].includes(key)) return true;
    const value = row[key];
    if (filter.startsWith("eq.")) return String(value) === filter.slice(3);
    if (filter === "not.is.null") return value !== null && value !== undefined;
    if (filter === "is.null") return value === null || value === undefined;
    if (filter.startsWith("in.(")) return filter.slice(4, -1).split(",").map((v) => v.replaceAll('"', "")).includes(String(value));
    if (filter.startsWith("ilike.")) {
      const pattern = filter.slice(6).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("%", ".*").replaceAll("_", ".");
      return new RegExp(`^${pattern}$`, "i").test(String(value ?? ""));
    }
    throw new Error(`Filtre non simulé : ${key}=${filter}`);
  });
}

export interface FixtureOptions {
  tables?: Record<string, Row[]>;
  authenticated?: boolean;
  /** Réponse particulière ; `undefined` laisse la base synthétique répondre. */
  intercept?: (call: Call, tables: Record<string, Row[]>) => Response | undefined;
  ai?: unknown;
}

export async function withEdgeFixture<T>(
  options: FixtureOptions,
  run: (state: { tables: Record<string, Row[]>; calls: Call[]; writes: () => Call[] }) => Promise<T>,
): Promise<T> {
  const tables = structuredClone(options.tables ?? {}), calls: Call[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input as Request, init), url = new URL(request.url);
    if (url.hostname === "ai.gateway.lovable.dev" && options.ai !== undefined) {
      return Response.json({ choices: [{ message: { content: JSON.stringify(options.ai) } }] });
    }
    if (url.origin !== HOST) throw new Error(`Requête externe interdite : ${url.hostname}`);
    const bytes = new Uint8Array(await request.arrayBuffer());
    let body: unknown = null;
    try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { /* contenu binaire */ }
    const call: Call = { method: request.method, path: url.pathname, params: url.searchParams, body, bytes };
    calls.push(call);
    if (url.pathname === "/auth/v1/user") {
      return options.authenticated === false
        ? Response.json({ message: "invalid" }, { status: 401 })
        : Response.json({ id: USER_ID, email: "operator@example.invalid", aud: "authenticated" });
    }
    if (url.pathname.endsWith("/rpc/has_workspace_access")) return Response.json(true);
    const special = options.intercept?.(call, tables);
    if (special) return special;
    if (!url.pathname.startsWith("/rest/v1/") || url.pathname.includes("/rpc/")) {
      throw new Error(`Appel non simulé : ${request.method} ${url.pathname}`);
    }
    const table = url.pathname.split("/").pop()!;
    const rows = tables[table] ??= [];
    const one = request.headers.get("accept")?.includes("vnd.pgrst.object");
    const reply = (found: Row[], status = 200) =>
      !one ? Response.json(found, { status })
        : found.length === 1 ? Response.json(found[0], { status })
        : Response.json({ code: "PGRST116", message: "not single", details: `The result contains ${found.length} rows` }, { status: 406 });
    if (request.method === "GET") {
      const limit = Number(url.searchParams.get("limit") ?? rows.length);
      const found = rows.filter((row) => matchesFilters(row, url.searchParams));
      const response = reply(found.slice(0, limit));
      if (request.headers.get("prefer")?.includes("count=exact")) response.headers.set("content-range", `0-${limit - 1}/${found.length}`);
      return response;
    }
    if (request.method === "PATCH") {
      const found = rows.filter((row) => matchesFilters(row, url.searchParams));
      for (const row of found) Object.assign(row, body as Row);
      return reply(found);
    }
    if (request.method === "POST") {
      const added = (Array.isArray(body) ? body : [body]).map((row: Row) => ({ id: crypto.randomUUID(), ...row }));
      if (added.some((row) => rows.some((other) => other.id === row.id))) {
        return Response.json({ code: "23505", message: "duplicate key" }, { status: 409 });
      }
      rows.push(...added);
      return reply(added, 201);
    }
    throw new Error(`Méthode non simulée : ${request.method}`);
  };
  try {
    return await withEnv(() => run({
      tables, calls,
      writes: () => calls.filter((call) => call.method !== "GET" && !call.path.startsWith("/auth/")),
    }));
  } finally { globalThis.fetch = originalFetch; }
}

export const post = (body: unknown, token: string | null = "synthetic") =>
  new Request(`${HOST}/functions/v1/fixture`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
