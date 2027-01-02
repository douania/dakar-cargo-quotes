#!/bin/bash
# lancer.sh <dossier des journaux> [dossier d'un ancien commit] : tous les essais, en deux vagues pour ne pas charger le poste.
# Hors ligne par construction : docker est le seul programme permis, --cached-only interdit tout téléchargement.
cd "$(dirname "$0")/../.." || exit 1; O=$1; A=$2; mkdir -p "$O"; export DENO_NO_PACKAGE_JSON=1
essai() { nom=$1; fichier=$2; shift 2; deno test --cached-only --import-map=scripts/deno-ci-imports.json --allow-env --allow-read --allow-run=docker --no-check --no-lock --node-modules-dir=none "$@" scripts/freight-guards-sql/$fichier.sqltest.ts < /dev/null 2>&1 | sed 's/\x1b\[[0-9;]*m//g' > "$O/$nom.txt"; }
essai modifications modifications & essai concurrence concurrence & essai decisions decisions & essai droits droits & essai montants montants & essai retour retour & essai mise-en-service mise-en-service & wait
essai application application --filter "Application actuelle" & [ -n "$A" ] && ANCIEN_CODE=$A essai ancien-code application --filter "Retour arrière" &
for g in 20270102 1 424242; do GRAINE=$g essai alternances-$g alternances & done; wait
grep -hE "^(ok|FAILED) \|" "$O"/*.txt | sort | uniq -c; ! grep -lE "^FAILED|^error" "$O"/*.txt && echo "Aucun échec."
