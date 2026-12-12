#!/bin/sh
# Supprime une preview : services, réseaux, secrets, configs et volumes, sur tous les nœuds.
# Rejouable : sur une preview déjà supprimée, ne fait rien et réussit.
#
#   scripts/remove-env.sh pr-12
#
# La production est refusée, sauf avec ALLOW_PROD=yes (sa base serait perdue).
set -eu

ENV_NAME=${1:-}
if ! printf %s "$ENV_NAME" | grep -Eq '^pr-[0-9]+$'; then
  if [ "$ENV_NAME" != prod ] || [ "${ALLOW_PROD:-}" != yes ]; then
    echo "usage : $0 pr-NUMÉRO   (prod refusée sans ALLOW_PROD=yes)" >&2
    exit 2
  fi
fi
STACK="lastpair-$ENV_NAME"
NS="label=com.docker.stack.namespace=$STACK"

echo "== Suppression de $STACK"
# Services (dont un job de migration resté en place), réseaux, secrets et configs de la stack
docker stack rm "$STACK" >/dev/null 2>&1 || true

# Attendre que les conteneurs et réseaux soient partis avant de toucher aux volumes
for _ in $(seq 60); do
  [ -z "$(docker service ls -q --filter "$NS")" ] && [ -z "$(docker network ls -q --filter "$NS")" ] && break
  sleep 2
done

# Ce que docker stack rm n'a pas pris (créé hors de la stack, ou suppression interrompue)
docker service ls -q --filter "$NS" | xargs -r docker service rm >/dev/null 2>&1 || true
docker secret ls -q --filter "$NS" | xargs -r docker secret rm >/dev/null 2>&1 || true
docker config ls -q --filter "$NS" | xargs -r docker config rm >/dev/null 2>&1 || true

# Un volume vit sur le nœud qui l'a créé : un job global le supprime sur chaque nœud.
# Un nœud arrêté garde le sien : relancer ce script quand il est revenu.
JOB="cleanup-$STACK"
docker service rm "$JOB" >/dev/null 2>&1 || true
timeout 180 docker service create --detach=false --quiet --name "$JOB" --mode global-job \
  --mount type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock \
  mirror.gcr.io/library/docker:28-cli \
  sh -c "docker volume ls -q --filter $NS | xargs -r docker volume rm -f" >/dev/null || true
docker service rm "$JOB" >/dev/null 2>&1 || true

echo "Reste : $(docker service ls -q --filter "$NS" | wc -l) service(s), $(docker secret ls -q --filter "$NS" | wc -l) secret(s), $(docker network ls -q --filter "$NS" | wc -l) réseau(x)"
