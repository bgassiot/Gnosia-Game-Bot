const logger = require("../../utils/logger");

const { ChannelType, PermissionFlagsBits } = require("discord.js");

const { ROLE_NAMES, ROLE_EMOJIS } = require("../roles");
const { isGnosiaPlayer } = require("../roles");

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
      await player.roles.add(roleId).catch((error) => {
        logger.warn("Impossible d’ajouter le rôle de partie", {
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
    return this.players.filter((player) => this.alive.has(player.id));
  },

  // Returns all private player channels used for announcements.
  getAnnouncementChannels() {
    return [...this.privateChannels.values()];
  },

  // Resolves a player ID into a display name.
  getPlayerName(id) {
    return (
      this.players.find((p) => p.id === id)?.displayName ?? "Joueur inconnu"
    );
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
      await privateChannel.permissionOverwrites
        .edit(playerId, {
          ViewChannel: true,
          SendMessages: false,
          ReadMessageHistory: true,
        })
        .catch(() => null);
    }

    // If the eliminated player was Gnosia, also lock their access to the Gnosia channel.
    if (this.gnosiaChannel && isGnosiaPlayer(this, playerId)) {
      await this.gnosiaChannel.permissionOverwrites
        .edit(playerId, {
          ViewChannel: true,
          SendMessages: false,
          ReadMessageHistory: true,
        })
        .catch(() => null);
    }
  },

  // Creates one private text channel per player.
  async createPrivateChannels() {
    const categoryId = process.env.PLAYER_CATEGORY_ID;
    const botId = this.guild.members.me.id;

    for (const player of this.players) {
      const channel = await this.guild.channels.create({
        name: `joueur-${player.displayName}`
          .toLowerCase()
          .replace(/[^a-z0-9-]/gi, "-"),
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
    this.phaseSignal.emit("skip");
  },

  // Configures the shared secret channel used by Gnosia players.
  async setupGnosiaChannel() {
    this.gnosiaChannel = await this.guild.channels.fetch(
      process.env.GNOSIA_CHANNEL_ID,
    );

    if (!this.gnosiaChannel) return;

    // Hide the Gnosia channel from everyone by default.
    await this.gnosiaChannel.permissionOverwrites.edit(this.guild.id, {
      ViewChannel: false,
    });

    // Only Gnosia players can see and write in the Gnosia channel.
    for (const player of this.players) {
      const isGnosia = isGnosiaPlayer(this, player.id);

      await this.gnosiaChannel.permissionOverwrites.edit(player.id, {
        ViewChannel: isGnosia,
        SendMessages: isGnosia,
        ReadMessageHistory: isGnosia,
      });
    }
  },

  async setGnosiaChannelAccess(playerId, enabled) {
    if (!this.gnosiaChannel) return;
    await this.gnosiaChannel.permissionOverwrites
      .edit(playerId, {
        ViewChannel: enabled,
        SendMessages: enabled,
        ReadMessageHistory: enabled,
      })
      .catch(() => null);
  },

  // Create a private collaboration channel for a pair of players.
  async createCollaborationChannel(playerA, playerB) {
    const categoryId =
      process.env.COLLABORATION_CATEGORY_ID ??
      process.env.COLLBAORATION_CHANNEL_ID;
    if (!categoryId) return null;

    const nameA = (playerA.displayName || "player")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 20);
    const nameB = (playerB.displayName || "player")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 20);
    const channelName = `collab-${nameA}-${nameB}`;

    try {
      // By default, create the channel visible to the two players but with sending disabled.
      const channel = await this.guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: categoryId,
        permissionOverwrites: [
          { id: this.guild.id, deny: [PermissionFlagsBits.ViewChannel] },
          {
            id: playerA.id,
            allow: [PermissionFlagsBits.ViewChannel],
            deny: [PermissionFlagsBits.SendMessages],
          },
          {
            id: playerB.id,
            allow: [PermissionFlagsBits.ViewChannel],
            deny: [PermissionFlagsBits.SendMessages],
          },
          {
            id: this.guild.members.me.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ManageChannels,
            ],
          },
        ],
      });

      // Send an informational message explaining the rules and pin it.
      const info = await channel
        .send({
          content: `Salon privé entre **${playerA.displayName}** et **${playerB.displayName}** — uniquement utilisable pendant la phase de discussion. Il est interdit d'y divulguer son rôle.`,
        })
        .catch(() => null);

      try {
        if (info) await info.pin();
      } catch (_) {}

      return channel;
    } catch (err) {
      logger.error("Erreur création salon collaboration", { err: err.message });
      return null;
    }
  },

  // Enable sending in all collaboration channels (called at discussion start).
  async openCollabChannels() {
    if (!this.collabChannels) return;
    for (const [key, channel] of this.collabChannels.entries()) {
      try {
        const parts = key.split("-");
        const idA = parts[0];
        const idB = parts[1];
        await channel.permissionOverwrites
          .edit(idA, {
            SendMessages: true,
            ViewChannel: true,
            ReadMessageHistory: true,
          })
          .catch(() => null);
        await channel.permissionOverwrites
          .edit(idB, {
            SendMessages: true,
            ViewChannel: true,
            ReadMessageHistory: true,
          })
          .catch(() => null);
      } catch (e) {
        /* ignore */
      }
    }
  },

  // Disable sending in all collaboration channels (called when discussion ends).
  async closeCollabChannels() {
    if (!this.collabChannels) return;
    for (const [key, channel] of this.collabChannels.entries()) {
      try {
        const parts = key.split("-");
        const idA = parts[0];
        const idB = parts[1];
        await channel.permissionOverwrites
          .edit(idA, {
            SendMessages: false,
            ViewChannel: true,
            ReadMessageHistory: true,
          })
          .catch(() => null);
        await channel.permissionOverwrites
          .edit(idB, {
            SendMessages: false,
            ViewChannel: true,
            ReadMessageHistory: true,
          })
          .catch(() => null);
      } catch (e) {
        /* ignore */
      }
    }
  },

  // Sends each player their role and role-specific instructions.
  async sendRoleMessages() {
    const gnosiaPlayers = this.players
      .filter((p) => isGnosiaPlayer(this, p.id))
      .map((p) => p.displayName)
      .join(", ");
    const guardPlayer = this.players
      .filter((p) => this.roles.get(p.id) === ROLE_NAMES.GUARD_DUTY)
      .map((p) => p.displayName)
      .join(", ");

    for (const player of this.players) {
      const role = this.roles.get(player.id);
      const channel = this.privateChannels.get(player.id);

      const emoji = ROLE_EMOJIS[role] ?? "🎭";
      let message = `# ${emoji} Ton rôle est : **${role}**.`;

      // Basic human role with no special ability.
      if (role === ROLE_NAMES.CREW) {
        message += `\nTu est un humain sans capacité. Interdis de mentir sur ton rôle. Débusque et met les Gnosia en biostase.`;
      }

      // Gnosia players know their allies and may fake information roles.
      if (
        role === ROLE_NAMES.GNOSIA ||
        role === ROLE_NAMES.GNOSIA_SENDER
      ) {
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
        message += `\nVous êtes des humains confirmé, si tant est que votre binôme affirme être chargé de garde. Ce dernier etant **${guardPlayer}**`;
      }

      // AC Follower is human to scans but wins with the Gnosia.
      if (role === ROLE_NAMES.AC_FOLLOWER) {
        message +=
          "\nTon but? Aider les Gnosia a prendre le contôle du vaisseau. Mettez le chaos dans les discussion sans vous demasquer. \nSi les roles informations sont dans la partie, usurpez les pour aider les Gnosia. \nVous apparaitrez humain aux scans.";
      }

      // Bug wins alone if still alive when the game ends.
      if (role === ROLE_NAMES.BUG) {
        message +=
          "\nTu gagnes seul si tu es encore vivant quand la partie se termine. \nTu perd si l'ingénieur te scan ou si tu est mis en biostase";
      }

      if (role === ROLE_NAMES.PARASITE) {
        message +=
          "\nChaque nuit, choisis une personne vivante à infecter. Les infectés gardent leur rôle et leur camp et ne transmettent pas l'infection. Si tous les autres survivants sont infectés quand un camp gagne, les infectés gagnent aussi.";
      }

      if (role === ROLE_NAMES.REVOLUTIONARY) {
        message +=
          "\nAprès la première journée, choisis en MP si tu restes équipier, si tu restes humain mais deviens suspect aux scans avec une compétence supplémentaire, ou si tu deviens un ennemi indépendant. La voie suspecte te protège des attaques nocturnes des Gnosia.";
      }

      if (player.id === this.gnosiaSenderId) {
        message +=
          "\nUne seule fois dans la partie, à la place de l'attaque nocturne, tu peux convertir un humain en Gnosia. Il conserve son rôle et ses compétences. Le Bug ne peut pas être converti.";
      }

      await channel.send(message);
      // Include skills information in the private role message
      // Skills are shown in the skill panel messages; avoid sending a duplicate skills message here.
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
        const emoji = ROLE_EMOJIS[role] ?? "🎭";
        return `${emoji} **${role}** x${count}`;
      })
      .join("\n");

    await this.announce(
      `📋 **Informations de partie**\n` +
        `👥 Membres d'équipage dans le vaisseau : **${this.players.length}**\n` +
        `🟥 Nombre de Gnosia : **${this.config.gnosiaCount}**\n\n` +
        `**Rôles présents :**\n${presentRoles}`,
    );
  },
};
