# État du projet — 2 janvier 2027

Décrit le présent. Le remplacer à chaque changement, sans l'allonger. Chaque
information porte sa date de vérification ; la revérifier avant de s'y fier.

## Réalisé, publié, déployé
- **Dernière publication Git :** `6cae39a`, 02/01, correction de la migration 1 (B1) : accent détérioré en ligne, suspension
  préparée dans la même transaction. Contre-revue PASS, 128 essais SQL locaux, CI réussie (exécution 53320812614),
  synchronisation Lovable constatée. Publication Git seule : **ni migration, ni suspension, ni déploiement.**
- **Fret export publié sur Git :** `bb01a8c`, fret export (achat et vente séparés, B1 à B6), 02/01,
  suivie d'un commit documentaire. Contre-revue PASS, CI réussie (exécution 53314936375),
  synchronisation Lovable constatée. **Ni migré, ni déployé, ni en recette.**
- **Publication précédente :** `76ad1b0`, F10 à F13 (lot 2.2 bis, V5), 26/12.
  Contre-revue PASS, CI réussie (exécution 51946141793). **Non déployé.**
- **Code en ligne, relevé du 02/01 (accusés Lovable, programme installé non lisible) :** `8d4b837` (T1 à T9) pour les
  cinq fonctions ci-dessous seulement. Onze des quatorze fonctions du fret export et de F10 à F13 tournent sur des
  commits antérieurs.
- **Inventaire du Cloud, 02/01, lecture seule :** schéma des huit tables de B1 conforme au dépôt, sauf l'accent cité.
  Registre arrêté à `20261106120000`. Contre-revue PASS.
- **Prérequis de la migration 1, 02/01, 16:02-16:05 UTC, lecture seule :** registre compatible, droits et politiques conformes,
  aucun objet B1, verrous compatibles, sauvegarde du jour à 06:26 UTC. Contre-revue attendue. À relire juste avant la migration.
- **Dernier déploiement Cloud :** 24/12, 17:06-17:07 UTC, lot 2.2 bis depuis
  `8d4b837` : `price-service-lines`, `quotation-engine`, `run-pricing`,
  `run-scenario-pricing`, `simulate-fee-lines`. Cinq accusés sur cinq.
- **Retour arrière, sous GO :** dans l'ordre inverse de publication. Correction de la migration 1 :
  `git revert 6cae39a`. Fret export : `git revert` du commit documentaire, puis `git revert bb01a8c`, push, CI verte ; rien à migrer ni à redéployer tant que l'intégration n'a pas eu lieu. **Dès la migration 1 appliquée, ce revert ne convient plus :** suspendre par le script de retour, puis publier un commit qui garde migrations et scripts. Pour F10 à F13, `git revert` de leur commit, push, CI
  verte, rien à redéployer. Pour T1 à T9, `git revert 8d4b837` ensuite, push, CI verte,
  puis redéploiement de ces cinq fonctions.
- **Limites :** sondes d'accès seulement (OPTIONS 200, POST sans compte 401) et
  accusé de Lovable. La version réellement en ligne n'est pas prouvable de
  l'extérieur.
- **Recette connectée du lot 2.2 bis, 24/12, dossiers fictifs :** 12 scénarios.
  Verdict de la contre-revue : FAIL. 8 acceptés, 3 en échec (S06, S07, S11),
  1 bloqué (S05). Défauts F10 à F13, `docs/GARANTIES.md`.
  Non testés : « Nouvelle demande » et l'analyse Railway.
- **Projet Lovable :** site non publié, constaté le 02/01.

## GO actif
- **Lot 2.2 : clos**, publié le 24/12.
- **Lot 2.2 bis, montants et calculs, niveau 3 : ouvert** par décision de
  l'utilisateur jusqu'à validation de F10 à F13. T1 à T9 publiés et déployés.
- **F10 à F13, V5 :** publiés sur Git, **ni déployés, ni validés en recette :** le défaut
  existe toujours en ligne.
- **Fret export, achat et vente séparés, niveau 3 :** contre-revues closes, B1 à B6 fermés. Cinq étapes
  distinctes : **publication Git** faite le 02/01 ; **migration SQL** B1 (2 fichiers) NOT_RUN ; **suspension** NOT_RUN ;
  **déploiement** NOT_RUN ; **recette connectée** NOT_RUN. Aucun GO en cours pour les quatre dernières.
- Sans GO : dégel général, base de données, déploiement, Cloud, tout autre lot, dont
  2.2 ter (F1 à F9).

## Prochaines autorisations, dans l'ordre
1. Contre-revue des prérequis de la migration 1, puis choix du format d'envoi (« À trancher »).
2. Première migration B1, `20261106130000`, seule et avec suspension des versions de fret export dans la même transaction
   (`scripts/freight-guards-sql/preparer.ts`). Jamais « toutes les migrations manquantes » : numéros du registre différents.
3. Déploiement de dix fonctions, dans l'ordre : `quotation-engine`, `run-scenario-pricing`, `export-quotation-version-pdf`,
   `create-quotation-email-draft`, `qualify-quotation-minimal`, `generate-reply-draft`, `generate-quotation-version`,
   `manage-commercial-preparation`, `run-pricing`, `build-case-puzzle`.
4. Seconde migration B1 (règle stricte), `20261106140000`, seulement après ce déploiement.
5. Recette connectée S05, S06, S07 et S11 sur dossiers fictifs.
6. Lecture délimitée du dossier pilote Z, puis devis provisoire interne.

## À trancher
Relevé dans la file CTO, la roadmap et le backlog, sans nouvelle vérification, sauf mention :
- **Format d'envoi des migrations B1 :** l'éditeur SQL de Lovable ne garantit pas une transaction unique, et `preparer.ts`
  contrôle la copie du registre, pas le texte exécuté. Recommandé : une seule instruction, qui contrôle le texte avant de
  l'exécuter (essayée localement hors dépôt). Demande un GO de correction limité à `preparer.ts` et à son essai.
- **F10 à F13, un GO par étape :** déploiement commun avec le fret export (liste ci-dessus), puis recette
  complémentaire S05, S06, S07 et S11, puis clôture.
- **Destination d'un lot contraire à une décision de l'opérateur (F10) :** le lot
  reste réservé ; l'écran ne permet pas de saisir une destination par lot.
- **Fret export :** qui peut autoriser une vente sous le coût (bloqué pour tous) ; qui
  établit la TVA du fret ; migration et déploiement (un GO chacun) ; offre pour deux conteneurs sur un dossier de trois (comparaison dans `run-pricing`) ; prix de vente par lot ; historique transmis à l'IA par `generate-response`.
- **Deux brouillons Lovable ouverts, jamais fusionnés, constatés le 02/01 :** « préparation de la recette
  1-N » (`36485fa`, 27/12, modifie `generate-response`) et « recette du candidat exact Codex »
  (`6245025`). Absents de GitHub et de `work`. Les reprendre ou les rejeter ; ne pas les fusionner sans contre-revue.
- **Dossiers de recette à traiter sous GO distinct :** 10 dossiers
  RECETTE-22BIS-V3, 9 calculs, 9 versions, 8 PDF, 1 scénario et son calcul,
  1 brouillon de demande partenaire. Aucun envoi.
- **Multi-lot :** honoraires et frais d'agence facturés une fois par lot (S06).
- **Franchise frigorifique :** 30 000 XOF pour un 40 pieds et 15 000 pour un
  20 pieds, tous deux « par EVP et par jour » : unité à confirmer.
- **PDF provisoire :** il annonce « TOTAL A PAYER FERME », l'écran « Total
  partiel ». Libellé à choisir ; un service retiré n'y est pas mentionné.
- **Franchise de magasinage :** mise en réserve acceptée le 24/12 pour les
  conteneurs hors frigorifiques (PAD 15 jours, DPW 10 jours : laquelle, et
  quand ?), les véhicules (trois gabarits, gabarit non lu par le moteur), le
  vrac (cherché à tort dans le barème des conteneurs vides) et la marchandise
  non précisée. Total inchangé : cette ligne valait 0.
- **Magasinage Dakar Terminal :** la provision de 3 jours supposés sort du
  total tant que personne ne la valide (12 tarifs P1).
- Inventaire Cloud du 24/12, lecture seule, lignes actives : aucun tarif sans
  date, périmé, futur ou en double contradictoire, hors franchise ci-dessus et
  50 des 60 transports locaux sans date, toujours servis (règle inchangée) ;
  aucun prix unitaire au catalogue ; aucune devise illisible.
- Valeur en douane non détaillée par article : la répartition à parts égales
  reste annoncée « calculée ». La garder, ou la passer « à confirmer » ?
- `generate-response` : devise et montants inconnus mal présentés à l'IA dans
  les brouillons. Correctif hors du lot 2.2 bis, GO à donner.
- Lot 2.2 ter (F1 à F9, `docs/GARANTIES.md`) : prévu ensuite, sans GO.
- 1 121 connaissances issues de l'IA : aucun traitement autorisé.
- DTHC-4, conteneur spécial et dangereux : statut des sous-questions.
- Seuil de poids par type de conteneur : source manquante.
- Limites d'essieux T12S4 : sources contradictoires.
- Dossier GoTrans : faits des pièces jointes à vérifier.
- Dossier sans fait ni document : recette à refaire.
- RoRo/ConRo : barème Dakar Terminal manquant.
- `.env` suivi par Git alors que le backlog (SEC-001) dit le contraire :
  confirmer qu'il ne contient que des valeurs publiques.
- Lots 3 et 4 : non autorisés.

À inscrire au backlog, non bloquant : budget du client masqué entre deux citations dont la première ne pose pas
de question ; « une marge de 3 jours » parfois masquée. Aucune fuite, aucun chantier ouvert.

Autres sujets différés : `docs/DEFERRED_BACKLOG.md`.

## Contrat de réception
V1 interne non prononcée. Critères : `docs/CTO_DEVELOPMENT_ROADMAP.md` §2.39 et
amendement §2.39.5, jusqu'à la création de `docs/ACCEPTATION_V1.md`.

## Modifications locales à préserver
- `AGENTS.md` : lien vers le plan de référence, contre-revue de gouvernance distincte attendue.
- `docs/CTO_DEVELOPMENT_ROADMAP.md`, `docs/DEFERRED_BACKLOG.md`,
  `src/lib/quoteScenarios.ts` : non commitées, hors lot.
- Fichiers non suivis, dont `scripts/railway-exit/`,
  `src/services/railwayReplacement/` et `.claude/`.
