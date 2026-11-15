const {
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} = require("discord.js");

// Returns alive players who can be invited to a collaboration.
function getEligibleTargets(game, requesterId) {
  return game.players.filter((p) => {
    if (!game.alive.has(p.id)) return false;
    if (p.id === requesterId) return false;
    if (game.collaborations?.has(p.id)) return false; // already in collaboration
    return true;
  });
}

// Checks whether the requester can start a collaboration request.
function canUse(game, playerId) {
  return (
    game.phase === "discussion" &&
    game.alive.has(playerId) &&
    !game.collaborations?.has(playerId) &&
    getEligibleTargets(game, playerId).length > 0
  );
}

// Builds a Discord select menu for choosing a collaboration target.
function buildSelectRow(customId, players, placeholder = "Choisis un joueur") {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .addOptions(
        players.map((p) => ({
          label: p.displayName.slice(0, 100),
          value: p.id,
        })),
      ),
  );
}

// Starts a collaboration request by notifying the target player privately.
async function startCollabRequest(game, interaction, requesterId, targetId) {
  if (interaction.user.id !== requesterId) {
    await interaction.reply({
      content: "Ce menu ne t’est pas destiné.",
      flags: 64,
    });
    return true;
  }

  if (!game.alive.has(requesterId) || !game.alive.has(targetId)) {
    await interaction.reply({
      content: "Joueur invalide ou éliminé.",
      flags: 64,
    });
    return true;
  }

  if (
    game.collaborations?.has(requesterId) ||
    game.collaborations?.has(targetId)
  ) {
    await interaction.reply({
      content: "L’un des joueurs est déjà en collaboration.",
      flags: 64,
    });
    return true;
  }

  const requestId = `${Date.now()}_${requesterId}`;

  const privateChannel = game.privateChannels.get(targetId);
  if (!privateChannel) {
    await interaction.reply({
      content: "Salon du joueur introuvable.",
      flags: 64,
    });
    return true;
  }

  const yesId = `gnosiaSkill:${game.gameSessionId}:collabYes:${requestId}:${targetId}`;
  const noId = `gnosiaSkill:${game.gameSessionId}:collabNo:${requestId}:${targetId}`;

  const message = await privateChannel
    .send({
      content: `${game.getPlayerName(targetId)} — **Demande de collaboration**\n**${game.getPlayerName(requesterId)}** te propose une collaboration privée. Acceptes-tu ?`,
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(yesId)
            .setLabel("Accepter")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(noId)
            .setLabel("Refuser")
            .setStyle(ButtonStyle.Secondary),
        ),
      ],
    })
    .catch(() => null);

  if (!message) {
    await interaction.reply({
      content: "Impossible de notifier le joueur.",
      flags: 64,
    });
    return true;
  }

  const collector = message.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 30000,
  });

  const request = {
    id: requestId,
    requesterId,
    targetId,
    message,
    collector,
    finished: false,
  };
  game.activeSkillRequests.set(requestId, request);

  collector.on("collect", async (btn) => {
    const parts = btn.customId.split(":");
    const action = parts[2];
    const answerRequestId = parts[3];
    const answerPlayerId = parts[4];

    if (answerRequestId !== requestId || answerPlayerId !== btn.user.id) {
      await btn.reply({
        content: "Ce bouton ne t’est pas destiné.",
        flags: 64,
      });
      return;
    }

    if (action === "collabYes") {
      // Double-check both are still free
      if (
        !game.alive.has(request.requesterId) ||
        !game.alive.has(request.targetId) ||
        game.collaborations?.has(request.requesterId) ||
        game.collaborations?.has(request.targetId)
      ) {
        await btn
          .update({
            content: "Impossible : l’un des joueurs est devenu indisponible.",
            components: [],
          })
          .catch(() => null);
        request.finished = true;
        game.activeSkillRequests.delete(requestId);
        request.collector.stop("unavailable");
        return;
      }

      // Create collaboration channel
      const playerA = game.players.find((p) => p.id === request.requesterId);
      const playerB = game.players.find((p) => p.id === request.targetId);
      const channel = await game.createCollaborationChannel?.(playerA, playerB);

      // Register collaboration
      game.collaborations.set(playerA.id, playerB.id);
      game.collaborations.set(playerB.id, playerA.id);
      if (channel) {
        const key = [playerA.id, playerB.id].sort().join("-");
        game.collabChannels.set(key, channel);

        // The channel is created with SendMessages disabled by default (see
        // createCollaborationChannel). openCollabChannels() only runs once at
        // the very start of each discussion phase, but this channel can be
        // created mid-discussion, well after that call already happened —
        // so without this, nobody could ever write in it during this turn.
        if (game.phase === "discussion") {
          await channel.permissionOverwrites
            .edit(playerA.id, {
              SendMessages: true,
              ViewChannel: true,
              ReadMessageHistory: true,
            })
            .catch(() => null);
          await channel.permissionOverwrites
            .edit(playerB.id, {
              SendMessages: true,
              ViewChannel: true,
              ReadMessageHistory: true,
            })
            .catch(() => null);
        }
      }

      await btn
        .update({
          content: "✅ Tu as accepté la collaboration.",
          components: [],
        })
        .catch(() => null);
      const requesterChannel = game.privateChannels.get(request.requesterId);
      if (requesterChannel)
        requesterChannel
          .send(
            `${game.getPlayerName(request.requesterId)} — ✅ ${game.getPlayerName(request.targetId)} a accepté la collaboration.`,
          )
          .catch(() => null);

      // Record in summary
      try {
        game.registerSkillUse({
          skillId: "collaboration",
          skillName: "Collaboration",
          userId: request.requesterId,
          userName: game.getPlayerName(request.requesterId),
          targetId: request.targetId,
          targetName: game.getPlayerName(request.targetId),
          result: "accepted",
          channelId: channel?.id ?? null,
        });
      } catch (e) {
        // ignore
      }

      request.finished = true;
      game.activeSkillRequests.delete(requestId);
      request.collector.stop("accepted");
      await game.refreshSkillPanels?.();
      return;
    }

    if (action === "collabNo") {
      await btn
        .update({
          content: "❌ Tu as refusé la collaboration.",
          components: [],
        })
        .catch(() => null);
      const requesterChannel = game.privateChannels.get(request.requesterId);
      if (requesterChannel)
        requesterChannel
          .send(
            `${game.getPlayerName(request.requesterId)} — ❌ ${game.getPlayerName(request.targetId)} a refusé la collaboration.`,
          )
          .catch(() => null);
      // Record refusal in summary
      try {
        game.registerSkillUse({
          skillId: "collaboration",
          skillName: "Collaboration",
          userId: request.requesterId,
          userName: game.getPlayerName(request.requesterId),
          targetId: request.targetId,
          targetName: game.getPlayerName(request.targetId),
          result: "refused",
        });
      } catch (e) {}

      request.finished = true;
      game.activeSkillRequests.delete(requestId);
      request.collector.stop("refused");
      await game.refreshSkillPanels?.();
      return;
    }
  });

  collector.on("end", async () => {
    if (game.activeSkillRequests.get(requestId)) {
      // No response from target
      try {
        game.registerSkillUse({
          skillId: "collaboration",
          skillName: "Collaboration",
          userId: request.requesterId,
          userName: game.getPlayerName(request.requesterId),
          targetId: request.targetId,
          targetName: game.getPlayerName(request.targetId),
          result: "no_response",
        });
      } catch (e) {}

      game.activeSkillRequests.delete(requestId);
      try {
        await message.edit({ components: [] }).catch(() => null);
      } catch {}
    }
  });

  await interaction
    .update({
      content: `${interaction.user} — ✅ Demande de collaboration envoyée à ${game.getPlayerName(targetId)}.`,
      components: [],
    })
    .catch(async () => {
      await interaction
        .reply({ content: "Demande envoyée.", flags: 64 })
        .catch(() => null);
    });

  return true;
}

module.exports = {
  canUse,
  getEligibleTargets,
  startCollabRequest,
  buildSelectRow,
};
