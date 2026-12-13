# Procédures d'exploitation

1. [Un nœud s'arrête](#1-un-nœud-sarrête)
2. [Changer un secret](#2-changer-un-secret)
3. [Nettoyer une preview orpheline](#3-nettoyer-une-preview-orpheline)
4. [Déployer ou supprimer un environnement à la main](#4-déployer-ou-supprimer-un-environnement-à-la-main)

Toutes les commandes `docker exec swarm-manager …` se lancent depuis la machine qui héberge le lab Docker-in-Docker.

---

## 1. Un nœud s'arrête

### Rappel : où tourne quoi

| Nœud | Rôle Swarm | Label | Ce qui y est **fixé** | Ce qui peut y tourner |
|---|---|---|---|---|
| `manager` | manager (le seul) | | Traefik (port 80 publié vers l'hôte), runner GitHub, plan de contrôle Swarm | api, worker, front, redis de tous les environnements |
| `worker1` | worker | `db=prod` | **Base de la production** (et son volume) | api, worker, front, redis |
| `worker2` | worker | `db=preview` | **Bases de toutes les previews** (et leurs volumes) | api, worker, front, redis |

Seules les bases sont fixées à un nœud : leur volume est local. Les autres services n'ont pas d'état et Swarm les déplace.

### Ce qui continue et ce qui s'arrête

| Nœud arrêté | Ce qui continue | Ce qui s'arrête | Données |
|---|---|---|---|
| **worker2** (previews) | **La production entière.** Ses répliques qui étaient sur worker2 sont relancées sur les deux autres nœuds en ~10 à 30 s. Avec 2 répliques et `start-first`, l'autre réplique sert pendant ce temps | Les **previews** : leur base est sur worker2 et ne peut pas déménager. Leur front répond, leur API renvoie 503 | Intactes : les volumes restent sur worker2 |
| **worker1** (base de prod) | Le front de prod répond (page affichée). Les previews continuent | **La vente en production** : plus de base. `/health/ready` échoue, les API sont marquées en mauvaise santé et relancées en boucle. Aucune commande ne peut être prise, **donc aucune survente possible** | Intactes sur worker1. Les paiements en cours (`pending`) restent en base. La file Redis perdue est reconstruite par le worker, qui relit la base (`stalePendingOrders`) |
| **manager** | Les conteneurs déjà lancés sur worker1 et worker2 tournent (le worker encaisse toujours les paiements) | **Tout l'accès depuis le navigateur** : Traefik et le port 80 ne sont que sur le manager. **Plus aucun pilotage** : un seul manager, donc plus de quorum (pas de déploiement, pas de replanification si un autre nœud tombe, pas de CI car le runner est sur le manager) | Intactes : les volumes des bases sont sur les workers, l'état du Swarm est dans `/var/lib/docker` du manager |

Pourquoi 1 seul manager : sur 3 nœuds, 3 managers tolèreraient la perte d'un nœud pour le plan de contrôle. Mais dans le lab, seul le manager publie le port 80 vers l'hôte, donc sa perte coupe l'accès dans tous les cas. Nous avons gardé 1 manager pour la simplicité, et les workers pour les charges. L'amélioration possible : `docker node promote worker1 worker2` (3 managers, quorum de 2), plus la publication du port 80 sur chaque nœud.

### Provoquer la panne (démonstration)

```bash
# Terminal 1 : la ruée sur la production, lancée dans un conteneur Node.
# Node ne résout pas *.localhost (contrairement aux navigateurs et à curl) : --add-host fait
# pointer app.localhost vers la machine hôte, donc vers le port 80 du manager (Traefik).
docker run --rm --add-host app.localhost:host-gateway -e ADMIN_TOKEN=<PROD_ADMIN_TOKEN> \
  -v "$(pwd -W 2>/dev/null || pwd):/repo" -w /repo mirror.gcr.io/library/node:24-alpine \
  node scripts/rush.mjs http://app.localhost 1000 100

# Terminal 2 : arrêter un nœud pendant la ruée
docker stop swarm-worker2
docker exec swarm-manager docker node ls                       # worker2 : Down (après ~10 s)
docker exec swarm-manager docker service ps lastpair-prod_api  # tâches relancées ailleurs
```

### Repartir

**worker1 ou worker2 revient :**

```bash
docker start swarm-worker2            # ou swarm-worker1
docker exec swarm-manager docker node ls          # attendre : Ready / Active
# La base revient seule sur son nœud, avec son volume. Swarm ne rééquilibre pas les autres
# services : redistribuer les répliques de la prod (mise à jour progressive, sans coupure)
docker exec swarm-manager docker service update --force --detach=false lastpair-prod_api
docker exec swarm-manager docker service update --force --detach=false lastpair-prod_front
# Vérifier qu'il n'y a pas de survente
curl -s -H "x-admin-token: <PROD_ADMIN_TOKEN>" http://app.localhost/api/admin/audit
```

Chaque ligne de l'audit doit avoir `"consistent": true`.

**Le manager revient :**

```bash
docker start swarm-manager
docker exec swarm-manager docker node ls      # le Swarm reprend avec son état
docker exec swarm-manager docker ps -f name=github-runner   # le runner redémarre seul (--restart unless-stopped)
```

**Un nœud est perdu pour de bon (conteneur supprimé) :**

- **Un worker :** `bash dockerInDocker/start.sh` recrée le conteneur, le fait rejoindre le Swarm, retire l'ancien nœud `Down` et remet les labels.
  - Si c'était **worker1**, la base de prod est **perdue** (son volume était sur ce nœud). La production redémarre avec une base vide : `scripts/deploy-env.sh prod` joue les migrations et les données de départ. Les ventes depuis la dernière sauvegarde sont perdues. Il n'y a pas de sauvegarde dans le socle : c'est le module M2.
  - Si c'était **worker2**, les previews repartent vides. Il suffit de les redéployer (nouveau commit sur la PR, ou relancer le workflow).
- **Le manager :** son état Swarm est perdu, donc le Swarm aussi. `bash dockerInDocker/start.sh` crée un nouveau Swarm et fait quitter puis rejoindre les workers. Les **volumes des bases, sur les workers, sont conservés**. Il reste à :
  1. Réenregistrer le runner (`RUNNER_TOKEN` ou `GITHUB_PAT` dans `dockerInDocker/.env`).
  2. Relancer le dernier pipeline de `main` (onglet Actions, « Re-run all jobs ») : la stack `lastpair-prod` est recréée avec le même nom, donc elle **retrouve le volume `lastpair-prod_db-data`** et ses données.
  3. Relancer le workflow de chaque PR ouverte pour ses previews.

---

## 2. Changer un secret

Les secrets sont des **secrets Docker**, un jeu par environnement (`lastpair-prod_db_password_<empreinte>`, `lastpair-pr-12_redis_password_<empreinte>`…). Un secret Docker ne se modifie pas : `scripts/deploy-env.sh` donne à chaque valeur un nom qui contient son empreinte. Une nouvelle valeur crée donc un nouveau secret, et les services sont mis à jour progressivement.

**Jeton d'administration ou mot de passe Redis (prod) :**

1. Changer `PROD_ADMIN_TOKEN` ou `PROD_REDIS_PASSWORD` dans les secrets GitHub.
2. Relancer le job « 5 · Déploiement prod » du dernier pipeline de `main`. Redis redémarre avec le nouveau mot de passe, puis l'API et le worker suivent. Redis n'est qu'un accélérateur : la boutique reste ouverte pendant ce temps.

**Mot de passe de la base (prod)** : PostgreSQL ne lit `POSTGRES_PASSWORD_FILE` qu'à la **création** de la base. Il faut donc d'abord changer le mot de passe dans PostgreSQL :

```bash
docker exec swarm-worker1 sh -c 'docker exec -i $(docker ps -q -f name=lastpair-prod_db) \
  psql -U lastpair -d lastpair -c "ALTER USER lastpair PASSWORD '"'"'<nouveau>'"'"'"'
```

Ensuite, changer `PROD_DB_PASSWORD` dans GitHub avec la même valeur et relancer le déploiement. Entre les deux, les connexions déjà ouvertes continuent de fonctionner ; seules les nouvelles connexions échouent jusqu'au redéploiement. Il faut donc enchaîner les deux étapes rapidement.

**Une preview** : ses secrets sont générés au premier déploiement. Pour en changer, il faut supprimer la preview (`scripts/remove-env.sh pr-N`) puis la redéployer.

**Supprimer les anciens secrets** : ils sont gardés exprès, car un rollback peut en avoir besoin. Quand la nouvelle version est stable :

```bash
docker exec swarm-manager sh -c 'docker secret ls --filter label=com.docker.stack.namespace=lastpair-prod --format "{{.Name}}"'
docker exec swarm-manager docker secret rm <ancien_nom>   # refusé par Docker s'il est encore utilisé
```

---

## 3. Nettoyer une preview orpheline

Une preview est orpheline si sa PR est fermée mais que le nettoyage n'a pas tourné (runner arrêté, nœud absent…).

```bash
# Lister les previews présentes
docker exec swarm-manager docker stack ls
# Les comparer aux PR ouvertes (onglet Pull requests), puis supprimer chaque orpheline
docker exec swarm-manager sh /scripts/remove-env.sh pr-12
```

Le script est rejouable. Si un nœud était arrêté, son volume est resté : relancer le script quand le nœud est revenu. Pour contrôler qu'il ne reste rien, sur chaque nœud :

```bash
for n in manager worker1 worker2; do docker exec swarm-$n docker volume ls -q --filter label=com.docker.stack.namespace=lastpair-pr-12; done
```

---

## 4. Déployer ou supprimer un environnement à la main

Ce sont les mêmes scripts que ceux de la CI, montés dans le manager (`/scripts`, `/stack`) :

```bash
# Preview (secrets générés)
docker exec -e BACKEND_IMAGE=ghcr.io/<owner>/lastpair-backend-preview-pr:<sha> \
            -e FRONTEND_IMAGE=ghcr.io/<owner>/lastpair-frontend-preview-pr:<sha> \
            -e APP_VERSION=<sha> swarm-manager sh /scripts/deploy-env.sh pr-12

# Production (secrets obligatoires)
docker exec -e BACKEND_IMAGE=ghcr.io/<owner>/lastpair-backend-prod:v1.4.0 \
            -e FRONTEND_IMAGE=ghcr.io/<owner>/lastpair-frontend-prod:v1.4.0 \
            -e APP_VERSION=v1.4.0 -e DB_PASSWORD=… -e REDIS_PASSWORD=… -e ADMIN_TOKEN=… \
            swarm-manager sh /scripts/deploy-env.sh prod

# Revenir à une version précédente : relancer prod avec le tag précédent (vX.Y.Z)
# Supprimer une preview
docker exec swarm-manager sh /scripts/remove-env.sh pr-12
```

Ce que fait `deploy-env.sh`, dans l'ordre :

1. Il déploie le proxy.
2. Il crée les secrets Docker de l'environnement.
3. Au premier déploiement, il lance la base et Redis seuls.
4. Il joue les **migrations dans un job unique avec la nouvelle image, avant de toucher aux répliques**. Si elles échouent, il s'arrête et la version en place continue.
5. Il met à jour l'application progressivement, et la remet automatiquement à la version précédente si les nouvelles répliques ne passent pas leur healthcheck. Dans ce cas, le script échoue et la CI passe au rouge.
