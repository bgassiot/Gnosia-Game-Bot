const { SlashCommandBuilder } = require("discord.js");
const GameManager = require("../game/GameManager");
const logger = require("../utils/logger");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("restart")
    .setDescription("Redémarre immédiatement la partie en cours."),

  async execute(interaction) {
    if (interaction.user.id !== process.env.OWNER_ID) {
      return interaction.reply({
        content: "Tu ne peux pas utiliser cette commande.",
        flags: 64,
      });
    }

    const manager = GameManager.getInstance();
    if (!manager.currentGame) {
      return interaction.reply({
        content: "Aucune partie en cours.",
        flags: 64,
      });
    }

    await interaction.reply({
      content: "🔁 Redémarrage de la partie en cours...",
      flags: 64,
    });

    try {
      await manager.restartGame();
      await interaction.followUp({
        content: "✅ Partie redémarrée.",
        flags: 64,
      });
    } catch (error) {
      logger.error("Erreur commande /restart", {
        message: error.message,
        stack: error.stack,
      });
      await interaction.followUp({
        content: "❌ Impossible de redémarrer la partie.",
        flags: 64,
      });
    }
  },
};
