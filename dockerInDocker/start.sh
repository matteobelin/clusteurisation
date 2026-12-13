#!/usr/bin/env bash
set -euo pipefail
export MSYS_NO_PATHCONV=1

cd "$(dirname "$0")"
WORKERS="worker1 worker2"

# Sous Windows, docker exec peut écrire "failed to get console mode..." dans stdout : on le filtre
dx() { docker exec "$@" | tr -d '\r' | { grep -v '^failed to get console mode' || true; }; }

docker compose up -d

for node in manager $WORKERS; do
  echo -n "Attente de $node"
  for _ in $(seq 60); do
    docker exec "swarm-$node" docker info >/dev/null 2>&1 && break
    echo -n "."; sleep 1
  done
  docker exec "swarm-$node" docker info >/dev/null 2>&1 || { echo " : ne répond pas"; exit 1; }
  echo " : prêt"
done

if [ "$(dx swarm-manager docker info -f '{{.Swarm.LocalNodeState}}')" = "active" ]; then
  echo "manager : Swarm déjà créé"
else
  docker exec swarm-manager docker swarm init >/dev/null
  echo "manager : Swarm créé"
fi
TOKEN=$(dx swarm-manager docker swarm join-token -q worker)

for w in $WORKERS; do
  state=$(dx "swarm-$w" docker info -f '{{.Swarm.LocalNodeState}}')
  id=$(dx "swarm-$w" docker info -f '{{.Swarm.NodeID}}')
  if [ "$state" = "active" ] && docker exec swarm-manager docker node inspect "$id" >/dev/null 2>&1; then
    echo "$w : déjà dans le Swarm"
    continue
  fi
  if [ "$state" != "inactive" ]; then
    echo "$w : état '$state', on quitte l'ancien Swarm"
    docker exec "swarm-$w" docker swarm leave --force >/dev/null 2>&1 || true

  fi
  docker exec "swarm-$w" docker swarm join --token "$TOKEN" manager:2377 >/dev/null
  echo "$w : a rejoint le Swarm"
done

for id in $(dx swarm-manager docker node ls -q -f role=worker); do
  if [ "$(dx swarm-manager docker node inspect -f '{{.Status.State}}' "$id")" = "down" ]; then
    docker exec swarm-manager docker node rm "$id" >/dev/null
  fi
done

for pair in worker1:prod worker2:preview; do
  w=${pair%%:*}; label=${pair#*:}
  id=$(dx "swarm-$w" docker info -f '{{.Swarm.NodeID}}')
  docker exec swarm-manager docker node update --label-add db="$label" "$id" >/dev/null
  echo "$w : $label"
done

if [ -f .env ]; then
  set -a; . ./.env; set +a
fi

# Webhook Discord des alertes (module M1) : rangé dans un secret Docker du Swarm, que
# scripts/deploy-monitoring.sh reprend tout seul. Même nom que celui que ce script calculerait
# (empreinte de la valeur) : relancer start.sh ne crée pas de doublon. La valeur passe par
# l'entrée standard, jamais sur une ligne de commande.
DISCORD_WEBHOOK_URL=${DISCORD_WEBHOOK_URL:-}
DISCORD_WEBHOOK_URL=${DISCORD_WEBHOOK_URL%$'\r'}   # .env enregistré sous Windows (CRLF)
if [ -n "$DISCORD_WEBHOOK_URL" ]; then
  name="monitoring_discord_webhook_$(printf %s "$DISCORD_WEBHOOK_URL" | sha256sum | cut -c1-12)"
  if docker exec swarm-manager docker secret inspect "$name" >/dev/null 2>&1; then
    echo "discord : secret déjà présent"
  else
    printf %s "$DISCORD_WEBHOOK_URL" | docker exec -i swarm-manager \
      docker secret create --label lastpair.monitoring=discord_webhook "$name" - >/dev/null
    echo "discord : secret créé ($name)"
  fi
else
  echo "discord : ignoré (définir DISCORD_WEBHOOK_URL dans dockerInDocker/.env pour envoyer les alertes)"
fi


GITHUB_REPO=${GITHUB_REPO:-https://github.com/matteobelin/clusteurisation}
RUNNER_NAME=${RUNNER_NAME:-swarm-manager}
RUNNER_TOKEN=${RUNNER_TOKEN:-}
# Épinglée par digest, jamais latest : la même image à chaque reconstruction du cluster
RUNNER_IMAGE=mirror.gcr.io/myoung34/github-runner@sha256:dca617269dd1c2257bca9a3c10c5da0ab134c5461bfd639c31289874adf48e14

if dx swarm-manager docker ps -q -f name='^github-runner$' | grep -q .; then
  echo "runner : déjà lancé"
elif dx swarm-manager docker ps -aq -f name='^github-runner$' | grep -q . \
  && docker exec swarm-manager docker volume inspect github-runner-data >/dev/null 2>&1; then
  docker exec swarm-manager docker start github-runner >/dev/null
  echo "runner : redémarré"
elif [ -z "${RUNNER_TOKEN:-}" ] && [ -z "${GITHUB_PAT:-}" ]; then
  echo "runner : ignoré (définir RUNNER_TOKEN ou GITHUB_PAT pour l'enregistrer)"
else
  docker exec swarm-manager docker rm -f github-runner >/dev/null 2>&1 || true
  if [ -n "${RUNNER_TOKEN:-}" ]; then
    auth=(-e RUNNER_TOKEN="$RUNNER_TOKEN")
  else
    auth=(-e ACCESS_TOKEN="$GITHUB_PAT")
  fi
  docker exec swarm-manager docker run -d \
    --name github-runner \
    --restart unless-stopped \
    -e REPO_URL="$GITHUB_REPO" \
    -e RUNNER_NAME="$RUNNER_NAME" \
    -e RUNNER_SCOPE=repo \
    -e LABELS=swarm,manager \
    -e RUNNER_WORKDIR=/tmp/github-runner \
    -e CONFIGURED_ACTIONS_RUNNER_FILES_DIR=/runner/data \
    -e DISABLE_AUTOMATIC_DEREGISTRATION=true \
    -e DISABLE_AUTO_UPDATE=true \
    "${auth[@]}" \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v /tmp/github-runner:/tmp/github-runner \
    -v github-runner-data:/runner/data \
    -v /stack:/stack:ro \
    "$RUNNER_IMAGE" >/dev/null
  echo "runner : enregistré sur $GITHUB_REPO (labels self-hosted, swarm, manager)"
fi

docker exec swarm-manager docker node ls

