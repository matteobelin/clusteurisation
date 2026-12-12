# Défauts de sécurité de l'application

Les scans (Trivy, `npm audit`, voir [README](README.md)) ne trouvent que les failles **publiées** dans des paquets. Supprimer lodash a corrigé une CVE de dépendance, mais **pas un défaut de notre code**. Les défauts ci-dessous viennent d'une relecture de `backend/src/` et de la configuration du déploiement.

## Corrigés

| # | Défaut | Risque | Correction | Fichier | Test |
|---|---|---|---|---|---|
| 1 | **Accès aux commandes d'un autre compte** : `GET /api/orders/:id` cherchait la commande par son identifiant seul, sans vérifier à qui elle était | Toute personne connectée qui obtient l'identifiant d'une commande lit le nom, l'adresse de livraison et les 4 derniers chiffres de carte de quelqu'un d'autre (IDOR, OWASP A01) | La requête filtre aussi par `user_id`. La commande d'un autre compte donne `404`, comme une commande inexistante (on ne confirme pas qu'elle existe) | `backend/src/store.js`, `backend/src/app.js` | `a buyer cannot read the order of another buyer` |
| 2 | **Erreurs internes renvoyées au client** : le gestionnaire d'erreurs répondait `{ error: err.message, stack: err.stack }` | Pile d'appels, chemins de fichiers, messages SQL et noms de bibliothèques exposés : une carte de l'application pour un attaquant (OWASP A05) | Réponse générique (`internal_error` ou `bad_request`). Le détail reste seulement dans les journaux | `backend/src/app.js` | `errors do not leak internals to the client` |
| 3 | **Jeton d'administration par défaut `admin`**, comparé avec `===` | Un environnement déployé sans `ADMIN_TOKEN` ouvrait l'administration (audit, création de drops, et en prod 5 000 comptes de test à la fois) à quiconque essaie « admin ». La comparaison `===` s'arrête au premier caractère différent : le jeton peut se deviner au temps de réponse | Plus de valeur par défaut : sans `ADMIN_TOKEN`, les routes `/api/admin` refusent tout. Comparaison en temps constant (`timingSafeEqual`). En déploiement, le jeton est un secret Docker propre à chaque environnement | `backend/src/config.js`, `backend/src/app.js`, `stack/stack.yml` | `the old default admin token is refused` |
| 4 | **CORS ouvert à toutes les origines** (`app.use(cors())`, soit `Access-Control-Allow-Origin: *`) | N'importe quel site peut lire les réponses de l'API depuis le navigateur d'un visiteur (par exemple pour sonder une API interne). Le front n'en a pas besoin : il appelle l'API sur **la même origine** (nginx en prod, proxy de Vite en développement) | Middleware et dépendance `cors` supprimés | `backend/src/app.js`, `backend/package.json` | même test (en-tête absent) |
| 5 | En-tête `X-Powered-By: Express` | Annonce la technologie, ce qui aide à cibler des failles connues (mineur) | `app.disable('x-powered-by')` | `backend/src/app.js` | même test |
| 6 | **Mots de passe en variables d'environnement** dans la stack | Lisibles par quiconque fait `docker service inspect` ou `docker inspect`, et visibles dans `/proc/*/environ` | Secrets Docker par environnement, lus via `*_FILE`. Redis lit son mot de passe dans un fichier, pas sur sa ligne de commande | `stack/stack.yml`, `scripts/deploy-env.sh` | `docker service inspect lastpair-prod_api` ne montre plus aucun mot de passe |

## Acceptés par écrit

| # | Défaut | Pourquoi nous l'acceptons | Ce qui limite le risque |
|---|---|---|---|
| 7 | `LOAD_TEST=true` en **production** : la route `POST /api/admin/test-buyers` crée jusqu'à 5 000 comptes et sessions | Elle est nécessaire pour la démonstration demandée (ruée `scripts/rush.mjs` pendant une mise à jour, sur la prod) | Protégée par le jeton d'administration (secret Docker, comparaison en temps constant). Désactivée dans les previews. À couper (`LOAD_TEST=false`) dans une vraie production |
| 8 | **Énumération des comptes** : l'inscription répond `409 email_taken` si l'adresse existe, et elle n'a pas de limite d'essais | Indiquer « adresse déjà utilisée » est un choix d'ergonomie de la boutique | La connexion est limitée à 10 essais par adresse et par 5 minutes, avec un temps de réponse identique que le compte existe ou non |
| 9 | Cookie de session sans `Secure` (`COOKIE_SECURE=false`) | Le lab est en HTTP (`*.localhost`, HTTPS non exigé par le sujet) | Le cookie est `HttpOnly` et `SameSite=Lax`. Passer `COOKIE_SECURE=true` dès que Traefik fait du TLS |
| 10 | Verrouillage possible d'un compte : 10 mauvais mots de passe bloquent cette adresse pendant 5 minutes | C'est le revers de la limite d'essais, qui protège contre la recherche de mot de passe | Le blocage est court (5 min) et sans effet sur les sessions déjà ouvertes |

## Vérifié, pas un défaut

- `/metrics` et `/health/*` ne demandent pas d'authentification, mais nginx ne transmet que `/api/` : ils ne sont pas joignables depuis l'extérieur, seulement depuis le réseau interne de la stack.
- Les requêtes SQL sont toutes paramétrées (`$1`, `$2`…). Les seules interpolations sont des constantes du code.
- Les mots de passe sont hachés avec scrypt et un sel. Les sessions sont stockées par empreinte SHA-256 : une fuite de la base ne donne pas les jetons.
