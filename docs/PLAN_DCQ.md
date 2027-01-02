# DCQ — Plan de référence

**Prochain jalon · Un devis provisoire fiable pour le dossier réel pilote Z,
obtenu dans une version intégrée de DCQ.** Usage interne, sans émission ni envoi.
L'identité du client et les pièces du dossier restent hors du dépôt.

## Point de reprise — 2 janvier 2027

**Étape 1, sécurisation locale du fret terminée · prochaine action : arrêter
le format d'envoi de la migration 1 (étape 3), puis la réaliser sous GO distinct.** Le devis pilote reste à produire. Garder la
préparation de la modernisation IA en parallèle (étape 2).
**Aucune déviation active.**

Le fret export est publié sur Git le 2 janvier (`bb01a8c`, CI réussie,
synchronisation Lovable constatée). Il n'est ni migré, ni déployé,
ni validé en recette : la protection démontrée localement n'agit pas encore en
ligne. L'[état documenté](ETAT.md) indique un déploiement depuis `8d4b837` ;
F10 à F13 (`76ad1b0`) sont aussi publiés sans être déployés. Le relevé du Cloud,
fait le 2 janvier en lecture seule, a montré que la migration 1 d'origine
échouerait en ligne. Sa correction a passé la contre-revue ; elle est publiée sur Git
(`6cae39a`, CI réussie), sans migration, suspension ni déploiement. Les prérequis
relevés le même jour sont favorables ; leur contre-revue est attendue.

**Résultats vérifiés localement, contre-revue close (PASS) le 2 janvier**

- **B3.** Une marge, un achat ou un coût interne associé à un montant n'atteint
  plus les deux modèles simulés ; budget, valeur et poids du client restent lus.
- **B6.** Un forfait écrit pour un conteneur est un prix unitaire ; sans base
  claire, aucune marge ni aucun écart n'est calculé.
- **B1.** Sur base PostgreSQL jetable, une version sans décision ne laisse passer
  aucun fret chiffré, et son contenu comme son dossier ne changent plus.

Limites conservées : [GARANTIES.md](GARANTIES.md), section fret export.

**Conditions pour intégrer.** Format d'envoi arrêté, puis migration 1 avec suspension
des versions de fret export, déploiement, migration 2 et recette, chacun sous son GO. Ordre exact dans ETAT.md.

## Parcours vers le devis

Les étapes décrivent les résultats à obtenir dans le travail en cours.
Elles ne créent aucun lot ni GO supplémentaire. Une étape est acquise quand
sa preuve métier est disponible. Le nombre de tests ne mesure pas l'avancement.

| Étape | Résultat concret attendu | État et preuve disponible | Prochaine action |
|---|---|---|---|
| 1 · Sécuriser le chiffrage | Une offre partenaire reste un coût interne. La quantité couverte est explicite et la décision de vente reste valable, même après une relance ou une modification concurrente. | **Acquis localement, à confirmer sur la version intégrée.** Fret export publié sur Git, B1, B3 et B6 clos en contre-revue le 2 janvier. | Aucune correction ouverte. Confirmer le comportement sur la version intégrée, à l'étape 3. |
| 2 · Fiabiliser la lecture du dossier, en parallèle | L'opérateur peut retrouver la source de chaque fait retenu et repérer une lecture partielle, un conflit ou un repli. | **Diagnostic réalisé.** Modèle observé et perte de contexte reproduite. Correction non validée. | Conserver la même référence IA. Évaluer sur le parcours utile les pertes et les replis décrits ci-dessous. Corriger sous GO ce qui compromet le devis. Réserver les autres améliorations au backlog. |
| 3 · Réunir la version intégrée | L'interface privée, les fonctions de calcul et le schéma utilisé appliquent les mêmes décisions et produisent des montants cohérents. | **Prochaine action.** Inventaire du Cloud fait et publication Git faite (`bb01a8c`, puis `6cae39a`) ; prérequis de la migration 1 relevés ; migration, suspension, déploiement et recette NOT_RUN. La recette précédente n'a pas validé S05, S06, S07 et S11. | Arrêter le format d'envoi de la migration 1, puis la réaliser sous GO distinct, avec la suspension dans la même transaction. Ordre et retour arrière dans ETAT.md. Sous les GO applicables, rapprocher le SHA de l'interface, les versions des fonctions, le schéma et les protections actives. Rejouer les quatre scénarios sur cette même version et vérifier le résultat métier. |
| 4 · Établir la référence du pilote Z | Un seul dossier réel, daté et autorisé, avec les sources utiles, le périmètre demandé et une grille de contrôle indépendante de l'IA. | **À désigner.** Aucune pièce réelle ouverte pour cette préparation. | Sous GO de lecture délimité, identifier le dossier et ses pièces. Relever indépendamment les faits, les services, les tarifs applicables et les inconnues dans l'espace autorisé. |
| 5 · Produire le devis dans DCQ | Depuis l'entrée normale de l'application, obtenir un brouillon interne chiffré avec ses réserves et les questions restant à poser. | **Non réalisé.** Recette réelle NOT_RUN. | Sous GO de recette, utiliser la version intégrée et le dossier retenu. Vérifier les sources lues, les corrections humaines et les décisions de vente avant le calcul. Garder le brouillon interne. |
| 6 · Valider le jalon | Le responsable métier peut expliquer et reproduire chaque montant, chaque exclusion et chaque réserve. | **Non évalué.** Validation métier en attente du brouillon. | Rapprocher le devis de la référence indépendante selon les critères ci-dessous. Inscrire ici le verdict daté et la version vérifiée, sans donnée client. |

## Comment décider si le devis est fiable

- **Demande.** Pour chaque lot, vérifier le sens, le trajet, les prestations,
  le type et le nombre d'unités, le poids, les dates et les conditions utiles.
  Isoler les citations anciennes, offres partenaires et documents internes.
  Toute contradiction déterminante est résolue ou mise en réserve.
- **Montants.** Au moins une ligne chiffrée et justifiée. Retrouver pour
  chacune la source applicable à la date retenue ou la décision humaine,
  l'unité, la quantité, la devise et la fiscalité. Recalculer indépendamment
  les totaux par devise. Aucun doublon, coût interne exposé ou change implicite.
- **Couverture.** Chaque prestation demandée est chiffrée ou porte une réserve
  motivée, la question à résoudre et son responsable. Une réserve reste hors
  du total confirmé. Inconnu, gratuit, zéro et exclu sont distincts.
- **Restitution.** Le caractère provisoire et les limites du total sont clairs
  à l'écran, dans le brouillon et sur le PDF interne s'il est prévu et autorisé.
  Vérifier le libellé du total à payer. À sources et décisions constantes,
  une relance conserve les montants et les décisions sans créer de doublon.
- **Verdict.** Jalon atteint après validation métier, sans écart inexpliqué.
  Si aucune ligne ne peut être justifiée, indiquer la source manquante et
  la question précise. Aucun envoi au client. Ce verdict concerne le pilote
  et ne prononce pas la réception générale de la V1.

## Reprise et maîtrise des déviations

1. **À chaque reprise**, relire ce plan avec [AGENTS.md](../AGENTS.md) et
   [ETAT.md](ETAT.md). Vérifier l'état réel, le GO actif, l'étape interrompue
   et sa condition de retour avant de poursuivre. Conserver la priorité.
2. **Après chaque résultat significatif**, remplacer dans ce document l'état,
   la preuve datée et la prochaine action de l'étape concernée. Actualiser
   le point de reprise dès qu'il change. Une nouvelle preuve métier, un
   blocage démontré ou sa levée justifient une mise à jour. Garder une seule
   version courante, sans journal de tests ni nouvelle fiche par anomalie.
3. **Changer de priorité uniquement sur preuve** qu'un obstacle empêche la mise
   en service, menace l'intégrité des données ou risque de produire un devis
   incorrect. Documenter le cas reproductible et son impact sur le parcours.
   Consigner les anomalies non bloquantes dans le [backlog](DEFERRED_BACKLOG.md),
   en réutilisant une entrée existante si possible. Continuer l'étape en cours.
4. **Si une déviation s'impose**, remplacer « Aucune déviation active » en tête
   par l'étape et l'action interrompues, le motif avec sa preuve, la correction
   strictement nécessaire et le résultat observable précis qui autorise le
   retour. Une attente de GO ne déclenche pas de chantier de substitution.
5. **Dès que la condition est vérifiée**, inscrire la preuve de levée, retirer
   la déviation active et reprendre immédiatement l'action interrompue sans
   attendre de relance. Conserver les GO valides. Si l'action elle-même exige
   un GO absent, maintenir l'étape et indiquer exactement l'autorisation manquante.

## Référence IA pour l'étape 2

**Observation du 2 janvier 2027.** Dans les [journaux IA Lovable](https://lovable.dev/projects/c3b5e3c2-511e-4e1e-b88d-a47fe5ff5aef?view=more&subview=ai-logs),
sur les 30 jours précédents, les 69 requêtes affichaient `google/gemini-3.8-flash`
(62 réussies, 7 annulées, 15 884 ms en moyenne). La [redirection documentée](https://docs.lovable.dev/features/ai-deprecated-models)
explique la compatibilité avec les anciens identifiants. Le relevé ne permet
pas d'attribuer les annulations à une fonction ni d'évaluer la qualité des devis.

**Référence Git `76ad1b0` vérifiée le 2 janvier 2027.** Sur un texte synthétique de 4 666 caractères,
la quantité, le poids et la destination passent au début et disparaissent en
fin de courriel simple, de courriel MIME et de document de création dans le
contexte testé. Limites de 4 000 et 3 000 caractères dans
`_shared/email-quote-context.ts` et `build-case-puzzle/index.ts`. Les pièces
jointes des courriels suivent un traitement distinct. Le moteur peut aussi
revenir à une extraction simple. L'effet sur le dossier pilote reste à vérifier.

**Contrôle ciblé.** Distinguer modèle demandé, modèle observé et preuve
disponible. Les fonctions `analyze-thread-event`, `analyze-reply-event`,
`analyze-service-scope` et `generate-reply-draft` inscrivent un nom fixe
dans leurs événements. Le client partagé ne couvre pas les 16 points d'entrée
qui citent directement l'URL de la passerelle. Ne pas réécrire les anciennes traces.
Conserver la version des instructions, les références internes des sources,
les segments omis et le motif d'un repli. Signaler les inconnues. Protéger
les données sensibles et isoler le dossier avant tout traitement IA.

Comparer à modèle servi constant les faits placés au début, au milieu et à
la fin, une correction récente, une citation, un document étranger, une pièce
illisible et une annulation. Mesurer les faits exacts et sourcés, les omissions
silencieuses et les affirmations inventées. Segmenter par message, page ou
tableau si nécessaire. La comparaison de modèles peut attendre le résultat du
pilote. Elle ne conditionne pas la production du devis.
