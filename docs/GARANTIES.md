# Garanties métier — couverture réelle

Établi le 24 décembre 2026 sur `4723a19` (lot 2.2). Les règles sont dans
`AGENTS.md` ; ce fichier dit seulement ce qui les protège, et ce qui manque.
Le mettre à jour quand un test, une protection ou un défaut change.

**Statuts.** DÉMONTRÉE : comportement couvert par des preuves exécutées.
PARTIELLE : protection présente, couverture insuffisante. DÉFAILLANTE : défaut
réellement reproduit. NON VÉRIFIÉE : preuve insuffisante ou non exécutée.

**Bilan : 0 démontrée, 5 partielles, 9 défaillantes, 1 non vérifiée.** Une
garantie défaillante garde des protections utiles : le statut signale au moins
un scénario qui y échappe.

**Limites communes**
- La CI exécute Vitest et la suite Deno, hors 5 tests connectés. Elle n'exécute
  aucun banc SQL (`supabase/tests/`) : verrous, unicité, RLS et transactions ne
  sont donc prouvés par aucune exécution ici (NOT_RUN, lot 2.4).
- Les tests Deno exécutent le vrai code sur une base et une IA synthétiques.
- Six suites testent une copie locale du code et ne prouvent rien sur la
  production : `pricing_engine_regression`, `cma_commission_formula`,
  `carrier_charges_enrichment`, `carrier_charges_runtime_safety`,
  `carrier_port_charge_guard`, `ambiguous_carrier_port_charge`.
- Les défauts sont prouvés dans le code. Leur survenue sur des dossiers réels
  n'est pas vérifiée : aucun accès au Cloud dans ce lot.

Chemins relatifs à `supabase/functions/`. **(n)** : test ajouté au lot 2.2.
Tx et Fx renvoient au tableau des défauts.

## Matrice

### 1. Aucun montant sans source ou décision humaine — DÉFAILLANTE
- **Composants, risque :** `price-service-lines`, `run-pricing`, `quotation-engine` ; montant inventé ou estimation présentée comme ferme.
- **Protections :** tarif absent, ambigu ou sans quantité → sans montant ; historique et connaissances IA hors lignes et totaux.
- **Preuves en CI :** `tariff_protection` (n), `partial_destination_recipe`, `hs_taxation_recipe`, `transport_rate_search`.
- **Manque :** provision estimée comptée dans le total (T9) ; quantité inconnue remplacée par 1 pour les bases EVP, COUNT et TONNE (lu, non reproduit).

### 2. Inconnu, zéro, gratuit et exclu distincts — DÉFAILLANTE
- **Composants, risque :** les mêmes, `quotation-line-status`, PDF ; un inconnu lu comme gratuit ou complet.
- **Protections :** forfait connu à 0 conservé, tarif absent `null`, fiscalité inconnue réservée, affichage « à confirmer ».
- **Preuves en CI :** `tariff_protection` (n), `set_case_fact_handler` (n), `hs_taxation_recipe`, `quotation-line-status`.
- **Manque :** code HS absent traité comme exclu (T6) ; inconnu export stocké à 0 (T4) ; fait vide accepté (F1).

### 3. Aucun service ni montant compté deux fois — PARTIELLE
- **Composants, risque :** `run-pricing`, `commercial-totals` ; doublon entre moteur, package et honoraires.
- **Protections :** couverture par clé canonique, totaux par couche d'origine.
- **Preuves en CI :** `totals-calculation`, `partial_destination_recipe`, `explicit-service-removal`.
- **Manque :** combinaisons multi-lots × honoraires × dérogations. Défaut inverse reproduit : une ligne affichée absente du total (T7).

### 4. Décision humaine jamais écrasée — DÉFAILLANTE
- **Composants, risque :** `set-case-fact`, `build-case-puzzle`, `validate-partner-fact`, SQL `supersede_fact` ; extraction qui remplace un choix.
- **Protections :** sources opérateur et faits validés ignorés par l'extraction ; refus SQL (lu, non exécuté).
- **Preuves en CI :** `fact_preservation`, `client_code_resolution` (n), `set_case_fact_handler` (n).
- **Manque :** fait partenaire validé non protégé (F8) ; écriture vide demandée à la base (F1) ; preuve SQL.

### 5. L'IA ne valide pas ses connaissances — PARTIELLE
- **Composants, risque :** `learned_knowledge`, `analyze-pricing-patterns`, `import-thread`, `data-admin` ; auto-approbation.
- **Protections :** aucune écriture IA trouvée avec `is_validated=true` ; une connaissance validée n'est pas réécrite.
- **Preuves en CI :** `learned_knowledge_candidates`, `analyze_pricing_patterns`, `tariff_protection` (n).
- **Manque :** auteur et date de validation non enregistrés ; `extract-pdf-descriptions` remplace un libellé HS sans provenance (lu) ; 1 121 connaissances anciennes non traitées.

### 6. Version émise et PDF immuables — PARTIELLE
- **Composants, risque :** `generate-quotation-version`, `export-quotation-version-pdf`, Storage ; réécriture d'une offre émise.
- **Protections :** nouveau calcul → nouvelle version ; PDF existant réutilisé.
- **Preuves en CI :** `tariff_protection` (n), `partial_destination_recipe`, `download-existing`.
- **Manque :** les migrations semblent autoriser l'UPDATE d'un instantané canonique et l'UPDATE/DELETE de fichiers par un membre de l'espace ; deux premiers exports simultanés peuvent créer deux PDF. Lu, à prouver sur PostgreSQL.

### 7. Aucun envoi au client sans action explicite — PARTIELLE
- **Composants, risque :** `send-quotation`, `send-external-quote-request` ; envoi automatique.
- **Protections :** aucun canal d'envoi d'e-mail trouvé dans le dépôt ; `send-quotation` constate un envoi manuel après 13 contrôles.
- **Preuves en CI :** `send_quotation_handler` (n) : ces deux fonctions ne tentent aucune sortie. La fixture consigne toute tentative `fetch`, WebSocket ou connexion Deno et échoue, même si l'erreur est interceptée. Même contrôle dans `tariff_protection` et `partial_destination_recipe`, dont la création de version.
- **Manque :** `create-quotation-email-draft` non chargeable en test ; parcours nominaux de `generate-response`, de l'export PDF et des autres fonctions non couverts par ce contrôle ; tentative différée après la réponse ou par `node:net` non vue. Aucun envoi automatique constaté. Statut affiché parfois faux (F5) ; une demande partenaire est marquée `sent` sans transmission (lu).

### 8. Secrets, Auth, RLS et données protégés — PARTIELLE
- **Composants, risque :** les 110 fonctions, politiques SQL, Storage ; accès sans compte ou hors espace.
- **Protections :** garde commune ; panne du contrôle → refus.
- **Preuves en CI :** `edge_access_sweep` (n) : 103 fonctions refusent sans jeton, jeton invalide, hors espace ou contrôle en panne, sans écriture ; 6 sont publiques et sans données. Une nouvelle fonction sans garde fait échouer la CI. `workspace-access`.
- **Manque :** RLS et Storage NOT_RUN ; `create-quotation-email-draft` non chargeable en test ; `import-hs-codes` et `extract-pdf-descriptions` n'exigent qu'un opérateur ordinaire.

### 9. Une relance ne crée pas de doublon — DÉFAILLANTE
- **Composants, risque :** versions, envoi, faits, PDF ; double historique.
- **Protections :** version et envoi rejoués sans effet.
- **Preuves en CI :** `partial_destination_recipe`, `send_quotation_handler` (n), `quotation_lifecycle_integrity`.
- **Manque :** même fait renvoyé → deux demandes d'écriture et deux événements (F4), effet en base NOT_RUN ; concurrence réelle NOT_RUN.

### 10. Donnée partielle, tronquée ou en échec signalée — DÉFAILLANTE
- **Composants, risque :** `run-pricing`, lecture d'e-mails et de pièces jointes ; résultat incomplet présenté comme complet.
- **Protections :** mode partiel qualifié, échecs de lecture bloquants dans les parcours récents.
- **Preuves en CI :** `partial_destination_recipe`, `hs_taxation_recipe`, `readable_case_documents`.
- **Manque :** T5, T6, F9, F2. Lu, non reproduit : Excel coupé à 15 000 caractères alors que l'instruction annonce le contenu complet ; repli silencieux si l'IA échoue.

### 11. Aucune contamination entre dossiers — DÉFAILLANTE
- **Composants, risque :** `build-case-puzzle`, `chat`, `learn-quotation-puzzle`, versions ; tarif ou information d'un autre client.
- **Protections :** versions, brouillons et lacunes filtrés par dossier ; accès d'équipe partagé (V1-01).
- **Preuves en CI :** `client_code_resolution`, `send_quotation_handler`, `tariff_protection`, `set_case_fact_handler` (n).
- **Manque :** F6, F7 ; `learn-quotation-puzzle` fusionne des e-mails par début d'objet (lu).

### 12. Aucun service hors du périmètre demandé — DÉFAILLANTE
- **Composants, risque :** `service-scope`, `run-pricing` ; facturation d'un service retiré.
- **Protections :** retrait explicite appliqué aux lignes du moteur ; service inconnu refusé.
- **Preuves en CI :** `explicit-service-removal`, `service-scope`, `tariff_protection` (n).
- **Manque :** honoraire retiré puis réajouté (T1).

### 13. Aucun cumul d'unités ou de devises incompatibles — DÉFAILLANTE
- **Composants, risque :** `run-pricing`, `commercial-totals`, `price-service-lines` ; total faux.
- **Protections :** devise inconnue refusée ; devise client contradictoire bloquée ; poids strict en multi-lot.
- **Preuves en CI :** `tariff_protection` (n), `thread_temporal_provenance`, `lot-containers`.
- **Manque :** T2, T3.

### 14. Source périmée ou non vérifiée jamais substituée — DÉFAILLANTE
- **Composants, risque :** `quotation-engine`, `price-service-lines` ; ancien tarif servi comme officiel.
- **Protections :** validité des dérogations et honoraires ; historique consultatif ; niveaux de preuve filtrés.
- **Preuves en CI :** `tariff_protection` (n), `mali-historical-transport`, `dpw-dthc-tariff`, `fee-rules`.
- **Manque :** T8 ; repli Mali à valeur fixe (lu, non reproduit).

### 15. Traitement IA relié à ses sources, modèle et instructions — NON VÉRIFIÉE
- **Composants, risque :** toutes les fonctions IA ; résultat impossible à expliquer ou rejouer.
- **Protections :** modèle enregistré par 4 fonctions seulement : `analyze-thread-event`, `analyze-reply-event`, `analyze-service-scope`, `generate-reply-draft`.
- **Preuves en CI :** aucune.
- **Manque :** ni modèle ni version d'instructions sur `quote_facts` et `learned_knowledge` ; avertissement contre les instructions contenues dans un document présent dans 2 prompts seulement. À traiter au lot 3.

## Défauts reproduits
Tous existaient avant les lots 1 et 1 bis. Aucun n'est corrigé. Les
reproductions rouges sont hors CI ; chacune devient un test avec son correctif.

**Portée de la preuve.** La base est simulée. Pour F1, F4 et F8, ce qui est
reproduit est l'appel à `supersede_fact` émis par le vrai handler. Son effet dans
PostgreSQL (valeur effacée, version doublée, fait remplacé) est NOT_RUN ; la
lecture du SQL le rend plausible, sans le prouver.

| Id | Gravité | Constat reproduit | Emplacement | Correctif minimal |
|---|---|---|---|---|
| T1 | Critique | Service `AGENCY` retiré, 400 facturés avec TVA | `run-pricing:3668`, même code en multi-lot `:2309` | Exclure les services retirés avant le réajout |
| T2 | Critique | Export mono-lot, 25 000 kg facturés comme 1 t : 1 000 au lieu de 25 000 | `run-pricing:3472` | Transmettre des kilos, comme en multi-lot |
| T3 | Critique | 1 000 XOF + 200 USD = 1 200 XOF | `run-pricing`, `commercial-totals` | Devise différente → hors total, à confirmer |
| T6 | Critique | Un code HS sur deux introuvable : droits partiels, source « calculée » | `quotation-engine:2692` | Le traiter comme une fiscalité inconnue |
| T7 | Critique | Livraison ferme de 200 affichée, absente du total (19 700 au lieu de 19 900) | `run-pricing:3736` | Décider la règle, puis compter chaque ligne ferme une fois |
| T5 | Élevée | Service tarifaire en panne : calcul « réussi » à 0, sans alerte | `run-pricing:3771` | Échouer ou réserver chaque service |
| T8 | Élevée | Redevance portuaire expirée en 2020 servie « OFFICIAL » | `quotation-engine:850` | Filtrer sur les dates de validité |
| T9 | Élevée | Provision de magasinage estimée ajoutée au total à payer | `run-pricing:4307` | La sortir du total ferme |
| F6 | Élevée | `notacme` reçoit le code et les tarifs du client `acme` | `build-case-puzzle:7186` | Égalité ou sous-domaine précédé d'un point |
| F7 | Élevée | L'assistant transmet au modèle les derniers documents, même d'un autre client que celui cité | `chat:167`, `:191` | Limiter au dossier choisi |
| F8 | Élevée | Fait partenaire validé par un opérateur : une extraction demande ensuite son remplacement | `validate-partner-fact:148` | Le marquer validé à l'écriture |
| F1 | Moyenne | Fait envoyé sans valeur : réponse 200 et écriture de valeurs nulles demandée à la base | `set-case-fact:347` | Exiger une valeur |
| F2 | Moyenne | Trace de la correction perdue, réponse 200 ; l'opérateur n'est inscrit que là | `set-case-fact:406` | Écrire fait et trace ensemble, ou signaler |
| F5 | Moyenne | Passage à SENT refusé, mais annoncé réussi ; le rejeu ne répare pas | `send-quotation:293` | Contrôler l'erreur, réparer au rejeu |
| F9 | Moyenne | E-mail coupé à 4 000 caractères sans signalement | `_shared/email-quote-context` | Signaler la coupure |
| F3 | Faible | Poids négatif accepté | `set-case-fact` | Contrôler type et signe |
| F4 | Faible | Même fait rejoué : deux demandes d'écriture et deux événements simulés | `set-case-fact:347` | Ignorer une valeur identique |
| T4 | Faible | Tarif export inconnu stocké à 0, mais affiché « à confirmer » | `run-pricing:3507` | Conserver `null` |

T2 et T3 supposent respectivement un tarif export au poids et un tarif en
devise étrangère : leur présence dans le barème réel est à vérifier.

## Composants gelés
Aucun dégel n'est recommandé à ce jour.

| Composant | Couverture réelle | Avant d'envisager un dégel |
|---|---|---|
| `quotation-engine` | Zones, Mali, fiscalité HS, historique consultatif : vrai code. Frais maritimes surtout testés par copies | Corriger T6 et T8 ; remplacer les copies par des tests du vrai moteur |
| `run-pricing` | Parcours aérien complet jusqu'au PDF, totaux, verrous. Export et maritime peu couverts | Corriger T1, T2, T3, T5, T7, T9 ; recettes export, maritime et multi-lot |
| `build-case-puzzle` | Préservation des faits, révisions d'e-mails, documents, code client | Corriger F6, F8, F9 ; test d'échec de l'IA |
| `set-case-fact` | Accès, 29 refus d'entrée, provenance, trace, cloisonnement : 49 tests. Le plus proche d'un dégel | Corriger F1 et F2, trancher F3 et F4 ; exécuter `supersede_fact` sur PostgreSQL |

Dans tous les cas : contre-revue, bancs SQL exécutés et décision de l'utilisateur.
