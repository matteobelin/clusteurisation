# Une PR exécute du code non relu sur notre cluster

Une preview, c'est **le code d'une PR que personne n'a encore relu**, lancé sur le même cluster que la production. Voici ce que ce code pourrait atteindre, et ce qui l'en empêche.

## Où tourne le code d'une PR

| Étape | Où | Code de la PR exécuté ? |
|---|---|---|
| Lint, tests, build, scan (`pipeline.yml`) | Runners **hébergés par GitHub** (`ubuntu-latest`), machines jetables | Oui, mais hors de notre cluster |
| Déploiement de la preview (`deploy-preview.yml`) | **Notre runner**, sur le manager, avec le **socket Docker** | **Non** : seulement les fichiers de `main` |
| La preview elle-même | Conteneurs sur le Swarm (stack `lastpair-pr-<N>`) | **Oui** : images construites depuis la PR |
| Suppression de la preview | Notre runner | Non : seulement les fichiers de `main` |

## Le point critique : le runner

Le runner a le socket Docker du manager. **Quiconque exécute une commande sur le runner contrôle tout le cluster** : il peut lire les secrets de prod (`docker service create --secret …`), monter le volume de la base de prod, ou supprimer la stack.

### La faille corrigée

Avant, `deploy-preview.yml` faisait un checkout **du commit de la PR**, puis lançait `docker stack deploy -c stack/stack.yml`. Une PR pouvait donc modifier `stack.yml` pour :

- monter `/var/run/docker.sock` dans son conteneur et prendre le cluster ;
- se placer sur le nœud de la base de prod et monter `lastpair-prod_db-data` ;
- rejoindre un réseau de la production.

**Correction :** le workflow fait le checkout de la **branche par défaut** (`main`, protégée et relue). La stack, le proxy et les scripts (`scripts/deploy-env.sh`, `scripts/remove-env.sh`) viennent de `main`. De la PR, il ne prend que **les images**, par leur commit. `workflow_run` utilise lui-même le fichier de workflow de `main`, pas celui de la PR.

## Ce que peut atteindre une preview (code de la PR dans ses conteneurs)

| Cible | Atteignable ? | Pourquoi |
|---|---|---|
| Base et Redis de la **production** | **Non** | Réseau overlay `lastpair-prod_backend` distinct, auquel la preview n'est pas attachée. Le nom `db` ne se résout que sur son propre réseau. Mots de passe différents (secrets Docker de la stack). Voir la preuve ci-dessous |
| Secrets de la production | **Non** | Swarm ne monte dans un conteneur que les secrets donnés à **son** service. La stack vient de `main` : une PR ne peut pas en demander d'autres |
| L'API Docker (le cluster) | **Non** | Aucun socket monté. Conteneurs non root (`node`, `nginx` uid 101), sans `privileged` |
| Le nœud et les autres conteneurs | Limité | Limites CPU et mémoire par service : une preview ne peut pas affamer la prod |
| Le réseau `proxy` (front seulement) | Oui | Il donne accès à Traefik et aux autres fronts sur le port 8080, ce qu'un visiteur obtient déjà par `http://app.localhost`. Le dashboard et l'API de Traefik ne sont pas activés |
| Sa propre base, son Redis, ses secrets | Oui | C'est voulu : ils sont jetables et supprimés avec la PR |
| Internet (sortie) | **Oui, risque accepté** | Une preview peut appeler l'extérieur. Elle n'a que ses propres secrets à faire fuir. La limitation de la sortie relève du module M7 |

### Preuve : une preview ne joint pas la base de prod

Sur le nœud qui fait tourner l'API de la preview :

```bash
docker exec swarm-manager docker service ps lastpair-pr-12_api --format '{{.Node}}'   # nœud de la tâche
docker exec swarm-worker2 sh -c 'docker exec $(docker ps -q -f name=lastpair-pr-12_api | head -1) sh -c "
  getent hosts lastpair-prod_db || echo \"lastpair-prod_db : nom inconnu\";
  wget -qO- -T 3 http://lastpair-prod_db:5432 2>&1 || echo \"lastpair-prod_db : injoignable\"
"'
```

Réponse attendue : `nom inconnu` et `injoignable`. Le nom `db` donne l'adresse de **sa propre** base :

```bash
docker exec swarm-manager docker network inspect lastpair-prod_backend -f '{{.IPAM.Config}}'
docker exec swarm-manager docker network inspect lastpair-pr-12_backend -f '{{.IPAM.Config}}'   # sous-réseau différent
```

## Risques qui restent

| Risque | Ce qui le limite | Ce qu'on ferait ensuite |
|---|---|---|
| Une PR de **notre dépôt** peut modifier `pipeline.yml` et y ajouter un job `runs-on: self-hosted` : le fichier de workflow d'un événement `pull_request` est celui de la PR | Seuls les **deux membres du groupe** ont le droit d'écriture, et ils ont déjà la main sur le cluster. Les PR venant de forks n'atteignent pas le runner : dépôt **privé** et workflows de forks désactivés (voir README) | Runner éphémère, un conteneur par job. Dans une organisation GitHub, groupe de runners réservé aux workflows de `main` |
| Une PR de notre dépôt peut, dans son job de build (`packages: write`), pousser une image sous un tag de prod (`lastpair-backend-prod:vX.Y.Z`) | Les tags de version ne sont pas réécrits par le pipeline de `main`. La relecture de la PR montre la modification du workflow | Déployer la prod **par digest** et signer les images, avec vérification au déploiement (module M3) |
| Secrets de prod lus par un workflow de PR | Les secrets `PROD_*` sont des secrets de l'**environnement `production`**, réservé à la branche `main` (voir README) : un job de PR ne les reçoit pas | |
