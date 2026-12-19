# Worklog - Fast Chess

Dernière mise à jour : 2026-12-19
Version courante : 1.2.10

Ce fichier sert de point de reprise en cas de compaction de contexte. Le mettre à jour après chaque tâche importante.

## État du projet

Fast Chess est une plateforme d'échecs en temps réel :
- serveur Node.js/Express 5, Socket.IO, SQLite (better-sqlite3), chess.js ;
- client statique HTML/CSS/JS dans `client/public` ;
- interface en français, sans emoji ;
- journaux uniquement via `server/utils/logger.js`.

## Commandes

```text
npm start          # serveur
npm test           # tests puzzles, curseurs et classement inclus
npm run audit      # audit emoji / console / assets / CSS
```

## Architecture

- `server/app.js` : Express, routes API et pages.
- `server/game/game-service.js` : sessions, coups, pendules, ELO groupe/global, bots.
- `server/db/migrations` : migrations SQL, `user_version = 11`.
- `server/routes/groups.js` : API groupes, membres, parties, accès, icônes.
- `server/group-service.js` : règles métier des groupes.
- `server/puzzle-service.js` : problèmes intégrés et créés, essais et suivi.
- `server/puzzle-generator.js` : validation des candidats.
- `server/puzzle-generation-pool.js` : worker de génération hors thread principal.
- `server/routes/puzzles.js` : API problèmes et progression.
- `client/public/js/group.js` : pages groupe et navigation par sections.
- `client/public/js/game.js` : page de partie, spectature, curseurs filtrés.
- `client/public/js/replay.js` : replay animé sans curseurs.
- `client/public/js/problem.js` : résolution d’un problème.
- `client/public/js/problem-create.js` : éditeur visuel de problèmes.
- `client/public/js/board.js` : plateau, orientations `w`, `b`, `left`, coordonnées externes, deux curseurs.

## Fonctionnalités récentes

### Import après frame skippable 1.2.10
- `findZstdFrameOffset()` et `resolveZstdDataOffset()` retirent les frames skippables avant décompression.
- L’import échoue si aucune ligne n’est lue ; les problèmes générés localement sont purgés au démarrage.

### Frame Zstd skippable 1.2.9
- Le fichier Lichess commence par une frame Zstd skippable (`50 2A 4D 18`) avant la frame standard (`28 B5 2F FD`).
- `hasZstdFrame()` analyse les frames skippables pour valider le cache et le téléchargement.

### Import Lichess robuste 1.2.8
- Cache Zstd validé avant lecture ; téléchargement `.part` avec timeout, contrôle type/longueur/en-tête Zstd et renommage atomique.
- Erreurs de flux Zstd/readline interceptées sans crash ; échec propre du script.
- Retry automatique du catalogue Lichess en arrière-plan (backoff jusqu’à 1 h) ; état exposé dans `/health`.
- `PUZZLE_GENERATION_ENABLED=false` par défaut : la génération locale ne démarre plus, le catalogue Lichess est la source.

### Transitions et catalogue 1.2.7
- Transitions d’entrée/sortie entre pages et apparition progressive des boutons (`page-transitions.js`, `layout.css`).
- Navigation canonique sur toutes les pages ; Changelog déplacé dans le pied de page.
- Import Lichess automatique en arrière-plan au démarrage (`LICHESS_AUTO_IMPORT`, `LICHESS_PUZZLE_PER_LEVEL`) avec revalidation des imports existants.
- Problèmes : Lichess filtré aux mats uniquement, ligne complète exigée pour les mats en deux coups, compteurs de coups joueur, numérotation selon le trait/FEN, message d’échec effacé au retry.
- Modération des problèmes de groupe : modification, suppression, suivi et réinitialisation des essais.
- Refonte de la page Personnalisée et de la salle d’attente ; horloges des deux joueurs dans le panneau de droite.
- Icônes de groupe limitées aux six pièces ; migration `011_group_icons.sql` et case à cocher compacte.

### Corrections 1.2.6
- Accès aux problèmes de groupe filtré par appartenance ; comptes `is_group_only` limités à leurs problèmes de groupe et aux problèmes publics seulement si `allowPublicPuzzles` est activé.
- Statistiques de groupe limitées aux parties humaines ; suppression du propriétaire de groupe nettoyée.
- Nettoyage mémoire des sessions, salles terminées, curseurs ; curseurs enregistrés uniquement en partie de groupe.
- Annulation fiable des coups de bot, pool borné, attentes de groupe expirées, codes de salle uniques, ELO borné à 0.
- Déconnexion des sockets suspendus/supprimés/retirés de groupe, `TRUST_PROXY`, limite de débit purgée, recherche échappée.
- Problèmes : solutions multi-coups, gains matériels, générateur des cinq niveaux, import Lichess protégé, éditeur et reprise d’essai corrigés.
- Classement : statistiques réelles des profils masqués, total de recherche, signature de rafraîchissement.
- Interface groupe : paramètre `allowPublicPuzzles`, dialogue de code, historique annulé, actions protégées par jeton de section.

### Comptes et administration
- Identité handle + nom affiché.
- Cooldown de changement de nom.
- Changement de mot de passe avec invalidation des sessions.
- Suppression de compte avec anonymisation.
- Panneau `/admin`.

### Groupes
- Pages dédiées : `/groups`, `/groups/create`, `/groups/join`, `/groups/:id`,
  `/groups/:id/games`, `/groups/:id/games/create`, `/groups/:id/games/waiting`,
  `/groups/:id/leaderboard`, `/groups/:id/members`, `/groups/:id/history`,
  `/groups/:id/settings`, `/groups/:id/access`.
- Owner/admins, code d'invitation à 8 caractères, régénération.
- Comptes de groupe `is_group_only`, connexion par code.
- Parties humaines en attente, bots non classés, ELO groupe séparé de l'ELO global.
- Spectature avec plateau orienté blanc à gauche, deux curseurs.
- Présence en ligne, ELO manuel owner, replay animé.
- Curseurs enregistrés en base (`game_cursors`) pour les futures parties.
- Onglet Problèmes : problèmes de groupe et suivi des essais.

### Objectif et navigation 1.2.5
- `ensureNavLinks` réutilise un lien existant par URL au lieu d’ajouter un doublon de l’onglet Problèmes.
- Les problèmes exposent `movesToPlay` et un objectif libellé (« Mat en N coups », « Tactique en N coups », « Gain de matériel en N coups »).
- L’objectif est affiché dans la barre de métadonnées de la page problème et dans le défi du jour.
- Les scripts `/static/js` sont servis avec `Cache-Control: no-cache`.

### Problèmes et éditeur 1.2.4
- Objectif explicite sur chaque problème : « Mat en N coups », « Gain de matériel » ou « Tactique ».
- Le script d’import Lichess lit les thèmes `mateInN` et dispose d’une option `--backfill`.
- Le bouton Indice est remplacé par un bouton Passer, sans compter d’échec.
- La solution affichée s’anime coup par coup sur le plateau.
- L’éditeur de problèmes suit un assistant en trois étapes : position, solution, publication.
- La page Problèmes ne montre plus les compteurs de problèmes ni les titres et boutons en double.

### Catalogue et fiabilité 1.2.3
- Import du catalogue Lichess par difficulté (`scripts/import-lichess-puzzles.mjs`), 1000 problèmes par niveau.
- Plafond de 1000 problèmes par niveau ; purge des plus anciens générés, y compris déjà tentés.
- Génération continue même sans joueur connecté tant que le pool de bots est libre.
- Validation renforcée des solutions : mat immédiat plus court accepté.
- Diversité des problèmes très faciles par famille de technique.
- Transition en fondu et animation des coups entre problèmes.
- Métadonnées de fiabilité en base : généré, type, mat en N, identifiant externe, note, signature.

### Chaîne de problèmes 1.2.2
- Page Problèmes en choix de niveau, sans liste de cartes.
- Enchaînement automatique après réussite, choix manuel après échec.
- Priorité aux problèmes non vus, puis aux échecs à revoir.
- Défi quotidien de cinq problèmes, un par niveau.
- Les problèmes générés très mal réussis sont dépriorisés.

### Génération de problèmes 1.2.1
- Réserve par défaut de 1000 problèmes par niveau (plafond inclus).
- Le générateur tourne toutes les 45 s seulement quand le stock est insuffisant, qu’aucune socket n’est connectée et que le pool de bots est libre.
- Sources : parties terminées par mat et gabarits synthétiques validés.
- Seuls les mats forcés en 1/2 et les gains matériels nets avec séparation sont insérés.
- Métriques dans `/health` : utilisateurs et sockets en ligne, file de bots, état du générateur.

### Problèmes et classement 1.2.0
- Catalogue intégré de 10 problèmes en 5 niveaux.
- Création par éditeur visuel, lien public ou rattachement à un groupe.
- Les invités peuvent tenter un problème public sans compter dans les statistiques.
- Les accès groupe comptent dans le suivi.
- Indice et solution réservés aux problèmes intégrés.
- Choix dans les paramètres de quitter le classement mondial.
- En partie, les joueurs ne reçoivent plus le curseur adverse ; seuls les spectateurs le voient.
- Les replays n’affichent plus les curseurs.

### Refonte visuelle 1.1.0
- Direction « club éditorial » : ivoire, encre verte, laiton et accent oxblood.
- Tokens, typographie, boutons, formulaires, cartes, header, footer et modales refondus.
- Accueil avec mini-échiquier décoratif et modes de jeu en registre.
- Connexion et inscription en deux colonnes avec panneau de club.
- Plateau encadré bois/laiton, bandeaux joueurs, pendule et feuille de match.
- Groupes avec en-tête de club, onglets latéraux et sections plus aérées.
- Classement, profils, amis, paramètres, admin, changelog et erreurs harmonisés.
- Ordre CSS unifié : base, layout, components, pages, puis feuille spécifique.
- CSS servi avec `Cache-Control: no-cache` pour éviter les styles périmés.
- Contrôle audit ajouté pour les accolades et déclarations CSS hors bloc.
- Version et changelog relus à chaque requête par `/api/meta`.

## Points d'attention

- Ne pas réintroduire `content.replaceChildren()` au début des rendus asynchrones de groupe :
  cela recrée le clignotement. Le remplacement doit se faire après les `await`.
- Les rafraîchissements automatiques ne doivent jamais appeler `switchTab` avec `animate: true`.
- `main` n'a plus d'animation d'entrée globale ; `game.html` conserve `no-page-animation` pour compatibilité.
- `/api/meta` lit les fichiers à chaque requête et `/static/js/version.js` est no-store.
- Les CSS et les scripts JS passent par une route no-cache dédiée avant le static général.
- Les cartes de section utilisent `group-panel`, les cartes de la liste des groupes utilisent `group-card`.
- Les actions internes des sections de groupe utilisent `group-toolbar`, pas `group-actions`.
- Les curseurs live sont envoyés en coordonnées canoniques (orientation blanche) puis convertis côté client.
- En partie, le serveur ne diffuse les curseurs qu’aux spectateurs autorisés des groupes.
- Les parties bot de groupe sont toujours sans pendule et non classées.
- Les comptes `is_group_only` doivent rester exclus du classement et des profils publics.
- `package.json`, `package-lock.json` et `server/data/changelog.json` doivent être mis à jour à chaque version.

## Prochaines étapes possibles

- Vérifier l'accessibilité clavier des animations de sections.
- Ajouter des tests navigateur permanents pour les transitions et le replay.
- Poursuivre les fonctionnalités prévues hors parties A/B/C/D déjà terminées.
