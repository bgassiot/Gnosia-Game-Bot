const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
} = require("discord.js");

const { ROLE_NAMES, ROLE_EMOJIS, isGnosiaPlayer } = require("../roles");

const PREFIX = "gnosiaReveal";

// Builds a custom ID for reveal interaction buttons and menus.
function buildCustomId(game, action, subjectId) {
  return `${PREFIX}:${game.gameSessionId}:${action}:${subjectId}`;
}

// Parses a reveal custom ID into session, action, and subject components.
function parseRevealCustomId(customId) {
  if (!customId.startsWith(`${PREFIX}:`)) return null;
  const parts = customId.split(":");
  if (parts.length < 4) return null;
  const sessionId = parts[1];
  const action = parts[2];
  const subjectId = parts.slice(3).join(":");
  return { sessionId, action, subjectId };
}

// Formats a role claim label with its emoji.
function roleClaimLine(roleName) {
  const emoji = ROLE_EMOJIS[roleName] ?? "🎭";
  return `${emoji} **${roleName}**`;
}

module.exports = {
  async refreshRevealPanels() {
    if (this.phase !== "discussion") return;

    for (const player of this.players) {
      if (!this.alive.has(player.id)) continue;

      const role = this.roles.get(player.id);
      if (role === ROLE_NAMES.CREW || role === ROLE_NAMES.GUARDIAN) continue;

      const channel = this.privateChannels.get(player.id);
      if (!channel) continue;

      const mention = `${player}`;
      const pending = this.guardRevealPending;
      let rows = this.buildRevealComponentsForPlayer(player.id, role);
      const consumed = this.revealConsumed.has(player.id);

      let content = `${mention} — **Dévoilement public** (phase de discussion uniquement)\n`;
      if (consumed) {
        content += "✅ Tu as déjà utilisé ton dévoilement pour cette partie.";
      } else if (
        pending?.initiatorId === player.id &&
        role === ROLE_NAMES.GUARD_DUTY
      ) {
        content +=
          "⏳ Ta demande de dévoilement **Chargé de Garde** est en attente de la réponse de ton binôme.";
        rows = [];
      } else if (
        pending?.partnerId === player.id &&
        role === ROLE_NAMES.GUARD_DUTY
      ) {
        content +=
          "⏳ **Réponds au message avec boutons** ci-dessus pour accepter ou refuser le dévoilement Garde.";
        rows = [];
      } else if (rows.length === 0) {
        content += "Ton rôle ne propose pas de dévoilement ici.";
      } else if (role === ROLE_NAMES.GUARD_DUTY) {
        content +=
          "Tu peux demander à ton binôme de vous annoncer comme Chargés de Garde. ";
        content +=
          "Seul un accord bilatéral donnera lieu à une annonce publique.";
      } else {
        content +=
          "Tu peux t’afficher (ou simuler un rôle d’information) **une seule fois** dans la partie. " +
          "L’équipage sera prévenu dans le salon Levi — cela ne prouve pas que tu dis la vérité.";
      }

      const components = consumed || rows.length === 0 ? [] : rows;
      const existing = this.revealPanelMessages.get(player.id);

      try {
        if (existing) {
          await existing.edit({ content, components });
        } else {
          const msg = await channel.send({ content, components });
          this.revealPanelMessages.set(player.id, msg);
        }
      } catch (e) {
        const msg = await channel
          .send({ content, components })
          .catch(() => null);
        if (msg) this.revealPanelMessages.set(player.id, msg);
      }
    }
  },

  async disableRevealPanels() {
    if (this.guardRevealPending) {
      await this.cancelPendingGuardReveal(
        "La phase de discussion est terminée.",
      );
    }

    for (const player of this.players) {
      const msg = this.revealPanelMessages.get(player.id);
      if (!msg) continue;

      try {
        await msg.edit({
          content:
            `${player} — **Dévoilement public**\n` +
            "⏸️ Disponible pendant la **prochaine** phase de discussion (jour).",
          components: [],
        });
      } catch {
        /* ignore */
      }
    }
  },

  async stripRevealPanel(playerId) {
    const msg = this.revealPanelMessages.get(playerId);
    if (!msg) return;
    try {
      const name = this.getPlayerName(playerId);
      await msg.edit({
        content: `**${name}** — Tu es éliminé : plus de dévoilement.`,
        components: [],
      });
    } catch {
      /* ignore */
    }
  },

  // Returns reveal buttons available for a player based on their role.
  buildRevealComponentsForPlayer(playerId, role) {
    if (this.revealConsumed.has(playerId)) return [];

    const rows = [];

    if (role === ROLE_NAMES.ENGINEER || role === ROLE_NAMES.DOCTOR) {
      rows.push(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(buildCustomId(this, "trueRole", playerId))
            .setLabel(`Me dévoiler (${role})`)
            .setStyle(ButtonStyle.Primary),
        ),
      );
      return rows;
    }

    if (
      role === ROLE_NAMES.GNOSIA ||
      role === ROLE_NAMES.GNOSIA_SENDER ||
      role === ROLE_NAMES.BUG ||
      role === ROLE_NAMES.AC_FOLLOWER
    ) {
      const buttons = [];
      if (this.config?.options?.engineer) {
        // Do not show usurp button if this player already claimed Engineer
        const alreadyClaimedEngineer = this.claimedRoles
          ?.get?.(ROLE_NAMES.ENGINEER)
          ?.has?.(playerId);
        if (!alreadyClaimedEngineer) {
          buttons.push(
            new ButtonBuilder()
              .setCustomId(
                buildCustomId(
                  this,
                  "fakeRole",
                  `${playerId}:${ROLE_NAMES.ENGINEER}`,
                ),
              )
              .setLabel(`Usurper : ${ROLE_NAMES.ENGINEER}`)
              .setStyle(ButtonStyle.Primary),
          );
        }
      }
      if (this.config?.options?.doctor) {
        // Do not show usurp button if this player already claimed Doctor
        const alreadyClaimedDoctor = this.claimedRoles
          ?.get?.(ROLE_NAMES.DOCTOR)
          ?.has?.(playerId);
        if (!alreadyClaimedDoctor) {
          buttons.push(
            new ButtonBuilder()
              .setCustomId(
                buildCustomId(
                  this,
                  "fakeRole",
                  `${playerId}:${ROLE_NAMES.DOCTOR}`,
                ),
              )
              .setLabel(`Usurper : ${ROLE_NAMES.DOCTOR}`)
              .setStyle(ButtonStyle.Success),
          );
        }
      }

      if (buttons.length === 0) return [];

      rows.push(new ActionRowBuilder().addComponents(...buttons));
      return rows;
    }

    if (role === ROLE_NAMES.GUARD_DUTY) {
      const pending = this.guardRevealPending;
      if (
        pending &&
        (pending.initiatorId === playerId || pending.partnerId === playerId)
      ) {
        return [];
      }
      rows.push(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(buildCustomId(this, "guardRequest", playerId))
            .setLabel("Demander le dévoilement binôme (Garde)")
            .setStyle(ButtonStyle.Danger),
        ),
      );
      return rows;
    }

    return [];
  },

  getGuardPartnerId(playerId) {
    const guards = this.players.filter(
      (p) =>
        this.alive.has(p.id) && this.roles.get(p.id) === ROLE_NAMES.GUARD_DUTY,
    );
    if (guards.length !== 2) return null;
    const other = guards.find((p) => p.id !== playerId);
    return other?.id ?? null;
  },

  async cancelPendingGuardReveal(reason) {
    const pending = this.guardRevealPending;
    if (!pending) return;

    this.guardRevealPending = null;

    try {
      if (pending.partnerMessage) {
        await pending.partnerMessage.edit({
          content: `⏹️ ${reason}`,
          components: [],
        });
      }
    } catch {
      /* ignore */
    }

    try {
      if (pending.leviMessage) {
        await pending.leviMessage.edit({
          content:
            `${this.getGameRoleMention()} ⏹️ La demande de dévoilement « Chargé de Garde » a été annulée ` +
            `(${reason.toLowerCase()}).`,
          components: [],
        });
      }
    } catch {
      /* ignore */
    }
  },

  async handleRevealInteraction(interaction) {
    const parsed = parseRevealCustomId(interaction.customId);
    if (!parsed) return false;

    if (parsed.sessionId !== this.gameSessionId) {
      await interaction
        .reply({
          content:
            "Ce composant ne correspond plus à la partie en cours (partie terminée ou redémarrage).",
          flags: 64,
        })
        .catch(() => null);
      return true;
    }

    if (this.phase !== "discussion") {
      if (interaction.isRepliable()) {
        await interaction
          .reply({
            content:
              "Le dévoilement n’est possible que pendant la **discussion de jour**.",
            flags: 64,
          })
          .catch(() => null);
      }
      return true;
    }

    const { action, subjectId } = parsed;

    if (action === "trueRole") {
      return this.handleTrueRoleReveal(interaction, subjectId);
    }
    if (action === "fakeRole") {
      return this.handleFakeRoleReveal(interaction, subjectId);
    }
    if (action === "guardRequest") {
      return this.handleGuardRequest(interaction, subjectId);
    }
    if (action === "guardYes") {
      return this.handleGuardPartnerAnswer(interaction, subjectId, true);
    }
    if (action === "guardNo") {
      return this.handleGuardPartnerAnswer(interaction, subjectId, false);
    }

    return false;
  },

  async handleTrueRoleReveal(interaction, playerId) {
    if (interaction.user.id !== playerId) {
      await interaction.reply({
        content: "Ce bouton ne t’est pas destiné.",
        flags: 64,
      });
      return true;
    }
    if (!this.alive.has(playerId) || this.revealConsumed.has(playerId)) {
      await interaction.reply({
        content: "Tu ne peux plus utiliser ce dévoilement.",
        flags: 64,
      });
      return true;
    }

    const role = this.roles.get(playerId);
    if (role !== ROLE_NAMES.ENGINEER && role !== ROLE_NAMES.DOCTOR) {
      await interaction.reply({
        content: "Rôle invalide pour ce dévoilement.",
        flags: 64,
      });
      return true;
    }

    const name = this.getPlayerName(playerId);
    const line = roleClaimLine(role);

    await this.leviChannel?.send(
      `${this.getGameRoleMention()} 📣 **${name}** se déclare ${line} (tour **${this.turn}**).`,
    );

    this.revealConsumed.add(playerId);
    this.recordPublicReveal({
      turn: this.turn,
      playerId,
      kind: "true_role",
      claimedRole: role,
    });

    this.rememberClaim?.(playerId, role, "public_reveal", {
      kind: "true_role",
    });

    this.gameLogger?.write("Dévoilement public", {
      turn: this.turn,
      playerId,
      playerName: name,
      kind: "true_role",
      role,
    });

    await interaction.update({
      content:
        `${interaction.user} — **Dévoilement public**\n` +
        `✅ Tu t’es déclaré·e **${role}**. L’équipage a été prévenu dans Levi.`,
      components: [],
    });

    await this.refreshRevealPanels();
    await this.refreshSkillPanels?.();
    return true;
  },

  async handleFakeRoleReveal(interaction, subjectId) {
    const [playerId, fakeRoleFromId] = subjectId.split(":");
    const playerRoleId = playerId || subjectId;
    const fakeRole = fakeRoleFromId ?? interaction.values?.[0];

    if (interaction.user.id !== playerRoleId) {
      await interaction.reply({
        content: "Ce bouton ne t’est pas destiné.",
        flags: 64,
      });
      return true;
    }
    if (
      !this.alive.has(playerRoleId) ||
      this.revealConsumed.has(playerRoleId)
    ) {
      await interaction.reply({
        content: "Tu ne peux plus utiliser ce dévoilement.",
        flags: 64,
      });
      return true;
    }

    const role = this.roles.get(playerRoleId);
    if (
      !isGnosiaPlayer(this, playerRoleId) &&
      role !== ROLE_NAMES.BUG &&
      role !== ROLE_NAMES.AC_FOLLOWER
    ) {
      await interaction.reply({
        content: "Rôle invalide pour ce dévoilement.",
        flags: 64,
      });
      return true;
    }

    if (
      !fakeRole ||
      (fakeRole !== ROLE_NAMES.ENGINEER && fakeRole !== ROLE_NAMES.DOCTOR)
    ) {
      await interaction.reply({ content: "Choix invalide.", flags: 64 });
      return true;
    }
    if (fakeRole === ROLE_NAMES.ENGINEER && !this.config?.options?.engineer) {
      await interaction.reply({
        content: "L’Ingénieur n’est pas dans cette partie.",
        flags: 64,
      });
      return true;
    }
    if (fakeRole === ROLE_NAMES.DOCTOR && !this.config?.options?.doctor) {
      await interaction.reply({
        content: "Le Docteur n’est pas dans cette partie.",
        flags: 64,
      });
      return true;
    }

    const name = this.getPlayerName(playerId);
    const line = roleClaimLine(fakeRole);

    await this.leviChannel?.send(
      `${this.getGameRoleMention()} 📣 **${name}** se déclare ${line} (tour **${this.turn}**).`,
    );

    this.revealConsumed.add(playerId);
    this.recordPublicReveal({
      turn: this.turn,
      playerId,
      kind: "fake_role",
      claimedRole: fakeRole,
      actualRole: role,
    });

    this.rememberClaim?.(playerId, fakeRole, "public_reveal", {
      kind: "fake_role",
    });

    this.gameLogger?.write("Dévoilement public", {
      turn: this.turn,
      playerId,
      playerName: name,
      kind: "fake_role",
      claimedRole: fakeRole,
      actualRole: role,
    });

    await interaction.update({
      content:
        `${interaction.user} — **Dévoilement public**\n` +
        `✅ Tu t’es présenté·e comme **${fakeRole}**. L’équipage a été prévenu dans Levi. ` +
        "**Tu ne peux plus changer ce choix.**",
      components: [],
    });

    await this.refreshRevealPanels();
    await this.refreshSkillPanels?.();
    return true;
  },

  async handleGuardRequest(interaction, playerId) {
    if (interaction.user.id !== playerId) {
      await interaction.reply({
        content: "Ce bouton ne t’est pas destiné.",
        flags: 64,
      });
      return true;
    }
    if (!this.alive.has(playerId) || this.revealConsumed.has(playerId)) {
      await interaction.reply({
        content: "Tu ne peux plus utiliser ce dévoilement.",
        flags: 64,
      });
      return true;
    }

    const role = this.roles.get(playerId);
    if (role !== ROLE_NAMES.GUARD_DUTY) {
      await interaction.reply({ content: "Rôle invalide.", flags: 64 });
      return true;
    }

    if (this.guardRevealPending) {
      await interaction.reply({
        content:
          "Une demande de dévoilement Garde est déjà en cours. Patiente ou attends la fin de la phase.",
        flags: 64,
      });
      return true;
    }

    const partnerId = this.getGuardPartnerId(playerId);
    if (!partnerId || !this.alive.has(partnerId)) {
      await interaction.reply({
        content: "Binôme Chargé de Garde introuvable ou éliminé.",
        flags: 64,
      });
      return true;
    }

    const partner = this.players.find((p) => p.id === partnerId);
    const initiator = this.players.find((p) => p.id === playerId);
    const partnerChannel = this.privateChannels.get(partnerId);
    if (!partnerChannel) {
      await interaction.reply({
        content: "Salon du partenaire introuvable.",
        flags: 64,
      });
      return true;
    }

    const leviMessage = await this.leviChannel?.send(
      `${this.getGameRoleMention()} 🛡️ Quelqu’un souhaite se déclarer **Chargé de Garde** avec son binôme. ` +
        "Le second joueur doit confirmer ou refuser dans son salon personnel.",
    );

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(buildCustomId(this, "guardYes", playerId))
        .setLabel("Accepter le dévoilement")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(buildCustomId(this, "guardNo", playerId))
        .setLabel("Refuser (garder le silence)")
        .setStyle(ButtonStyle.Secondary),
    );

    const partnerMessage = await partnerChannel.send({
      content:
        `${partner} — **${initiator.displayName}** souhaite que vous vous dévoiliez tous les deux comme ` +
        "**Chargés de Garde** dans le salon Levi.\n\n" +
        "Si tu **acceptes**, votre binôme sera annoncé publiquement.\n" +
        "Si tu **refuses**, vous serez pour l’instant **considérés comme membres d’équipage** côté annonces, " +
        `et **${initiator.displayName}** sera prévenu·e que tu préfères garder le silence pour l’instant.`,
      components: [row],
    });

    this.guardRevealPending = {
      initiatorId: playerId,
      partnerId,
      leviMessage,
      partnerMessage,
    };

    await interaction.update({
      content:
        `${interaction.user} — **Dévoilement Garde**\n` +
        "✅ Levi a été notifié. J’ai pingé ton binôme pour accord. " +
        "Tu ne peux pas relancer tant que la réponse n’est pas rendue.",
      components: [],
    });

    return true;
  },

  async handleGuardPartnerAnswer(interaction, initiatorId, accepted) {
    const pending = this.guardRevealPending;
    if (!pending || pending.initiatorId !== initiatorId) {
      await interaction.reply({
        content: "Cette demande n’est plus valide ou a expiré.",
        flags: 64,
      });
      return true;
    }

    if (interaction.user.id !== pending.partnerId) {
      await interaction.reply({
        content: "Seul le binôme peut répondre ici.",
        flags: 64,
      });
      return true;
    }

    this.guardRevealPending = null;

    const initiator = this.players.find((p) => p.id === pending.initiatorId);
    const partner = this.players.find((p) => p.id === pending.partnerId);
    const initiatorChannel = this.privateChannels.get(pending.initiatorId);

    if (accepted) {
      const n1 = initiator.displayName;
      const n2 = partner.displayName;
      const emoji = ROLE_EMOJIS[ROLE_NAMES.GUARD_DUTY] ?? "🛡️";

      // await this.leviChannel?.send(
      //`${this.getGameRoleMention()} 📣 ${emoji} **${n1}** et **${n2}** se déclarent **${ROLE_NAMES.GUARD_DUTY}** `
      //+ `(tour **${this.turn}**).`,
      //);

      try {
        if (pending.leviMessage) {
          await pending.leviMessage.edit({
            content: `${this.getGameRoleMention()} ✅ Le binôme **${n1}** / **${n2}** s’est déclaré ${emoji} Chargé de Garde.`,
            components: [],
          });
        }
      } catch {
        /* ignore */
      }

      this.revealConsumed.add(pending.initiatorId);
      this.revealConsumed.add(pending.partnerId);

      this.recordPublicReveal({
        turn: this.turn,
        kind: "guard_pair",
        playerIds: [pending.initiatorId, pending.partnerId],
        claimedRole: ROLE_NAMES.GUARD_DUTY,
      });

      this.rememberClaim?.(
        pending.initiatorId,
        ROLE_NAMES.GUARD_DUTY,
        "public_reveal",
        {
          kind: "guard_pair",
        },
      );
      this.rememberClaim?.(
        pending.partnerId,
        ROLE_NAMES.GUARD_DUTY,
        "public_reveal",
        {
          kind: "guard_pair",
        },
      );

      this.gameLogger?.write("Dévoilement public", {
        turn: this.turn,
        kind: "guard_pair",
        players: [
          { id: pending.initiatorId, name: n1 },
          { id: pending.partnerId, name: n2 },
        ],
      });

      await interaction.update({
        content: `${interaction.user} — ✅ Vous êtes dévoilé·es publiquement avec **${n1}** comme binôme Garde.`,
        components: [],
      });

      if (initiatorChannel) {
        await initiatorChannel
          .send(
            `${initiator} — ✅ **${partner.displayName}** a accepté : votre binôme Chargé de Garde est annoncé dans Levi.`,
          )
          .catch(() => null);
      }
    } else {
      try {
        if (pending.leviMessage) {
          await pending.leviMessage.edit({
            content: `${this.getGameRoleMention()} 🛡️ La procédure de dévoilement « Chargé de Garde » s’est terminée sans annonce de binôme.`,
            components: [],
          });
        }
      } catch {
        /* ignore */
      }

      await interaction.update({
        content: `${interaction.user} — Tu as refusé. Aucun binôme n’a été annoncé ; vous serez traités comme membres d’équipage côté annonces.`,
        components: [],
      });

      if (initiatorChannel) {
        await initiatorChannel
          .send(
            `${initiator} — **${partner.displayName}** préfère **garder le silence pour l’instant** : aucun dévoilement Garde. ` +
              "Vous serez considérés comme membres d’équipage pour les annonces.",
          )
          .catch(() => null);
      }

      this.gameLogger?.write("Dévoilement public refusé (Garde)", {
        turn: this.turn,
        initiatorId: pending.initiatorId,
        partnerId: pending.partnerId,
      });
    }

    await this.refreshRevealPanels();
    await this.refreshSkillPanels?.();
    return true;
  },
};
