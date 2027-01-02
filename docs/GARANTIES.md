# Garanties métier — couverture réelle

Établi le 24 décembre 2026 (lot 2.2, `bcacaec`), actualisé le 26 après la recette
connectée du lot 2.2 bis (`8d4b837`), la publication Git de F10 à F13 (`76ad1b0`), puis le 2 janvier 2027 après la publication Git du fret export. Les règles sont dans `AGENTS.md` ; ce fichier dit seulement ce qui les protège, et ce qui manque.
Le mettre à jour quand un test, une protection ou un défaut change.

**Statuts.** DÉMONTRÉE : comportement couvert par des preuves exécutées.
PARTIELLE : protection présente, couverture insuffisante. DÉFAILLANTE : défaut
réellement reproduit. NON VÉRIFIÉE : preuve insuffisante ou non exécutée.

**Bilan : 0 démontrée, 9 partielles, 5 défaillantes, 1 non vérifiée.** Une
garantie défaillante garde des protections utiles : le statut signale au moins
un scénario qui y échappe.

**Limites communes**
- La CI exécute Vitest et la suite Deno, hors 5 tests connectés. Elle n'exécute
  aucun banc SQL (`supabase/tests/`) : verrous, unicité, RLS et transactions ne
  sont donc prouvés par aucune exécution en CI (NOT_RUN, lot 2.4). Exception locale :
  le fret export (B1), `scripts/freight-guards-sql`, PostgreSQL 17 jetable.
- Les tests Deno exécutent le vrai code sur une base et une IA synthétiques.
- Six suites testent une copie locale du code et ne prouvent rien sur la
  production : `pricing_engine_regression`, `cma_commission_formula`,
  `carrier_charges_enrichment`, `carrier_charges_runtime_safety`,
  `carrier_port_charge_guard`, `ambiguous_carrier_port_charge`.
- Les défauts sont prouvés dans le code. Leur survenue sur des dossiers réels
  n'est pas vérifiée : aucun accès au Cloud dans ce lot.

Chemins relatifs à `supabase/functions/`. **(n)** : test ajouté au lot 2.2 ou
2.2 bis. `pricing_amount_safety` et sa suite `pricing_amount_safety_closure`
(B1 à B4) exécutent les vrais moteurs pour T1 à T9. **(l)** : test ajouté le 26/12
pour F10 à F13, publié avec `76ad1b0`, donc en CI. **(f)** : test du fret export, publié
le 02/01, donc en CI.
Tx et Fx renvoient au tableau des défauts.

## Matrice

### 1. Aucun montant sans source ou décision humaine — PARTIELLE
- **Composants, risque :** `price-service-lines`, `run-pricing`, `quotation-engine` ; montant inventé ou estimation présentée comme ferme.
- **Protections :** tarif absent, ambigu ou sans quantité → sans montant ; historique et connaissances IA hors lignes et totaux.
- **Preuves en CI :** `pricing_amount_safety` (n), `tariff_protection` (n), `partial_destination_recipe`, `hs_taxation_recipe`, `transport_rate_search`.
- **Fret export :** aucun prix de vente automatique, `export_freight_purchase_sale` (f).
- **Manque :** le fret export chiffré au catalogue, corrigé et publié sur Git, non déployé, encore présent en ligne ; valeur en douane répartie à parts égales entre codes HS quand le détail manque, montant annoncé « calculé » (décision métier) ; repli Mali à valeur fixe hors moteur.

### 2. Inconnu, zéro, gratuit et exclu distincts — DÉFAILLANTE
- **Composants, risque :** les mêmes, `quotation-line-status`, PDF ; un inconnu lu comme gratuit ou complet.
- **Protections :** forfait connu à 0 conservé, tarif absent `null`, fiscalité inconnue réservée, affichage « à confirmer ».
- **Preuves en CI :** `pricing_amount_safety` (n), `tariff_protection` (n), `set_case_fact_handler` (n), `hs_taxation_recipe`, `quotation-line-status`.
- **Manque :** fait vide accepté (F1) ; la copie normalisée d'une version stocke 0 pour un inconnu, et la commission CMA CGM en attente de décision vaut 0 dès le calcul ; dans les deux cas le statut « à confirmer » est conservé, et l'écran comme le PDF l'affichent (constaté en recette) ; `generate-response` présente un frais Mali inconnu comme « undefined FCFA » à l'IA (lu).

### 3. Aucun service ni montant compté deux fois — PARTIELLE
- **Composants, risque :** `run-pricing`, `commercial-totals` ; doublon entre moteur, package et honoraires.
- **Protections :** couverture par clé canonique, totaux par couche d'origine.
- **Preuves en CI :** `pricing_amount_safety` (n), `totals-calculation`, `partial_destination_recipe`, `explicit-service-removal`.
- **Manque :** combinaisons rares de dérogations, honoraires et multi-lot ; concurrence réelle NOT_RUN.

### 4. Décision humaine jamais écrasée — DÉFAILLANTE
- **Composants, risque :** `set-case-fact`, `build-case-puzzle`, `validate-partner-fact`, SQL `supersede_fact` ; extraction qui remplace un choix.
- **Protections :** sources opérateur et faits validés ignorés par l'extraction ; refus SQL (lu, non exécuté).
- **Preuves en CI :** `fact_preservation`, `client_code_resolution` (n), `set_case_fact_handler` (n), `scenario_operator_dthc_family` (l).
- **Règle de l'utilisateur, 26/12 :** une décision humaine enregistrée mais ignorée dans un calcul viole aussi cette garantie.
- **Manque :** F11, corrigé et publié sur Git, non déployé, encore présent en ligne ; fait partenaire validé non protégé (F8) ; écriture vide demandée à la base (F1) ; preuve SQL.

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
- **Preuves en CI :** `pricing_amount_safety` (n), `partial_destination_recipe`, `hs_taxation_recipe`, `readable_case_documents`.
- **Manque :** F9, F2. Lu, non reproduit : Excel coupé à 15 000 caractères alors que l'instruction annonce le contenu complet ; repli silencieux si l'IA échoue.

### 11. Aucune contamination entre dossiers — DÉFAILLANTE
- **Composants, risque :** `build-case-puzzle`, `chat`, `learn-quotation-puzzle`, versions ; tarif ou information d'un autre client.
- **Protections :** versions, brouillons et lacunes filtrés par dossier ; accès d'équipe partagé (V1-01).
- **Preuves en CI :** `client_code_resolution`, `send_quotation_handler`, `tariff_protection`, `set_case_fact_handler` (n).
- **Lots d'un même dossier :** la garantie doit être étendue explicitement à eux dans `AGENTS.md` (GO distinct). La destination est isolée dans le code publié : `lot_destination_isolation` (l). L'origine et les autres faits absents d'un lot viennent toujours du dossier.
- **Manque :** F6, F7 ; F10, corrigé et publié sur Git, non déployé, encore présent en ligne ; `learn-quotation-puzzle` fusionne des e-mails par début d'objet (lu).

### 12. Aucun service hors du périmètre demandé — PARTIELLE
- **Composants, risque :** `service-scope`, `run-pricing` ; facturation d'un service retiré.
- **Protections :** retrait explicite appliqué aux lignes du moteur ; service inconnu refusé.
- **Preuves en CI :** `pricing_amount_safety` (n), `explicit-service-removal`, `service-scope`, `tariff_protection` (n).
- **Manque :** honoraires en export et services spéciaux peu couverts ; F12 (fret retiré mais exigé), corrigé et publié sur Git, non déployé, encore présent en ligne ; preuve `export_freight_scope` (l).

### 13. Aucun cumul d'unités ou de devises incompatibles — PARTIELLE
- **Composants, risque :** `run-pricing`, `commercial-totals`, `price-service-lines` ; total faux.
- **Protections :** devise inconnue refusée ; devise client contradictoire bloquée ; poids strict en multi-lot.
- **Preuves en CI :** `pricing_amount_safety` (n), `tariff_protection` (n), `thread_temporal_provenance`, `lot-containers`.
- **Manque :** les tarifs négociés client n'ont pas de colonne d'unité : leur prix unitaire est lu dans l'unité de la règle du service, sans contrôle possible ; `price-service-lines` ne renvoie pas le prix unitaire : une quantité positive mais fausse ne serait pas détectée par `run-pricing` ; F13 (total en devise faux), corrigé et publié sur Git, non déployé, encore présent en ligne ; preuve `carrier_foreign_amounts` (l) ; conteneurs de 45 pieds comptés comme des 20 pieds par certains frais portuaires, hors frais armateur (lu) ; `generate-response` libelle toutes les lignes en FCFA (lu).

### 14. Source périmée ou non vérifiée jamais substituée — PARTIELLE
- **Composants, risque :** `quotation-engine`, `price-service-lines` ; ancien tarif servi comme officiel.
- **Protections :** validité des dérogations et honoraires ; historique consultatif ; niveaux de preuve filtrés.
- **Preuves en CI :** `pricing_amount_safety` (n), `tariff_protection` (n), `mali-historical-transport`, `dpw-dthc-tariff`, `fee-rules`.
- **Manque :** franchises de magasinage ambiguës (conteneurs hors frigorifiques, véhicules, vrac), à arbitrer ; 50 des 60 transports locaux actifs sans date, encore servis ; Relevage, Redevance et franchise testés sur données fictives seulement.

### 15. Traitement IA relié à ses sources, modèle et instructions — NON VÉRIFIÉE
- **Composants, risque :** toutes les fonctions IA ; résultat impossible à expliquer ou rejouer.
- **Protections :** modèle enregistré par 4 fonctions seulement : `analyze-thread-event`, `analyze-reply-event`, `analyze-service-scope`, `generate-reply-draft`.
- **Preuves en CI :** aucune.
- **Manque :** ni modèle ni version d'instructions sur `quote_facts` et `learned_knowledge` ; avertissement contre les instructions contenues dans un document présent dans 2 prompts seulement. À traiter au lot 3.

## Défauts reproduits
F1 à F9 existaient avant les lots 1 et 1 bis et ne sont pas corrigés
(lot 2.2 ter) : leurs reproductions rouges restent hors CI. F10 à F13 ont leur
propre tableau. T1 à T9 sont corrigés au lot 2.2 bis,
publié et déployé le 24/12.

**Portée de la preuve.** La base est simulée. Pour F1, F4 et F8, ce qui est
reproduit est l'appel à `supersede_fact` émis par le vrai handler. Son effet dans
PostgreSQL (valeur effacée, version doublée, fait remplacé) est NOT_RUN ; la
lecture du SQL le rend plausible, sans le prouver.

| Id | Gravité | Constat reproduit | Emplacement | Correctif minimal |
|---|---|---|---|---|
| F6 | Élevée | `notacme` reçoit le code et les tarifs du client `acme` | `build-case-puzzle:7186` | Égalité ou sous-domaine précédé d'un point |
| F7 | Élevée | L'assistant transmet au modèle les derniers documents, même d'un autre client que celui cité | `chat:167`, `:191` | Limiter au dossier choisi |
| F8 | Élevée | Fait partenaire validé par un opérateur : une extraction demande ensuite son remplacement | `validate-partner-fact:148` | Le marquer validé à l'écriture |
| F1 | Moyenne | Fait envoyé sans valeur : réponse 200 et écriture de valeurs nulles demandée à la base | `set-case-fact:347` | Exiger une valeur |
| F2 | Moyenne | Trace de la correction perdue, réponse 200 ; l'opérateur n'est inscrit que là | `set-case-fact:406` | Écrire fait et trace ensemble, ou signaler |
| F5 | Moyenne | Passage à SENT refusé, mais annoncé réussi ; le rejeu ne répare pas | `send-quotation:293` | Contrôler l'erreur, réparer au rejeu |
| F9 | Moyenne | E-mail coupé à 4 000 caractères sans signalement | `_shared/email-quote-context` | Signaler la coupure |
| F3 | Faible | Poids négatif accepté | `set-case-fact` | Contrôler type et signe |
| F4 | Faible | Même fait rejoué : deux demandes d'écriture et deux événements simulés | `set-case-fact:347` | Ignorer une valeur identique |

### F10 à F13 : corrigés et publiés sur Git, ni déployés ni validés en recette
Constatés en recette connectée le 24/12 (S06, S11, S05, S07). F10 à F12 viennent de
code antérieur au lot 2.2 bis. Étapes franchies le 26/12 : défaut reproduit, corrigé,
prouvé par des tests automatiques, publié sur Git (`76ad1b0`). Étapes non franchies :
déploiement, validation en recette connectée.

| Id | Gravité | Constat | Règle appliquée | Preuve, rouge sur `8d4b837` |
|---|---|---|---|---|
| F10 | Critique | Lot 1 pour Thiès calculé et imprimé avec la destination du lot 2, Mbour | Destination propre au lot si elle est démontrée ; celle du dossier seulement si le client la dit commune (V2) ou si un humain l'a décidée ; sinon « à confirmer », livraison réservée. Écran, version et PDF : un trajet par lot | `lot_destination_isolation`, 12 rouges sur 15 ; `lot_destination_scope`, 14 rouges sur 16 sur la V1, puis 8 rouges sur la V2 |
| F11 | Critique | Scénario équivalent : manutention STANDARD 155 000 au lieu de BASIC 70 000, décidée par l'opérateur | Famille décidée reprise ; remplacée seulement par un choix explicite du scénario, tracé ; devenue incompatible : manutention réservée | `scenario_operator_dthc_family`, 12 rouges sur 16 |
| F12 | Élevée | Offre de fret exigée alors que le fret export est retiré | Exigence limitée au fret réellement dans le périmètre ; demandes et réponses conservées ; réintroduction : exigence rétablie, contrôlée au chiffrage lui-même (V2) | `export_freight_scope`, 7 rouges sur 11 ; `export_freight_reintroduction`, 12 rouges sur 16 sur la V1, puis 4 rouges sur la V2, 3 sur la V3 et 9 sur la V4 |
| F13 | Élevée | Frais armateur en devise : total sans la quantité (1×40HC à 10 USD par EVP : 10 au lieu de 20) et raison technique imprimée | Prix unitaire, unité, quantité et total dans la devise d'origine, réservés et hors total, sans conversion | `carrier_foreign_amounts`, 12 rouges sur 18 |

Les autres tests de ces fichiers sont des témoins, déjà verts avant.

**V2 à V5 du 26/12, blocages des contre-revues :**
- **B1 (F10) :** « Lot 2 uniquement : Destination finale : Kaolack » valait pour tous
  les lots. L'absence de mention dans les lots ne prouve plus rien : la phrase
  complète du client doit nommer tous les lots, ou la destination figurer seule en
  tête du message, avant les lots. Restriction, question, mot non reconnu ou message
  introuvable : à confirmer. Une saisie de l'opérateur vaut toujours pour le dossier.
- **B2 (F12) :** un fret réintroduit sans nouvelle analyse était chiffré au catalogue
  (58 000 au lieu d'un refus). `run-pricing` exige maintenant lui-même l'offre validée.
  Limite de `76ad1b0` : l'offre validée lève le refus, mais la ligne de fret garde le
  prix du catalogue. Corrigé et publié sur Git, non déployé, section suivante.
- **B1, V3 :** la destination citée dans le texte d'un lot n'est plus retenue pour lui
  si le client la réserve ailleurs, avant ou après l'avoir citée (« Pour le lot 2
  uniquement. » à la ligne suivante). Le message complet est relu, même quand
  l'extrait du lot a perdu cette phrase. Seule une saisie de l'opérateur la rétablit.
- **B2, V3 :** seule une offre maritime validée, rattachée à une demande de fret, lève
  l'exigence, dans l'analyse comme au chiffrage. Une offre aérienne, routière ou
  générale ne compte pas ; l'offre d'un lot ne couvre pas les autres.
- **B2, V4 :** nommer le maritime ne suffit plus (« Air freight: 2.10 EUR/kg, ocean
  freight on request »). Le montant validé doit être celui du fret maritime, lu dans
  l'extrait de l'offre ; indisponible, ambigu ou sans montant : refus. Limite : si
  l'offre ne nomme aucun mode, la demande de fret décide.
- **B2, V5 :** même contrôle pour un montant saisi en nombre ou en texte : fini,
  strictement positif, reconnaissable comme un montant. L'extrait seul n'en tient
  jamais lieu (« 0 USD » passait). Le mode écrit dans la valeur compte aussi ; s'il
  contredit l'extrait : refus.
- **F13, conteneurs de 45 pieds :** les frais armateur par EVP en francs CFA ajoutés par
  `run-pricing` comptent 2,25 EVP au lieu de 1 (à 1 000 par EVP : 2 250 au lieu de
  1 000). Le moteur comptait déjà 2,25. Témoin : `carrier_evp_45ft`.

### Fret maritime export, achat et vente séparés : publié sur Git, ni migré, ni déployé, ni en recette
Décisions de l'utilisateur du 26/12 au 02/01. Contre-revue close le 02/01 (PASS) : B1 à B6 fermés. Composants : `_shared/export-freight-price`, `run-pricing`, préparation
commerciale, `generate-quotation-version`, `qualify-quotation-minimal`,
`generate-reply-draft`, écrans.

- **Achat :** offre validée reprise telle quelle (montant, devise, unité écrite), en
  interne. Aucune conversion, aucun choix entre offres ou montants concurrents. Donnée
  enregistrée et texte contradictoires : devise inconnue. Tonne, m³, W/M, conteneur,
  pièce et forfait restent distincts. Offre
  globale : inscrite sur un seul lot, jamais répartie.
- **Vente :** toujours à confirmer après le calcul. Elle vient d'une décision tracée :
  prix décidé, prix coûtant ou tarif contractuel attesté et en vigueur. Le catalogue
  n'est qu'une comparaison. En multi-lot, elle reste à confirmer.
- **Marge et écart :** seulement entre deux totaux en francs CFA de même portée ; sinon
  « non calculable », avec le motif, et confirmation volontaire. Sous le coût : refusé pour
  tous, faute d'habilitation existante. Offre à plusieurs montants : aucun prix avant une
  offre unique.
- **Unité (B6) :** « forfait par conteneur, boîte, 20’, 40’ » est un prix unitaire, même suivi ou précédé d'une
  quantité (« 2 x 40’ à 1 000 USD par conteneur »). « Forfait global » et une unité ensemble, ou deux lectures
  contraires de la même offre : portée inconnue. Aucune multiplication par le nombre de conteneurs. Un
  forfait écrit pour un seul conteneur est le prix de ce conteneur (V5), quelle que soit l'écriture du type ou de la taille
  (« 40 high cube », « 1X40 H.C. », « un quarante pieds ») ; un type cité sans quantité reste à confirmer. **Limite :** le nombre de conteneurs couverts
  n'est pas comparé à celui du dossier : une offre pour deux, sur un dossier de trois, reste un total.
- **Ajout manuel :** à côté d'une ligne de fret, chaque rubrique porte un lien avec le fret (sans lien, porte
  sur lui, le comprend, inconnu), lu dans la nature, le libellé et le périmètre, et relu à chaque montant, au
  rétablissement et avant toute version. Offre groupée ou lien inconnu : ventilation demandée, ou rubrique sans
  montant. **Limite :** la lecture repose sur un vocabulaire ; un texte inconnu est à déclarer, et une fausse
  déclaration « sans lien » sur un texte muet passe, avec son auteur et sa justification.
- **TVA :** jamais déduite. Sans document fiscal cité, le prix reste hors du total confirmé.
- **Démontré localement** (données synthétiques, PostgreSQL 17 jetable) : les règles ci-dessous. **À vérifier après
  intégration** : migrations B1 sur la base réelle, droits et déclencheurs actifs, fonctions servies, écrans, version,
  PDF et e-mail sur un même dossier. Tant que les migrations ne sont pas appliquées, B1 ne protège rien en ligne.
- **Offre, contrat et décision (B1), migrations publiées sur Git, non appliquées :** chaque changement d'offre de fret
  ou de contrat avance un compteur, gardé avec le calcul. Décision et version comparent ces compteurs sous verrou, dans
  leur transaction. Un refus est définitif et vaut pour toute révision qui contient la décision, même si l'offre
  d'origine revient. Après un changement : nouveau calcul, puis nouvelle décision humaine, au même prix si voulu. Les
  lignes, montants et auteurs sont comparés à la base déclarée. La garde porte sur la table des versions : anciennes
  fonctions, écriture directe et sélection comprises. Une version sans décision doit reprendre exactement son calcul
  (lignes brutes, lignes présentées, lots, totaux, lignes enregistrées), fret sans montant ; son contenu ne change plus. Une version, un calcul
  réussi et une ligne enregistrée ne changent jamais de dossier, avec ou sans fret (garantie 11). Une décision antérieure à B1 est à reprendre.
  **Retour arrière :** aucune nouvelle version de fret export, même valide ; compteurs et refus conservés.
  **Limites :** un compteur coupé puis remis impose le fichier `expire_all` ; un `TRUNCATE` des offres n'est pas compté ;
  deux calculs lancés au même instant peuvent recevoir le même numéro : l'un échoue, sans donnée fausse (I5, antérieur) ;
  adoption d'une base contre version (I2), non traité ; fins de calcul aériennes prouvées par déclencheur et inventaire,
  non exécutées.
- **Confidentialité (B3) :** achat, marge, catalogue, partenaire et justification absents
  des lignes de version, du PDF, de l'e-mail et de la projection client. L'IA qui écrit au
  client ne lit que ce qu'il a écrit ou reçu : messages, citations et transferts d'un
  partenaire, échanges internes et provenances inconnues sont écartés (`client-facing-context`).
  Une citation est jugée par son auteur et ses destinataires, même dans un message du client ; l'adresse d'une
  réponse rattachée est celle d'un partenaire. Sujets, faits et pièces suivent la même règle. Les en-têtes sont
  reconnus sur une ou plusieurs lignes, en tableau, en français ou en anglais, coupés ou encodés (V4), et les
  attributions sans majuscule ou par une adresse seule (V5). Une ligne sans chevron entre deux citations reste au client,
  sauf prix que la question citée ne demandait pas. Un montant associé à un
  indice d'achat, de coût interne, de marge ou de paiement d'un partenaire n'est jamais une réponse : écarté et signalé,
  avec ou sans devise, que l'indice soit avant ou après, sur la ligne ou à côté, avec ou sans parenthèses. « Interne »
  suffit, sauf pour une organisation (« transport interne »). Budget, valeur, facture de marchandise, prix cible, poids,
  quantité et téléphone du client restent lus.
  **Limites :** la lecture repose sur un vocabulaire et ne joue qu'au contact d'une citation. Transmis : « prix d'achat »
  sans autre indice, en réponse à une question sur la valeur, et « prix fret » en réponse à une demande de prix
  (arbitrages de l'utilisateur, 02/01) ; un indice séparé du montant par plus d'une ligne écrite ; « Int. : … » ou « Commission : 15 % » sans dire de
  qui ; une citation recopiée sans aucune marque, ou « De : Moussa À : Fatou » sans autre indice, lue comme du texte du
  client. Écarté à tort, sans fuite : « une marge de 3 jours » et « …, service interne exclu » dans certaines configurations ;
  un budget placé entre deux citations dont la première ne pose pas de question (antérieur, à inscrire au backlog) ;
  un client qui commente notre marge sous une citation ; une route écrite comme un en-tête daté.
  **Manque :** `generate-response`, voie de secours, transmet encore tout l'historique du fil. L'achat reste dans `raw_lines` et
  dans l'historique de préparation, lisibles par l'équipe.
- **Limite :** la base ne dit ni la route ni la validation d'un tarif négocié ; un
  opérateur les atteste.
- **Preuves :** `export_freight_purchase_sale` (f), 29 rouges sur 31 sur `76ad1b0` ;
  `export_freight_v2_closure` (f), 17 rouges sur 22 sur la V1 ; `export_freight_ai_confidentiality`
  (f), 9 rouges sur 10 sur la V1, 4 sur 5 sur la V2, 6 sur 6 sur la V3, 3 sur 3 sur la V4 ; `export_freight_v3_closure` (f), 19 rouges sur 20 sur la V2 ; `export_freight_v4_closure` (f), 5 rouges sur 6 sur la V3 ; `export_freight_v5_closure` (f), 4 sur 4 sur la V4 ; clôture : B6, 3 rouges sur 3 ; B3, 4 sur 4, puis 1 sur 1, 6 sur 7 et 2 sur 2 au fil des contre-revues ; `client-facing-context_test` (f) ; `export-freight-price_test` (f) ;
  écran, `FreightSale.test.tsx` (f). Verrous, transactions, droits et retour arrière : banc `scripts/freight-guards-sql`,
  128 essais sur PostgreSQL 17 local, hors CI, dont 11 sur la mise en service (définition relevée en ligne, suspension). Base en ligne : NOT_RUN.

### T1 à T9 : corrigés, publiés et déployés
Recette connectée du 24/12, un dossier fictif par cas : comportement conforme pour
T1, T2, T3, T4, T6, T7 et T9, et pour T8 sur les franchises ambiguës. Non observés
en ligne, prouvés par les seuls tests : T5 (réponse inexploitable), devise
illisible, quantité nulle, tarif périmé ou futur.
Preuves : `_tests/pricing_amount_safety.test.ts`, puis `_tests/pricing_amount_safety_closure.test.ts`
pour les blocages des deux contre-revues (T2, T3, T5, T6). Rouges avant, vertes après.

| Id | Règle désormais appliquée |
|---|---|
| T1 | Un service retiré n'est réintroduit par aucune couche ; un ajout explicite ultérieur l'emporte |
| T2 | Quantité réelle transmise ; quantité indispensable inconnue → aucun montant, jamais 1. Un prix unitaire ne multiplie que la même unité, démontrée ; sinon réserve. Les forfaits ne changent pas |
| T3 | Seuls XOF, FCFA et CFA sont des francs CFA. Toute autre devise renseignée, même illisible ou vide : montant et devise d'origine conservés, réserve, hors total, aucune conversion. Devise absente (`null`) : franc CFA, contrat historique |
| T4 | Inconnu = montant absent ; un vrai zéro et une ligne non applicable restent distincts |
| T5 | Service sans réponse exploitable visible et réservé, résultat partiel ; rien de chiffré → échec. Une ligne sans montant, devise, quantité ou provenance conformes, ou une enveloppe en échec, n'est pas exploitable. Un montant positif exige une quantité supérieure à zéro, jamais remplacée par 1 ; les réserves se reconnaissent par la même règle que les totaux |
| T6 | Article sans code, sans tarif, à taux inconnu, ou de code ambigu ou différent du code retenu, dès le premier article, tous les chiffres disponibles devant concorder : total douanier sans montant, articles nommés, sous-total connu informatif. Le code décidé par l'opérateur prime sur celui du document pour un article unique, avec mention |
| T7 | Chaque prestation ferme comptée une fois ; réserves et informations jamais (règle de l'utilisateur du 24/12) |
| T8 | Seul le tarif en vigueur le plus récent sert ; périmé, futur, sans date ou contradictoire → à confirmer |
| T9 | Provision estimée visible avec ses hypothèses, hors de tout total |

## Composants gelés
Aucun dégel n'est recommandé à ce jour.

| Composant | Couverture réelle | Avant d'envisager un dégel |
|---|---|---|
| `quotation-engine` | Zones, Mali, fiscalité HS, historique consultatif : vrai code. Frais maritimes surtout testés par copies | Déployer et valider F10, F11, F13 ; remplacer les copies par des tests du vrai moteur |
| `run-pricing` | Parcours aérien complet jusqu'au PDF, totaux, verrous. Export, multi-lot et maritime couverts sur des cas simples | Déployer et valider F10, F12, F13 et le fret export ; recettes connectées export et multi-lot maritime |
| `build-case-puzzle` | Préservation des faits, révisions d'e-mails, documents, code client | Corriger F6, F8, F9 ; déployer et valider F10, F12 ; test d'échec de l'IA |
| `set-case-fact` | Accès, 29 refus d'entrée, provenance, trace, cloisonnement : 49 tests. Le plus proche d'un dégel | Corriger F1 et F2, trancher F3 et F4 ; exécuter `supersede_fact` sur PostgreSQL |

Dans tous les cas : contre-revue, bancs SQL exécutés et décision de l'utilisateur.
