const { ComponentType } = require("discord.js");
const {
  ROLE_NAMES,
  ROLE_EMOJIS,
  isGnosiaPlayer,
} = require("../../roles");
const { audioClip } = require("../tts");

const REQUEST_DURATION_MS = 30_000;
const LIAR_ROLES = new Set([
  ROLE_NAMES.GNOSIA,
  ROLE_NAMES.GNOSIA_SENDER,
  ROLE_NAMES.AC_FOLLOWER,
  ROLE_NAMES.BUG,
]);

// Returns true if the role is considered a liar role for reveal purposes.
function isLiarRole(roleName) {
  return LIAR_ROLES.has(roleName);
}

// Checks whether the given role has already been publicly revealed or claimed.
function hasRoleAlreadyBeenRevealed(game, roleName) {
  if (roleName === ROLE_NAMES.GUARD_DUTY) {
    const guardPairRevealed = (game.summary?.publicReveals ?? []).some(
      (reveal) =>
        reveal.claimedRole === ROLE_NAMES.GUARD_DUTY &&
        reveal.kind === "guard_pair",
    );

    if (guardPairRevealed) return true;

    const claimedGuards = game.claimedRoles?.get?.(ROLE_NAMES.GUARD_DUTY);
    return (claimedGuards?.size ?? 0) >= 2;
  }

  if (roleName === ROLE_NAMES.ENGINEER || roleName === ROLE_NAMES.DOCTOR) {
    const publicClaimExists = (game.summary?.publicReveals ?? []).some(
      (reveal) =>
        reveal.claimedRole === roleName &&
        (reveal.playerId || reveal.playerIds?.length),
    );

    if (publicClaimExists) return true;

    return (game.claimedRoles?.get?.(roleName)?.size ?? 0) > 0;
  }

  return false;
}

// Returns which roles the player can request to be publicly revealed.
function getPresentRevealRoles(game, requesterId) {
  const requesterRole = game.roles.get(requesterId);
  const roles = [];

  const aliveWithRole = (roleName) =>
    game.players.some(
      (player) =>
        game.alive.has(player.id) && game.roles.get(player.id) === roleName,
    );

  if (
    aliveWithRole(ROLE_NAMES.GUARD_DUTY) &&
    requesterRole !== ROLE_NAMES.GUARD_DUTY &&
    !hasRoleAlreadyBeenRevealed(game, ROLE_NAMES.GUARD_DUTY)
  ) {
    roles.push(ROLE_NAMES.GUARD_DUTY);
  }

  if (
    aliveWithRole(ROLE_NAMES.ENGINEER) &&
    requesterRole !== ROLE_NAMES.ENGINEER &&
    !hasRoleAlreadyBeenRevealed(game, ROLE_NAMES.ENGINEER)
  ) {
    roles.push(ROLE_NAMES.ENGINEER);
  }

  if (
    aliveWithRole(ROLE_NAMES.DOCTOR) &&
    requesterRole !== ROLE_NAMES.DOCTOR &&
    !hasRoleAlreadyBeenRevealed(game, ROLE_NAMES.DOCTOR)
  ) {
    roles.push(ROLE_NAMES.DOCTOR);
  }

  return roles;
}

// Checks if the player can trigger a forced reveal during discussion.
function canUse(game, playerId) {
  return (
    game.phase === "discussion" &&
    game.alive.has(playerId) &&
    getPresentRevealRoles(game, playerId).length > 0
  );
}

// Formats a role name with emoji for announcements.
function displayRole(roleName) {
  return `${ROLE_EMOJIS[roleName] ?? "🎭"} **${roleName}**`;
}

// Determines which players can be asked to reveal a given role.
function getEligibleClaimers(game, requestedRole, requesterId) {
  if (requestedRole === ROLE_NAMES.GUARD_DUTY) {
    return game.players.filter(
      (player) =>
        game.alive.has(player.id) &&
        game.roles.get(player.id) === ROLE_NAMES.GUARD_DUTY,
    );
  }

  return game.players.filter((player) => {
    if (!game.alive.has(player.id)) return false;
    if (player.id === requesterId) return false;

    const role = game.roles.get(player.id);

    if (role === requestedRole) return true;
    if (isLiarRole(role) || isGnosiaPlayer(game, player.id)) return true;

    return false;
  });
}

// Finalizes the forced reveal request and announces the resolved result.
async function finishRequest(game, request, reason = "time") {
  if (request.finished) return;
  request.finished = true;
  clearTimeout(request.timeout);

  for (const collector of request.collectors ?? []) {
    collector.stop(reason);
  }

  for (const message of request.messages?.values?.() ?? []) {
    await message.edit({ components: [] }).catch(() => null);
  }

  game.activeSkillRequests?.delete(request.id);

  const requesterName = game.getPlayerName(request.requesterId);
  const roleLabel = displayRole(request.requestedRole);

  if (request.requestedRole === ROLE_NAMES.GUARD_DUTY) {
    const guards = getEligibleClaimers(
      game,
      ROLE_NAMES.GUARD_DUTY,
      request.requesterId,
    );
    const acceptedIds = [...request.answers.entries()]
      .filter(([, accepted]) => accepted)
      .map(([playerId]) => playerId);

    const allGuardsAccepted =
      guards.length === 2 &&
      guards.every((guard) => request.answers.get(guard.id) === true);

    if (allGuardsAccepted) {
      const names = guards
        .map((guard) => `**${guard.displayName}**`)
        .join(" et ");

      await game.leviChannel?.send(
        `${game.getGameRoleMention()} 📣 Révélation forcée de ${roleLabel} : ${names} confirment être le binôme.`,
      );

      await game.tts?.say(
        "La déclaration du binôme Chargé de Garde est confirmée.",
        {
          wait: false,
          audioSegments: [audioClip("phrases", "guard_pair_confirmed")],
        },
      );

      for (const guard of guards) {
        game.revealConsumed?.add?.(guard.id);
        game.rememberClaim(guard.id, ROLE_NAMES.GUARD_DUTY, "forced_reveal", {
          kind: "forced_guard_claim",
          skillSource: "Révélation forcée",
        });
      }

      game.registerSkillUse({
        skillId: "forcedReveal",
        skillName: "Révélation forcée",
        userId: request.requesterId,
        userName: requesterName,
        requestedRole: request.requestedRole,
        result: "confirmed",
        claimers: guards.map((guard) => ({
          id: guard.id,
          name: guard.displayName,
        })),
      });
    } else {
      await game.leviChannel?.send(
        `${game.getGameRoleMention()} 🛡️ Révélation forcée de ${roleLabel} : accord incomplet après 30 secondes, le dévoilement est invalide.`,
      );

      await game.tts?.say(
        "La déclaration du binôme Chargé de Garde n'a pas été validée.",
        {
          wait: false,
          audioSegments: [audioClip("phrases", "guard_pair_rejected")],
        },
      );

      game.registerSkillUse({
        skillId: "forcedReveal",
        skillName: "Révélation forcée",
        userId: request.requesterId,
        userName: requesterName,
        requestedRole: request.requestedRole,
        result: "invalid_guard_agreement",
        acceptedIds,
      });
    }

    await game.refreshRevealPanels?.();
    await game.refreshSkillPanels?.();
    return;
  }

  const claimers = [...request.answers.entries()]
    .filter(([, accepted]) => accepted)
    .map(([playerId]) => game.players.find((player) => player.id === playerId))
    .filter(Boolean);

  if (claimers.length > 0) {
    for (const claimer of claimers) {
      game.revealConsumed?.add?.(claimer.id);
      game.rememberClaim(claimer.id, request.requestedRole, "forced_reveal", {
        kind:
          game.roles.get(claimer.id) === request.requestedRole
            ? "forced_true_role"
            : "forced_fake_role",
        skillSource: "Révélation forcée",
      });
    }

    const names = claimers
      .map((player) => `**${player.displayName}**`)
      .join(", ");

    await game.leviChannel?.send(
      `${game.getGameRoleMention()} 📣 Révélation forcée de ${roleLabel} demandée par **${requesterName}** : ${names} ` +
        `${claimers.length > 1 ? "se déclarent" : "se déclare"} ${roleLabel}.`,
    );

    await game.tts?.say(
      `À la suite de la révélation forcée, ${claimers.length > 1 ? "plusieurs membres de l'équipage revendiquent" : "un membre de l'équipage revendique"} le rôle de ${request.requestedRole}.`,
      {
        wait: false,
        audioSegments: [
          audioClip(
            "phrases",
            claimers.length > 1
              ? "forced_reveal_claims_prefix"
              : "forced_reveal_claim_prefix",
          ),
          audioClip("roles", request.requestedRole),
          audioClip("connectors", "period"),
        ],
      },
    );
  } else {
    await game.leviChannel?.send(
      `${game.getGameRoleMention()} 📣 Révélation forcée de ${roleLabel} demandée par **${requesterName}** : personne ne se déclare après 30 secondes.`,
    );

    await game.tts?.say(
      "Aucun membre de l'équipage ne s'est déclaré à la suite de la révélation forcée.",
      {
        wait: false,
        audioSegments: [audioClip("phrases", "forced_reveal_no_claim")],
      },
    );
  }

  game.registerSkillUse({
    skillId: "forcedReveal",
    skillName: "Révélation forcée",
    userId: request.requesterId,
    userName: requesterName,
    requestedRole: request.requestedRole,
    result: claimers.length > 0 ? "claimed" : "no_claim",
    claimers: claimers.map((player) => ({
      id: player.id,
      name: player.displayName,
      actualRole: game.roles.get(player.id),
    })),
  });

  await game.refreshRevealPanels?.();
  await game.refreshSkillPanels?.();
}

// Handles an individual player's answer to a forced reveal request.
async function answerForcedReveal(
  game,
  interaction,
  requestId,
  playerId,
  accepted,
) {
  const request = game.activeSkillRequests?.get?.(requestId);

  if (!request || request.finished) {
    await interaction
      .reply({
        content: "Cette demande de révélation forcée n’est plus active.",
        flags: 64,
      })
      .catch(() => null);
    return true;
  }

  if (interaction.user.id !== playerId) {
    await interaction
      .reply({ content: "Ce bouton ne t’est pas destiné.", flags: 64 })
      .catch(() => null);
    return true;
  }

  if (!request.eligibleIds?.has?.(playerId)) {
    await interaction
      .reply({
        content:
          "Tu ne fais pas partie des joueurs concernés par cette demande.",
        flags: 64,
      })
      .catch(() => null);
    return true;
  }

  request.answers.set(playerId, accepted);

  await interaction
    .update({
      content: accepted
        ? "✅ Réponse enregistrée : tu acceptes de te déclarer. Résolution à la fin des 30 secondes."
        : "❌ Réponse enregistrée : tu refuses de te déclarer. Résolution à la fin des 30 secondes.",
      components: [],
    })
    .catch(() => null);

  return true;
}

// Starts the forced reveal flow for a selected role during discussion.
async function startForcedReveal(
  game,
  interaction,
  requesterId,
  requestedRole,
) {
  if (interaction.user.id !== requesterId) {
    await interaction.reply({
      content: "Ce menu ne t’est pas destiné.",
      flags: 64,
    });
    return true;
  }

  if (!game.hasSkill(requesterId, "forcedReveal")) {
    await interaction.reply({
      content: "Tu ne possèdes pas ce skill.",
      flags: 64,
    });
    return true;
  }

  const available = getPresentRevealRoles(game, requesterId);
  if (!available.includes(requestedRole)) {
    await interaction.reply({
      content:
        "Ce rôle ne peut pas être demandé : il est absent, déjà révélé, ou c’est ton propre rôle accrédité.",
      flags: 64,
    });
    return true;
  }

  const eligible = getEligibleClaimers(game, requestedRole, requesterId);
  if (eligible.length === 0) {
    await interaction.reply({
      content: "Aucun joueur éligible ne peut répondre à cette demande.",
      flags: 64,
    });
    return true;
  }

  const requestId = `${Date.now()}_${requesterId}`;
  const yesNoRows = (playerId) =>
    game.createSkillVoteRow(
      `gnosiaSkill:${game.gameSessionId}:forcedRevealYes:${requestId}:${playerId}`,
      `gnosiaSkill:${game.gameSessionId}:forcedRevealNo:${requestId}:${playerId}`,
    );

  const request = {
    id: requestId,
    requesterId,
    requestedRole,
    eligibleIds: new Set(eligible.map((player) => player.id)),
    answers: new Map(),
    collectors: [],
    messages: new Map(),
    finished: false,
    timeout: null,
  };

  if (
    requestedRole === ROLE_NAMES.GUARD_DUTY &&
    game.roles.get(requesterId) === ROLE_NAMES.GUARD_DUTY
  ) {
    request.answers.set(requesterId, true);
  }

  game.activeSkillRequests.set(requestId, request);

  const roleLabel = displayRole(requestedRole);
  const requesterName = game.getPlayerName(requesterId);

  await game.leviChannel?.send(
    `${game.getGameRoleMention()} 🧬 **${requesterName}** déclenche une **Révélation forcée** sur ${roleLabel}. ` +
      "Les joueurs concernés ont exactement 30 secondes pour répondre dans leur salon privé.",
  );

  await game.tts?.say(
    `Une révélation forcée concernant le rôle ${requestedRole} a été déclenchée par ${requesterName}.`,
    {
      wait: false,
      audioSegments: [
        audioClip("phrases", "forced_reveal_request_prefix"),
        audioClip("roles", requestedRole),
        audioClip("phrases", "forced_reveal_request_middle"),
        audioClip("names", requesterName),
        audioClip("connectors", "period"),
      ],
    },
  );

  for (const target of eligible) {
    if (request.answers.has(target.id)) continue;

    const channel = game.privateChannels.get(target.id);
    if (!channel) continue;

    const isTruth = game.roles.get(target.id) === requestedRole;
    const content =
      requestedRole === ROLE_NAMES.GUARD_DUTY
        ? `${target} — **Révélation forcée : Chargé de Garde**\n` +
          `**${requesterName}** demande la confirmation du binôme Garde. Les deux Chargés de Garde doivent accepter pour que l’annonce soit valide.\n\n` +
          "⏱️ La résolution aura lieu dans 30 secondes."
        : `${target} — **Révélation forcée : ${requestedRole}**\n` +
          `**${requesterName}** demande si un ${requestedRole} se révèle.\n\n` +
          (isTruth
            ? "Tu possèdes réellement ce rôle. Tu peux accepter de te déclarer ou refuser de te dévoiler."
            : "Tu es un rôle menteur : tu peux usurper ce rôle maintenant ou refuser.") +
          "\n\n⏱️ La résolution aura lieu dans 30 secondes.";

    const message = await channel
      .send({
        content,
        components: [yesNoRows(target.id)],
      })
      .catch(() => null);

    if (!message) continue;

    request.messages.set(target.id, message);

    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: REQUEST_DURATION_MS,
    });

    request.collectors.push(collector);

    collector.on("collect", async (buttonInteraction) => {
      const parts = buttonInteraction.customId.split(":");
      const answerRequestId = parts[3];
      const answerPlayerId = parts[4];
      const accepted = parts[2] === "forcedRevealYes";

      await answerForcedReveal(
        game,
        buttonInteraction,
        answerRequestId,
        answerPlayerId,
        accepted,
      );
    });
  }

  request.timeout = setTimeout(() => {
    finishRequest(game, request, "time").catch(() => null);
  }, REQUEST_DURATION_MS);

  await interaction
    .update({
      content:
        `${interaction.user} — **Révélation forcée**\n` +
        `✅ Demande lancée sur ${roleLabel}. Résolution dans 30 secondes.`,
      components: [],
    })
    .catch(async () => {
      await interaction
        .reply({ content: `Demande lancée sur ${requestedRole}.`, flags: 64 })
        .catch(() => null);
    });

  return true;
}

module.exports = {
  canUse,
  getPresentRevealRoles,
  hasRoleAlreadyBeenRevealed,

  async handleInteraction(game, interaction, parsed) {
    if (
      parsed.action === "forcedRevealYes" ||
      parsed.action === "forcedRevealNo"
    ) {
      const [requestId, playerId] = parsed.payload.split(":");
      const accepted = parsed.action === "forcedRevealYes";
      return answerForcedReveal(
        game,
        interaction,
        requestId,
        playerId,
        accepted,
      );
    }

    if (parsed.action === "forcedRevealOpen") {
      const requesterId = parsed.payload;

      if (interaction.user.id !== requesterId) {
        await interaction.reply({
          content: "Ce bouton ne t’est pas destiné.",
          flags: 64,
        });
        return true;
      }

      const roles = getPresentRevealRoles(game, requesterId);
      if (!roles.length) {
        await interaction.reply({
          content: "Aucun rôle valide à forcer pour le moment.",
          flags: 64,
        });
        return true;
      }

      const row = game.createSkillRoleSelect(
        `gnosiaSkill:${game.gameSessionId}:forcedRevealSelect:${requesterId}`,
        roles,
        "Choisis le rôle à forcer",
      );

      await interaction.update({
        content:
          `${interaction.user} — **Révélation forcée**\n` +
          "Choisis le rôle dont tu veux provoquer la déclaration.",
        components: [row],
      });

      return true;
    }

    if (parsed.action === "forcedRevealSelect") {
      const requesterId = parsed.payload;
      const requestedRole = interaction.values?.[0];
      return startForcedReveal(game, interaction, requesterId, requestedRole);
    }

    return false;
  },
};
