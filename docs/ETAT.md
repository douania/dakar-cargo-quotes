# État du projet — 24 décembre 2026

Décrit le présent. Le remplacer à chaque changement, sans l'allonger. Chaque
information porte sa date de vérification ; la revérifier avant de s'y fier.

## Réalisé, publié, déployé
- **Dernier commit vérifié sur `work` :** `bcacaec`, local et GitHub, le 24/12
  (lot 2.2, garanties et tests). Dernier changement applicatif : `2ab4c03`.
- **CI :** réussie sur `bcacaec` (exécution 51601405507), constatée le 24/12.
  Synchronisation Lovable de ce commit constatée le même jour.
- **Dernier déploiement Cloud :** 24/12 à 12:47 UTC, lot 1 bis : `data-admin`,
  `data-query`, `analyze-pricing-patterns`, `generate-reply-draft`.
- **Limites :** sondes d'accès seulement (OPTIONS 200, POST sans compte 401) et
  accusé de Lovable. La version réellement en ligne n'est pas prouvable de
  l'extérieur. Aucune recette connectée de ce lot.
- **Projet Lovable :** privé, non publié au 02/11 selon la roadmap ; non revérifié.

## GO actif
- **Lot 2.2 : clos**, publié le 24/12.
- **Lot 2.2 bis, montants et calculs, niveau 3 :** T1 à T9 corrigés localement.
  Contre-revues d'Astra du 24/12 : devises et unités acceptées ; réponse
  tarifaire mal formée (B3) et codes douaniers (B4) corrigés une seconde fois,
  tests et CI locale réussis. Confirmation d'Astra limitée à B3 et B4, puis GO de
  publication distinct, en attente. Rien n'est commité ni déployé.
- Sans GO : dégel, base de données, déploiement, Cloud, tout autre lot, dont
  2.2 ter (F1 à F9).

## À trancher
Relevé dans la file CTO, la roadmap et le backlog, sans nouvelle vérification, sauf mention :
- **Publication du lot 2.2 bis**, après contre-revue : toutes les fonctions qui
  importent les modules partagés modifiés se déploient ensemble.
- Barèmes sans date d'effet dans le Cloud : ils deviendront « à confirmer ».
  Les compter avant publication demande un GO de lecture.
- Tarif unitaire du catalogue dont l'unité diffère de celle de la règle du
  service : il passera « à confirmer ». Nombre inconnu ; Astra recommande un
  inventaire Cloud en lecture seule avant déploiement, sous GO spécifique.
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
- PDF mono-lot : recette connectée à faire.
- RoRo/ConRo : barème Dakar Terminal manquant.
- `.env` suivi par Git alors que le backlog (SEC-001) dit le contraire :
  confirmer qu'il ne contient que des valeurs publiques.
- Lots 3 et 4 : non autorisés.

Autres sujets différés : `docs/DEFERRED_BACKLOG.md`.

## Contrat de réception
V1 interne non prononcée. Critères : `docs/CTO_DEVELOPMENT_ROADMAP.md` §2.39 et
amendement §2.39.5, jusqu'à la création de `docs/ACCEPTATION_V1.md`.

## Modifications locales à préserver
- `docs/CTO_DEVELOPMENT_ROADMAP.md`, `docs/DEFERRED_BACKLOG.md`,
  `src/lib/quoteScenarios.ts` : non commitées, hors lot.
- Fichiers non suivis, dont `scripts/railway-exit/`,
  `src/services/railwayReplacement/` et `.claude/`.
