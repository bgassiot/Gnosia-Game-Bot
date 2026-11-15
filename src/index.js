// Load environment variables (token, IDs, etc.).
require("dotenv").config();

const { Client, GatewayIntentBits, Collection } = require("discord.js");

// Import command modules.
const playCommand = require("./commands/play");
const skipPhaseCommand = require("./commands/skipPhase");
const stopCommand = require("./commands/stop");
const restartCommand = require("./commands/restart");
const GameManager = require("./game/GameManager");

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
const commands = new Collection();
commands.set(playCommand.data.name, playCommand);
commands.set(skipPhaseCommand.data.name, skipPhaseCommand);
commands.set(stopCommand.data.name, stopCommand);
commands.set(restartCommand.data.name, restartCommand);

// Triggered une fois quand le bot est prêt.
client.once("clientReady", () => {
  console.log(`Connecté en tant que ${client.user.tag}`);
});

// Route Discord events to the game manager; game rules stay in their own modules.
client.on("interactionCreate", async (interaction) => {
  const isRevealComponent =
    (interaction.isButton() || interaction.isStringSelectMenu()) &&
    interaction.customId?.startsWith("gnosiaReveal:");

  const isSkillComponent =
    (interaction.isButton() || interaction.isStringSelectMenu()) &&
    interaction.customId?.startsWith("gnosiaSkill:");

  if (isRevealComponent) {
    const game = GameManager.getInstance().currentGame;
    if (!game?.handleRevealInteraction) {
      await interaction
        .reply({
          content:
            "Aucune partie n’est en cours — ce bouton ou menu est obsolète.",
          flags: 64,
        })
        .catch(() => null);
      return;
    }

    try {
      const handled = await game.handleRevealInteraction(interaction);
      if (handled) return;
    } catch (err) {
      console.error("handleRevealInteraction:", err);
      if (
        interaction.isRepliable() &&
        !interaction.replied &&
        !interaction.deferred
      ) {
        await interaction
          .reply({
            content: "Erreur lors du dévoilement. Réessaie ou signale le bug.",
            flags: 64,
          })
          .catch(() => null);
      }
      return;
    }
  }
  if (isSkillComponent) {
    const game = GameManager.getInstance().currentGame;

    if (!game?.handleSkillInteraction) {
      await interaction
        .reply({
          content:
            "Aucune partie n’est en cours — cette compétence est obsolète.",
          flags: 64,
        })
        .catch(() => null);

      return;
    }

    try {
      const handled = await game.handleSkillInteraction(interaction);

      if (handled) return;
    } catch (err) {
      console.error("handleSkillInteraction:", err);

      if (
        interaction.isRepliable() &&
        !interaction.replied &&
        !interaction.deferred
      ) {
        await interaction
          .reply({
            content: "Erreur lors de l’utilisation du skill.",
            flags: 64,
          })
          .catch(() => null);
      }

      return;
    }
  }
  if (!interaction.isChatInputCommand()) return;

  const command = commands.get(interaction.commandName);
  if (!command) return;

  await command.execute(interaction, client);
});

// Ensure the bot token is defined before attempting login.
if (!process.env.DISCORD_TOKEN) {
  console.error("DISCORD_TOKEN est manquant dans le .env");
  process.exit(1);
}

// Log the bot into Discord.
client
  .login(process.env.DISCORD_TOKEN)
  .then(() => console.log("Login Discord envoyé."))
  .catch((error) => {
    console.error("Erreur client.login():", error);
    process.exit(1);
  });

// Global error handlers to prevent silent crashes.
process.on("unhandledRejection", console.error);
process.on("uncaughtException", console.error);
