// Load environment variables from .env file (token, IDs, etc.).
require('dotenv').config();

const { REST, Routes } = require('discord.js');

// Import slash command definitions.
const playCommand = require('./commands/play');
const skipPhaseCommand = require('./commands/skipPhase');
const stopCommand = require('./commands/stop');
const restartCommand = require('./commands/restart');

// Convert command builders to JSON format required by Discord API.
const commands = [
  playCommand.data.toJSON(),
  skipPhaseCommand.data.toJSON(),
  stopCommand.data.toJSON(),
  restartCommand.data.toJSON(),
];

// Create a REST client authenticated with the bot token.
const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

// Immediately-invoked async function to deploy commands.
(async () => {
  try {
    console.log('Déploiement des commandes slash...');

    // Register slash commands for a specific guild (fast update, not global).
    await rest.put(
      Routes.applicationGuildCommands(
        process.env.CLIENT_ID, // Bot application ID
        process.env.GUILD_ID,  // Target guild (server) ID
      ),
      { body: commands },
    );

    console.log('Commandes déployées.');
  } catch (error) {
    // Log any error during deployment.
    console.error(error);
  }
})();