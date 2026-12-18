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
- [Administration](#administration)
- [Groupes](#groupes)
- [Version et changelog](#version-et-changelog)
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
- `ADMIN_HANDLE`, `ADMIN_PASSWORD`, `ADMIN_DISPLAY_NAME` : compte administrateur initial,
  créé ou promu au démarrage. Laisser `ADMIN_HANDLE` et `ADMIN_PASSWORD` vides pour ne pas
  configurer d'admin.
- `TRUST_PROXY` : nombre de proxies de confiance ou `false` si le serveur est exposé
  directement. Par défaut `1` en production et `false` en développement.
- `LICHESS_AUTO_IMPORT`, `LICHESS_PUZZLE_PER_LEVEL` : téléchargement et import automatiques
  du catalogue Lichess en arrière-plan au démarrage (`true` et `1000` par défaut hors test).
  `LICHESS_PUZZLE_URL` et `LICHESS_PUZZLE_FILE` permettent de changer la source ou le cache.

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
n'est modifié. La page propose un sélecteur visuel des pièces, des tuiles de cadence et une
salle d'attente harmonisée.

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

## Administration

- Panneau `/admin` réservé aux comptes `is_admin`, avec lien de navigation visible uniquement
  pour les administrateurs.
- Bootstrap au démarrage via `ADMIN_HANDLE`, `ADMIN_PASSWORD` et `ADMIN_DISPLAY_NAME` :
  création du compte s'il manque, promotion après vérification du mot de passe si le handle
  existe déjà, remise en service s'il a été suspendu. Le mot de passe `.env` n'est jamais
  réappliqué à un compte existant. Si le handle existe sans correspondance de mot de passe,
  aucun admin n'est promu et un `ALERT` est journalisé.
- Actions : liste/recherche/filtres/pagination des utilisateurs, statistiques, suppression,
  réinitialisation de mot de passe, suspension/réactivation et gestion des rôles admin.
- Chaque mutation exige le mot de passe administrateur. Les actions sont journalisées en
  `ALERT`. L'auto-action et la suppression du dernier administrateur actif sont bloquées.
- API : `GET /api/admin/overview`, `GET /api/admin/users`,
  `GET /api/admin/users/:id`, `DELETE /api/admin/users/:id`,
  `POST /api/admin/users/:id/password`, `PATCH /api/admin/users/:id/status`,
  `PATCH /api/admin/users/:id/admin`.

## Groupes

- `/groups` permet de créer un groupe privé ou de le rejoindre avec un code à 8 caractères.
- Pages dédiées : `/groups/create`, `/groups/join`, `/groups/:id`, `/groups/:id/games`,
  `/groups/:id/games/create`, `/groups/:id/games/waiting`, `/groups/:id/leaderboard`,
  `/groups/:id/members`, `/groups/:id/history`, `/groups/:id/settings`, `/groups/:id/access`.
- Paramètres de création : nom requis, icône facultative, description facultative, ELO initial
  requis et facteur K requis. Le créateur devient propriétaire.
- Les admins et le propriétaire voient le code d’invitation et peuvent le régénérer. Les comptes
  sans compte global sont créés par un admin avec un code d’accès à 8 caractères ; ils se
  connectent via `/login` → `J’ai un code de groupe`.
- Les parties de groupe peuvent être classées ou amicales, avec ou sans pendule, contre un
  joueur du groupe ou un bot. Les parties contre bot ne modifient pas l’ELO du groupe et
  n’utilisent pas de pendule.
- Les membres peuvent spectater les parties en cours avec les curseurs des deux joueurs, ou
  rejoindre une partie en attente. Le plateau spectateur est orienté blanc à gauche, noir à
  droite, avec coordonnées externes.
- Le propriétaire peut modifier manuellement l’ELO groupe d’un membre. Les statistiques de
  victoires, nulles et défaites ne comptent que les parties humaines. Les membres voient leur
  présence en ligne. L’historique propose un replay animé avec interpolation des curseurs et
  vitesses 0,5x/1x/2x/4x ; les curseurs sont enregistrés pour les futures parties.
- Les comptes `is_group_only` n’accèdent qu’aux problèmes de leur groupe. Le paramètre de
  groupe `allowPublicPuzzles` permet d’ouvrir les problèmes publics aux membres depuis
  l’onglet Problèmes du groupe.
- Les icônes prédéfinies de groupe sont les six pièces (cavalier, tour, dame, roi, fou, pion)
  ou une image personnalisée. Le créateur d’un problème de groupe et les managers du groupe
  peuvent modifier, supprimer, consulter le suivi et réinitialiser les essais d’un problème.
- API principales : `GET/POST /api/groups`, `POST /api/groups/join`,
  `GET/PATCH/DELETE /api/groups/:id`, `GET /api/groups/:id/members`,
  `GET /api/groups/:id/leaderboard`, `GET/POST /api/groups/:id/games`,
  `POST /api/groups/:id/games/:gameId/join`, `GET /api/groups/:id/history`,
  `POST /api/groups/:id/access`, `POST /api/groups/access/login`,
  `GET /api/games/:id/cursors`.

## Version et changelog

- La version courante est affichée en bas à droite de toutes les pages et pointe vers
  `/changelog`.
- `package.json` et `package-lock.json` sont la source de version ; `server/data/changelog.json`
  conserve l’historique par version.
- À chaque évolution, incrémenter la version (après `1.0.9` → `1.1.0`) et ajouter une entrée
  dans le changelog.

## Déroulement d'une partie

- Animation d'introduction `{joueur} vs {joueur}` au premier affichage de la partie, non
  rejouée après une reconnexion.
- Adversaire affiché en haut à gauche avec pseudo, ELO et état de connexion.
- Animations fluides de déplacement, capture, roque, promotion, échec et fin de partie.
- Curseur fantôme de l'adversaire : coordonnées normalisées, envoi limité à environ 30 Hz,
  interpolation côté client avec `requestAnimationFrame`, demi-transparent avec nom. Les
  curseurs ne sont enregistrés que pour les parties de groupe où les spectateurs les
  utilisent.
- Pendules serveur synchronisées chaque seconde, avec alerte visuelle sous 20 secondes. Le
  panneau latéral affiche les temps des deux joueurs, en plus des horloges des bandeaux.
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
les règles d'échecs, la géométrie du plateau, l'authentification, l'administration, les bots,
les services de partie, le temps réel, le matchmaking, les pendules, l'ELO, les amis, la
présence et les invitations.

## Import du catalogue Lichess

```text
node scripts/import-lichess-puzzles.mjs
node scripts/import-lichess-puzzles.mjs --file data/lichess/lichess_db_puzzle.csv.zst --dry-run
```

Le script télécharge si besoin le catalogue Lichess, le met en cache dans `data/lichess/`,
convertit chaque position et importe jusqu’à 1000 problèmes par difficulté. Seuls les
problèmes dont la ligne se termine par un échec et mat sont conservés ; les imports existants
non conformes sont supprimés lors de la revalidation. Les options `--per-level`, `--levels`,
`--file`, `--overwrite` et `--backfill` permettent de piloter l’import. `--backfill` met à
jour les métadonnées de mat (`mate_in`, `kind`) des problèmes déjà importés. Le serveur lance
ce contrôle automatiquement en arrière-plan au démarrage, valide le cache Zstd, retélécharge
un fichier invalide et réessaie automatiquement en cas d’échec réseau. La génération locale
des problèmes est désactivée par défaut (`PUZZLE_GENERATION_ENABLED=false`) : le catalogue
Lichess est la source des problèmes.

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
les salles personnalisées, les amis, les invitations et l'administration. Les échanges de
partie passent par Socket.IO :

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
- Interface en français, direction éditoriale ivoire, encre verte, laiton et oxblood,
  aucune police distante, aucun CDN.
- Les animations respectent `prefers-reduced-motion`; les éléments masqués utilisent
  l'attribut `hidden`.
