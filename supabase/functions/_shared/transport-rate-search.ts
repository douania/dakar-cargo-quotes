/**
 * Recherche opérateur d'un tarif de livraison conteneur (`data-admin`, `data-query`).
 *
 * La recherche s'appuie sur le résolveur du moteur : destination par libellé complet,
 * composant exact ou alias validé, jamais par sous-chaîne (« TAMBA » désignait
 * « ZIGUINCHOR VIA TAMBA »), et un seul tarif possible, sinon aucun n'est servi.
 */
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import {
  LOCAL_TRANSPORT_EVIDENCE_WHITELIST,
  type LocalTransportRateCandidate,
  type LocalTransportToConfirmReason,
  resolveOfficialLocalTransportRate,
} from "./local-transport-destination.ts";

export interface TransportRateSearchResult {
  rate: LocalTransportRateCandidate | null;
  found: boolean;
  reason: LocalTransportToConfirmReason | null;
  message: string;
}

const text = (value: unknown) => String(value ?? "").trim();

export async function searchTransportRate(
  client: SupabaseClient,
  input: { destination: unknown; containerType?: unknown; cargoCategory?: unknown },
  asOfDate = new Date().toISOString().slice(0, 10),
): Promise<TransportRateSearchResult> {
  const { data, error, count } = await client
    .from("local_transport_rates")
    .select("*", { count: "exact" })
    .eq("is_active", true)
    .in("evidence_level", [...LOCAL_TRANSPORT_EVIDENCE_WHITELIST]);
  if (error) throw error;
  // Une réponse tronquée peut masquer un tarif concurrent : total absent ou différent, on refuse.
  if (!data || count !== data.length) {
    throw new Error("Lecture incomplète des tarifs de transport : aucun tarif ne peut être confirmé.");
  }

  // Une ligne sans catégorie ne prouve pas qu'elle couvre la marchandise demandée.
  const result = resolveOfficialLocalTransportRate(data.filter((row) => text(row.cargo_category)), {
    destination: input.destination,
    containerType: input.containerType || "40DV",
    cargoCategory: text(input.cargoCategory) || "Dry",
    asOfDate,
  });
  if (result.status !== "RESOLVED") {
    return { rate: null, found: false, reason: result.reason, message: result.message };
  }
  const { rate, weight } = result;
  return {
    rate,
    found: true,
    reason: null,
    message: `Tarif trouvé: ${rate.destination} ${rate.container_type} = ${rate.rate_amount} ${result.currency}` +
      (weight.note ? ` — ${weight.note}` : ""),
  };
}
