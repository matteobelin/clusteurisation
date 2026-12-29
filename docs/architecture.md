# LastPair · Architecture, choix et limites

La production de LastPair et une preview par Pull Request tournent sur le même cluster Docker Swarm. Deux règles ont guidé nos choix :

1. **Jamais plus de paires payées que de stock**, même pendant une mise à jour ou une panne.
2. **Rien de ce qui arrive à une preview ne doit atteindre la production.**

Pour reconstruire la plateforme : [README](../README.md). Pour l'exploiter : [procédures](../procedure.md). Pour l'observabilité : [fiche du module M1](module-m1.md).

## 1. Le schéma

```mermaid
flowchart TB
  U["Navigateur"] -->|port 80| T
  GH["GitHub Actions<br/>tests, build, scan"] -->|images| REG["Registre ghcr.io"]
  GH -->|tâches de déploiement| RUN

  subgraph SW["Cluster Swarm"]
    subgraph M["manager"]
      T["Traefik"]
      RUN["Runner GitHub"]
      MON["Prometheus, Grafana,<br/>Loki, Alertmanager"]
    end
    subgraph W1["worker1 · db=prod"]
      DBP[("Base de prod")]
    end
    subgraph W2["worker2 · db=preview"]
      DBV[("Bases des previews")]
    end
    subgraph L["Placés librement sur les 3 nœuds"]
      P["Production<br/>2 front, 2 API, 1 worker, 1 Redis"]
      V["Preview pr-N<br/>1 front, 1 API, 1 worker, 1 Redis"]
    end
  end

  T -->|app.localhost| P
  T -->|pr-N.localhost| V
  P --> DBP
  V --> DBV
  REG -.-> P
  REG -.-> V
```

**Réseaux.** Chaque environnement a son propre réseau overlay, `lastpair-<env>_backend`, où se trouvent l'API, le worker, la base et Redis. Seuls les fronts rejoignent aussi le réseau partagé `proxy`, pour être joints par Traefik.

**De la PR à la production.** Une PR passe les tests, le build et le scan sur les machines de GitHub. Notre runner déploie ensuite la preview et publie son URL dans la PR. La fusion dans `main` crée une version `vX.Y.Z` et met la production à jour. La fermeture de la PR supprime la preview, volumes compris.

## 2. Les choix et les options écartées

| Sujet | Notre choix | Option écartée | Pourquoi |
|---|---|---|---|
| **Managers** | 1 manager, 2 workers | 3 managers | Trois managers tolèrent la perte d'un nœud pour le pilotage. Mais dans notre lab, seul le manager publie le port 80 : sa perte coupe l'accès de toute façon |
| **Bases** | Prod fixée à worker1, previews à worker2 | Placement libre | Un volume local ne suit pas son service. Une base déplacée redémarrerait vide. Séparer les nœuds protège aussi le disque de la prod |
| **Isolation** | Une base, un Redis, un réseau et des secrets par environnement | Une base partagée avec un schéma par preview | Plus léger, mais une preview aurait alors un accès réseau à la base de prod |
| **Stack** | Un seul `stack.yml` paramétré | Un fichier par environnement | La preview teste la même configuration que la production, et les deux ne divergent pas |
| **Accès à l'API** | Le front nginx relaie `/api` | Exposer l'API dans Traefik | Une seule origine, donc pas de CORS, et l'API reste sur son réseau privé |
| **Répartition** | Traefik passe par l'adresse virtuelle de Swarm (`lbswarm`) | Traefik vise directement les conteneurs | Swarm retire une réplique de la répartition avant de l'arrêter. En direct, Traefik peut lui envoyer des requêtes jusqu'à son prochain rafraîchissement |
| **Migrations** | Un job unique avant les nouvelles répliques | Au démarrage de l'API | La migration est finie avant que le nouveau code démarre. Si le job échoue, la version en place continue |
| **Mise à jour** | Une réplique à la fois, la nouvelle avant l'arrêt de l'ancienne, rollback automatique | Arrêter puis démarrer | La capacité ne baisse pas pendant la mise à jour. En échange, deux versions coexistent : une migration doit rester compatible avec l'ancienne |
| **Secrets** | Secrets Docker, nommés par l'empreinte de leur valeur | Variables d'environnement | Une variable se lit avec `docker inspect`. Un secret Docker ne se modifie pas : un nouveau nom déclenche la mise à jour des services |
| **CI vers le cluster** | Runner auto-hébergé sur le manager | Scripts lancés à la main | Le cluster n'est pas joignable d'Internet. Le runner automatise tout, mais c'est notre point le plus sensible (partie 4) |

## 3. Ce que nous avons mesuré

Mesures du 13 décembre 2026, conservées dans [`preuves/`](../preuves/).

| Question | Résultat | Preuve |
|---|---|---|
| Une mise à jour coupe-t-elle la vente ? | Non : passage de v1.1.0 à v1.1.1 pendant 13 ruées de 1 000 acheteurs. Les 237 appels de contrôle ont répondu 200, sans réponse 5xx dans les ruées ni survente | [S4, mise à jour](../preuves/S4/1-mise-a-jour-pendant-ruee/) |
| Une version défectueuse est-elle retirée ? | Oui, par Swarm : retour automatique à v1.1.2. Pendant ce temps, 20 ruées sans survente et 375 contrôles sur 375 en 200 | [S4, rollback](../preuves/S4/2-rollback-version-defectueuse/) |
| Une preview joint-elle la base de prod ? | Non, ni par son nom ni par son adresse IP. Elle joint bien sa propre base | [S5, isolation](../preuves/S5/preview-isolee-de-la-prod/01-isolation.txt) |
| Une panne de paiement est-elle signalée ? | Oui, alerte active environ 2 min 20 s après le premier paiement bloqué | [M1, alerte](../preuves/M1/2-alerte-paiements-bloques/) |

**Pas encore mesuré :** l'arrêt d'un nœud pendant une ruée. Le comportement attendu est ci-dessous et la procédure est écrite, mais nous n'avons pas de résultat enregistré.

| Nœud perdu | Ce qui continue | Ce qui s'arrête |
|---|---|---|
| worker2 | La production | Les previews : leurs bases sont sur ce nœud |
| worker1 | Les pages du front et les previews | La vente en production, faute de base |
| manager | Les conteneurs déjà lancés sur les workers | Tout accès depuis le navigateur, les déploiements et la supervision |

## 4. La sécurité et les risques acceptés

Six défauts de l'application et de son déploiement ont été corrigés, dont la lecture des commandes d'un autre acheteur et un jeton d'administration par défaut ([détail](securite/application.md)). Les images et les dépendances sont scannées dans la CI, qui bloque sur une faille critique corrigeable ([résultats](securite/README.md)).

**Le point critique est le runner.** Il a accès au socket Docker du manager : exécuter une commande dessus revient à contrôler tout le cluster. Le déploiement d'une preview n'utilise donc que les scripts et la stack de `main`. De la PR, il ne prend que les images ([analyse complète](securite/code-non-relu.md)).

| Risque accepté | Pourquoi | Ce qui le limite |
|---|---|---|
| **Dépôt public avec un runner auto-hébergé**, alors que le sujet demande un dépôt privé | Sans GitHub Pro, un dépôt privé perd la protection de `main` et l'environnement `production` | Validation manuelle des workflows externes, runner allumé seulement pendant le travail. Une validation donnée par erreur suffirait à compromettre le cluster |
| Un membre du groupe peut modifier un workflow dans sa PR et atteindre le runner | Nous sommes deux, avec déjà la main sur le cluster | Relecture avant fusion. Elle ne protège pas l'exécution, qui a lieu avant |
| Traefik, Alloy et cAdvisor accèdent au socket Docker ou aux fichiers du nœud | Ils en ont besoin pour découvrir les services, les journaux et les métriques | Images épinglées par version. Un montage en lecture seule **ne limite pas** les commandes envoyées au socket |
| Une preview peut appeler Internet | Limiter la sortie relève du module M7 | Elle ne possède que ses propres secrets |
| HTTP sans chiffrement et cookie sans `Secure` | Lab local en `.localhost` | HTTPS non exigé par le sujet, réglage `COOKIE_SECURE` prêt |
| `LOAD_TEST=true` en production | Nécessaire pour montrer la ruée | Route protégée par le jeton d'administration |

## 5. Les limites

- **Le manager est un point de défaillance unique.** Traefik, le pilotage, le runner et la supervision tombent avec lui.
- **La base de production n'est ni répliquée ni sauvegardée.** Si le volume de worker1 est perdu, les ventes le sont aussi.
- **Les trois nœuds partagent une seule machine.** Le lab simule la perte d'un nœud, pas celle de l'ordinateur ni une vraie coupure réseau.
- **La production est déployée par version, pas par digest.** Un tag peut être réécrit dans le registre : rien ne prouve l'origine de l'image au déploiement.
- **Le rollback ne revient pas sur les migrations.** Il remet l'ancien code, pas l'ancien schéma.
- **Production et previews se partagent les nœuds** pour l'API, le front et Redis. Chaque service est limité, mais le nombre de previews ne l'est pas.

## 6. Ce que nous ferions ensuite

1. Sauvegarder la base hors de worker1 et tester la restauration (module M2). C'est la seule limite qui fait perdre des ventes définitivement.
2. Isoler le runner : une machine jetable par tâche, sans accès direct au socket du manager.
3. Passer à 3 managers et publier le port 80 sur chaque nœud, derrière une adresse commune.
4. Signer les images et déployer par digest (module M3).
