# Sillon

Sillon est une PWA Next.js pour consulter les sorties rap francophones, chercher un artiste ou un projet et retrouver la discographie par année. L’accueil propose les sorties du jour, le récapitulatif des projets sortis depuis lundi et les sorties à venir. Les dates sont calculées pour le fuseau `Europe/Paris`.

## Démarrage

Node.js 22.13 ou supérieur est requis. Après l’installation des dépendances, démarrez Next.js puis ouvrez `http://localhost:3000`.

```sh
npm ci
npm run dev
```

Avant le premier import Genius, l’app affiche une sélection de démonstration avec les sources de chaque fiche. Les notifications externes concernent les sorties importées depuis Genius. Les rappels et réglages sont associés au navigateur par un cookie et à l’instance par une base SQLite. Par défaut, la base se trouve dans `.sillon/catalog.sqlite`. Pour un hébergement, utilisez un serveur Node.js avec un volume persistant.

Pour tester l’installation et la consultation hors ligne, lancez `npm run build` puis `npm start`. La PWA est installable sur `localhost` ou en HTTPS. Après une première visite en ligne, le catalogue consulté est disponible hors connexion. La modification des rappels et des réglages nécessite une connexion.

## Import Genius

Au démarrage de Next.js, Sillon déclenche un import en arrière-plan quand il est dû, puis l’actualise toutes les six heures tant que le serveur tourne. Le premier import parcourt les années disponibles en commençant par les plus récentes. Chaque année apparaît dans le catalogue dès que son import est terminé. Les imports suivants actualisent les années récentes et récupèrent les années encore manquantes.

L’import part de la discographie, suit les liens annuels et extrait les projets, les artistes, les dates et les liens. Sillon récupère les pochettes et les listes de titres pour une sélection de sorties récentes et à venir, ainsi qu’à l’ouverture d’une fiche. Les informations peuvent venir de la fiche d’album ou de l’annotation Genius. [Discographie du rap français](https://genius.com/albums/Genius-france/Discographie-du-rap-francais)

```sh
npm run sync                       # Années manquantes, année précédente et années récentes
npm run sync -- --years 2026,2025  # Deux années précises
npm run sync -- --all              # Reconstruction complète du catalogue depuis Genius
```

Lorsque Genius bloque l’accès automatisé, enregistrez les pages annuelles publiques depuis un navigateur qui peut les ouvrir. Nommez les fichiers `2026.html`, `2025.html`, etc. Si vous enregistrez l’index sous `index.html` dans le même dossier, l’import reprend aussi ses liens d’origine.

```sh
npm run sync -- --html-dir ./exports-genius
```

Le résultat de chaque import indique le nombre de pages et les échecs éventuels. Une page indisponible conserve les sorties de son dernier import réussi.

### Import Genius depuis une autre machine

Si Genius renvoie un HTTP 403 au conteneur, lancez l’import sur une machine où Genius répond. Dans Dokploy, définissez `SILLON_AUTO_GENIUS=0` pour arrêter les tentatives locales et conservez `SILLON_AUTO_JOBS=1` pour les rappels. Sur la machine qui importe, ajoutez le même `JOB_TOKEN` que dans Dokploy à votre fichier `.env.local`.

```sh
npm run sync -- --push https://sillon.example.com --years 2026  # Import d’une année
npm run sync -- --push https://sillon.example.com --all         # Import initial des archives
npm run sync -- --push https://sillon.example.com               # Année en cours, année précédente et années futures
```

Vous pouvez planifier la dernière commande toutes les six heures sur cette machine. Pour envoyer des fichiers déjà enregistrés, ajoutez `--html-dir ./exports-genius` à la commande `--push`. Sillon analyse et enregistre chaque page dans la base du serveur.

### Import automatique avec GitHub Actions

1. Une fois le workflow sur la branche par défaut, lancez **Actions → Import Genius → Run workflow** avec le mode `probe`. Il vérifie que le runner peut lire Genius et n’a besoin d’aucun jeton.
2. Si le test passe, déployez la version qui accepte `--push` dans Dokploy. Configurez `SILLON_AUTO_GENIUS=0` et `SILLON_AUTO_JOBS=1` pour laisser les rappels actifs.
3. Dans les paramètres GitHub du dépôt, sous **Secrets and variables → Actions**, créez la variable `SILLON_SYNC_URL` avec l’URL HTTPS de Sillon et le secret `SILLON_JOB_TOKEN` avec le même jeton que `JOB_TOKEN` dans Dokploy.
4. Lancez une fois le mode `archives` pour importer l’historique, ou le mode `recent` pour importer les années récentes. Le workflow actualise ensuite les années récentes toutes les six heures.

Si le runner reçoit aussi un HTTP 403, exécutez `npm run sync -- --probe` directement sur un autre serveur accessible, par exemple l’hôte Dokploy. Si le test passe, planifiez la commande `--push` sur cet hôte.

## Rappels

Dans **Réglages**, activez e-mail ou Discord, puis choisissez le jour de la sortie, la veille, trois jours ou sept jours avant. Dans **À venir**, la cloche ajoute la sortie aux rappels. Un rappel de sortie nécessite le jour exact de la sortie.

Dans la recherche ou dans **Mes rappels**, suivez un artiste par son nom, même si aucun projet n’apparaît dans le catalogue. Les nouvelles annonces détectées après le début du suivi déclenchent un message, y compris lorsqu’il manque la date. Une fois la sortie datée, le délai choisi dans les réglages s’applique. Si la sortie est déjà dans ce délai au moment de sa détection, Sillon envoie le rappel de sortie. Un projet suivi directement et via un artiste donne lieu à un seul rappel par canal et par date.

- E-mail. Copiez `.env.example` vers `.env.local`. Configurez `RESEND_API_KEY` et `REMINDER_FROM` avec un expéditeur vérifié. `REMINDER_ALLOWED_EMAILS` accepte une liste d’adresses séparées par des virgules. [Documentation Resend](https://resend.com/docs/api-reference/emails/send-email)
- Discord. Collez dans l’app l’URL d’un webhook entrant créé dans le canal Discord voulu. [Documentation Discord](https://docs.discord.com/developers/resources/webhook)

Le serveur vérifie les rappels chaque minute. Pour confier ces tâches à un ordonnanceur externe, définissez `SILLON_AUTO_JOBS=0`, puis planifiez `npm run sync` et `npm run reminders` depuis le dossier du projet. Pour les déclencher par HTTP, envoyez des requêtes `POST` à `/api/jobs/sync` et `/api/jobs/reminders` avec l’en-tête `Authorization: Bearer <JOB_TOKEN>`. Configurez le même `SILLON_DB_PATH` pour les tâches et le serveur.

## Vérification

```sh
npm run typecheck
npm test
npm run build
```

L’illustration de l’accueil est un visuel original généré pour Sillon avec Imagegen. Les pochettes et les formats complémentaires proviennent des pages des artistes sur Apple Music. [Nouveautés rap francophone](https://music.apple.com/fr/room/6503396596)
