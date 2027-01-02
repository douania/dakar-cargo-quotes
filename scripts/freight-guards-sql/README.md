# Banc SQL du fret export (B1)

Essais des migrations `20261106130000` et `20261106140000` et de leur retour arrière, sur un vrai PostgreSQL 17 jetable.
Jamais sur une base existante : aucun accès au Cloud, aucune donnée réelle, conteneur sans réseau ni volume.

```
bash scripts/freight-guards-sql/creer.sh                      # schéma reconstruit, environ 1 min
bash scripts/freight-guards-sql/lancer.sh <journaux> [ancien] # tous les essais, environ 1 min 30
docker rm -f b1sql_freight
```

`[ancien]` : dossier obtenu par `git archive <commit> supabase/functions`, pour rejouer le retour arrière avec l'ancien code.

| Fichier | Contenu |
|---|---|
| `modifications` | C1 à C3 : chaque modification d'offre ou de contrat, avant et après la version |
| `concurrence` | C4 à C12, hypothèses H1 à H5, interblocages I1, I4, I5 |
| `decisions` | D1 à D13, intégrité, bases vides, reprises, sélection |
| `droits` | G1 à G6 : rôles, RLS, fins de calcul, parité avec l'application |
| `montants` | Version sans décision : aucun montant de fret, quelle que soit la forme du brouillon, du lot, du total ou de la ligne enregistrée |
| `retour` | R1 à R9, étapes de migration |
| `mise-en-service` | Définition relevée en ligne (accent détérioré), définition inconnue, suspension posée avec la migration 1 |
| `application` | Vrai code de l'application à travers PostgREST |
| `alternances` | G7 : 1 000 alternances aléatoires ; `GRAINE=…` rejoue un tirage |

`preparer.ts 1` ou `preparer.ts 2` écrit le texte à appliquer en ligne, sans rien exécuter : fichier publié, attente de 5 s, inscription
au registre et, pour la migration 1, suspension des versions de fret export, le tout dans une seule transaction.

Hors CI : ces essais demandent Docker et deux images locales. Écarts du schéma reconstruit avec la base en ligne : `complements.sql`,
`rejoue.sh` (deux codes SH et un espace de fichiers créés hors migrations). Les données de référence en ligne n'y sont pas.
