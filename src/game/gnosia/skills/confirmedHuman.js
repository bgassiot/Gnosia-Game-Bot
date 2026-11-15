const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} = require("discord.js");
const { ROLE_NAMES, isGnosiaPlayer } = require("../../roles");
const { audioClip } = require("../tts");

// Request private confirmations from the other living players, then report impressions to the requester.
const REQUEST_DURATION_MS = 30_000;
const LIAR_ROLES = new Set([
  ROLE_NAMES.GNOSIA,
  ROLE_NAMES.GNOSIA_SENDER,
  ROLE_NAMES.AC_FOLLOWER,
  ROLE_NAMES.BUG,
]);

function canUse(game, playerId) {
  return (
    game.phase === "discussion" &&
    game.alive.has(playerId) &&
    !game.confirmedHumanUsedToday
  );
}

// This is intentionally uncertain: the skill gives an impression, never the target's true role.
function getImpression(roleName, convertedGnosia = false) {
  const value = Math.random() * 100;
  const liar = convertedGnosia || LIAR_ROLES.has(roleName);

  if (liar) {
    if (value < 65) return "Semble sincère";
    if (value < 80) return "Semble suspect";
    return "Impossible à lire";
  }

  if (value < 80) return "Semble sincère";
  if (value < 85) return "Semble suspect";
  return "Impossible à lire";
}

function buildButton(customId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(customId)
      .setLabel("Confirmé humain")
      .setStyle(ButtonStyle.Primary),
  );
}

async function finishConfirmation(game, request, reason = "time") {
  if (request.finished) return;
  request.finished = true;
  clearTimeout(request.timeout);

  for (const collector of request.collectors) {
    collector.stop(reason);
  }

  for (const message of request.messages.values()) {
    await message.edit({ components: [] }).catch(() => null);
  }

  game.activeSkillRequests?.delete(request.id);

  const requesterChannel = game.privateChannels.get(request.requesterId);
  const requesterName = game.getPlayerName(request.requesterId);

  const expectedPlayers = request.targetIds
    .map((id) => game.players.find((player) => player.id === id))
    .filter(Boolean);

  const lines = expectedPlayers.map((player) => {
    const answer = request.answers.get(player.id);
    if (answer === true) {
      const impression =
        request.impressions.get(player.id) ?? "Impossible à lire";
      return `• **${player.displayName}** a confirmé : ${impression}.`;
    }

    if (answer === false) {
      return `• **${player.displayName}** a refusé de répondre.`;
    }

    return `• **${player.displayName}** n’a pas répondu.`;
  });

  const summary =
    `**Résultat de la confirmation d’humanité de ${requesterName}**\n` +
    lines.join("\n");

  if (requesterChannel) {
    await requesterChannel.send({ content: summary }).catch(() => null);
  } else {
    await game.leviChannel?.send(summary).catch(() => null);
  }

  game.registerSkillUse({
    skillId: "confirmedHuman",
    skillName: "Confirmé humain",
    userId: request.requesterId,
    userName: requesterName,
    result: reason === "time" ? "timeout" : "completed",
    details: lines,
  });

  await game.tts?.say(
    "Les résultats de la confirmation d'humanité sont disponibles. Vous pouvez les consulter.",
    {
      wait: false,
      audioSegments: [audioClip("phrases", "human_confirmation_results")],
    },
  );

  await game.refreshSkillPanels?.();
}

async function startHumanConfirmation(game, interaction, requesterId) {
  if (interaction.user.id !== requesterId) {
    await interaction.reply({
      content: "Ce bouton ne t’est pas destiné.",
      flags: 64,
    });
    return true;
  }

  if (!game.hasSkill(requesterId, "confirmedHuman")) {
    await interaction.reply({
      content: "Tu ne possèdes pas ce skill.",
      flags: 64,
    });
    return true;
  }

  if (game.confirmedHumanUsedToday) {
    await interaction.reply({
      content: "Ce skill a déjà été utilisé aujourd’hui.",
      flags: 64,
    });
    return true;
  }

  const alivePlayers = game.getAlivePlayers();
  const voters = alivePlayers.filter((player) => player.id !== requesterId);
  if (voters.length === 0) {
    await interaction.reply({
      content: "Il n’y a personne d’autre à interroger.",
      flags: 64,
    });
    return true;
  }

  game.confirmedHumanUsedToday = true;

  const requestId = `${Date.now()}_${requesterId}`;
  const request = {
    id: requestId,
    requesterId,
    targetIds: [],
    answers: new Map(),
    impressions: new Map(),
    collectors: [],
    messages: new Map(),
    finished: false,
    timeout: null,
  };

  game.activeSkillRequests.set(requestId, request);

  const requesterName = game.getPlayerName(requesterId);

  await game.leviChannel
    ?.send(
      `${game.getGameRoleMention()} 🔎 **${requesterName}** lance une confirmation d’humanité. ` +
        "Les joueurs répondent en MP.",
    )
    .catch(() => null);

  await game.tts?.say(
    `Une confirmation d'humanité a été lancée par ${requesterName}.`,
    {
      wait: false,
      audioSegments: [
        audioClip("phrases", "human_confirmation_prefix"),
        audioClip("names", requesterName),
        audioClip("connectors", "period"),
      ],
    },
  );

  for (const voter of voters) {
    const channel = game.privateChannels.get(voter.id);
    if (!channel) continue;

    const yesId = `gnosiaSkill:${game.gameSessionId}:confirmedHumanYes:${requestId}:${voter.id}`;
    const noId = `gnosiaSkill:${game.gameSessionId}:confirmedHumanNo:${requestId}:${voter.id}`;

    const message = await channel
      .send({
        content:
          `${voter} — **Confirmation d’humanité**\n` +
          `**${requesterName}** te demande de confirmer si tu es humain.

` +
          "Choisis une option ci-dessous.",
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(yesId)
              .setLabel("Je suis humain")
              .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
              .setCustomId(noId)
              .setLabel("Je refuse de répondre")
              .setStyle(ButtonStyle.Secondary),
          ),
        ],
      })
      .catch(() => null);

    if (!message) continue;

    request.targetIds.push(voter.id);
    request.messages.set(voter.id, message);

    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: REQUEST_DURATION_MS,
    });

    request.collectors.push(collector);

    collector.on("collect", async (buttonInteraction) => {
      const parts = buttonInteraction.customId.split(":");
      const answerRequestId = parts[3];
      const answerPlayerId = parts[4];
      const confirmed = parts[2] === "confirmedHumanYes";

      if (
        answerRequestId !== requestId ||
        answerPlayerId !== buttonInteraction.user.id
      ) {
        await buttonInteraction.reply({
          content: "Ce bouton ne t’est pas destiné.",
          flags: 64,
        });
        return;
      }

      request.answers.set(buttonInteraction.user.id, confirmed);
      if (confirmed) {
        request.impressions.set(
          buttonInteraction.user.id,
          getImpression(
            game.roles.get(buttonInteraction.user.id),
            isGnosiaPlayer(game, buttonInteraction.user.id),
          ),
        );
      }

      await buttonInteraction
        .update({
          content: confirmed
            ? "✅ Réponse enregistrée : tu confirmes être humain."
            : "❌ Réponse enregistrée : tu refuses de répondre.",
          components: [],
        })
        .catch(() => null);

      if (!confirmed) {
        const requesterChannel = game.privateChannels.get(request.requesterId);
        const voterName = game.getPlayerName(buttonInteraction.user.id);
        const refusalMessage = `**${voterName}** a refusé de confirmer son humanité.`;
        if (requesterChannel) {
          await requesterChannel
            .send({ content: refusalMessage })
            .catch(() => null);
        } else {
          await game.leviChannel?.send(refusalMessage).catch(() => null);
        }
      }

      if (request.answers.size >= request.targetIds.length) {
        await finishConfirmation(game, request, "completed");
      }
    });
  }

  if (request.targetIds.length === 0) {
    game.confirmedHumanUsedToday = false;
    game.activeSkillRequests.delete(requestId);

    await interaction
      .reply({
        content:
          "Impossible de contacter les joueurs en MP. Le skill n’a pas été activé.",
        flags: 64,
      })
      .catch(() => null);

    return true;
  }

  request.timeout = setTimeout(() => {
    finishConfirmation(game, request, "time").catch(() => null);
  }, REQUEST_DURATION_MS);

  await interaction
    .update({
      content: `${interaction.user} — **Confirmé humain** lancé. Les joueurs répondent en MP.`,
      components: [],
    })
    .catch(async () => {
      await interaction
        .reply({ content: "Confirmé humain lancé.", flags: 64 })
        .catch(() => null);
    });

  return true;
}

module.exports = {
  canUse,
  buildButton,
  startHumanConfirmation,
};
