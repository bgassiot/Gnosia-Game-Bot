const {
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} = require("discord.js");
const { audioClip } = require("../tts");

// Returns alive players who can be targeted by a no-vote proposal.
function getEligibleTargets(game, requesterId) {
  return game.players.filter(
    (player) => game.alive.has(player.id) && player.id !== requesterId,
  );
}

// Checks if the player can propose a no-vote during discussion.
function canUse(game, playerId) {
  return (
    game.phase === "discussion" &&
    game.alive.has(playerId) &&
    getEligibleTargets(game, playerId).length > 0
  );
}

// Builds the private target selector for a no-vote proposal.
function buildSelectRow(
  customId,
  players,
  placeholder = "Ne pas voter — sélectionne un joueur",
) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .addOptions(
        players.map((player) => ({
          label: player.displayName.slice(0, 100),
          value: player.id,
        })),
      ),
  );
}

// Resolves the no-vote skill request and applies the result.
async function finishRequest(game, request, reason = "time") {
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

  const aliveCount = game.getAlivePlayers().length;
  const majority = Math.floor(aliveCount / 2) + 1;
  const yes = [...request.answers.values()].filter(Boolean).length;
  const no = [...request.answers.values()].filter(
    (answer) => answer === false,
  ).length;
  const requesterName = game.getPlayerName(request.requesterId);
  const targetName = game.getPlayerName(request.targetId);
  const targetLabel = `**${targetName}**`;

  if (!game.alive.has(request.targetId)) {
    await game.leviChannel?.send(
      `${game.getGameRoleMention()} 🚫 La proposition de ne pas voter est annulée : la cible n’est plus vivante.`,
    );
    game.registerSkillUse({
      skillId: "noVote",
      skillName: "Ne pas voter",
      userId: request.requesterId,
      userName: requesterName,
      targetId: request.targetId,
      targetName,
      result: "invalid_target",
      yes,
      no,
    });
    await game.refreshSkillPanels?.();
    return;
  }

  if (yes >= majority) {
    game.voteExclusions = game.voteExclusions ?? new Set();
    game.voteExclusions.add(request.targetId);

    await game.leviChannel?.send(
      `${game.getGameRoleMention()} 🚫 **${requesterName}** propose de ne pas voter pour ${targetLabel}. ` +
        `La majorité est atteinte : ${targetLabel} est exclu du prochain vote.`,
    );

    await game.tts?.say(
      `La majorité a décidé d'exclure ${targetName} du prochain vote.`,
      {
        wait: false,
        audioSegments: [
          audioClip("phrases", "no_vote_accepted_prefix"),
          audioClip("names", targetName),
          audioClip("phrases", "no_vote_accepted_suffix"),
        ],
      },
    );

    game.registerSkillUse({
      skillId: "noVote",
      skillName: "Ne pas voter",
      userId: request.requesterId,
      userName: requesterName,
      targetId: request.targetId,
      targetName,
      result: "blocked",
      yes,
      no,
    });
  } else {
    await game.leviChannel?.send(
      `${game.getGameRoleMention()} 🚫 Proposition de ne pas voter de **${requesterName}** refusée. ` +
        `La majorité n’a pas été atteinte (${yes} oui, ${no} non).`,
    );

    await game.tts?.say(
      "La majorité a rejeté la proposition de ne pas voter.",
      {
        wait: false,
        audioSegments: [audioClip("phrases", "no_vote_rejected")],
      },
    );

    game.registerSkillUse({
      skillId: "noVote",
      skillName: "Ne pas voter",
      userId: request.requesterId,
      userName: requesterName,
      targetId: request.targetId,
      targetName,
      result: "failed",
      yes,
      no,
    });
  }

  await game.refreshSkillPanels?.();
}

// Starts the no-vote proposal and sends private votes to alive players.
async function startNoVote(game, interaction, requesterId, targetId) {
  if (interaction.user.id !== requesterId) {
    await interaction.reply({
      content: "Ce menu ne t’est pas destiné.",
      flags: 64,
    });
    return true;
  }

  if (!game.hasSkill(requesterId, "noVote")) {
    await interaction.reply({
      content: "Tu ne possèdes pas ce skill.",
      flags: 64,
    });
    return true;
  }

  if (!game.alive.has(targetId) || targetId === requesterId) {
    await interaction.reply({ content: "Cible invalide.", flags: 64 });
    return true;
  }

  const target = game.players.find((player) => player.id === targetId);
  if (!target) {
    await interaction.reply({ content: "Cible introuvable.", flags: 64 });
    return true;
  }

  const alivePlayers = game.getAlivePlayers();
  const requestId = `${Date.now()}_${requesterId}`;
  const request = {
    id: requestId,
    requesterId,
    targetId,
    answers: new Map(),
    collectors: [],
    messages: new Map(),
    finished: false,
    timeout: null,
  };

  request.answers.set(requesterId, true);
  game.activeSkillRequests.set(requestId, request);

  const requesterName = game.getPlayerName(requesterId);
  const targetName = game.getPlayerName(targetId);
  const majority = Math.floor(alivePlayers.length / 2) + 1;

  await game.leviChannel?.send(
    `${game.getGameRoleMention()} 🚫 **${requesterName}** propose de ne pas voter pour **${targetName}**. ` +
      `Majorité requise : **${majority}/${alivePlayers.length}**.`,
  );

  await game.tts?.say(
    `Une proposition visant à exclure ${targetName} du prochain vote a été soumise par ${requesterName}.`,
    {
      wait: false,
      audioSegments: [
        audioClip("phrases", "no_vote_proposal_prefix"),
        audioClip("names", targetName),
        audioClip("phrases", "no_vote_proposal_middle"),
        audioClip("names", requesterName),
        audioClip("connectors", "period"),
      ],
    },
  );

  for (const voter of alivePlayers) {
    if (voter.id === requesterId) continue;

    const channel = game.privateChannels.get(voter.id);
    if (!channel) continue;

    const yesId = `gnosiaSkill:${game.gameSessionId}:noVoteYes:${requestId}:${voter.id}`;
    const noId = `gnosiaSkill:${game.gameSessionId}:noVoteNo:${requestId}:${voter.id}`;
    const message = await channel
      .send({
        content:
          `${voter} — **Ne pas voter**
` +
          `**${requesterName}** propose que **${targetName}** ne soit pas éligible au prochain vote.

` +
          "Ton avis compte pour la majorité.",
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

    if (!message) continue;

    request.messages.set(voter.id, message);

    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: 30000,
    });

    request.collectors.push(collector);

    collector.on("collect", async (buttonInteraction) => {
      const parts = buttonInteraction.customId.split(":");
      const answerRequestId = parts[3];
      const voterId = parts[4];
      const accepted = parts[2] === "noVoteYes";

      if (
        answerRequestId !== requestId ||
        voterId !== buttonInteraction.user.id
      ) {
        await buttonInteraction.reply({
          content: "Ce bouton ne t’est pas destiné.",
          flags: 64,
        });
        return;
      }

      request.answers.set(voterId, accepted);

      await buttonInteraction
        .update({
          content: accepted
            ? "✅ Vote enregistré : tu acceptes de ne pas voter pour cette cible."
            : "❌ Vote enregistré : tu refuses de ne pas voter pour cette cible.",
          components: [],
        })
        .catch(() => null);

      const yesCount = [...request.answers.values()].filter(Boolean).length;
      const noCount = [...request.answers.values()].filter(
        (answer) => answer === false,
      ).length;
      const currentAlive = game.getAlivePlayers().length;
      const currentMajority = Math.floor(currentAlive / 2) + 1;

      if (
        yesCount >= currentMajority ||
        noCount >= currentMajority ||
        request.answers.size >= currentAlive
      ) {
        await finishRequest(game, request, "majority_reached");
      }
    });
  }

  request.timeout = setTimeout(() => {
    finishRequest(game, request, "time").catch(() => null);
  }, 30000);

  await interaction
    .update({
      content: `${interaction.user} — **Ne pas voter** envoyé pour ${target.displayName}.`,
      components: [],
    })
    .catch(async () => {
      await interaction
        .reply({ content: "Proposition envoyée.", flags: 64 })
        .catch(() => null);
    });

  return true;
}

module.exports = {
  canUse,
  getEligibleTargets,
  buildSelectRow,
  startNoVote,
};
