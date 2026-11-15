const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  SlashCommandBuilder,
} = require("discord.js");
const GameManager = require("../game/GameManager");
const {
  getIgnoredPlayerIds,
  getEligiblePlayers,
  getPlayerCountError,
} = require("../game/playerSetup");
const logger = require("../utils/logger");

async function chooseMode(interaction) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("gnosia:play:normal")
      .setLabel("Mode normal")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("gnosia:play:custom")
      .setLabel("Mode custom")
      .setStyle(ButtonStyle.Secondary),
  );

  const response = await interaction.reply({
    content: "Choisis le mode de la partie :",
    components: [row],
    flags: 64,
    fetchReply: true,
  });

  try {
    const selection = await response.awaitMessageComponent({
      componentType: ComponentType.Button,
      time: 60_000,
      filter: (button) => button.user.id === interaction.user.id,
    });
    const mode = selection.customId.endsWith(":custom") ? "custom" : "normal";
    await selection.update({
      content: `Mode ${mode === "custom" ? "custom" : "normal"} choisi. Lancement...`,
      components: [],
    });
    return mode;
  } catch {
    await interaction.editReply({
      content: "Choix du mode expiré. Relance /play pour recommencer.",
      components: [],
    });
    return null;
  }
}

module.exports = {
  // Defines the /play slash command.
  data: new SlashCommandBuilder()
    .setName("play")
    .setDescription("Lance une partie de Gnosia"),

  // Command execution handler.
  async execute(interaction, client) {
    try {
      // Log command usage for debugging and tracking.
      logger.info("/play utilisé", {
        userId: interaction.user.id,
        username: interaction.user.username,
      });

      // Restrict command usage to the bot owner.
      if (interaction.user.id !== process.env.OWNER_ID) {
        return interaction.reply({
          content: "Tu ne peux pas lancer la partie.",
          ephemeral: true,
        });
      }

      const guild = interaction.guild;

      // Fetch the configured voice channel.
      const voice = await guild.channels.fetch(process.env.VOICE_CHANNEL_ID);

      logger.info("Salon vocal récupéré", {
        id: voice.id,
        name: voice.name,
        type: voice.type,
        membersSize: voice.members?.size ?? null,
      });

      const ignorePlayerIds = getIgnoredPlayerIds();

      // Extract all non-bot members currently in the voice channel, excluding ignored IDs.
      const players = getEligiblePlayers(voice, ignorePlayerIds);

      logger.info("Joueurs détectés dans le vocal", {
        count: players.length,
        players: players.map((p) => ({
          id: p.id,
          name: p.displayName,
        })),
        ignoredIds: [...ignorePlayerIds],
      });

      const playerCountError = getPlayerCountError(players.length);
      if (playerCountError) {
        return interaction.reply({
          content: playerCountError,
          flags: 64,
        });
      }

      const mode = await chooseMode(interaction);
      if (!mode) return;

      // Get the singleton GameManager instance.
      const manager = GameManager.getInstance();

      // Start the game with the current guild, players, and voice channel.
      await manager.startGame({
        guild,
        players,
        voiceChannel: voice,
        mode,
      });
    } catch (error) {
      // Log any error that occurs during command execution.
      logger.error("Erreur commande /play", {
        message: error.message,
        stack: error.stack,
      });

      // Send an error message if no response has been sent yet.
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({
          content: "❌ Erreur pendant le lancement de la partie.",
          flags: 64,
        });
      } else {
        await interaction.followUp({
          content: "❌ Erreur pendant le lancement de la partie.",
          flags: 64,
        });
      }
    }
  },

  chooseMode,
};
