/**
 * Écriture des connaissances extraites par IA. La confiance du modèle n'est jamais une
 * approbation : tout ajout est une candidate, et une connaissance approuvée n'est ni
 * remplacée ni désapprouvée ici. Seule une action humaine modifie `is_validated`.
 */
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

type Row = Record<string, unknown>;
/**
 * protected : approuvée par un humain, laissée intacte volontairement.
 * kept      : candidate existante jugée au moins aussi fiable.
 * duplicate : plusieurs lignes portent déjà ce nom ; aucune n'est modifiée (voir plus bas).
 * failed    : lecture ou écriture en erreur ; l'appelant doit permettre une reprise.
 */
export type KnowledgeOutcome = "inserted" | "updated" | "kept" | "protected" | "duplicate" | "failed";
export interface KnowledgeResult { outcome: KnowledgeOutcome; row: Row | null }
export interface KnowledgeCandidate {
  category: string;
  name: string;
  data: unknown;
  description?: string | null;
  confidence?: number | null;
  source_type?: string | null;
  source_id?: string | null;
  matching_criteria?: unknown;
  knowledge_type?: string | null;
}

const UNIQUE_VIOLATION = "23505";
const MAX_ATTEMPTS = 3;

/**
 * Identifiant dérivé de (catégorie, nom) : deux créations simultanées visent la même clé
 * primaire et une seule aboutit, sans dépendre d'un index unique absent des migrations.
 * `attempt` ne sert que si la clé est déjà prise par une connaissance renommée depuis.
 */
async function candidateId(category: string, name: string, attempt: number): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(["learned_knowledge", category, name, attempt]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x80; // UUID version 8 (contenu applicatif)
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

export async function storeKnowledgeCandidate(
  client: SupabaseClient,
  candidate: KnowledgeCandidate,
  shouldReplace: (existingConfidence: number) => boolean,
): Promise<KnowledgeResult> {
  // Contenu et provenance forment un tout : chaque champ est écrit explicitement, car une
  // valeur `undefined` serait omise de la requête et laisserait l'ancienne en place.
  const content: Row = {
    category: candidate.category,
    name: candidate.name,
    description: candidate.description ?? null,
    data: candidate.data,
    source_type: candidate.source_type ?? null,
    source_id: candidate.source_id ?? null,
    matching_criteria: candidate.matching_criteria ?? null,
    knowledge_type: candidate.knowledge_type ?? "historical", // valeurs par défaut de la table
    confidence: candidate.confidence ?? 0.5,
    valid_until: null,
    is_validated: false,
  };

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { data: matches, error: lookupError } = await client
      .from("learned_knowledge")
      .select("id, confidence, is_validated")
      .eq("category", candidate.category)
      .eq("name", candidate.name)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    if (lookupError) {
      console.warn("Knowledge lookup incomplete; candidate not written");
      return { outcome: "failed", row: null };
    }

    if (matches?.length) {
      // Un statut absent ou inconnu, même sur un ancien doublon, est traité comme protégé.
      if (matches.some((match) => match.is_validated !== false)) return { outcome: "protected", row: null };
      // La garde d'écriture ne porte que sur une ligne : avec d'anciens doublons, l'autre
      // pourrait être approuvée entre-temps. Aucun n'est donc modifié sans tri humain.
      if (matches.length > 1) return { outcome: "duplicate", row: null };
      const existing = matches[0];
      if (!shouldReplace(Number(existing.confidence ?? 0))) return { outcome: "kept", row: null };
      // La condition est réévaluée à l'écriture : une approbation concurrente l'emporte.
      const { data: updated, error } = await client
        .from("learned_knowledge")
        .update(content)
        .eq("id", existing.id)
        .eq("is_validated", false)
        .select();
      if (error) {
        console.error("Error updating knowledge:", error.message);
        return { outcome: "failed", row: null };
      }
      return updated?.length ? { outcome: "updated", row: updated[0] } : { outcome: "protected", row: null };
    }

    const { data, error } = await client
      .from("learned_knowledge")
      .insert({ ...content, id: await candidateId(candidate.category, candidate.name, attempt) })
      .select()
      .single();
    if (!error) return { outcome: "inserted", row: data };
    if (error.code !== UNIQUE_VIOLATION) {
      console.error("Error storing knowledge:", error.message);
      return { outcome: "failed", row: null };
    }
    // Une autre exécution vient de créer la ligne : la relire au lieu de la dupliquer.
  }
  console.error("Error storing knowledge: unresolved unique conflict");
  return { outcome: "failed", row: null };
}

/** Une extraction sans catégorie, nom ou données n'est pas exploitable : ce n'est pas un échec. */
export function isUsableExtraction(extraction: Row | null | undefined, minConfidence: number): boolean {
  const text = (value: unknown) => typeof value === "string" && value.trim() !== "";
  return !!extraction && text(extraction.category) && text(extraction.name) &&
    !!extraction.data && typeof extraction.data === "object" && !(Number(extraction.confidence) < minConfidence);
}
