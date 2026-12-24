/** Rattachement automatique d'un code client (tarifs négociés) : vrai handler `build-case-puzzle`. */
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { resolveClientCodeFor } from "./client-code-fixture.ts";

const CONTACTS = [{ domain_pattern: "acme.invalid", client_code: "ACME", default_role: "client", is_active: true }];

for (const [sender, expected] of [
  ["buyer@acme.invalid", ["ACME"]],
  ["buyer@SN.Acme.invalid", ["ACME"]],
  ["buyer@autre.invalid", []],
] as Array<[string, string[]]>) {
  Deno.test(`code client : ${sender} -> ${expected[0] ?? "aucun"}`, async () => {
    const result = await resolveClientCodeFor(sender, CONTACTS);
    assertEquals(result.status, 200, JSON.stringify(result.body));
    assertEquals(result.writes.map((fact) => [fact.p_value_text, fact.p_source_type]), expected.map((code) => [code, "known_contact_match"]));
  });
}

for (const source_type of ["operator", "manual_input"]) {
  Deno.test(`code client : la décision ${source_type} n'est pas remplacée`, async () => {
    const existing = [{ id: "fact", case_id: "case", fact_key: "client.code", value_text: "CHOIX-HUMAIN", source_type, is_current: true, is_validated: false, source_revision_id: null }];
    const result = await resolveClientCodeFor("buyer@acme.invalid", CONTACTS, existing);
    assertEquals(result.status, 200, JSON.stringify(result.body));
    assertEquals(result.writes, []);
  });
}
