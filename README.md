# Fast Chess

Plateforme d'echecs en ligne en temps reel. Le serveur arbitre chaque coup, gere les pendules,
le matchmaking et le classement ELO.

## Etat du projet

Le projet est construit par etapes. Le socle technique, l'echiquier, les comptes et le mode
Entrainement contre bot sont en place : configuration, journalisation, serveur Express,
securite, page d'accueil, moteur chess.js, plateau anime, inscription, connexion, profil,
base SQLite, bots minimax, sauvegarde automatique et reprise des parties.

## Mode Entrainement

- Cinq bots avec styles et niveaux differents : debutant, agressif, defensif, positionnel.
- Le moteur utilise une recherche minimax avec elagage alpha-beta, evalue le materiel,
  le centre, le developpement, la structure de pions et la securite du roi.
- Les calculs tournent dans des workers Node pour ne jamais bloquer le serveur.
- Les parties de bot sont sans pendule et ne modifient jamais le classement ELO.
- Chaque coup est sauvegarde automatiquement. La page `/training` liste les parties en
  pause et permet de les reprendre, les renommer ou les supprimer.
- Une deconnexion met la partie en pause; une reconnexion reprend la position exacte.
- Les niveaux de reflexion sont configures par `BOT_WORKERS`, `BOT_MOVE_DELAY_MS` et
  `BOT_MAX_THINK_MS`.

## Mode Personnalisee

- Creation sans compte : une identite invite signee est creee automatiquement.
- Chaque salle possede un code de six caracteres et un lien d'invitation.
- Le createur choisit la couleur, la cadence et peut charger une de ses parties
  sauvegardees contre un bot non terminee. La couleur du createur suit alors la partie
  chargee.
- Les reglages sont modifiables tant que l'adversaire n'a pas rejoint; ils sont verrouilles
  ensuite. La partie demarre automatiquement au deuxieme joueur.
- Aucun ELO n'est modifie.
- Les salles en attente vivent en memoire et expirent apres 30 minutes. Un redemarrage du
  serveur les supprime; les parties actives sont archivees comme interrompues.
- Chaque joueur voit le curseur fantome de l'adversaire, normalise par rapport a
  l'echiquier, limite a environ 30 Hz et interpole cote client avec `requestAnimationFrame`.
- Une deconnexion laisse 30 secondes de reconnexion. Au-dela, forfait automatique. Si les
  deux joueurs sont deconnectes, la partie est annulee sans ELO.

## Comptes

- Pseudo : 3 a 20 caracteres, lettres non accentuees, chiffres, tiret ou underscore.
- Mot de passe : 8 caracteres minimum, 72 octets maximum, hache avec bcrypt.
- Classement initial : 1200 points ELO.
- Session : JWT signe, stocke dans un cookie HttpOnly, SameSite Lax, 30 jours.
- Deconnexion : le cookie est supprime. Le jeton JWT etant sans etat, il reste valide
  jusqu'a son expiration si son porteur en conserve une copie; il ne doit jamais etre expose
  au JavaScript de la page.
- Les parties personnalisees creent une identite invite separee, sans mot de passe.
  Tout invité est affiche `Anonymous Player`.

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
