# Fast Chess

Plateforme d'échecs en ligne en temps réel. Le serveur arbitre chaque coup, gère les pendules,
le matchmaking, le classement ELO, les comptes, les amis et les invitations.

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Stack technique](#stack-technique)
- [Prérequis](#prérequis)
- [Installation](#installation)
- [Configuration](#configuration)
- [Lancement](#lancement)
- [Modes de jeu](#modes-de-jeu)
- [Comptes et identité](#comptes-et-identité)
- [Déroulement d'une partie](#déroulement-dune-partie)
- [Classement ELO](#classement-elo)
- [Bots](#bots)
- [Amis et invitations](#amis-et-invitations)
- [Journalisation](#journalisation)
- [Tests et audit](#tests-et-audit)
- [Organisation du projet](#organisation-du-projet)
- [API et événements temps réel](#api-et-événements-temps-réel)
- [Données, limites et décisions](#données-limites-et-décisions)

## Fonctionnalités

- Page d'accueil avec trois modes : Entraînement, Classé et Personnalisée.
- Comptes : inscription, connexion, déconnexion, profil, historique des parties.
- Mode Entraînement : cinq bots aux styles et niveaux variés, parties sauvegardées et reprises,
  file d'attente entre humains sans pendule et sans ELO.
- Mode Classé : matchmaking par ELO proche avec tolérance progressive, pendule autoritaire,
  mise à jour du classement et historique des variations.
- Mode Personnalisée : salles avec code et lien d'invitation, réglages de cadence et de couleur,
  chargement d'une partie sauvegardée, aucun ELO, curseur adverse en temps réel.
- Amis : recherche, demandes, acceptation, refus, suppression, statut en ligne et invitations
  temps réel vers une partie personnalisée ou d'entraînement.
- Reconnexion, délai de forfait, abandon confirmé, animation d'introduction et animations
  fluides de l'échiquier.
- Aucun emoji dans l'interface, le code, les journaux ou la documentation. Les seules images
  de jeu sont les douze pièces fournies dans `assets/`.

## Stack technique

- Node.js (ESM) et Express 5.
- Socket.IO 4 pour le temps réel.
- chess.js pour les règles, la validation des coups et la sérialisation PGN/FEN.
- SQLite via better-sqlite3 pour les comptes, l'historique et les sauvegardes.
- bcryptjs pour les mots de passe et jsonwebtoken pour les sessions JWT en cookies.
- Moteur de bots minimax avec élagage alpha-bêta exécuté dans des workers Node.
- Frontend HTML, CSS et JavaScript sans framework et sans CDN.
- Helmet pour les en-têtes de sécurité, cookies HttpOnly SameSite Lax, limitation de débit.

## Prérequis

- Node.js 22 ou supérieur.
- npm 10 ou supérieur.

## Installation

```text
npm install
```

## Configuration

Copier le fichier d'exemple puis générer un secret local :

```text
copy .env.example .env
node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
```

Coller la valeur produite dans `JWT_SECRET`. Le fichier `.env` n'est jamais versionné.

Variables principales :

- `NODE_ENV`, `HOST`, `PORT` : environnement et écoute HTTP.
- `JWT_SECRET` : obligatoire, 32 caractères minimum.
- `DB_PATH` : emplacement de la base SQLite.
- `SESSION_DAYS`, `BCRYPT_ROUNDS` : durée de session et coût du hachage.
- `ELO_INITIAL`, `ELO_K` : classement de départ et facteur K.
- `RANKED_MINUTES`, `RANKED_INCREMENT_SECONDS` : cadence classée.
- `DISCONNECT_GRACE_SECONDS` : délai de reconnexion avant forfait.
- `QUEUE_BASE_RANGE`, `QUEUE_RANGE_STEP`, `QUEUE_RANGE_INTERVAL_SECONDS`,
  `QUEUE_MAX_RANGE` : élargissement de la tolérance de matchmaking.
- `BOT_WORKERS`, `BOT_MOVE_DELAY_MS`, `BOT_MAX_THINK_MS` : réglages des bots.
- `DISPLAY_NAME_COOLDOWN_DAYS` : délai entre deux changements de nom affiché (30 par défaut).

## Lancement

```text
npm start
```

En développement, avec redémarrage automatique :

```text
npm run dev
```

Le serveur expose l'application sur `http://127.0.0.1:3000` et un point de contrôle
`GET /health`. Le banc de test de l'échiquier est disponible sur `/dev/board` uniquement
en développement.

## Modes de jeu

### Entraînement

Accessible uniquement aux comptes connectés. La page `/training` propose deux parcours :
jouer contre un bot (`/training/bots`) ou chercher un adversaire humain
(`/training/human`). Les parties de bot sont sans pendule, sans ELO, et sauvegardées
automatiquement à chaque coup. La page `/training/bots` liste les parties en pause et permet
de les reprendre, les renommer ou les supprimer. Une déconnexion met la partie de bot en
pause; une reconnexion reprend la position exacte. La page `/training/human` contient la
salle d'attente humaine, sans pendule et sans ELO.

### Classé

Réservé aux comptes connectés. La file d'attente apparie des joueurs d'ELO proche. La
tolérance commence à 100 points et s'élargit de 50 points toutes les 5 secondes jusqu'à
600 points. La cadence par défaut est de 10 minutes par joueur. La pendule démarre lorsque
les deux joueurs sont connectés et s'arrête à la fin de la partie. Une partie qui ne démarre
pas dans les 30 secondes est annulée sans ELO.

### Personnalisée

Accessible sans compte. Le créateur obtient un code de six caractères et un lien
d'invitation. Il choisit la couleur, la cadence et peut charger une partie de bot non
terminée; sa couleur suit alors celle de la partie chargée. Les réglages sont modifiables
tant que l'adversaire n'a pas rejoint. Un invité est affiché `Anonymous Player`. Aucun ELO
n'est modifié.

## Comptes et identité

- Identifiant (`handle`) : unique, en minuscules, 3 à 20 caractères (`a-z`, `0-9`,
  tiret, underscore), affiché avec `@`. Il est définitif.
- Nom affiché : libre, 2 à 30 caractères, visible en jeu, dans les amis et le classement.
  À l'inscription, l'identifiant est dérivé du nom affiché s'il n'est pas saisi
  explicitement. Il est modifiable dans `/settings` au maximum une fois tous les 30 jours
  (`DISPLAY_NAME_COOLDOWN_DAYS`).
- Connexion par identifiant, avec ou sans `@`, insensible à la casse.
- Mot de passe : 8 caractères minimum, 72 octets maximum, haché avec bcrypt. Le changement
  dans `/settings` vérifie le mot de passe actuel, hache le nouveau et invalide les autres
  sessions HTTP et socket.
- Suppression du compte : dans `/settings`, double confirmation par mot de passe et saisie de
  `SUPPRIMER`. Les parties contre les bots sont effacées, les parties multijoueur sont
  anonymisées sous le nom « Compte supprimé », les amitiés et invitations en cours sont
  retirées. Le compte est ensuite définitivement supprimé.
- Classement initial : 1200 points ELO.
- Session : JWT signé, cookie HttpOnly SameSite Lax de 30 jours, avec une version de
  session invalidable.
- Déconnexion : le cookie est supprimé. Le jeton JWT étant sans état, il reste valide
  jusqu'à son expiration si son porteur en conserve une copie; il n'est jamais exposé au
  JavaScript de la page.
- Migration : les comptes existants conservent leur ancien pseudo comme nom affiché et
  reçoivent un identifiant en minuscules. Les noms enregistrés dans les parties passées
  restent les instantanés de l'époque.
- Les parties personnalisées créent une identité invitée séparée, sans mot de passe.
  Tout invité est affiché `Anonymous Player`.

## Déroulement d'une partie

- Animation d'introduction `{joueur} vs {joueur}` au premier affichage de la partie, non
  rejouée après une reconnexion.
- Adversaire affiché en haut à gauche avec pseudo, ELO et état de connexion.
- Animations fluides de déplacement, capture, roque, promotion, échec et fin de partie.
- Curseur fantôme de l'adversaire : coordonnées normalisées, envoi limité à environ 30 Hz,
  interpolation côté client avec `requestAnimationFrame`, demi-transparent avec nom.
- Pendules serveur synchronisées chaque seconde, avec alerte visuelle sous 20 secondes.
- Abandon avec confirmation. Une déconnexion laisse 30 secondes de reconnexion; au-delà,
  forfait automatique. Si les deux joueurs sont déconnectés, la partie est annulée.

## Affichage et adaptation mobile

- L'échiquier est dimensionné en unités relatives (`svh`, `svmin`, `rem`, pourcentages) et
  occupe le plus grand carré disponible sans taille fixe en pixels.
- Les pièces sont rendues dans un conteneur de case avec une image mise à l'échelle 1.08 :
  le contenu visible occupe environ 86 à 90% de la case selon la pièce.
- Les douze images sont préchargées et les pièces sont mises à jour de manière incrémentale :
  aucun re-rendu complet de l'échiquier à chaque coup, les nœuds DOM sont réutilisés.
- L'échiquier utilise `touch-action: none` pour autoriser le glisser tactile et supprimer le
  zoom involontaire au double tap; le reste de l'interface utilise `touch-action: manipulation`.
- Toutes les pages sont utilisables à partir de 360 px de large. Un menu compact remplace la
  navigation classique sous 900 px, avec des cibles tactiles d'au moins 44 px.
- Les zones sûres (`safe-area-inset`) sont prises en charge sur les appareils à encoche.
- En partie, chaque pseudo est suivi d'une icône SVG indiquant ordinateur ou mobile. La
  plateforme est détectée côté client puis arbitrée côté serveur avec l'en-tête User-Agent,
  prioritaire en mode classé. Une reconnexion depuis un autre appareil actualise l'icône.

## Classement ELO

- Classement initial : 1200.
- Formule standard avec facteur K configurable (32 par défaut) et variation arrondie.
- ELO appliqué uniquement en mode Classé, jamais en bot, entraînement ou personnalisée.
- Mise à jour transactionnelle des deux comptes et enregistrement des ELO avant et des
  variations dans l'historique.
- Fin de partie par échec et mat, pat, nulle, abandon, temps écoulé ou déconnexion prolongée.

### Classement mondial

- `/leaderboard` affiche les 100 meilleurs joueurs par ELO avec leur rang, `@handle`, ELO,
  victoires, nulles, défaites et taux de victoire.
- La recherche filtre par nom affiché ou handle. Une carte rappelle la position du joueur
  connecté, même hors du top 100, avec un lien vers son profil.
- `/players/:handle` est un profil public : rang mondial, statistiques des parties classées et
  dix dernières parties classées avec adversaire, couleur, score et variation ELO.
- Les statistiques ne prennent en compte que les parties classées terminées et appliquées à
  l'ELO. Les API associées sont `GET /api/leaderboard?q=` et `GET /api/players/:handle`.

## Bots

- `Apprenti` : style aléatoire, découverte de l'échiquier.
- `Pion Vif` : style agressif et direct.
- `Garde Noire` : style défensif, forteresse et sécurité du roi.
- `Stratège` : style positionnel, centre, développement et structure de pions.
- `Tempête` : style agressif renforcé, recherche plus profonde.
- Le moteur évalue le matériel, le centre, le développement, la structure de pions et la
  sécurité du roi. Les niveaux élèvent la profondeur et réduisent l'aléa. Les calculs
  tournent dans des workers pour ne jamais bloquer le serveur.

## Amis et invitations

- Recherche par préfixe de pseudo, demande, acceptation, refus, suppression. Une demande
  croisée est acceptée automatiquement.
- Présence en ligne ou hors ligne diffusée en temps réel à chaque connexion ou déconnexion
  complète d'un compte.
- Notifications temps réel des demandes, acceptations, refus et suppressions.
- Invitation vers une partie personnalisée (salle privée 10+0, couleur aléatoire) ou une
  partie d'entraînement (sans pendule). Les invitations sont réservées aux amis en ligne,
  expirent après 60 secondes et sont conservées en mémoire.
- La boîte de dialogue d'invitation est globale et peut apparaître sur n'importe quelle page.

## Journalisation

Un module unique `server/utils/logger.js` gère quatre niveaux colorés au format
`[NIVEAU] horodatage message` :

- `[INFO]` en cyan pour les événements normaux.
- `[ALERT]` en jaune pour les situations anormales non bloquantes.
- `[ERROR]` en rouge pour les erreurs récupérables.
- `[FATAL-ERROR]` en rouge vif pour les erreurs critiques qui arrêtent le serveur.

Aucune écriture console directe n'est utilisée dans le projet.

## Tests et audit

```text
npm test
npm run audit
```

L'audit vérifie l'absence d'emoji, l'absence d'écriture console directe et la présence des
douze fichiers de pièces. Les tests couvrent le logger, la configuration, la base de données,
les règles d'échecs, la géométrie du plateau, l'authentification, les bots, le service de
partie, le temps réel, le matchmaking, les pendules, l'ELO, les amis, la présence et les
invitations.

## Organisation du projet

```text
assets/                 pièces PNG fournies
client/public/          pages, styles et scripts du client
client/dev/             banc de test local
server/                 serveur Express, Socket.IO, jeu, bots, routes
server/db/              base SQLite et migrations
server/game/            moteur, service de partie, pendules, ELO, matchmaking, invitations
server/bots/            définitions, moteur, workers et pool
server/realtime/        authentification socket, présence et événements
server/routes/          API HTTP
tests/                  tests unitaires et d'intégration
scripts/                audit et scripts de vérification
data/                   base SQLite locale
```

## API et événements temps réel

L'API HTTP couvre l'authentification, le profil, les bots, les parties, les sauvegardes,
les salles personnalisées, les amis et les invitations. Les échanges de partie passent par
Socket.IO :

- `game:join`, `game:move`, `game:resign`, `game:cursor` du client vers le serveur.
- `game:state`, `game:joined`, `game:clock`, `game:cursor`, `game:error` du serveur.
- `queue:join`, `queue:leave` et `queue:matched`, `queue:status`, `queue:error` pour les files.
- `friend:request`, `friend:accepted`, `friend:refused`, `friend:removed`, `friend:presence`
  pour les amis.
- `invite:received`, `invite:resolved`, `invite:expired` pour les invitations.

Toute validation de coup, de tour, de pendule, de siège et de résultat se fait côté serveur.

## Données, limites et décisions

- SQLite en WAL avec migrations séquentielles et clés étrangères.
- Les parties actives vivent en mémoire; un redémarrage archive les parties humaines comme
  interrompues et met les parties de bot en pause, reprises depuis la base.
- Les salles personnalisées en attente et les invitations vivent en mémoire; elles expirent
  ou disparaissent au redémarrage.
- Les parties de bot non terminées servent de sauvegardes. Une seule partie humaine active
  est autorisée par compte.
- La déconnexion supprime le cookie de session. Le jeton JWT étant sans état, il reste valide
  jusqu'à son expiration si son porteur en conserve une copie; il n'est jamais exposé au
  JavaScript de la page.
- Interface en français, thème clair ivoire et sauge, aucune police distante, aucun CDN.
- Les animations respectent `prefers-reduced-motion`; les éléments masqués utilisent
  l'attribut `hidden`.
