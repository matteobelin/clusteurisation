#!/bin/sh
# Crée ou met à jour un environnement LastPair sur le Swarm : la production ou une preview.
# Rejouable : relancer avec les mêmes images ne change rien.
#
#   scripts/deploy-env.sh prod     ->  stack lastpair-prod,  http://app.<DOMAIN>
#   scripts/deploy-env.sh pr-12    ->  stack lastpair-pr-12, http://pr-12.<DOMAIN>
#
# À lancer sur un manager (le runner, ou : docker exec swarm-manager sh /scripts/deploy-env.sh ...).
# Variables :
#   BACKEND_IMAGE, FRONTEND_IMAGE  obligatoires, par version ou commit (jamais latest)
#   APP_VERSION                    obligatoire (vX.Y.Z ou commit)
#   DOMAIN                         défaut : localhost
#   DB_PASSWORD, REDIS_PASSWORD, ADMIN_TOKEN
#       prod    : obligatoires (secrets GitHub de l'environnement production)
#       preview : facultatifs ; générés au hasard au premier déploiement, puis réutilisés
#
# Étapes : 1. proxy  2. secrets Docker  3. base et Redis (premier déploiement)
#          4. migrations, une seule fois, AVANT les nouvelles répliques  5. application
set -eu

ENV_NAME=${1:-}
if [ "$ENV_NAME" != prod ] && ! printf %s "$ENV_NAME" | grep -Eq '^pr-[0-9]+$'; then
  echo "usage : $0 <prod|pr-NUMÉRO>" >&2
  exit 2
fi
: "${BACKEND_IMAGE:?BACKEND_IMAGE manquant}" "${FRONTEND_IMAGE:?FRONTEND_IMAGE manquant}" "${APP_VERSION:?APP_VERSION manquant}"
case "$BACKEND_IMAGE $FRONTEND_IMAGE" in
  *:latest*) echo "refusé : une image est taguée latest" >&2; exit 2 ;;
esac

# Le dépôt (ou, dans le manager du lab, / qui contient /stack et /scripts)
cd "$(dirname "$0")/.."

DOMAIN=${DOMAIN:-localhost}
STACK="lastpair-$ENV_NAME"
export ENV_NAME BACKEND_IMAGE FRONTEND_IMAGE APP_VERSION
export DB_NAME=lastpair DB_USER=lastpair

if [ "$ENV_NAME" = prod ]; then
  export HOST="app.$DOMAIN" DB_LABEL=prod LOAD_TEST=true
  export API_REPLICAS="${API_REPLICAS:-2}" FRONT_REPLICAS="${FRONT_REPLICAS:-2}"
else
  # Une preview : une seule réplique, et pas d'acheteurs de test
  export HOST="$ENV_NAME.$DOMAIN" DB_LABEL=preview LOAD_TEST=false
  export API_REPLICAS="${API_REPLICAS:-1}" FRONT_REPLICAS="${FRONT_REPLICAS:-1}"
fi
export WORKER_REPLICAS="${WORKER_REPLICAS:-1}"

echo "== $STACK : $BACKEND_IMAGE, $FRONTEND_IMAGE -> http://$HOST"

# 1. Proxy commun (idempotent)
docker stack deploy -c stack/proxy.yml --detach=false proxy

# 2. Secrets Docker propres à cet environnement.
# Un secret Docker ne se modifie pas : son nom contient une empreinte de la valeur. Une nouvelle
# valeur donne un nouveau nom, et le déploiement met les services à jour. Les anciens secrets sont
# gardés (un rollback peut en avoir besoin) : voir procedure.md pour les supprimer.
# Le label com.docker.stack.namespace fait que « docker stack rm » les supprime avec la stack.
secret() {
  key=$1
  value=$2
  if [ -z "$value" ]; then
    if [ "$ENV_NAME" = prod ]; then
      echo "secret $key manquant : en production, il vient des secrets GitHub" >&2
      return 1
    fi
    existing=$(docker secret ls -q --filter "label=com.docker.stack.namespace=$STACK" --filter "label=lastpair.secret=$key" | head -n 1)
    if [ -n "$existing" ]; then
      docker secret inspect -f '{{.Spec.Name}}' "$existing"
      return 0
    fi
    value=$(tr -dc 'A-Za-z0-9' </dev/urandom | head -c 32)
  fi
  name="${STACK}_${key}_$(printf %s "$value" | sha256sum | cut -c1-12)"
  if ! docker secret inspect "$name" >/dev/null 2>&1; then
    printf %s "$value" | docker secret create \
      --label "com.docker.stack.namespace=$STACK" --label "lastpair.secret=$key" "$name" - >/dev/null
    echo "secret créé : $name" >&2
  fi
  echo "$name"
}
DB_PASSWORD_SECRET=$(secret db_password "${DB_PASSWORD:-}")
REDIS_PASSWORD_SECRET=$(secret redis_password "${REDIS_PASSWORD:-}")
ADMIN_TOKEN_SECRET=$(secret admin_token "${ADMIN_TOKEN:-}")
export DB_PASSWORD_SECRET REDIS_PASSWORD_SECRET ADMIN_TOKEN_SECRET
# Les valeurs ne servent plus : elles ne restent pas dans l'environnement des commandes suivantes
unset DB_PASSWORD REDIS_PASSWORD ADMIN_TOKEN

# 3. Premier déploiement : base et Redis d'abord, sans aucune réplique applicative,
#    pour que les migrations aient une base avant que l'API ne démarre.
if ! docker service inspect "${STACK}_db" >/dev/null 2>&1; then
  echo "== Premier déploiement : base et Redis seuls"
  API_REPLICAS=0 FRONT_REPLICAS=0 WORKER_REPLICAS=0 \
    docker stack deploy -c stack/stack.yml --detach=false "$STACK"
fi

# 4. Migrations et données de départ : un job Swarm unique, avec la NOUVELLE image, pendant que
#    les anciennes répliques servent encore. Une migration doit donc rester compatible avec la
#    version en cours (ajouter avant de retirer). seed.js n'écrit rien si la base a déjà des drops.
JOB="${STACK}_migrate"
docker service rm "$JOB" >/dev/null 2>&1 || true
echo "== Migrations ($BACKEND_IMAGE)"
timeout 300 docker service create --detach=false --quiet --name "$JOB" --mode replicated-job \
  --label "com.docker.stack.namespace=$STACK" \
  --network "${STACK}_backend" \
  --secret "source=$DB_PASSWORD_SECRET,target=db_password" \
  --env DB_HOST=db --env "DB_NAME=$DB_NAME" --env "DB_USER=$DB_USER" \
  --env DB_PASSWORD_FILE=/run/secrets/db_password \
  --env "APP_ENV=$ENV_NAME" --env "APP_VERSION=$APP_VERSION" \
  --restart-condition on-failure --restart-delay 5s --restart-max-attempts 10 \
  --limit-cpu 0.5 --limit-memory 256M \
  "$BACKEND_IMAGE" sh -c 'node src/migrate.js && node src/seed.js' >/dev/null || true
if ! docker service ps "$JOB" --format '{{.CurrentState}}' | grep -q '^Complete'; then
  echo "Migrations en échec : les répliques en place ne sont pas touchées" >&2
  docker service logs --tail 50 "$JOB" >&2 || true
  exit 1
fi
docker service rm "$JOB" >/dev/null
echo "Migrations jouées"

# 5. L'application : mise à jour progressive (start-first), rollback automatique si une
#    nouvelle réplique n'est pas en bonne santé (failure_action: rollback dans stack.yml).
echo "== Déploiement de $STACK"
failed=0
docker stack deploy -c stack/stack.yml --detach=false "$STACK" || failed=1

for svc in api worker front; do
  state=$(docker service inspect -f '{{if .UpdateStatus}}{{.UpdateStatus.State}}{{end}}' "${STACK}_$svc")
  case "$state" in
    rollback_*|paused) echo "$svc : $state, version précédente conservée" >&2; failed=1 ;;
    *) echo "$svc : ${state:-créé}" ;;
  esac
done
[ "$failed" = 0 ] || exit 1
echo "== $STACK en $APP_VERSION : http://$HOST"
