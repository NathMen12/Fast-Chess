# Fast Chess

Plateforme d'echecs en ligne en temps reel. Le serveur arbitre chaque coup, gere les pendules,
le matchmaking et le classement ELO.

## Etat du projet

Le projet est construit par etapes. Cette etape couvre le socle technique : configuration,
journalisation, serveur Express, securite de base et page d'accueil.

## Prerequis

- Node.js 22 ou superieur
- npm 10 ou superieur

## Installation

```text
npm install
```

## Configuration

Copier le fichier d'exemple puis renseigner un secret local :

```text
copy .env.example .env
node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
```

Coller la valeur produite dans `JWT_SECRET`. Le fichier `.env` n'est jamais versionne.

Principales variables :

- `PORT` : port HTTP du serveur
- `JWT_SECRET` : secret de signature des sessions, 32 caracteres minimum
- `DB_PATH` : emplacement de la base SQLite
- `ELO_INITIAL` et `ELO_K` : reglages du classement
- `RANKED_MINUTES` et `RANKED_INCREMENT_SECONDS` : cadence classique par defaut
- `DISCONNECT_GRACE_SECONDS` : delai de reconnexion avant forfait

## Lancement

```text
npm start
```

En developpement, avec redemarrage automatique :

```text
npm run dev
```

Le serveur expose une page d'accueil sur `http://127.0.0.1:3000` et un point de controle
`GET /health`.

## Tests et audit

```text
npm test
npm run audit
```

La commande d'audit verifie qu'aucun emoji, aucune ecriture console directe et aucune
piece manquante ne sont presents dans le projet.

En developpement, un banc de test local est disponible sur `/dev/board`. Il permet de
verifier le rendu de l'echiquier, les deplacements, les captures, l'echec et la promotion
sans passer par une partie serveur. Cette route n'existe pas en production.

## Stack

- Backend : Node.js, Express 5, Socket.IO
- Logique d'echecs : chess.js
- Base de donnees : SQLite via better-sqlite3
- Authentification : JWT en cookie, mots de passe bcrypt
- Frontend : HTML, CSS et JavaScript sans framework

## Organisation

```text
assets/            pieces PNG fournies
client/public/     pages, styles et scripts du client
server/            serveur Express, Socket.IO, jeu, bots, routes
tests/             tests unitaires et d'integration
scripts/           audit et scripts de verification
data/              base SQLite locale
```
