# Gnosia Discord Bot

A Discord bot that allows you to play a voice-based adaptation of **Gnosia**, featuring automated phases, hidden roles, private voting, TTS narration, ambient music, and full voice channel management.

---

## ⚠️ Disclaimer

This project is inspired by the game *Gnosia*.

It is an unofficial fan-made adaptation for Discord.

If you are the rights holder and wish for this project to be modified or removed, please contact me directly.

---

## 👤 Author

Created by **Bastien GLP**

For contact, please open an issue on this repository.

---

## ✨ Features

- Automatic role assignment
- Private text channels for each player
- Dedicated hidden channel for Gnosia
- Fully automated game phases:
  - Discussion
  - Voting
  - Night actions
- Voting via Discord select menus
- Automatic mute / unmute system for voice channels
- Text-to-Speech (TTS) narration (French by default, configurable)
- Ambient background music system
- End-game summary with full logs
- Detailed game logging system

---

## 🌍 Language

The bot is originally designed in **French**, but can be adapted to other languages by modifying:
- TTS configuration
- Text messages in the code

---

## 📦 Requirements

- Node.js 18+
- A Discord bot application
- A configured Discord server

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

