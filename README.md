# Gnosia Discord Bot

A Discord bot that allows you to play a voice-based adaptation of **Gnosia**, featuring automated phases, hidden roles, private voting, TTS narration, ambient music, and full voice channel management.

---

## ⚠️ Disclaimer

This project is inspired by the game *Gnosia*.

It is an unofficial fan-made adaptation for Discord.

If you are the rights holder and wish for this project to be modified or removed, please contact me directly.

---

## 📖 Tabletop Adaptation Rules

Complete rules and gameplay documentation are available here:

[Google Docs Rulebook](https://docs.google.com/document/d/1Fm4zedmyt0aCuXLO8kAwsNLzwcoagr1eDx9-kt-mQWM/edit?tab=t.0)

This adaptation is designed to work both:

* as a Discord social deduction game
* and as a playable tabletop / IRL experience

---

## 🧠 About the Adaptation

This project aims to adapt the core ideas and atmosphere of **Gnosia** into a multiplayer social deduction format inspired by games like Werewolf.

While the current adaptation mainly focuses on roles and mechanics inspired directly by the original game, additional custom roles and discussion skills may be added in the future.

The goal is to introduce new mechanics that remain faithful to the spirit, balance, and paranoia-driven gameplay of Gnosia.

---

## 👤 Author

Created by **Bastien GLP**

For contact, please open an issue on this repository.

---

## ✨ Features

* Automatic role assignment
* Private text channels for each player
* Dedicated hidden channel for Gnosia
* Fully automated game phases:

  * Discussion
  * Voting
  * Night actions
* Voting via Discord select menus
* Automatic mute / unmute system for voice channels
* Text-to-Speech (TTS) narration (French by default, configurable)
* Ambient background music system
* End-game summary with full logs
* Detailed game logging system

---

## 🌍 Language

The bot is originally designed in **French**, but can be adapted to other languages by modifying:

* TTS configuration
* Text messages in the code

---

## 📦 Requirements

* Node.js 18+
* A Discord bot application
* A configured Discord server

---

## ⚙️ Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

### 3. Deploy slash commands

```bash
node deploy-commands.js
```

### 4. Start the bot

```bash
node index.js
```
