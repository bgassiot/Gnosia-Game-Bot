const logger = require("../../utils/logger");
const {
  audioClip,
  audioListSegments,
  formatFrenchList,
} = require("./tts");

const {
  ROLE_NAMES,
  ROLE_EMOJIS,
  HUMAN_EMOJI,
  isHumanForScan,
  isGnosiaPlayer,
  appearsAsGnosiaToInformationRoles,
} = require("../roles");

const {
  DURATIONS,
  runRevoteDiscussionPhase,
  playSignal,
} = require("../phases");

const { collectDayVote } = require("../voting/day");
const { collectNightActions } = require("../voting/night");

const supplierSkill = require("./skills/supplier");

module.exports = {
  isGnosia(playerId) {
    return isGnosiaPlayer(this, playerId);
  },

  isLiar(playerId) {
    const role = this.roles.get(playerId);
    return (
      this.isGnosia(playerId) ||
      role === ROLE_NAMES.AC_FOLLOWER ||
      role === ROLE_NAMES.BUG
    );
  },

  // Handles the daytime voting phase.
  async resolveDayVote() {
    logger.info("Début vote de jour");

    if (this.skipNextVote) {
      this.skipNextVote = false;
      this.voteExclusions = new Set();
      await this.announce(
        "🛑 Le vote de jour est annulé suite à l’utilisation d’un vote prioritaire.",
      );
      return;
    }

    this.phase = "vote";

    // Announce the voting phase and mute all players to prevent discussion.
    await this.announcePhase("🗳️ **Phase de vote** — 45 secondes.");
    await this.muteAllPlayers();

    // Ask players who they think the Gnosia are.
    const gnosiaCount = this.config?.gnosiaCount ?? 1;
    await this.tts?.say(
      gnosiaCount > 1
        ? "Phase de vote, qui sont les Gnosia ?"
        : "Phase de vote, qui est le Gnosia ?",
      {
        audioSegments: [
          audioClip(
            "phrases",
            gnosiaCount > 1 ? "vote_who_are_gnosia" : "vote_who_is_gnosia",
          ),
        ],
      },
    );

    // Start vote background music.
    this.audio?.playPhase("vote", process.env.VOTE_BGM);

    // Track players who have voted to unmute them during vote discussion.
    const playersThatVoted = new Set();

    // Collect votes from all alive players.
    const voteData = await collectDayVote({
      alivePlayers: this.getAlivePlayers(),
      privateChannels: this.privateChannels,
      durationMs: DURATIONS.VOTE,
      signal: this.phaseSignal,
      excludeIds: [...(this.voteExclusions ?? [])],

      // Unmute players as they vote to allow discussion.
      onVote: async (voterId) => {
        playersThatVoted.add(voterId);
        const voter = this.players.find((p) => p.id === voterId);
        if (voter) {
          await voter.voice?.setMute(false).catch(() => null);
        }
      },

      // If there is a tie, run a short discussion phase before a revote.
      onTie: async ({ firstVotes, firstResult }) => {
        await this.announce(
          this.formatVoteResults(
            "Résultat du premier vote",
            firstVotes,
            firstResult,
          ),
        );

        const tiedPlayerNames =
          firstResult.tiedIds?.map((id) => this.getPlayerName(id)) ?? [];

        await runRevoteDiscussionPhase(this, tiedPlayerNames);

        await this.announcePhase("🔁 **Phase de revote** — 45 secondes.");
        await this.muteAllPlayers();
        await this.tts?.say(
          "Le revote commence. Je vous invite à faire votre choix.",
          { audioSegments: [audioClip("phrases", "revote_start")] },
        );

        this.audio?.playPhase(
          "revote",
          process.env.REVOTE_BGM || process.env.VOTE_BGM,
        );
      },
    });

    // Stop vote music once voting is over.
    this.audio?.stop();

    // After voting, mute players who did not vote during the first round.
    // Players who voted remain unmuted to discuss until the next phase.
    for (const player of this.getAlivePlayers()) {
      if (!playersThatVoted.has(player.id)) {
        await player.voice?.setMute(true).catch(() => null);
      }
    }

    // Announce the final vote or revote results.
    await this.announce(
      this.formatVoteResults(
        voteData.revote ? "Résultat du revote" : "Résultat du vote",
        voteData.revote ?? voteData.firstVotes,
        voteData.revoteResult ?? voteData.firstResult,
      ),
    );

    // Converts raw vote data into readable log entries.
    const formatVotes = (votes) => {
      if (!votes) return null;

      return [...votes.entries()].map(([voterId, targetId]) => ({
        voterId,
        voterName: this.getPlayerName(voterId),
        targetId,
        targetName: this.getPlayerName(targetId),
      }));
    };

    // Converts vote counts into readable log entries.
    const formatCounts = (counts) => {
      if (!counts) return null;

      return [...counts.entries()].map(([targetId, count]) => ({
        targetId,
        targetName: this.getPlayerName(targetId),
        votes: count,
      }));
    };

    // Save vote results in the game log.
    this.gameLogger?.write("Résultat du vote", {
      votes: formatVotes(voteData.firstVotes),
      counts: formatCounts(voteData.firstResult.counts),
      tied: voteData.firstResult.tied,
      tiedPlayers:
        voteData.firstResult.tiedIds?.map((id) => ({
          id,
          name: this.getPlayerName(id),
        })) ?? [],
      revote: voteData.revote
        ? {
            votes: formatVotes(voteData.revote),
            counts: formatCounts(voteData.revoteResult.counts),
            tied: voteData.revoteResult.tied,
          }
        : null,
      eliminatedId: voteData.targetId,
      eliminatedName: voteData.targetId
        ? this.getPlayerName(voteData.targetId)
        : null,
    });

    // Store vote results in the end-of-game summary.
    this.recordVoteSummary(this.turn, voteData);
    this.voteExclusions = new Set();

    // If no player received a majority after the revote, nobody is put into biostasis.
    if (!voteData.targetId) {
      await this.announce(
        "🟦 Vote terminé : égalité. Personne n’est mis en biostase.",
      );
      await playSignal(this);
      return;
    }

    // Store the last biostasis target so the Doctor can inspect them during the night.
    this.lastBiostasisId = voteData.targetId;

    // Allow Supplier skill to request a plea before applying biostasis.
    try {
      if (this.hasSkill(voteData.targetId, "supplier")) {
        const spared = await supplierSkill
          .offerPlea(this, voteData.targetId)
          .catch(() => false);
        if (spared) {
          // Clear lastBiostasis since no biostase will occur
          this.lastBiostasisId = null;
          await playSignal(this);
          return;
        }
      }
    } catch (e) {
      // ignore and proceed to eliminate
    }

    // Eliminate the selected player by putting them into biostasis.
    await this.eliminatePlayer(voteData.targetId, "biostasis", {
      publicMessage: `🗳️ **${this.getPlayerName(voteData.targetId)}** a été mis en biostase.`,
    });

    await this.tts?.say(
      `La mise en biostase de ${this.getPlayerName(voteData.targetId)} est confirmée.`,
      {
        audioSegments: [
          audioClip("phrases", "biostasis_prefix"),
          audioClip("names", this.getPlayerName(voteData.targetId)),
          audioClip("phrases", "biostasis_suffix"),
        ],
      },
    );

    logger.info("Résultat vote de jour", {
      targetId: voteData.targetId,
      targetName: this.getPlayerName(voteData.targetId),
    });

    await playSignal(this);
  },

  // Handles all night actions: Doctor report, Engineer scan, Guardian protection, and Gnosia attack.
  async resolveNightActions() {
    this.phase = "night";

    // Announce the night phase and mute everyone.
    await this.announcePhase("🌙 **Phase de nuit** — 3 minutes.");
    await this.muteAllPlayers();

    await this.tts?.say(
      "Le saut temporel va commencer. Je vous prie de rester dans vos quartiers.",
      { audioSegments: [audioClip("phrases", "time_jump")] },
    );

    // Start night background music.
    this.audio?.playPhase("night", process.env.NIGHT_BGM);

    // Send the Doctor their report about the last player put into biostasis.
    const lastBiostasisId = this.lastBiostasisId;
    await this.notifyDoctorAboutBiostasis();

    // Collect all available night actions.
    const actions = await collectNightActions({
      alivePlayers: this.getAlivePlayers(),
      roles: this.roles,
      privateChannels: this.privateChannels,
      gnosiaChannel: this.gnosiaChannel,
      durationMs: DURATIONS.NIGHT,
      signal: this.phaseSignal,
      roleNames: ROLE_NAMES,
      claimedRoles: this.claimedRoles,
      lastBiostasisId,
      isGnosia: (playerId) => isGnosiaPlayer(this, playerId),
      infected: this.infected,
      parasiteId: this.parasiteId,
      gnosiaSenderId: this.gnosiaSenderId,
      gnosiaConversionUsed: this.gnosiaConversionUsed,
      revolutionaryPaths: this.revolutionaryPaths,
    });

    // Stop night music once actions are collected.
    this.audio?.stop();

    logger.info("Actions de nuit reçues", {
      engineerTargetId: actions.engineerTargetId,
      engineerTargetName: actions.engineerTargetId
        ? this.getPlayerName(actions.engineerTargetId)
        : null,
      guardianTargetId: actions.guardianTargetId,
      guardianTargetName: actions.guardianTargetId
        ? this.getPlayerName(actions.guardianTargetId)
        : null,
      gnosiaTargetId: actions.gnosiaTargetId,
      gnosiaTargetName: actions.gnosiaTargetId
        ? this.getPlayerName(actions.gnosiaTargetId)
        : null,
    });

    // Save night actions in the game log.
    this.gameLogger?.write("Actions de nuit", {
      engineer: actions.engineerTargetId
        ? {
            targetId: actions.engineerTargetId,
            targetName: this.getPlayerName(actions.engineerTargetId),
            targetRole: this.roles.get(actions.engineerTargetId),
          }
        : null,

      guardian: actions.guardianTargetId
        ? {
            protectedId: actions.guardianTargetId,
            protectedName: this.getPlayerName(actions.guardianTargetId),
            protectedRole: this.roles.get(actions.guardianTargetId),
          }
        : null,

      gnosiaAttack: actions.gnosiaTargetId
        ? {
            targetId: actions.gnosiaTargetId,
            targetName: this.getPlayerName(actions.gnosiaTargetId),
            targetRole: this.roles.get(actions.gnosiaTargetId),
          }
        : null,
    });

    // Store night actions in the end-of-game summary.
    this.recordNightSummary(this.turn, actions);

    // Reset pending night disappearance list.
    this.pendingNightDisappearances = [];

    // Resolve Engineer scan first, then Gnosia attack.
    await this.resolveEngineer(actions.engineerTargetId);

    const revolutionary = this.players.find(
      (player) => this.roles.get(player.id) === ROLE_NAMES.REVOLUTIONARY,
    );
    if (revolutionary && !this.revolutionaryPaths.has(revolutionary.id)) {
      await this.applyRevolutionaryChoice?.(
        revolutionary.id,
        actions.revolutionaryChoice ?? "crew",
      );
    }

    await this.resolveGnosiaAttack(
      actions.gnosiaTargetId,
      actions.guardianTargetId,
      actions.gnosiaConversionTargetId,
    );
    await this.infectPlayer?.(actions.parasiteTargetId);
    await this.cureInfection?.(actions.doctorHealTargetId);

    if (actions.revolutionaryTargetId) {
      const targetId = actions.revolutionaryTargetId;
      if (
        this.alive.has(targetId) &&
        this.roles.get(targetId) !== ROLE_NAMES.BUG
      ) {
        await this.eliminatePlayer(targetId, "revolutionary_attack", {
          publicMessage: null,
          notifyDoctor: false,
        });
        this.pendingNightDisappearances.push(targetId);
      }
    }

    // Prepare public announcement if anyone disappeared during the night.
    if (this.pendingNightDisappearances.length > 0) {
      this.pendingNightDisappearances = [
        ...this.pendingNightDisappearances,
      ].sort(() => Math.random() - 0.5);

      const names = this.pendingNightDisappearances.map(
        (id) => `**${this.getPlayerName(id)}**`,
      );
      const verb = names.length > 1 ? "ont" : "a";

      this.pendingPublicAnnouncements.push(
        `🌙 Cette nuit, ${formatFrenchList(names)} ${verb} disparu.`,
      );
    }

    // Announce the morning result.
    if (this.pendingPublicAnnouncements.length === 0) {
      await this.announce("🌅 Au matin, personne n’a disparu.");
      await this.tts?.say("Aucune disparition n'a été détectée cette nuit.", {
        audioSegments: [audioClip("phrases", "no_disappearances")],
      });
    } else {
      for (const message of this.pendingPublicAnnouncements) {
        await this.announce(message);
      }

      const disappearedNames = this.pendingNightDisappearances.map((id) =>
        this.getPlayerName(id),
      );

      if (disappearedNames.length === 1) {
        await this.tts?.say(
          `Je vous informe que ${disappearedNames[0]} a disparu.`,
          {
            audioSegments: [
              audioClip("phrases", "disappearance_prefix"),
              audioClip("names", disappearedNames[0]),
              audioClip("phrases", "disappearance_singular_suffix"),
            ],
          },
        );
      } else if (disappearedNames.length > 1) {
        await this.tts?.say(
          `Je vous informe que ${formatFrenchList(disappearedNames)} ont disparu.`,
          {
            audioSegments: [
              audioClip("phrases", "disappearance_prefix"),
              ...audioListSegments(disappearedNames, "names"),
              audioClip("phrases", "disappearance_plural_suffix"),
            ],
          },
        );
      }
    }

    // Clear temporary night announcements and disappearances.
    this.pendingPublicAnnouncements = [];
    this.pendingNightDisappearances = [];

    await playSignal(this);

    // Allow surviving players to speak again.
    await this.unmuteAlivePlayers();
  },

  // Formats vote results into a readable Discord message.
  formatVoteResults(title, votes, result) {
    const lines = [];

    lines.push(`🗳️ **${title}**`);

    lines.push("\n**Votes reçus :**");
    for (const [targetId, count] of result.counts.entries()) {
      lines.push(`- **${this.getPlayerName(targetId)}** : ${count} vote(s)`);
    }

    lines.push("\n**Détail des votes :**");
    for (const [voterId, targetId] of votes.entries()) {
      lines.push(
        `- **${this.getPlayerName(voterId)}** → **${this.getPlayerName(targetId)}**`,
      );
    }

    if (result.tied) {
      lines.push("\n🔁 **Égalité. Revote nécessaire.**");
    }

    return lines.join("\n");
  },

  // Resolves the Engineer scan result.
  async resolveEngineer(targetId) {
    if (!targetId || !this.alive.has(targetId)) return;

    const targetRole = this.roles.get(targetId);
    const engineer = this.getAlivePlayers().find(
      (p) => this.roles.get(p.id) === ROLE_NAMES.ENGINEER,
    );

    if (!engineer) return;

    const engineerChannel = this.privateChannels.get(engineer.id);

    // If the Engineer scans the Bug, the Bug appears human but is eliminated immediately.
    if (targetRole === ROLE_NAMES.BUG) {
      await engineerChannel.send(
        `🔬 Analyse : **${this.getPlayerName(targetId)}** est ${HUMAN_EMOJI} **Humain**.`,
      );

      await this.eliminatePlayer(targetId, "engineer_bug", {
        publicMessage: null,
        notifyDoctor: false,
      });

      this.pendingNightDisappearances ??= [];
      this.pendingNightDisappearances.push(targetId);

      return;
    }

    // Normal scan result: Gnosia appears as Gnosia, all others appear as Human.
    const isHuman =
      !appearsAsGnosiaToInformationRoles(this, targetId) &&
      isHumanForScan(targetRole);
    const result = isHuman ? "Humain" : "Gnosia";
    const resultEmoji = isHuman ? HUMAN_EMOJI : ROLE_EMOJIS[ROLE_NAMES.GNOSIA];

    await engineerChannel.send(
      `🔬 Analyse : **${this.getPlayerName(targetId)}** est ${resultEmoji} **${result}**.`,
    );
  },

  // Resolves the Gnosia night attack.
  async resolveGnosiaAttack(targetId, protectedId, conversionTargetId = null) {
    const resolvedTargetId = conversionTargetId ?? targetId;
    if (!resolvedTargetId || !this.alive.has(resolvedTargetId)) return;

    const targetRole = this.roles.get(resolvedTargetId);

    // If the Guardian protected the target, the attack fails.
    if (resolvedTargetId === protectedId) {
      return;
    }

    if (isGnosiaPlayer(this, resolvedTargetId)) return;

    if (this.revolutionaryPaths?.get(resolvedTargetId) === "suspect") return;

    if (conversionTargetId) {
      await this.convertToGnosia(conversionTargetId);
      return;
    }

    // The Bug cannot be killed by the Gnosia during the night.
    if (targetRole === ROLE_NAMES.BUG) {
      return;
    }

    // Otherwise, the target disappears during the night.
    await this.eliminatePlayer(resolvedTargetId, "gnosia_attack", {
      publicMessage: null,
      notifyDoctor: false,
    });

    this.pendingNightDisappearances ??= [];
    this.pendingNightDisappearances.push(resolvedTargetId);
  },

  async convertToGnosia(playerId) {
    const role = this.roles.get(playerId);
    if (
      !this.alive.has(playerId) ||
      isGnosiaPlayer(this, playerId) ||
      role === ROLE_NAMES.BUG ||
      role === ROLE_NAMES.PARASITE ||
      (role === ROLE_NAMES.REVOLUTIONARY &&
        this.revolutionaryPaths.get(playerId) === "enemy") ||
      this.gnosiaConversionUsed
    ) {
      return false;
    }

    this.gnosiaConverted.add(playerId);
    this.gnosiaConversionUsed = true;
    await this.setGnosiaChannelAccess(playerId, true);
    await this.privateChannels
      .get(playerId)
      ?.send(
        "🟥 Tu as été converti en Gnosia. Ton rôle et tes compétences restent les mêmes, mais tu rejoins désormais le camp Gnosia.",
      )
      .catch(() => null);
    await this.gnosiaChannel
      ?.send(
        `🟥 **${this.getPlayerName(playerId)}** a été converti et rejoint les Gnosia.`,
      )
      .catch(() => null);
    this.gameLogger?.write("Conversion Gnosia", {
      playerId,
      playerName: this.getPlayerName(playerId),
      originalRole: role,
    });
    return true;
  },

  async infectPlayer(playerId) {
    if (
      !playerId ||
      !this.alive.has(playerId) ||
      playerId === this.parasiteId ||
      this.infected.has(playerId)
    ) {
      return false;
    }

    this.infected.add(playerId);
    await this.privateChannels
      .get(playerId)
      ?.send(
        "☣️ Tu as été parasité. Tu gardes ton rôle et ton camp; ne transmets pas l'infection.",
      )
      .catch(() => null);
    await this.announce?.("🟥 LeVi ressent une nouvelle présence Gnosia.");
    await this.tts?.say("Une nouvelle présence Gnosia a été détectée à bord.", {
      audioSegments: [audioClip("phrases", "gnosia_detected")],
    });
    this.summary.infections ??= [];
    this.summary.infections.push({
      turn: this.turn,
      playerId,
      playerName: this.getPlayerName(playerId),
    });
    this.gameLogger?.write("Joueur infecté", {
      turn: this.turn,
      playerId,
      playerName: this.getPlayerName(playerId),
    });
    return true;
  },

  async cureInfection(playerId) {
    if (
      !playerId ||
      !this.alive.has(playerId) ||
      !this.infected.delete(playerId)
    ) {
      return false;
    }

    await this.privateChannels
      .get(playerId)
      ?.send("🩺 L'infection qui t'affectait a été soignée.")
      .catch(() => null);
    this.gameLogger?.write("Infection soignée", {
      turn: this.turn,
      playerId,
      playerName: this.getPlayerName(playerId),
    });
    return true;
  },

  async applyRevolutionaryChoice(playerId, choice) {
    const path = ["crew", "suspect", "enemy"].includes(choice)
      ? choice
      : "crew";
    this.revolutionaryPaths.set(playerId, path);

    if (path === "crew") {
      this.roles.set(playerId, ROLE_NAMES.CREW);
    } else if (path === "suspect") {
      this.grantRandomSkill(playerId);
    }

    const messages = {
      crew: "Tu restes membre d'équipage et ne reçois aucun pouvoir supplémentaire.",
      suspect:
        "Tu restes du côté des humains. Tu as reçu une compétence supplémentaire, les rôles d'information te verront comme un Gnosia et les Gnosia ne peuvent pas t'éliminer pendant la nuit.",
      enemy:
        "Tu es devenu un ennemi indépendant. Chaque nuit, tu peux éliminer un humain ou un Gnosia, mais pas le Bug. Tu gagnes seul si tu es le dernier survivant.",
    };
    await this.privateChannels
      .get(playerId)
      ?.send(`⚖️ ${messages[path]}`)
      .catch(() => null);
    this.gameLogger?.write("Choix du Révolutionnaire", {
      playerId,
      playerName: this.getPlayerName(playerId),
      path,
    });
    return path;
  },

  // Sends the Doctor their report about the player put into biostasis during the previous day.
  async notifyDoctorAboutBiostasis() {
    if (!this.lastBiostasisId) return;

    const doctor = this.getAlivePlayers().find(
      (p) => this.roles.get(p.id) === ROLE_NAMES.DOCTOR,
    );

    if (!doctor) return;

    const channel = this.privateChannels.get(doctor.id);
    const role = this.roles.get(this.lastBiostasisId);
    const wasInfected =
      role === ROLE_NAMES.PARASITE ||
      this.infected?.has(this.lastBiostasisId) === true;
    const isGnosia =
      !wasInfected &&
      appearsAsGnosiaToInformationRoles(this, this.lastBiostasisId);
    const result = isGnosia ? "Gnosia" : "Humain";
    const resultEmoji = isGnosia ? ROLE_EMOJIS[ROLE_NAMES.GNOSIA] : HUMAN_EMOJI;
    const infectionNote = wasInfected ? " ☣️ **Était infecté.**" : "";

    await channel.send(
      `🩺 Autopsie : **${this.getPlayerName(this.lastBiostasisId)}** était ${resultEmoji} **${result}**.${infectionNote}`,
    );

    // Clear the stored biostasis target after the Doctor report is sent.
    this.lastBiostasisId = null;
  },

  // Eliminates a player from the game and applies the required Discord restrictions.
  async eliminatePlayer(playerId, reason, options = {}) {
    if (!this.alive.has(playerId)) return;

    const { publicMessage = null } = options;

    // Move player from alive to eliminated.
    this.alive.delete(playerId);
    this.eliminated.add(playerId);

    if (
      this.guardRevealPending &&
      (this.guardRevealPending.initiatorId === playerId ||
        this.guardRevealPending.partnerId === playerId)
    ) {
      await this.cancelPendingGuardReveal(
        "Un joueur du binôme Garde a été éliminé.",
      );
    }

    // Prevent eliminated players from sending messages in game channels.
    await this.lockEliminatedPlayerChannels(playerId);

    await this.stripRevealPanel?.(playerId);

    this.gameLogger?.write("Joueur éliminé", {
      playerId,
      playerName: this.getPlayerName(playerId),
      role: this.roles.get(playerId),
      reason,
    });

    // Mute eliminated players in voice.
    const member = this.players.find((p) => p.id === playerId);
    await member?.voice?.setMute(true).catch(() => null);

    if (publicMessage) {
      await this.announce(publicMessage);
    }

    logger.info("Joueur éliminé", {
      playerId,
      playerName: this.getPlayerName(playerId),
      reason,
      role: this.roles.get(playerId),
    });
  },

  // Checks whether Humans, Gnosia, AC Follower, or Bug have met their win condition.
  async checkVictory() {
    if (this.finished) return true;
    const alivePlayers = this.getAlivePlayers();
    const aliveGnosia = alivePlayers.filter(
      (p) => isGnosiaPlayer(this, p.id),
    );
    const aliveBug = alivePlayers.find(
      (p) => this.roles.get(p.id) === ROLE_NAMES.BUG,
    );
    const enemyRevolutionary = alivePlayers.find(
      (player) => this.revolutionaryPaths?.get(player.id) === "enemy",
    );

    if (
      enemyRevolutionary &&
      aliveGnosia.length === 0 &&
      (alivePlayers.length === 1 ||
        (alivePlayers.length === 2 && !aliveBug))
    ) {
      const lastOpponent = alivePlayers.find(
        (player) => player.id !== enemyRevolutionary.id,
      );
      await this.announce(
        `⚖️ **Victoire du Révolutionnaire !** ${enemyRevolutionary.displayName} ` +
          (lastOpponent
            ? `est le dernier face à ${lastOpponent.displayName}.`
            : "est le dernier survivant."),
      );
      this.summary.winner = "Révolutionnaire";
      this.finished = true;
      return true;
    }

    // Every non-Gnosia player counts as human for the Gnosia parity win condition.
    const aliveHumans = alivePlayers.filter(
      (p) =>
        !isGnosiaPlayer(this, p.id) &&
        this.revolutionaryPaths?.get(p.id) !== "enemy",
    );

    let winner = null;

    // Humans win when all Gnosia are gone.
    if (aliveGnosia.length === 0 && (!enemyRevolutionary || aliveBug)) {
      winner = "humans";

      // Gnosia win when they are equal to or outnumber the remaining humans.
    } else if (aliveGnosia.length >= aliveHumans.length) {
      winner = "gnosia";
    }

    logger.info("Check victoire", {
      alive: alivePlayers.map((p) => ({
        id: p.id,
        name: p.displayName,
        role: this.roles.get(p.id),
      })),
      gnosiaAlive: aliveGnosia.length,
      humansAlive: aliveHumans.length,
      bugAlive: Boolean(aliveBug),
      winner,
    });

    if (!winner) return false;

    const bugDestroyedUniverse = Boolean(aliveBug);
    const winningFactionPlayers = (
      winner === "humans" ? aliveHumans : aliveGnosia
    ).filter((player) => player.id !== this.parasiteId);
    const infectedWon =
      winningFactionPlayers.length > 0 &&
      winningFactionPlayers.every((player) => this.infected?.has(player.id));

    if (winner === "humans") {
      let message = `${HUMAN_EMOJI} **Victoire des Humains !** Tous les Gnosia ont été éliminés.`;

      // If the Bug is alive when the game ends, the Bug overrides the normal ending.
      if (bugDestroyedUniverse) {
        message += `\n${ROLE_EMOJIS[ROLE_NAMES.BUG]} Mais **${aliveBug.displayName}**, le Bug, est encore en vie : **le Bug détruit l’univers.**`;
      }

      await this.announce(message);
      await this.tts?.say("La victoire revient à l'équipage humain.", {
        audioSegments: [audioClip("phrases", "human_victory")],
      });
      if (infectedWon) {
        await this.announce(
          "☣️ Tous les autres survivants sont infectés : les infectés remportent aussi la partie.",
        );
        await this.tts?.say(
          "Tous les autres survivants sont infectés. Les infectés remportent également la partie.",
          { audioSegments: [audioClip("phrases", "infected_victory")] },
        );
      }

      if (bugDestroyedUniverse) {
        await this.tts?.say(
          `Le Bug, ${aliveBug.displayName}, était une anomalie. Sa survie entraîne la destruction de l'univers. Il remporte la partie.`,
          {
            audioSegments: [
              audioClip("phrases", "bug_victory_prefix"),
              audioClip("names", aliveBug.displayName),
              audioClip("phrases", "bug_victory_suffix"),
            ],
          },
        );
      }

      this.summary.winner = "Humains";
      this.summary.bugDestroyedUniverse = bugDestroyedUniverse;
      this.summary.infectedWon = infectedWon;

      this.gameLogger?.write("Victoire", {
        winner: "Humains",
        bugDestroyedUniverse,
      });

      this.finished = true;
      return true;
    }

    if (winner === "gnosia") {
      const acFollowerAlive = alivePlayers.find(
        (p) => this.roles.get(p.id) === ROLE_NAMES.AC_FOLLOWER,
      );

      let message = `${ROLE_EMOJIS[ROLE_NAMES.GNOSIA]} **Victoire des Gnosia !** Ils sont aussi nombreux ou plus nombreux que les humains.`;

      // The AC Follower wins only if they are alive when the Gnosia win.
      if (acFollowerAlive) {
        message += `\n${ROLE_EMOJIS[ROLE_NAMES.AC_FOLLOWER]} **${acFollowerAlive.displayName}**, Fidèle AC, gagne aussi avec eux.`;
      }

      // The Bug still overrides the ending if alive.
      if (bugDestroyedUniverse) {
        message += `\n${ROLE_EMOJIS[ROLE_NAMES.BUG]} Mais **${aliveBug.displayName}**, le Bug, est encore en vie : **le Bug détruit l’univers.**`;
      }

      await this.announce(message);
      await this.tts?.say("Les Gnosia remportent la partie.", {
        audioSegments: [audioClip("phrases", "gnosia_victory")],
      });
      if (infectedWon) {
        await this.announce(
          "☣️ Tous les autres survivants sont infectés : les infectés remportent aussi la partie.",
        );
        await this.tts?.say(
          "Tous les autres survivants sont infectés. Les infectés remportent également la partie.",
          { audioSegments: [audioClip("phrases", "infected_victory")] },
        );
      }

      if (acFollowerAlive) {
        await this.tts?.say(
          `Le Fidèle AC, ${acFollowerAlive.displayName}, remporte également la partie aux côtés des Gnosia.`,
          {
            audioSegments: [
              audioClip("phrases", "ac_follower_victory_prefix"),
              audioClip("names", acFollowerAlive.displayName),
              audioClip("phrases", "ac_follower_victory_suffix"),
            ],
          },
        );
      }

      if (bugDestroyedUniverse) {
        await this.tts?.say(
          `Le Bug, ${aliveBug.displayName}, était une anomalie. Sa survie entraîne la destruction de l'univers. Il remporte la partie.`,
          {
            audioSegments: [
              audioClip("phrases", "bug_victory_prefix"),
              audioClip("names", aliveBug.displayName),
              audioClip("phrases", "bug_victory_suffix"),
            ],
          },
        );
      }

      this.summary.winner = "Gnosia";
      this.summary.acFollowerWon = Boolean(acFollowerAlive);
      this.summary.bugDestroyedUniverse = bugDestroyedUniverse;
      this.summary.infectedWon = infectedWon;

      this.gameLogger?.write("Victoire", {
        winner: "Gnosia",
        acFollowerAlive: acFollowerAlive
          ? {
              id: acFollowerAlive.id,
              name: acFollowerAlive.displayName,
            }
          : null,
      });

      this.finished = true;
      return true;
    }

    return false;
  },
};
