# Sécurité des images et des dépendances

Scans réalisés le 4 décembre 2026 avec **Trivy 0.77.0** (images, dépendances, secrets) et **`npm audit`**.
Les rapports bruts sont dans [`avant/`](avant/) et [`apres/`](apres/).

## Résultats

| Cible | Avant | Après |
|---|---|---|
| Image front | 346 (9 CRITICAL, 96 HIGH) | **10** (4 CRITICAL, 2 HIGH, 4 MEDIUM), toutes dans nginx 1.30.6, voir [risques acceptés](#risques-acceptés) |
| Image backend, système Alpine | 28 (7 HIGH) | **0** |
| Image backend, paquets npm | 28 (21 HIGH) | **0** |
| Dépendances du dépôt (`trivy fs`) | 4 (2 HIGH), lodash | **0** |
| `npm audit` backend | 1 high (lodash) | **0** |
| `npm audit` frontend | 0 | **0** |
| Secrets dans les images et le dépôt | aucun | aucun |

## Corrections

| Problème constaté | Correction | Fichier |
|---|---|---|
| Image de base nginx `1.28-alpine` plus mise à jour depuis février 2026 (branche 1.28 en fin de vie) : 346 CVE | Passage à la branche stable `1.30-alpine` | `frontend/Dockerfile` |
| Images de base publiées avant les derniers correctifs Alpine | `apk upgrade --no-cache` au build, en root, puis retour à l'utilisateur non root | `frontend/Dockerfile`, `backend/Dockerfile` |
| npm embarqué dans l'image backend (`tar`, `glob`, `minimatch` : 24 CVE) alors qu'il ne sert pas à l'exécution | npm et npx supprimés de l'image finale (les services lancent `node src/...`) | `backend/Dockerfile` |
| Outils de développement (eslint…) dans l'image de production | `npm ci --omit=dev` | `backend/Dockerfile` |
| `lodash 4.17.20` : 4 CVE, dont injection de commande (CVE-2021-23337) | Dépendance **supprimée** : elle ne servait qu'à un `_.pick`, remplacé par du code natif. Un test unitaire vérifie qu'un drop n'expose que ses champs publics | `backend/src/domain.js`, `backend/test/unit/domain.test.js` |

Ce qui a le plus réduit le nombre de failles, c'est d'**enlever ce qui n'avait rien à faire dans l'image** (npm, outils de dev, lodash) et de suivre une **branche maintenue** de l'image de base. Le code de l'application n'était en cause que pour lodash.

## Risques acceptés

Les 10 CVE restantes de l'image front sont dans le paquet **nginx 1.30.6**. La version corrigée (1.30.7) n'est pas encore publiée en image `nginx-unprivileged`. Nous avons comparé chaque CVE à notre configuration (`frontend/nginx.conf` : HTTP/1.1 en clair sur le port 8080, sans TLS, sans HTTP/2 ni HTTP/3, sans module mail ni stream ; le TLS éventuel est porté par Traefik).

| CVE | Gravité | Fonction concernée | Exposée chez nous ? |
|---|---|---|---|
| CVE-2026-113425 | CRITICAL | Proxy mail | Non : module non utilisé |
| CVE-2026-121810 | CRITICAL | HTTP/3 | Non : non activé |
| CVE-2026-123007, CVE-2026-123633 | CRITICAL | HTTP/2 | Non : non activé |
| CVE-2026-118899, CVE-2026-120967, CVE-2026-123640, CVE-2026-132779 | HIGH / MEDIUM | TLS, stream | Non : nginx ne fait pas de TLS |
| CVE-2026-125283 | MEDIUM | Captures d'expressions régulières dans `try_files` | Non : `try_files $uri /index.html` n'en utilise pas |
| **CVE-2026-123634** | **HIGH** | **Resolver DNS** | **Oui** : `resolver 127.0.0.11` |

**CVE-2026-123634 est acceptée.** Le resolver de nginx n'interroge que le DNS interne de Docker (`127.0.0.11`), dont les réponses ne sont pas contrôlables depuis l'extérieur. Nous passerons à nginx 1.30.7 dès que l'image sera publiée.

## Rejouer les scans

En PowerShell, depuis la racine du dépôt, après `docker compose -f compose.dev.yml build --pull` (remplacer `apres` par le dossier voulu) :

```powershell
docker volume create trivy-cache

foreach ($img in "backend", "frontend") {
  docker run --rm -v /var/run/docker.sock:/var/run/docker.sock -v trivy-cache:/root/.cache `
    -v "${PWD}/docs/securite/apres:/out" mirror.gcr.io/aquasec/trivy:0.77.0 image `
    --scanners vuln,secret --format table --output /out/image-$img.txt lastpair-${img}:dev
}

docker run --rm -v "${PWD}:/src:ro" -v trivy-cache:/root/.cache `
  -v "${PWD}/docs/securite/apres:/out" mirror.gcr.io/aquasec/trivy:0.77.0 fs `
  --scanners vuln,secret --skip-dirs "**/node_modules" --skip-dirs "**/dist" --skip-dirs docs --skip-dirs .git `
  --format table --output /out/dependances.txt /src

cd backend;  npm audit | Out-File -Encoding utf8 ../docs/securite/apres/npm-audit-backend.txt;  cd ..
cd frontend; npm audit | Out-File -Encoding utf8 ../docs/securite/apres/npm-audit-frontend.txt; cd ..
```

Quand une cible n'a aucune vulnérabilité, Trivy n'écrit pas de ligne `Total:` dans le rapport.

## Limites et suite

- Ces scans sont des **photographies** : une image propre aujourd'hui aura de nouvelles CVE demain. Le scan doit tourner **dans la CI** à chaque PR, en bloquant la fusion sur une CVE CRITICAL corrigeable (`--exit-code 1 --severity CRITICAL --ignore-unfixed`), avec la base de vulnérabilités à jour.
- Trivy ne connaît que les failles **publiées** dans les paquets. Il ne trouve pas les défauts propres à notre code (contrôle d'accès, erreurs renvoyées au client, configuration). Ils sont traités à part : [défauts de l'application](application.md) et [code non relu sur le cluster](code-non-relu.md).
- Les mises à jour d'images de base et de dépendances seront proposées automatiquement par Dependabot ou Renovate, pour ne pas dépendre d'un scan manuel.
