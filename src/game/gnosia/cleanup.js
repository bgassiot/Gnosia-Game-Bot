module.exports = {
  // Cleans up the game state and Discord resources after the game ends.
  async cleanup() {
    // Stop and destroy the audio connection/player.
    this.audio?.destroy();
    this.audio = null;

    // Make sure all players are unmuted before leaving the game.
    await this.unmuteEveryone();

    // Remove the temporary game role from all players.
    await this.removeGameRole();

    // Reset Gnosia channel permissions for every player.
    if (this.gnosiaChannel) {
      for (const player of this.players) {
        await this.gnosiaChannel.permissionOverwrites.delete(player.id).catch(() => null);
      }
    }

    // Delete all temporary private player channels.
    for (const channel of this.privateChannels.values()) {
      await channel.delete('Fin de partie Gnosia').catch(() => null);
    }

    // Clear all in-memory game data.
    this.players = [];
    this.roles.clear();
    this.alive.clear();
    this.eliminated.clear();
    this.privateChannels.clear();
    this.gnosiaChannel = null;
  }
};