# Exécuté dans le conteneur par creer.sh : toutes les migrations du commit, dans l'ordre, chacune dans sa transaction.
cd /tmp/supabase/migrations; n=0; k=0; : > /tmp/echecs.txt
for f in $(ls *.sql | grep -v freight_decision_guards); do # B1 s'applique ensuite, base par base
  # Deux lignes de référence présentes en ligne mais créées par import, hors migrations. Taux fictifs à zéro.
  [ "$f" = 20261015121500_hs_300490_reference_evidence.sql ] && psql -U postgres -d postgres -q -c "INSERT INTO public.hs_codes(id,code,code_normalized,description,chapter,dd,rs,pcs,pcc,cosec,tva) VALUES ('1db2bbce-4764-4883-8983-e62c19000d58','3004901000','3004901000','Sel de réhydratation orale (ORASEL)',30,0,0,0,0,0,0),('1aad6993-c2b9-489a-bc2f-142394350c2c','3004909000','3004909000','/06 - Autres',30,0,0,0,0,0,0)"
  # Espace de fichiers privé créé à la main en ligne, hors migrations.
  [ "$f" = 20261007120000_internal_workspace_access.sql ] && psql -U postgres -d postgres -q -c "INSERT INTO storage.buckets(id,name,public) VALUES ('database_export_15_09_26','database_export_15_09_26',false) ON CONFLICT DO NOTHING"
  if out=$(psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 -q -f $f 2>&1 | grep -E "ERROR|FATAL"); then echo "$f | $out" | tr '\n' ' ' >> /tmp/echecs.txt; echo >> /tmp/echecs.txt; k=$((k+1)); else n=$((n+1)); fi
done; echo "réussies $n, échecs $k"; cut -c1-330 /tmp/echecs.txt
[ $k = 0 ]
