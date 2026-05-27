const { SlashCommandBuilder } = require('discord.js');
const GameManager = require('../game/GameManager');
const logger = require('../utils/logger');

module.exports = {
  // Defines the /play slash command.
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Lance une partie de Gnosia'),

  // Command execution handler.
  async execute(interaction, client) {
    try {
      // Log command usage for debugging and tracking.
      logger.info('/play utilisé', {
        userId: interaction.user.id,
        username: interaction.user.username,
      });

      // Restrict command usage to the bot owner.
      if (interaction.user.id !== process.env.OWNER_ID) {
        return interaction.reply({
          content: 'Tu ne peux pas lancer la partie.',
          ephemeral: true,
        });
      }

      const guild = interaction.guild;

      // Fetch the configured voice channel.
      const voice = await guild.channels.fetch(process.env.VOICE_CHANNEL_ID);

      logger.info('Salon vocal récupéré', {
        id: voice.id,
        name: voice.name,
        type: voice.type,
        membersSize: voice.members?.size ?? null,
      });

      const ignorePlayerIds = new Set(
        String(process.env.IGNORE_PLAYER_IDS ?? '')
          .split(',')
          .map(id => id.trim())
          .filter(Boolean),
      );

      // Extract all non-bot members currently in the voice channel, excluding ignored IDs.
      const players = [...voice.members.values()].filter(
        m => !m.user.bot && !ignorePlayerIds.has(m.id),
      );

      logger.info('Joueurs détectés dans le vocal', {
        count: players.length,
        players: players.map(p => ({
          id: p.id,
          name: p.displayName,
        })),
        ignoredIds: [...ignorePlayerIds],
      });

      const TEST_MODE = process.env.TEST_MODE === 'true';

      // Validate player count in normal mode.
      if (!TEST_MODE && (players.length < 5 || players.length > 15)) {
        return interaction.reply({
          content: `Nombre de joueurs invalide : ${players.length}. Il faut entre 5 et 15 joueurs.`,
          flags: 64,
        });
      }

      // In test mode, allow smaller player counts.
      if (TEST_MODE && players.length < 1) {
        return interaction.reply({
          content: 'Mode test actif : il faut au moins 1 joueur dans le vocal.',
          flags: 64,
        });
      }

      // Confirm game start to the user.
      await interaction.reply(`Partie lancée avec ${players.length} joueurs.`);

      // Get the singleton GameManager instance.
      const manager = GameManager.getInstance();

      // Start the game with the current guild, players, and voice channel.
      await manager.startGame({
        guild,
        players,
        voiceChannel: voice,
      });

    } catch (error) {
      // Log any error that occurs during command execution.
      logger.error('Erreur commande /play', {
        message: error.message,
        stack: error.stack,
      });

      // Send an error message if no response has been sent yet.
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({
          content: '❌ Erreur pendant le lancement de la partie.',
          flags: 64,
        });
      }
    }
  },
};