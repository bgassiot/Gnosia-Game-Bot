# LeVi — bot Discord pour Gnosia

LeVi anime des parties de déduction sociale inspirées de **Gnosia** sur un
serveur Discord : attribution des rôles, discussions, votes, actions nocturnes,
gestion des salons et annonces vocales en français.

Ce projet est une adaptation de fans non officielle, sans affiliation avec les
créateurs ou l'éditeur de Gnosia. Le règlement de l'adaptation est disponible
dans [ce document](https://docs.google.com/document/d/1Fm4zedmyt0aCuXLO8kAwsNLzwcoagr1eDx9-kt-mQWM/edit?tab=t.0).

## Fonctionnalités

- Démarrage d'une partie avec `/play` et attribution des rôles.
- Salons privés pour les joueurs et salon réservé aux Gnosia.
- Phases de discussion, vote, revote et nuit, avec leurs actions associées.
- Gestion des salons vocaux, des annonces et de la musique d'ambiance.
- Annonces TTS en français, avec possibilité de les remplacer par des clips
  enregistrés.
- Résumé de partie et journaux locaux.

## Prérequis

- Node.js **22.12 ou supérieur**.
- Une application bot Discord et un serveur où tu peux l'ajouter.
- Les identifiants des salons et catégories Discord utilisés par le bot.

Dans le portail développeur Discord, active l'intent **Server Members** et
ajoute le bot au serveur avec les autorisations nécessaires pour gérer les
salons, les rôles, les messages et la connexion vocale.

## Installation

```bash
npm install
cp .env.example .env
```

Renseigne dans `.env` les identifiants de l'application et du serveur, ainsi
que les identifiants des salons et catégories. Les identifiants nécessaires
sont `DISCORD_TOKEN`, `CLIENT_ID`, `GUILD_ID`, `OWNER_ID`, `VOICE_CHANNEL_ID`,
`PLAYER_CATEGORY_ID`, `GNOSIA_CHANNEL_ID` et `LEVI_CHANNEL_ID`.

Déploie les commandes slash sur le serveur configuré :

```bash
node src/deploy-commands.js
```

Puis démarre le bot :

```bash
npm start
```

## Musique et voix

Tu peux placer tes propres pistes dans les dossiers correspondants :

- `sound/discussion/`
- `sound/rediscussion/`
- `sound/vote/`
- `sound/revote/`
- `sound/night/`
- `sound/supply/`

Le bot choisit une piste au hasard dans le dossier de la phase. Les formats
acceptés sont `.ogg`, `.wav`, `.mp3` et `.flac`. Ces fichiers audio ne sont pas
suivis par Git ; seuls les dossiers repères sont conservés dans le dépôt. Les
chemins de repli et le son de transition sont configurables dans `.env`.

Pour remplacer le TTS par des enregistrements, consulte
[le guide des clips audio](sound/tts/README.md). Le TTS reste utilisé tant que
tous les clips nécessaires à une réplique ne sont pas disponibles.

## Commandes de développement

```bash
npm test          # Tests
npm run check     # Vérification des types
npm run check:all # Vérification des types et audit npm
```

## Structure du projet

- `src/commands/` : commandes slash.
- `src/game/` : déroulement des parties, rôles, votes et compétences.
- `src/config/` : configurations personnalisées.
- `test/` et `test-support/` : tests et outils de test.
- `sound/` : emplacements locaux pour la musique et les clips vocaux.

Les journaux, sauvegardes, fichiers audio et données locales restent sur la
machine qui exécute le bot et ne sont pas destinés à être publiés dans le
dépôt.

## Auteur et licence

Créé par **Bastien GLP**. Consulte le fichier [LICENSE](LICENSE) pour les
conditions de licence du code.
