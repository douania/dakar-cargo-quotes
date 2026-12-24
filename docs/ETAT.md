# État du projet — 24 décembre 2026

Décrit le présent. Le remplacer à chaque changement, sans l'allonger. Chaque
information porte sa date de vérification ; la revérifier avant de s'y fier.

## Réalisé, publié, déployé
- **Dernier commit vérifié sur `work` :** `4723a19`, local et GitHub, le 24/12
  (lot 2.1, règles des IA). Dernier changement applicatif : `2ab4c03`.
- **CI :** réussie sur `4723a19` (exécution 51592887197), constatée le 24/12.
  Synchronisation Lovable de ce commit constatée le même jour.
- **Dernier déploiement Cloud :** 24/12 à 12:47 UTC, lot 1 bis : `data-admin`,
  `data-query`, `analyze-pricing-patterns`, `generate-reply-draft`.
- **Limites :** sondes d'accès seulement (OPTIONS 200, POST sans compte 401) et
  accusé de Lovable. La version réellement en ligne n'est pas prouvable de
  l'extérieur. Aucune recette connectée de ce lot.
- **Projet Lovable :** privé, non publié au 02/11 selon la roadmap ; non revérifié.

## GO actif
- **Lot 2.2, garanties et tests, niveau 3 :** `docs/GARANTIES.md` et tests de
  protection. Clôture d'Astra : PASS le 24/12. GO de publication donné le 24/12
  pour 12 fichiers, sans déploiement. CI et synchronisation Lovable à vérifier.
- Sans GO : code applicatif, dégel, base de données, déploiement, Cloud, tout
  autre lot, dont la correction des 18 défauts.

## À trancher
Relevé dans la file CTO, la roadmap et le backlog, sans nouvelle vérification, sauf mention :
- **Correction des 18 défauts reproduits au lot 2.2** (`docs/GARANTIES.md`),
  dont 5 critiques sur les montants : ordre et GO à décider. Les deux IA
  proposent de les traiter avant le lot 2.3 : montants d'abord, puis décisions
  humaines et mélange de clients. T7 demande une règle métier : quelles lignes
  affichées entrent dans le total.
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
