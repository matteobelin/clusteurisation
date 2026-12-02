#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
WORKERS="worker1 worker2"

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

if [ "$(docker exec swarm-manager docker info -f '{{.Swarm.LocalNodeState}}')" = "active" ]; then
  echo "manager : Swarm déjà créé"
else
  docker exec swarm-manager docker swarm init >/dev/null
  echo "manager : Swarm créé"
fi
TOKEN=$(docker exec swarm-manager docker swarm join-token -q worker)

for w in $WORKERS; do
  state=$(docker exec "swarm-$w" docker info -f '{{.Swarm.LocalNodeState}}')
  id=$(docker exec "swarm-$w" docker info -f '{{.Swarm.NodeID}}')
  if [ "$state" = "active" ] && docker exec swarm-manager docker node inspect "$id" >/dev/null 2>&1; then
    echo "$w : déjà dans le Swarm"
    continue
  fi
  if [ "$state" != "inactive" ]; then
    docker exec "swarm-$w" docker swarm leave --force >/dev/null
  fi
  docker exec "swarm-$w" docker swarm join --token "$TOKEN" manager:2377 >/dev/null
  echo "$w : a rejoint le Swarm"
done

for id in $(docker exec swarm-manager docker node ls -q -f role=worker); do
  if [ "$(docker exec swarm-manager docker node inspect -f '{{.Status.State}}' "$id")" = "down" ]; then
    docker exec swarm-manager docker node rm "$id" >/dev/null
  fi
done

for pair in worker1:prod worker2:preview; do
  w=${pair%%:*}; label=${pair#*:}
  id=$(docker exec "swarm-$w" docker info -f '{{.Swarm.NodeID}}')
  docker exec swarm-manager docker node update --label-add db="$label" "$id" >/dev/null
  echo "$w : label db=$label"
done

docker exec swarm-manager docker node ls

