# hevy-mcp

Serveur MCP pour l'API Hevy (séances, routines, exercices, mensurations), exposé en HTTP derrière une authentification OAuth 2.1 protégée par mot de passe.

## Sécurité

- Les clients MCP (Claude, ChatGPT…) s'enregistrent eux-mêmes (`/oauth/register`), puis l'utilisateur valide l'accès sur `/oauth/authorize` avec le mot de passe `HEVY_MCP_ADMIN_PASSWORD`.
- `redirect_uri` : https, http seulement en local, ou schéma d'application ; elle doit être déclarée à l'enregistrement.
- PKCE `S256` obligatoire, codes à usage unique valables 5 minutes et liés au client.
- Jetons d'accès valables 1 heure, jetons de rafraîchissement 30 jours, renouvelés à chaque usage. Seuls leurs hachés SHA-256 sont stockés.
- Après 5 mots de passe faux depuis une même adresse IP, cette adresse est bloquée 15 minutes.
- Une session MCP n'est utilisable que par le client qui l'a ouverte.
- Pas de CORS : les clients MCP appellent le serveur depuis leurs propres serveurs.

## Variables

| Variable | Défaut | Rôle |
|---|---|---|
| `HEVY_API_KEY` | requis | Clé API Hevy (réglages Hevy > Developer) |
| `HEVY_MCP_ADMIN_PASSWORD` | requis, 12 caractères min. | Mot de passe de la page d'autorisation |
| `BASE_URL` | `http://localhost:$PORT` | Adresse publique exacte du serveur |
| `PORT` | `3000` | Port d'écoute |
| `HEVY_MCP_STORE` | `data/oauth.json` (`/data/oauth.json` dans l'image) | Clients enregistrés et hachés des jetons |
| `TRUST_PROXY_HOPS` | `0` | Nombre de reverse proxies devant le serveur (1 derrière Caddy) |
| `HEVY_MCP_ACCESS_TOKEN_TTL` / `HEVY_MCP_REFRESH_TOKEN_TTL` | `3600` / `2592000` | Durées de vie des jetons, en secondes |

## Développement

```bash
npm ci
cp .env.example .env   # puis remplir
npm run dev
npm test
```

## Déploiement

Chaque push sur `main` lance la vérification de types et les tests, puis publie l'image `ghcr.io/ttlesang/hevy-mcp` avec les étiquettes `latest` et `sha-<commit>` (workflow `.github/workflows/docker.yml`). Le dépôt étant privé, l'image l'est aussi : le serveur doit être connecté à ghcr.io avec un jeton `read:packages`.

Sur le serveur, seuls `docker-compose.yml` et `.env` sont nécessaires :

```bash
docker login ghcr.io -u ttlesang
docker compose pull && docker compose up -d
```

Revenir à une version précise :

```bash
HEVY_MCP_IMAGE=ghcr.io/ttlesang/hevy-mcp:sha-<commit> docker compose up -d
```

L'image tourne avec l'utilisateur `node` (uid 1000). Un volume `/data` créé par une ancienne image lancée en root doit lui être rendu une fois :

```bash
docker run --rm -v <volume>:/data alpine chown -R 1000:1000 /data
```

Après un changement de `HEVY_MCP_ADMIN_PASSWORD`, supprimer `/data/oauth.json` et redémarrer déconnecte tous les clients.
