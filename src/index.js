// Load environment variables (token, IDs, etc.).
require('dotenv').config();

const { Client, GatewayIntentBits, Collection } = require('discord.js');

// Import command modules.
const playCommand = require('./commands/play');
const skipPhaseCommand = require('./commands/skipPhase');

// Create the Discord client with required intents.
// - Guilds: basic server access
// - VoiceStates: needed for voice channel interactions
// - GuildMembers: needed to access members list
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers,
  ],
});

// Store commands in a Collection for easy lookup.
client.commands = new Collection();
client.commands.set(playCommand.data.name, playCommand);
client.commands.set(skipPhaseCommand.data.name, skipPhaseCommand);

// Triggered once when the bot is ready.
client.once('clientReady', () => {
  console.log(`Connecté en tant que ${client.user.tag}`);
});

// Listen for all interactions (slash commands, buttons, etc.).
client.on('interactionCreate', async interaction => {
  // Ignore non slash-command interactions.
  if (!interaction.isChatInputCommand()) return;

  // Retrieve the command handler.
  const command = client.commands.get(interaction.commandName);
  if (!command) return;

  // Execute the command logic.
  await command.execute(interaction, client);
});

// Ensure the bot token is defined before attempting login.
if (!process.env.DISCORD_TOKEN) {
  console.error('DISCORD_TOKEN est manquant dans le .env');
  process.exit(1);
}

// Log the bot into Discord.
client.login(process.env.DISCORD_TOKEN)
  .then(() => console.log('Login Discord envoyé.'))
  .catch(error => {
    console.error('Erreur client.login():', error);
    process.exit(1);
  });

// Global error handlers to prevent silent crashes.
process.on('unhandledRejection', console.error);
process.on('uncaughtException', console.error);