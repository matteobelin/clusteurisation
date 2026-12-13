#!/bin/sh
# Déploie (ou met à jour) la supervision du module M1 : stack « monitoring ». Rejouable.
#
#   DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/… scripts/deploy-monitoring.sh
#   (lab : docker exec -e DISCORD_WEBHOOK_URL=… swarm-manager sh /scripts/deploy-monitoring.sh)
#
# Prérequis : la prod déployée (le réseau lastpair-prod_backend existe) et le proxy.
# Grafana : http://grafana.<DOMAIN>, en lecture sans compte ; compte « admin », mot de passe affiché
# au premier déploiement (secret Docker monitoring_grafana_admin_password_*).
set -eu
cd "$(dirname "$0")/.."
export DOMAIN="${DOMAIN:-localhost}"

docker network inspect lastpair-prod_backend >/dev/null 2>&1 || {
  echo "la prod n'est pas déployée (réseau lastpair-prod_backend absent) : lancer d'abord deploy-env.sh prod" >&2
  exit 1
}

# Un secret Docker ne se modifie pas : son nom contient l'empreinte de sa valeur (comme deploy-env.sh).
secret() {
  key=$1 value=$2
  if [ -z "$value" ]; then
    # Sans nouvelle valeur : reprendre la plus récente (pas le webhook factice d'un premier déploiement)
    ids=$(docker secret ls -q --filter "label=lastpair.monitoring=$key")
    [ -n "$ids" ] || return 1
    # shellcheck disable=SC2086
    docker secret inspect -f '{{.CreatedAt.UnixNano}} {{.Spec.Name}}' $ids | sort -rn | head -n 1 | cut -d' ' -f2
    return
  fi
  name="monitoring_${key}_$(printf %s "$value" | sha256sum | cut -c1-12)"
  docker secret inspect "$name" >/dev/null 2>&1 ||
    printf %s "$value" | docker secret create --label "lastpair.monitoring=$key" "$name" - >/dev/null
  echo "$name"
}

if ! DISCORD_SECRET=$(secret discord_webhook "${DISCORD_WEBHOOK_URL:-}"); then
  echo "ATTENTION : pas de DISCORD_WEBHOOK_URL, les alertes ne seront visibles que dans Grafana et Alertmanager" >&2
  DISCORD_SECRET=$(secret discord_webhook "http://discord.invalid/aucun-webhook-configure")
fi
if ! GRAFANA_SECRET=$(secret grafana_admin_password ""); then
  password=$(tr -dc 'A-Za-z0-9' </dev/urandom | head -c 20)
  GRAFANA_SECRET=$(secret grafana_admin_password "$password")
  echo "Grafana : compte admin, mot de passe $password (affiché une seule fois)"
fi
export DISCORD_SECRET GRAFANA_SECRET

# Même principe pour les configs : leur nom contient l'empreinte des fichiers de stack/monitoring
MON_HASH=$(find stack/monitoring -type f | sort | xargs cat | sha256sum | cut -c1-12)
export MON_HASH

docker stack deploy -c stack/monitoring.yml --detach=false monitoring
echo "== Supervision en place : http://grafana.$DOMAIN"
