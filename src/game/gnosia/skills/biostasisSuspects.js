const { ComponentType } = require("discord.js");
const { ROLE_NAMES, ROLE_EMOJIS } = require("../../roles");
const { audioClip } = require("../tts");

const REQUEST_DURATION_MS = 30_000;
const TARGET_ROLES = [ROLE_NAMES.ENGINEER, ROLE_NAMES.DOCTOR];

// Returns which claimed roles are currently available for biostasis voting.
function getAvailableClaimedRoles(game) {
  if (!game.claimedRoles) game.rebuildClaimsFromSummary?.();

  return TARGET_ROLES.filter(
    (roleName) => game.getAliveClaimantsForRole(roleName).length > 0,
  );
}

// Checks whether the skill can be used by this player during discussion.
function canUse(game, playerId) {
  return (
    game.phase === "discussion" &&
    game.alive.has(playerId) &&
    getAvailableClaimedRoles(game).length > 0
  );
}

// Formats a role name with its emoji for display.
function displayRole(roleName) {
  return `${ROLE_EMOJIS[roleName] ?? "🎭"} **${roleName}**`;
}

// Eliminates all alive claimants for a given role and stores biostasis state.
async function putClaimantsInBiostasis(game, roleName, claimants) {
  const eliminated = [];

  for (const player of claimants) {
    if (!game.alive.has(player.id)) continue;

    game.lastBiostasisId = player.id;

    if (typeof game.eliminatePlayer === "function") {
      await game.eliminatePlayer(player.id, "skill_biostasis_suspects");
    } else {
      game.alive.delete(player.id);
      game.eliminated.add(player.id);

      await game.lockEliminatedPlayerChannels?.(player.id);
      await game.stripRevealPanel?.(player.id);
      await game.stripSkillPanel?.(player.id);
      await player.voice?.setMute(true).catch(() => null);
    }

    eliminated.push(player);
  }

  return eliminated;
}

// Resolves the biostasis vote, ends the request, and announces the result.
async function finishVote(game, request, reason = "time") {
  if (request.finished) return;
  request.finished = true;
  clearTimeout(request.timeout);

  for (const collector of request.collectors) {
    collector.stop(reason);
  }

  game.activeSkillRequests?.delete(request.id);

  const aliveCount = game.getAlivePlayers().length;
  const majority = Math.floor(aliveCount / 2) + 1;
  const yes = [...request.answers.values()].filter(Boolean).length;
  const no = [...request.answers.values()].filter(
    (answer) => answer === false,
  ).length;
  const requesterName = game.getPlayerName(request.requesterId);
  const roleLabel = displayRole(request.roleName);
  const claimants = game.getAliveClaimantsForRole(request.roleName);

  if (yes >= majority && claimants.length > 0) {
    const eliminatedClaimants = await putClaimantsInBiostasis(
      game,
      request.roleName,
      claimants,
    );

    const names = eliminatedClaimants
      .map((player) => `**${player.displayName}**`)
      .join(", ");

    await game.leviChannel?.send(
      `${game.getGameRoleMention()} 🧊 **Biostase des suspects acceptée** pour ${roleLabel} ` +
        `(${yes}/${aliveCount}). Sont mis en biostase : ${names}.\n` +
        "La journée se termine immédiatement.",
    );

    await game.tts?.say(
      `La majorité a validé la mise en biostase des suspects revendiquant le rôle de ${request.roleName}.`,
      {
        audioSegments: [
          audioClip("phrases", "suspect_biostasis_accepted_prefix"),
          audioClip("roles", request.roleName),
          audioClip("connectors", "period"),
        ],
      },
    );

    game.registerSkillUse({
      skillId: "biostasisSuspects",
      skillName: "Biostaser les suspects",
      userId: request.requesterId,
      userName: requesterName,
      targetClaimedRole: request.roleName,
      result: "accepted",
      yes,
      no,
      majority,
      biostasis: eliminatedClaimants.map((player) => ({
        id: player.id,
        name: player.displayName,
        actualRole: game.roles.get(player.id),
      })),
    });

    const victoryReached = await game.checkVictory?.();

    if (!victoryReached && !game.finished) {
      game.skipCurrentPhase?.();
      game.phaseSignal?.emit?.("skip");
    } else {
      game.phaseSignal?.emit?.("skip");
    }
  } else {
    await game.leviChannel?.send(
      `${game.getGameRoleMention()} 🧊 **Biostase des suspects refusée** pour ${roleLabel} ` +
        `(${yes} oui / ${no} non, majorité requise : ${majority}). La discussion continue.`,
    );

    await game.tts?.say(
      "La majorité a rejeté la proposition de biostase des suspects.",
      {
        wait: false,
        audioSegments: [audioClip("phrases", "suspect_biostasis_rejected")],
      },
    );

    game.registerSkillUse({
      skillId: "biostasisSuspects",
      skillName: "Biostaser les suspects",
      userId: request.requesterId,
      userName: requesterName,
      targetClaimedRole: request.roleName,
      result: claimants.length ? "refused" : "no_claimants",
      yes,
      no,
      majority,
    });
  }

  await game.refreshSkillPanels?.();
}

// Initiates the biostasis suspects vote when the skill is used.
async function startBiostasisVote(game, interaction, requesterId, roleName) {
  if (interaction.user.id !== requesterId) {
    await interaction.reply({
      content: "Ce menu ne t’est pas destiné.",
      flags: 64,
    });
    return true;
  }

  if (!game.hasSkill(requesterId, "biostasisSuspects")) {
    await interaction.reply({
      content: "Tu ne possèdes pas ce skill.",
      flags: 64,
    });
    return true;
  }

  const availableRoles = getAvailableClaimedRoles(game);
  if (!availableRoles.includes(roleName)) {
    await interaction.reply({
      content: "Aucun joueur vivant ne revendique ce rôle pour le moment.",
      flags: 64,
    });
    return true;
  }

  const claimants = game.getAliveClaimantsForRole(roleName);
  const alivePlayers = game.getAlivePlayers();
  const requestId = `${Date.now()}_${requesterId}`;
  const request = {
    id: requestId,
    requesterId,
    roleName,
    answers: new Map(),
    collectors: [],
    finished: false,
    timeout: null,
  };

  game.activeSkillRequests.set(requestId, request);

  // Count requester's vote as a yes immediately.
  request.answers.set(requesterId, true);

  const claimantNames = claimants
    .map((player) => `**${player.displayName}**`)
    .join(", ");
  const roleLabel = displayRole(roleName);
  const requesterName = game.getPlayerName(requesterId);
  const majority = Math.floor(alivePlayers.length / 2) + 1;

  await game.leviChannel?.send(
    `${game.getGameRoleMention()} 🧊 **${requesterName}** demande la biostase de tous les suspects déclarés ${roleLabel}.\n` +
      `Suspects actuels : ${claimantNames}.\n` +
      `Majorité requise : **${majority}/${alivePlayers.length}**. Les joueurs votent en MP.`,
  );

  await game.tts?.say(
    `Une proposition de mise en biostase des joueurs revendiquant le rôle de ${roleName} a été soumise par ${requesterName}.`,
    {
      wait: false,
      audioSegments: [
        audioClip("phrases", "suspect_biostasis_proposal_prefix"),
        audioClip("roles", roleName),
        audioClip("phrases", "suspect_biostasis_proposal_middle"),
        audioClip("names", requesterName),
        audioClip("connectors", "period"),
      ],
    },
  );

  for (const voter of alivePlayers) {
    if (voter.id === requesterId) {
      // requester already voted yes, skip sending them the MP vote message
      continue;
    }
    const channel = game.privateChannels.get(voter.id);
    if (!channel) continue;

    const yesId = `gnosiaSkill:${game.gameSessionId}:biostasisYes:${requestId}:${voter.id}`;
    const noId = `gnosiaSkill:${game.gameSessionId}:biostasisNo:${requestId}:${voter.id}`;

    const message = await channel
      .send({
        content:
          `${voter} — **Vote de skill : Biostaser les suspects**\n` +
          `**${requesterName}** propose de mettre en biostase tous les joueurs qui revendiquent ${roleLabel}.\n\n` +
          `Suspects : ${claimantNames}\n\n` +
          "⚠️ Accepter peut éliminer un Gnosia ou un ennemi ayant menti, mais peut aussi mettre en biostase le vrai détenteur du rôle.",
        components: [game.createSkillVoteRow(yesId, noId)],
      })
      .catch(() => null);

    if (!message) continue;

    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: REQUEST_DURATION_MS,
    });

    request.collectors.push(collector);

    collector.on("collect", async (buttonInteraction) => {
      const parts = buttonInteraction.customId.split(":");
      const answerRequestId = parts[3];
      const voterId = parts[4];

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

      const accepted = parts[2] === "biostasisYes";
      request.answers.set(buttonInteraction.user.id, accepted);

      await buttonInteraction
        .update({
          content: accepted
            ? "✅ Vote enregistré : tu acceptes la biostase des suspects."
            : "❌ Vote enregistré : tu refuses la biostase des suspects.",
          components: [],
        })
        .catch(() => null);

      const yes = [...request.answers.values()].filter(Boolean).length;
      const no = [...request.answers.values()].filter(
        (answer) => answer === false,
      ).length;
      const currentAlive = game.getAlivePlayers().length;
      const currentMajority = Math.floor(currentAlive / 2) + 1;

      if (
        yes >= currentMajority ||
        no >= currentMajority ||
        request.answers.size >= currentAlive
      ) {
        await finishVote(game, request, "majority_reached");
      }
    });
  }

  request.timeout = setTimeout(() => {
    finishVote(game, request, "time").catch(() => null);
  }, REQUEST_DURATION_MS);

  await interaction
    .update({
      content:
        `${interaction.user} — **Biostaser les suspects**\n` +
        `✅ Vote lancé pour les suspects déclarés ${roleLabel}.`,
      components: [],
    })
    .catch(async () => {
      await interaction
        .reply({ content: "Vote lancé.", flags: 64 })
        .catch(() => null);
    });

  return true;
}

module.exports = {
  canUse,

  getAvailableClaimedRoles,

  async handleInteraction(game, interaction, parsed) {
    if (parsed.action === "biostasisOpen") {
      const requesterId = parsed.payload;

      if (interaction.user.id !== requesterId) {
        await interaction.reply({
          content: "Ce bouton ne t’est pas destiné.",
          flags: 64,
        });
        return true;
      }

      const roles = getAvailableClaimedRoles(game);
      if (!roles.length) {
        await interaction.reply({
          content:
            "Aucun Ingénieur ou Docteur revendiqué vivant pour le moment.",
          flags: 64,
        });
        return true;
      }

      const row = game.createSkillRoleSelect(
        `gnosiaSkill:${game.gameSessionId}:biostasisSelect:${requesterId}`,
        roles,
        "Choisis les suspects à biostaser",
      );

      await interaction.update({
        content:
          `${interaction.user} — **Biostaser les suspects**\n` +
          "Choisis le rôle revendiqué à viser.",
        components: [row],
      });

      return true;
    }

    if (parsed.action === "biostasisSelect") {
      const requesterId = parsed.payload;
      const roleName = interaction.values?.[0];
      return startBiostasisVote(game, interaction, requesterId, roleName);
    }

    return false;
  },
};
