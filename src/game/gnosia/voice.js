module.exports = {
  // Mutes all players in the voice channel.
  // Used during phases where no one should speak (e.g. vote, night).
  async muteAllPlayers() {
    for (const player of this.players) {
      await player.voice?.setMute(true).catch(() => null);
    }
  },

  // Unmutes only alive players and keeps eliminated players muted.
  // Used during discussion phases to allow only active players to speak.
  async unmuteAlivePlayers() {
    for (const player of this.players) {
      const shouldMute = !this.alive.has(player.id); // eliminated players stay muted
      await player.voice?.setMute(shouldMute).catch(() => null);
    }
  },

  // Unmutes everyone regardless of game state.
  // Typically used at the end of the game during cleanup.
  async unmuteEveryone() {
    for (const player of this.players) {
      await player.voice?.setMute(false).catch(() => null);
    }
  },
};
