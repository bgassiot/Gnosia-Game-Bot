const logger = require('../../utils/logger');

const {
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');

const {
  ROLE_NAMES,
  ROLE_EMOJIS,
} = require('../roles');

module.exports = {
  // Sends a public announcement in the Levi channel.
  async announce(content) {
    if (this.leviChannel) {
      await this.leviChannel.send(content).catch(() => null);
    }
  },

  // Returns the mention string for the active game role.
  getGameRoleMention() {
    return `<@&${process.env.MEMBER_DQO_ROLE_ID}>`;
  },

  // Announces a phase and pings all players with the game role.
  async announcePhase(content) {
    await this.announce(`${this.getGameRoleMention()} ${content}`);
  },

  // Gives every player the temporary game role.
  async assignGameRole() {
    const roleId = process.env.MEMBER_DQO_ROLE_ID;
    if (!roleId) return;

    for (const player of this.players) {
      await player.roles.add(roleId).catch(error => {
        logger.warn('Impossible d’ajouter le rôle de partie', {
          playerId: player.id,
          playerName: player.displayName,
          roleId,
          error: error.message,
        });
      });
    }
  },

  // Removes the temporary game role from every player.
  async removeGameRole() {
    const roleId = process.env.MEMBER_DQO_ROLE_ID;
    if (!roleId) return;

    for (const player of this.players) {
      await player.roles.remove(roleId).catch(() => null);
    }
  },

  // Returns only the players who are still alive.
  getAlivePlayers() {
    return this.players.filter(player => this.alive.has(player.id));
  },

  // Returns all private player channels used for announcements.
  getAnnouncementChannels() {
    return [...this.privateChannels.values()];
  },

  // Resolves a player ID into a display name.
  getPlayerName(id) {
    return this.players.find(p => p.id === id)?.displayName ?? 'Joueur inconnu';
  },

  // Sends a message to every private player channel and the Gnosia channel.
  async broadcast(content) {
    for (const channel of this.privateChannels.values()) {
      await channel.send(content).catch(() => null);
    }

    if (this.gnosiaChannel) {
      await this.gnosiaChannel.send(content).catch(() => null);
    }
  },

  // Prevents an eliminated player from sending messages in their game channels.
  async lockEliminatedPlayerChannels(playerId) {
    const privateChannel = this.privateChannels.get(playerId);

    if (privateChannel) {
      await privateChannel.permissionOverwrites.edit(playerId, {
        ViewChannel: true,
        SendMessages: false,
        ReadMessageHistory: true,
      }).catch(() => null);
    }

    // If the eliminated player was Gnosia, also lock their access to the Gnosia channel.
    if (this.gnosiaChannel && this.roles.get(playerId) === ROLE_NAMES.GNOSIA) {
      await this.gnosiaChannel.permissionOverwrites.edit(playerId, {
        ViewChannel: true,
        SendMessages: false,
        ReadMessageHistory: true,
      }).catch(() => null);
    }
  },

  // Creates one private text channel per player.
  async createPrivateChannels() {
    const categoryId = process.env.PLAYER_CATEGORY_ID;
    const botId = this.guild.members.me.id;

    for (const player of this.players) {
      const channel = await this.guild.channels.create({
        name: `joueur-${player.displayName}`.toLowerCase().replace(/[^a-z0-9-]/gi, '-'),
        type: ChannelType.GuildText,
        parent: categoryId,

        // Only the player and the bot can see and use this channel.
        permissionOverwrites: [
          {
            id: this.guild.id,
            deny: [PermissionFlagsBits.ViewChannel],
          },
          {
            id: player.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
            ],
          },
          {
            id: botId,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ManageChannels,
              PermissionFlagsBits.ReadMessageHistory,
            ],
          },
        ],
      });

      this.privateChannels.set(player.id, channel);
    }
  },

  // Emits a skip signal to end the current timed phase early.
  skipCurrentPhase() {
    this.phaseSignal.emit('skip');
  },

  // Configures the shared secret channel used by Gnosia players.
  async setupGnosiaChannel() {
    this.gnosiaChannel = await this.guild.channels.fetch(process.env.GNOSIA_CHANNEL_ID);

    if (!this.gnosiaChannel) return;

    // Hide the Gnosia channel from everyone by default.
    await this.gnosiaChannel.permissionOverwrites.edit(this.guild.id, {
      ViewChannel: false,
    });

    // Only Gnosia players can see and write in the Gnosia channel.
    for (const player of this.players) {
      const isGnosia = this.roles.get(player.id) === ROLE_NAMES.GNOSIA;

      await this.gnosiaChannel.permissionOverwrites.edit(player.id, {
        ViewChannel: isGnosia,
        SendMessages: isGnosia,
        ReadMessageHistory: isGnosia,
      });
    }
  },

  // Sends each player their role and role-specific instructions.
  async sendRoleMessages() {
    const gnosiaPlayers = this.players
      .filter(p => this.roles.get(p.id) === ROLE_NAMES.GNOSIA)
      .map(p => p.displayName)
      .join(', ');

    for (const player of this.players) {
      const role = this.roles.get(player.id);
      const channel = this.privateChannels.get(player.id);

      const emoji = ROLE_EMOJIS[role] ?? '🎭';
      let message = `${emoji} Ton rôle est : **${role}**.`;

      // Basic human role with no special ability.
      if (role === ROLE_NAMES.CREW) {
        message += `\nTu est un humain sans capacité. nterdis de mentir sur ton rôle. Débusque et met les Gnosia en biostase.`;
      }

      // Gnosia players know their allies and may fake information roles.
      if (role === ROLE_NAMES.GNOSIA) {
        message += `\nTes alliés Gnosia : **${gnosiaPlayers}**. \nEliminez les humains et prenez le contrôle du vaisseau. \nSi un rôle information est présent, vous avez possibilité de l'usurpé pour tromper les humains.`;
      }

      // Engineer can scan one player each night.
      if (role === ROLE_NAMES.ENGINEER) {
        message += `\nLa nuit, analyse quelqu'un pour débusqué les Gnosia, attention, humain ne signifie pas forcément de confiance`;
      }

      // Doctor learns whether the last biostasis target was Human or Gnosia.
      if (role === ROLE_NAMES.DOCTOR) {
        message += `\nTu apprendra a la fin de la journée la nature du dernier biostasé. Attention, humain ne veut pas dire qu'il etait forcément de votre coté.`;
      }

      // Guard Duty players are confirmed humans if both reveal consistently.
      if (role === ROLE_NAMES.GUARD_DUTY) {
        message += `\nVous êtes des humains confirmé, si tant est que votre binôme affirme être chargé de garde. Ce dernier etant **${gnosiaPlayers}**`;
      }

      // AC Follower is human to scans but wins with the Gnosia.
      if (role === ROLE_NAMES.AC_FOLLOWER) {
        message += '\nTon but? Aider les Gnosia a prendre le contôle du vaisseau. Mettez le chaos dans les discussion sans vous demasquer. \nSi les roles informations sont dans la partie, usurpez les pour aider les Gnosia. \nVous apparaitrez humain aux scans.';
      }

      // Bug wins alone if still alive when the game ends.
      if (role === ROLE_NAMES.BUG) {
        message += '\nTu gagnes seul si tu es encore vivant quand la partie se termine. \nTu perd si l\'ingénieur te scan ou si tu est mis en biostase';
      }

      await channel.send(message);
    }
  },

  // Announces the initial public setup: player count, Gnosia count, and present roles.
  async announceInitialSetup() {
    const roleCounts = new Map();

    // Count how many players have each role.
    for (const role of this.roles.values()) {
      roleCounts.set(role, (roleCounts.get(role) ?? 0) + 1);
    }

    // Format the role list with emojis and counts.
    const presentRoles = [...roleCounts.entries()]
      .map(([role, count]) => {
        const emoji = ROLE_EMOJIS[role] ?? '🎭';
        return `${emoji} **${role}** x${count}`;
      })
      .join('\n');

    await this.announce(
      `📋 **Informations de partie**\n` +
      `👥 Membres d'équipage dans le vaisseau : **${this.players.length}**\n` +
      `🟥 Nombre de Gnosia : **${this.config.gnosiaCount}**\n\n` +
      `**Rôles présents :**\n${presentRoles}`
    );
  },
};