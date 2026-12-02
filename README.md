# LastPair

Boutique de **drops** de sneakers en édition limitée : un drop met en vente un nombre fixe de paires à une heure précise. Tout le monde clique en même temps, et **jamais plus de paires payées qu'il n'y en a en stock**.

L'application fonctionne. Il lui manque tout ce qui permet de la livrer et de l'exploiter : images, intégration continue, environnements, déploiement, supervision. Elle contient aussi quelques défauts de sécurité à trouver.

## Architecture

```mermaid
flowchart LR
  B["Navigateur"] --> F["front<br/>React, nginx"]
  F -->|/api| A["api<br/>Node, Express"]
  A --> P[("PostgreSQL")]
  A -->|"file, cache, événements"| R[("Redis")]
  R --> W["worker<br/>paiement simulé"]
  W --> P
```

| Élément | Rôle |
|---|---|
| `frontend/` | React (Vite). Drops et stock en direct, compte, caisse, commandes |
| `backend/src/api.js` | API HTTP : comptes, réservation d'une paire, commande mise en file de paiement |
| `backend/src/worker.js` | Encaisse les commandes (paiement simulé), remet en vente les réservations abandonnées |
| `backend/src/migrate.js` | Joue les migrations SQL manquantes, dans l'ordre |
| `backend/src/seed.js` | Données de démonstration, si la base est vide |
| `scripts/rush.mjs` | Simule une foule d'acheteurs, puis vérifie le stock |

PostgreSQL contient la vérité (stock, comptes, sessions, commandes). Redis sert de file d'attente, de cache (2 s), de canal d'événements et de compteur d'essais de connexion : s'il tombe, la boutique reste ouverte et les paiements sont traités plus tard.

## Le parcours d'achat

```mermaid
stateDiagram-v2
  [*] --> reserved : Pointure, puis Acheter (compte requis)
  reserved --> reserved : Adresse, puis livraison
  reserved --> pending : Paiement
  pending --> paid : accepté
  pending --> reserved : refusé, la paire reste réservée
  pending --> cancelled : refus définitif (carte volée)
  reserved --> expired : 5 minutes sans payer
  reserved --> cancelled : paire rendue
```

- « Acheter » **réserve** une paire : elle sort du stock tout de suite, pour 5 minutes.
- Une réservation expirée ou rendue remet la paire en vente.
- La caisse avance par étapes, **enregistrées côté serveur** : on peut recharger la page ou revenir modifier une étape, pas en sauter une.
- Un compte, c'est une adresse e-mail et un mot de passe. Une paire par compte et par drop.
- Le paiement est **simulé**, avec un vrai formulaire de carte (voir ci-dessous).

L'invariant, vérifié par `/api/admin/audit` : `stock = restantes + réservées + en paiement + payées`.

## Le paiement par carte

Le navigateur envoie la carte au prestataire simulé, qui rend un **jeton à usage unique**. La commande est payée avec le jeton. Ni le numéro ni le cryptogramme ne sont enregistrés, seulement les quatre derniers chiffres.

**Aucune vraie carte n'est acceptée** : les numéros commencent par le préfixe fictif `9999`, ce que le navigateur vérifie avant tout envoi. Le bouton « Remplir la carte de test » en donne un valide. Le **cryptogramme choisit la réponse de la banque** :

| CVC | Code | Réponse | Suite |
|---|---|---|---|
| 123 | 00 | Accepté | Commande payée |
| 200 | 05 | Refus de la banque | Nouvel essai possible |
| 201 | 51 | Provision insuffisante | Nouvel essai possible |
| 202 | 54 | Carte expirée | Nouvel essai possible |
| 203 | 61 | Plafond dépassé | Nouvel essai possible |
| 204 | 91 | Banque indisponible | Nouvel essai possible |
| 205 | 68 | Délai dépassé, après 5 s | Nouvel essai possible |
| 206 | 43 | Carte volée | **Commande annulée, paire remise en vente** |
| autre | 82 | Cryptogramme incorrect | Nouvel essai possible |

## Lancer en local

Prérequis : Node.js 24, Docker (pour PostgreSQL et Redis seulement).

```bash
cp .env.example .env
docker compose -f compose.dev.yml up -d
cd backend && npm ci && npm run dev:migrate && npm run dev:seed
npm run dev            # API sur le port 3000
npm run dev:worker     # dans un deuxième terminal
cd ../frontend && npm ci && npm run dev     # dans un troisième, port 5173
```

La ruée : `ADMIN_TOKEN=change-me node scripts/rush.mjs http://localhost:3000 1000 100`

Les acheteurs de la ruée sont des comptes de test, créés par une route d'administration active seulement avec `LOAD_TEST=true`. Environ 10 % rendent leur paire, que d'autres prennent.

## Tests

| Commande | Où | Ce qu'elle vérifie |
|---|---|---|
| `npm run lint` | `backend/`, `frontend/` | ESLint |
| `npm test` | `backend/` | Tests unitaires, sans base ni Redis |
| `npm run test:integration` | `backend/` | Réservations concurrentes, caisse, comptes : demande PostgreSQL et Redis, **sans worker sur la même base** |
| `npm test` | `frontend/` | Composants (lit aussi `backend/src/payment.js` : le dépôt entier est nécessaire) |
| `npm run build` | `frontend/` | Construit `dist/` |

## Configuration

| Variable | Défaut | Rôle |
|---|---|---|
| `APP_ENV` | `local` | Nom affiché (`production`, `preview-12`…) |
| `APP_VERSION`, `GIT_SHA` | `dev`, `unknown` | Version et commit affichés |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | `localhost`, 5432, `lastpair` | PostgreSQL |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | `localhost`, 6379, aucun | Redis |
| `ADMIN_TOKEN` | `admin` | Jeton de `/api/admin` (en-tête `x-admin-token`) |
| `PAYMENT_DELAY_MS`, `PAYMENT_FAILURE_RATE` | 200, 0 | Paiement simulé : durée, part de pannes du prestataire |
| `PAYMENT_CONCURRENCY` | 5 | Paiements menés de front par un worker |
| `RESERVATION_SECONDS` | 300 | Durée d'une réservation |
| `COOKIE_SECURE` | `false` | `true` derrière HTTPS |
| `LOAD_TEST` | `false` | Autorise les acheteurs de test de la ruée |
| `SHUTDOWN_DELAY_MS` | 2000 | Délai de vidange de l'API à l'arrêt |

Chaque variable peut être lue dans un fichier en ajoutant `_FILE` à son nom (`DB_PASSWORD_FILE=/run/secrets/…`).

## API

| Route | Rôle |
|---|---|
| `GET /api/drops` | Les drops |
| `POST /api/account/register`, `login`, `logout` | Compte : session dans un cookie `HttpOnly` |
| `GET /api/account`, `PUT /api/account/address`, `password` | Profil |
| `POST /api/drops/:id/orders` | Réserver une pointure (`{"size": 42}`) : 201, 200 (déjà réservée), 401, 404 ou 409 |
| `PUT /api/orders/:id/address` | Étape 1 : adresse (`save` l'enregistre dans le compte) |
| `PUT /api/orders/:id/delivery` | Étape 2 : `standard` ou `express` |
| `POST /api/provider/tokens` | Prestataire simulé : carte contre jeton, 422 champ par champ, 429 après 30 essais |
| `POST /api/orders/:id/pay` | Étape 3 : payer avec un jeton. 202, 409 si une étape manque, 422 si le jeton est invalide ou déjà utilisé |
| `POST /api/orders/:id/cancel` | Rendre la paire |
| `GET /api/orders`, `GET /api/orders/:id` | Commandes |
| `GET /api/events` | Événements en direct (SSE) |
| `GET /api/version` | Environnement, version, commit, réplique |
| `POST /api/admin/drops`, `GET /api/admin/audit`, `POST /api/admin/test-buyers` | Créer un drop, vérifier les stocks, créer des acheteurs de test |
| `GET /health/live`, `GET /health/ready` | Santé du processus, capacité à servir |
| `GET /metrics` | Métriques Prometheus |
