# Module M1 · ce qui a été fait (prototype)

Branche locale `feat/m1-observabilite`, créée depuis `main`. **Rien n'est commité ni poussé.**
La supervision tourne sur le cluster local ; la production n'a **pas** été modifiée.

## Rappel : ce que demande M1

> **Question :** le drop de 18 h se passe mal. En combien de temps le savez-vous, et savez-vous pourquoi ?

| Exigence du sujet | Réponse du prototype | État |
|---|---|---|
| Métriques de l'application | `/metrics` de l'API (existant, complété) et du worker (nouveau) | API : OK. Worker : code prêt, pas encore en prod |
| Métriques des conteneurs | cAdvisor, un par nœud | OK |
| Métriques des nœuds | node-exporter, un par nœud | OK |
| Journaux centralisés, filtrables par environnement | Loki + Grafana Alloy, labels `env`, `service`, `node`, `level` | OK (`prod`, `pr-11`) |
| Tableau de bord « drop en direct » : commandes par résultat, file d'attente, latence, stock | Grafana, tableau de bord « Drop en direct » | Commandes et latence : OK. File d'attente et stock : vides tant que la prod n'a pas le nouveau code |
| Deux alertes, seuil justifié, envoyées quelque part | Prometheus → Alertmanager → Discord | Règles OK. Envoi : il manque l'URL du webhook Discord |

## Architecture

```
                ┌───────────────────────────── Swarm ──────────────────────────────┐
  Navigateur ─► │ Traefik ─► grafana.localhost ─► Grafana ◄── Prometheus ◄──┬── api, worker (/metrics)
                │                                    ▲            │         ├── cAdvisor      (global)
                │                                    │            ▼         └── node-exporter (global)
                │                                  Loki ◄──── Alloy (global : journaux Docker)
                │                                         Alertmanager ──► Discord
                └──────────────────────────────────────────────────────────────────┘
```

| Brique | Rôle | Où |
|---|---|---|
| **Prometheus** | collecte toutes les 5 s, évalue les alertes, garde 3 jours | manager |
| **Alertmanager** | envoie les alertes sur Discord | manager |
| **Loki** | stocke les journaux 3 jours | manager |
| **Grafana** | tableau de bord, `http://grafana.localhost` | manager |
| **Alloy** | lit les journaux des conteneurs du nœud, les envoie à Loki | chaque nœud |
| **cAdvisor** | CPU, mémoire, réseau de chaque conteneur | chaque nœud |
| **node-exporter** | CPU, mémoire, disque du nœud | chaque nœud |

**Choix :**
- **Collecte toutes les 5 s** (au lieu de 15 s par défaut) : une ruée dure quelques secondes, à 15 s elle serait presque invisible.
- **Découverte par le DNS de Swarm** (`tasks.lastpair-prod_api`) : une nouvelle réplique est collectée dès qu'elle existe, une réplique arrêtée disparaît. Pas besoin du socket Docker pour Prometheus.
- **Alloy plutôt que Promtail** : Promtail n'est plus maintenu, Alloy est son remplaçant.
- **Tout provisionné par fichiers** (sources de données, tableau de bord, alertes) : versionné dans git, reconstruit à l'identique.
- **Prometheus rejoint le réseau `lastpair-prod_backend`** pour lire `/metrics` de l'API et du worker. Ces routes ne sont pas exposées par Traefik ni par nginx (`/metrics` n'est pas sous `/api/`).
- **Limites de ressources** sur chaque service, comme le reste de la plateforme (~1,5 Go au total).

## Les fichiers

### Application (`backend/`)

| Fichier | Modification |
|---|---|
| `src/store.js` | nouvelle fonction `liveStats()` : état des 10 derniers drops (restant, réservé, en attente, payé) et file des paiements (nombre, âge du plus ancien) |
| `src/app.js` | `/metrics` relit cet état à chaque collecte et expose 5 nouvelles métriques (ci-dessous) |
| `src/worker.js` | le worker expose ses métriques sur `:9464/metrics` (petit serveur HTTP interne) |
| `src/config.js` | réglage `METRICS_PORT` (défaut 9464) |
| `test/integration/orders.test.js` | test `metrics expose the drop state and the payment backlog` |

**Nouvelles métriques :**

| Métrique | Source | Sert à |
|---|---|---|
| `lastpair_drop_pairs{drop, state}` | API (base) | le **stock** par drop : `remaining`, `reserved`, `pending`, `paid` |
| `lastpair_payments_pending` | API (base) | la **file d'attente** : commandes payées par l'acheteur, pas encore encaissées |
| `lastpair_payment_oldest_pending_seconds` | API (base) | l'âge de la plus vieille commande en attente : **alerte 1** |
| `lastpair_queue_length` | API (Redis) | la file Redis du worker |
| `lastpair_metrics_source_up{source}` | API | 0 si la base ou Redis ne répond pas : la panne se voit même quand les autres métriques manquent |
| `lastpair_payments_total{result}` | worker | paiements `paid`, `refused`, `postponed`, `already_settled` |
| `lastpair_payment_duration_seconds` | worker | temps pour encaisser un paiement |

Les métriques lues en base sont identiques sur les deux répliques de l'API : dans les requêtes, on prend `max()`, jamais `sum()`.

Déjà présentes avant : `http_request_duration_seconds` (latence et statut par route) et `lastpair_orders_total{result}` (commandes par résultat).

### Supervision (`stack/`, `scripts/`)

| Fichier | Contenu |
|---|---|
| `stack/monitoring.yml` | la stack `monitoring` : les 7 services, réseaux, volumes, configs et secrets |
| `stack/monitoring/prometheus.yml` | cibles : `api`, `worker`, `cadvisor`, `node` ; cAdvisor limité à nos stacks, avec des labels `env` et `service` courts |
| `stack/monitoring/alerts.yml` | les 2 alertes, seuils justifiés en commentaire |
| `stack/monitoring/alertmanager.yml` | envoi sur Discord ; le webhook est lu dans un secret Docker |
| `stack/monitoring/loki.yml` | Loki en un seul processus, 3 jours de rétention |
| `stack/monitoring/config.alloy` | journaux des conteneurs de nos stacks ; labels `env` (`prod`, `pr-11`…), `service`, `node`, `level` (niveau de pino traduit en `info`/`warn`/`error`) |
| `stack/monitoring/grafana-datasources.yml` | Prometheus, Loki, Alertmanager |
| `stack/monitoring/grafana-dashboards.yml` | chargement du tableau de bord depuis un fichier |
| `stack/monitoring/dashboards/drop-en-direct.json` | le tableau de bord |
| `scripts/deploy-monitoring.sh` | déploiement rejouable ; secrets (webhook Discord, mot de passe Grafana) et configs nommés par l'empreinte de leur contenu, comme dans `deploy-env.sh` |

## Les deux alertes

| Alerte | Condition | Pourquoi ce seuil |
|---|---|---|
| **PaiementsBloques** | la plus vieille commande en attente de paiement a plus de **120 s** (pendant 15 s) | Un paiement est réglé en moins d'une seconde, et le worker reprend seul toute commande en attente depuis plus de 30 s (`stalePendingOrders`). À 2 minutes, ni la file ni la reprise ne fonctionnent : worker arrêté, Redis ou base indisponible. La paire reste bloquée, l'acheteur attend |
| **ErreursServeurAPI** | plus de **2 %** de réponses 5xx sur 1 minute (pendant 30 s) | En temps normal il y en a 0, même pendant une ruée ou une mise à jour (preuves S4). 2 % écarte une erreur isolée, mais touche déjà des dizaines d'acheteurs pendant un drop |

## Le tableau de bord « Drop en direct »

Rafraîchi toutes les 5 s, en lecture sans compte (lab seulement), avec deux filtres : **Environnement** et **Service** (pour les journaux).

| Ligne | Panneaux |
|---|---|
| Le drop en ce moment | Commandes/s · Paiements en attente · Plus vieux paiement en attente · Erreurs 5xx · Latence p95 · Répliques API vivantes (couleur verte, orange, rouge selon les seuils) |
| | Commandes par résultat · Paiements encaissés par le worker |
| | File d'attente des paiements · Latence p50/p95/p99 · Stock des derniers drops |
| Conteneurs et nœuds | CPU par service · Mémoire par service · Nœuds vus par Prometheus |
| Journaux | Erreurs et avertissements · Tous les journaux |

La latence exclut les routes qui la fausseraient : le flux en direct `/api/events` (connexions longues), `/metrics` et `/health/*`.

Une tuile sans donnée affiche « — » et non 0, pour ne pas faire croire que tout va bien quand une métrique manque.

## Ce qui a été vérifié

| Vérification | Résultat |
|---|---|
| Lint et tests unitaires du backend | OK, 15/15 |
| Tests d'intégration (base et Redis jetables) | OK, **20/20**, dont le nouveau test `/metrics` |
| `promtool check rules alerts.yml` | 2 règles valides |
| `amtool check-config alertmanager.yml` | valide |
| `alloy fmt config.alloy` | valide |
| Déploiement de la stack `monitoring` | 7 services convergés, deux fois (rejouable) |
| Cibles Prometheus | `api` ×2, `cadvisor` ×3, `node` ×3 : **up**. `worker` : down (attendu, voir plus bas) |
| Journaux dans Loki | environnements `prod` et `pr-11`, 13 services |
| 4 ruées, puis capture du tableau de bord | commandes, latence, CPU, mémoire, nœuds et journaux affichés ; aucune survente |

## Ce qui n'est pas fait

1. **La prod n'a pas le nouveau code.** Elle tourne `v1.1.4`, sans les métriques de stock, de file d'attente ni du worker. Ces panneaux restent vides. Pour les voir, il faut passer par une PR (la CI construit et déploie l'image), ou déployer à la main l'image locale `lastpair-backend:m1-local`, déjà chargée sur les 3 nœuds.
2. **Pas de webhook Discord.** Le script a créé un secret factice : les alertes sont visibles dans Grafana et Alertmanager, mais ne partent nulle part. Pour les envoyer, créer un webhook sur un salon Discord, puis :
   ```bash
   docker exec -e DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/… swarm-manager sh /scripts/deploy-monitoring.sh
   ```
3. **Alertes pas encore déclenchées pour de vrai** : il faut le nouveau code en prod (alerte 1) et une panne provoquée.
4. **Pas encore de fiche du module** (1 page) ni de `docs/module-m1.md`, auquel `alerts.yml` fait référence.
5. **Le déploiement de la supervision n'est pas branché sur la CI.** Il se lance à la main.

## Limites et risques acceptés

- **Lab Docker-in-Docker** : les 3 nœuds partagent le noyau de la même machine, donc leurs métriques de CPU et de mémoire se ressemblent. Sur de vraies machines, elles seraient distinctes.
- **Grafana en lecture sans compte** : pratique pour la soutenance, inacceptable hors du lab. Le compte `admin` a un mot de passe aléatoire, affiché une fois au premier déploiement et gardé dans le secret Docker `monitoring_grafana_admin_password_*`.
- **Alloy et cAdvisor montent le socket et les dossiers Docker de chaque nœud** (en lecture) : ils voient tous les conteneurs. Ce sont des images officielles épinglées par version.
- **Prometheus est sur le réseau de la prod** : il peut joindre la base de prod. Il ne s'en sert pas, mais c'est un composant de plus à protéger.
- **Pas de métriques pour les previews** : seuls les journaux des previews sont collectés (filtre `env`).
- **Configs** : toute modification d'un fichier de `stack/monitoring/` recrée toutes les configs (une seule empreinte pour tout). C'est simple et sans risque, juste un peu plus de redémarrages.

## Préparer la preuve (panne surprise)

À s'entraîner à deux : l'un casse, l'autre diagnostique avec Grafana seulement, en notant le temps de détection.

| Panne provoquée | Ce que le tableau de bord doit montrer |
|---|---|
| `docker service scale lastpair-prod_worker=0` | file d'attente qui monte, plus vieux paiement qui vieillit, puis alerte **PaiementsBloques** |
| Redis arrêté | `lastpair_metrics_source_up{source="redis"}` à 0, avertissements « redis unavailable » dans les journaux |
| Base arrêtée ou lente | latence en hausse, 5xx, puis alerte **ErreursServeurAPI**, erreurs dans les journaux |
| Nœud arrêté | une ligne de moins dans « Nœuds vus », répliques API à 1, puis retour à 2 |
| Limite CPU trop basse sur l'API | latence p95 en hausse, CPU de l'API au plafond |
| Version défectueuse | 5xx et journaux d'erreur de la nouvelle version |

## Essayer, ou tout retirer

```bash
# Ouvrir le tableau de bord
http://grafana.localhost

# Redéployer la supervision après une modification de stack/monitoring/
docker exec swarm-manager sh /scripts/deploy-monitoring.sh

# Tout retirer (services, configs ; les volumes restent sur le manager)
docker exec swarm-manager docker stack rm monitoring
```