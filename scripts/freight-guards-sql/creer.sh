#!/bin/bash
# Base jetable et isolée du banc B1 : schéma reconstruit depuis les migrations du commit HEAD. Aucun réseau, aucun port, aucun volume.
# Ne touche qu'au conteneur créé ici (étiquette lot=b1-sql-fret). Suppression : docker rm -f b1sql_freight
set -e
export MSYS_NO_PATHCONV=1; N=b1sql_freight; D=$(cd "$(dirname "$0")" && pwd); cd "$D/../.."
if docker inspect $N >/dev/null 2>&1; then
  [ "$(docker inspect $N --format '{{index .Config.Labels "lot"}}')" = b1-sql-fret ] || { echo "Un autre conteneur porte ce nom : arrêt."; exit 1; }
  docker rm -f $N >/dev/null
fi
docker run -d --pull=never --name $N --label lot=b1-sql-fret --network none --tmpfs /var/lib/postgresql/data:rw,size=3g --shm-size=256m -e POSTGRES_PASSWORD="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')" \
  public.ecr.aws/supabase/postgres:17.6.1.156 -c config_file=/etc/postgresql/postgresql.conf -c deadlock_timeout=200ms >/dev/null
for i in $(seq 1 60); do docker exec $N pg_isready -U postgres -q 2>/dev/null && break; sleep 1; done; sleep 4
git archive HEAD supabase/migrations | docker exec -i $N tar -x -C /tmp
docker exec -i $N psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < "$D/complements.sql"
docker exec -i $N bash -s < "$D/rejoue.sh"
# Les tâches de fond de l'image (pg_cron, pg_net) gardent une connexion à la base copiée : les fermer, puis copier aussitôt.
for i in $(seq 1 20); do
  docker exec $N psql -U supabase_admin -d template1 -q -v ON_ERROR_STOP=1 -o /dev/null -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = 'postgres'" -c "create database socle template postgres owner postgres" 2>/dev/null && break
  [ $i = 20 ] && { echo "Copie de la base impossible."; exit 1; }; sleep 1
done
echo "Base « socle » prête."
