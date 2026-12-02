# Projet — LastPair : une production et des previews sur un même cluster

## Le contexte

**LastPair** vend des sneakers en édition limitée. Un drop ouvre à une heure précise, tout le monde clique en même temps, et la règle d'or ne souffre aucune exception : **jamais plus de paires payées que de stock**, même pendant un rush, une mise à jour ou une panne.

L'application existe (React, Node, PostgreSQL, Redis, un worker de paiement). Il lui manque tout ce qui permet de la livrer et de l'exploiter. On vous confie un **cluster Docker Swarm de 3 nœuds** qui héberge :

- **la production**, stable, déployée depuis `main` ;
- **une preview par Pull Request**, à **sa propre URL**, créée à l'ouverture et supprimée à la fermeture.

Le défi : **tout partage le même cluster, mais rien de ce qui arrive à une preview ne doit atteindre la production.**

```mermaid
flowchart LR
  PR["PR n° 12 · PR n° 15"] --> CI["GitHub Actions"]
  MAIN["main"] --> CI
  CI --> REG["Registre d'images"]
  CI --> SW
  subgraph SW["Cluster Swarm · 3 nœuds"]
    RP["Reverse proxy"] --> P["Production<br/>app, base, Redis"]
    RP --> A["Preview pr-12<br/>app, base, Redis"]
    RP --> B["Preview pr-15<br/>app, base, Redis"]
  end
  U["Navigateur"] --> RP
```

## Comment le projet est organisé

- **Groupes de 2**
- **Le socle**, commun à tous : la chaîne complète, de la PR à la production.
- **Un module**, choisi librement par le groupe : le sujet qu'il approfondit. Plusieurs groupes peuvent choisir le même module.

---

## Le socle

### S1. Le cluster et les environnements

- 3 nœuds. Le nombre de managers et la place de la production et des previews sont décidés **et justifiés**.
- Un fichier de stack commun autant que possible, paramétré par environnement.
- Un reverse proxy unique : `app.<domaine>` pour la production, `pr-<numéro>.<domaine>` pour chaque preview.
- **Une base et un Redis par environnement** : ni volume, ni réseau, ni mot de passe partagés.
- Des limites de ressources, pour qu'une preview n'affame pas la production.

### S2. Les images et les tests

- Un Dockerfile multi-étapes et non root pour le backend et pour le front, avec un `.dockerignore`.
- Les tests fournis tournent en CI, ceux d'intégration avec **PostgreSQL et Redis**. Au moins **trois tests ajoutés**, dont un qui protège un comportement important.

### S3. La CI/CD

| Événement | Résultat attendu |
|---|---|
| Ouverture d'une PR | Lint, tests, build, scan ; preview déployée avec des données de départ ; **URL en commentaire de la PR** |
| Nouveau commit | La même preview est mise à jour, à la même URL |
| Fermeture ou fusion | La preview disparaît : services, réseaux, secrets, configs **et volumes, sur tous les nœuds** |
| Fusion dans `main` | Version numérotée, production mise à jour sans interruption |

- Les contrôles en échec **bloquent** la fusion : `main` est protégée (PR, relecture, contrôles verts).
- Les images sont déployées par version ou par digest, jamais par `latest`.
- Les migrations sont jouées une seule fois, avant les nouvelles répliques.
- Relancer un déploiement ou une suppression ne casse rien.
- **Cluster non joignable depuis la CI ?** Un runner auto-hébergé, ou à défaut deux scripts versionnés (« créer », « supprimer ») lancés à la main : accepté, avec un point de moins en CI/CD.

### S4. La résilience de la production

- Au moins 2 répliques de l'API et du front, des healthchecks, un arrêt propre.
- Une mise à jour **sans requête en erreur**, mesurée pendant un rush (`scripts/rush.mjs`), et un rollback automatique sur une version défectueuse.
- Un nœud arrêté : ce qui continue, ce qui s'arrête, et la procédure pour repartir.

### S5. La sécurité

- Aucun secret dans Git, les journaux ou les images. Des secrets Docker différents par environnement.
- Une preview **ne peut pas joindre** la base de production : preuve à l'appui.
- L'application contient des **défauts de sécurité** : au moins quatre trouvés, corrigés ou acceptés par écrit.
- Scan des images et des dépendances, avant et après.
- Workflows aux permissions minimales, actions épinglées par SHA.
- **Une PR exécute du code non relu sur votre cluster** : expliquez ce qu'il pourrait atteindre et ce qui l'en empêche.

### S6. L'infrastructure versionnée

- Stacks, proxy, scripts et procédure de création du cluster sont dans Git et passent par des PR.
- La plateforme peut être reconstruite de zéro à partir du dépôt et de son README.

---

## Les modules

Chaque groupe choisit librement son module. Chaque module a une **question**, des **attendus** et une **preuve** à montrer en soutenance. Les outils sont au choix du groupe.

### M1. La tour de contrôle (observabilité)

**Question :** le drop de 18 h se passe mal. En combien de temps le savez-vous, et savez-vous pourquoi ?

- Métriques de l'application, des conteneurs et des nœuds ; journaux centralisés, filtrables par environnement.
- Un tableau de bord « drop en direct » : commandes par résultat, file d'attente, latence, stock.
- Deux alertes utiles, avec leur seuil justifié, envoyées quelque part.

**Preuve :** une panne est provoquée sans que le groupe sache laquelle. Il la diagnostique avec ses seuls tableaux de bord et journaux.

### M2. Le coffre (sauvegarde et reprise)

**Question :** la base de production vient d'être perdue. Combien de ventes avez-vous perdues, et quand rouvrez-vous ?

- Sauvegardes automatiques de la base, hors du nœud qui l'héberge et chiffrées, avec une rétention.
- Une restauration **testée automatiquement**, pas seulement écrite.
- RPO et RTO fixés, puis mesurés. Le traitement des commandes payées après la dernière sauvegarde est décidé.

**Preuve :** le volume de la base est supprimé en direct, et la boutique rouvre avec un stock cohérent.

### M3. La chaîne de confiance (supply chain)

**Question :** comment prouver que l'image en production vient bien de votre code, et de rien d'autre ?

- SBOM produit et publié, images signées et provenance attestée dans la CI.
- **Vérification de la signature avant tout déploiement** : une image non signée est refusée.
- Mises à jour de dépendances automatisées, détection de secrets, politique écrite pour les vulnérabilités.

**Preuve :** une image modifiée à la main, poussée avec le bon nom, est refusée au déploiement.

### M4. Le cluster en une commande (infrastructure as code)

**Question :** tout a brûlé. Combien de commandes et de minutes pour retrouver la plateforme ?

- Création des 3 machines, installation de Docker et formation du Swarm décrites en code, rejouables sans effet de bord.
- Lint et analyse de sécurité de l'infrastructure en CI ; un aperçu des changements dans la PR.
- Remplacement d'un nœud sans interruption de la production.

**Preuve :** un nœud est détruit puis recréé par le code, et rejoint le cluster pendant que la boutique vend.

### M5. Le rush (performance et mise à l'échelle)

**Question :** combien d'acheteurs par seconde tenez-vous, et qu'est-ce qui casse en premier ?

- Des scénarios de charge réalistes et des objectifs chiffrés (latence, erreurs).
- Le goulot d'étranglement identifié **par des mesures**, puis une amélioration mesurée.
- Une mise à l'échelle déclenchée automatiquement par un signal choisi, avec ses limites.

**Preuve :** avant / après sur le même scénario, l'échelle qui change en direct, et un audit sans survente.

### M6. La livraison sans risque (déploiement progressif)

**Question :** comment livrer une version à 18 h 01, en plein drop, en n'exposant que 10 % des acheteurs ?

- Canary ou blue-green derrière le reverse proxy, avec promotion et retour arrière.
- La décision de promouvoir ou de revenir est prise **par des mesures**, pas à l'œil.
- Une **migration de schéma en plusieurs temps**, compatible avec les deux versions qui tournent ensemble.

**Preuve :** une version défectueuse est exposée à une partie du trafic, puis retirée automatiquement.

### M7. La forteresse (durcissement et détection)

**Question :** un attaquant exécute des commandes dans un conteneur de preview. Jusqu'où va-t-il ?

- Moindre privilège sur les services, réseaux cloisonnés, sortie vers Internet limitée, accès à Docker protégé.
- Détection à l'exécution d'un comportement anormal, et test de sécurité dynamique de chaque preview.
- Un modèle de menaces court, et les risques acceptés.

**Preuve :** une attaque jouée depuis une preview **du groupe**, bloquée ou détectée, et la production intacte. Aucun test hors de sa propre plateforme.

---

## Contraintes

- Un dépôt Git par groupe, créé à partir du modèle LastPair et **privé** si un runner auto-hébergé est utilisé.
- 3 nœuds distincts : machines virtuelles, serveurs ou lab Docker-in-Docker.
- **Cluster non joignable d'Internet :** noms en `.localhost`, nip.io ou sslip.io acceptés, HTTPS non exigé.
- Le code de l'application peut évoluer, mais sa règle d'or et ses tests restent vrais.
- L'usage de l'IA est permis. Ce qui est noté, c'est ce que chacun **sait expliquer, modifier et réparer**.

## Par où commencer

1. Lancer LastPair en local, lire son README, déclencher un rush.
2. Écrire les images, puis déployer la production à la main.
3. Déployer **à la main** une seconde copie à côté. Tout ce qui entre en conflit est ce qu'il faut paramétrer.
4. En faire deux scripts : créer et supprimer une preview. Les brancher sur la CI.
5. Commencer le module dès que la production tient debout, sans attendre que le socle soit parfait.

## Les livrables

1. **Le dépôt :** code, Dockerfiles, stacks, workflows, scripts. L'historique montre le travail de chacun et **au moins trois PR passées par une preview**.
2. **Le README :** reconstruire la plateforme de zéro.
3. **La documentation (2 à 4 pages) :** schéma, choix justifiés, risques acceptés, limites.
4. **Le runbook :** déployer, revenir en arrière, perdre un nœud, changer un secret, nettoyer une preview orpheline.
5. **La fiche du module (1 page) :** la question, la réponse, les mesures, ce qu'un autre groupe peut réutiliser.

## La soutenance

**15 minutes avec démonstration en direct, puis 5 minutes de questions.**

1. **L'architecture et vos décisions (4 min)** : le schéma, les choix structurants, les options écartées et pourquoi.
2. Le socle (5 min) : une PR et sa preview, puis **un drop en direct** : le rush pendant une mise à jour et un nœud arrêté, et l'audit sans survente.
3. **Le module (4 min)** : la question, la preuve, ce que les mesures montrent.
4. **Les limites (2 min)** : ce qui ne fonctionne pas ou mal, les risques acceptés, ce que vous feriez ensuite.

Lancez la PR dès le début, et gardez une preview déjà déployée en secours.

**Chaque membre est interrogé sur toute la plateforme**, module compris. Une modification ou une panne en direct peut être demandée.

## Grille de notation

Une grande partie du code et de la configuration peut être produite avec l'IA. La note porte donc d'abord sur ce que la soutenance permet de vérifier : **l'architecture, les décisions, l'esprit critique et l'analyse des limites**.

| Bloc | Critère | Points |
|---|---|---|
| **Soutenance** | **Architecture et décisions** : choix justifiés, alternatives écartées, compromis assumés | 4 |
| | **Esprit critique et limites** : ce qui ne marche pas, risques acceptés, ce qui a été vérifié plutôt que cru (y compris ce que l'IA a produit) | 4 |
| | **Maîtrise de chaque membre** : réponses aux questions, modification ou panne en direct | 4 |
| **Réalisation** | Le socle démontré en direct : PR et preview, drop pendant une mise à jour et un nœud arrêté, audit sans survente | 3 |
| | Le module : la preuve en direct et ses mesures | 3 |
| **Documentation** | Choix et limites écrits, README, runbook, fiche du module | 2 |
| **Total** | | **20** |

Une fonctionnalité présente mais que personne ne sait expliquer rapporte peu. Un choix justifié, avec ses limites clairement analysées, rapporte même s'il est imparfait. La note peut être individualisée selon l'historique Git et les réponses aux questions. Tous les modules valent le même nombre de points : c'est la qualité de la preuve et du recul qui compte, pas le nombre d'outils.

**Bonus (+ 1 au plus) :** HTTPS automatique y compris pour les previews, expiration des previews inactives, ou réutilisation documentée du module d'un autre groupe.
