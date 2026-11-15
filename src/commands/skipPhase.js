const { SlashCommandBuilder } = require("discord.js");
const GameManager = require("../game/GameManager");

module.exports = {
  // Defines the /skipphase slash command (used mainly for testing/debug).
  data: new SlashCommandBuilder()
    .setName("skipphase")
    .setDescription("Passe à la phase suivante en mode test"),

  // Command execution handler.
  async execute(interaction) {
    // Restrict usage to the bot owner only.
    if (interaction.user.id !== process.env.OWNER_ID) {
      return interaction.reply({
        content: "Tu ne peux pas utiliser cette commande.",
        flags: 64,
      });
    }

    // Retrieve the singleton GameManager instance.
    const manager = GameManager.getInstance();

    // Ensure a game is currently running.
    if (!manager.currentGame) {
      return interaction.reply({
        content: "Aucune partie en cours.",
        flags: 64,
      });
    }

    // Trigger the skip signal for the current phase (discussion, vote, or night).
    manager.currentGame.skipCurrentPhase();

    // Confirm the action to the user.
    return interaction.reply({
      content: "⏭️ Phase actuelle passée.",
      flags: 64,
    });
  },
};
