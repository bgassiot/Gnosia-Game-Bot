const logger = require('../../utils/logger');
const { formatFrenchList } = require('./tts');

const {
  ROLE_NAMES,
  isHumanForScan,
} = require('../roles');

const {
  DURATIONS,
  runRevoteDiscussionPhase,
  playSignal,
} = require('../phases');

const {
  collectDayVote,
  collectNightActions,
} = require('../votes');

const supplierSkill = require('./skills/supplier');

module.exports = {
  // Handles the daytime voting phase.
  async resolveDayVote() {
    logger.info('Début vote de jour');

    if (this.skipNextVote) {
      this.skipNextVote = false;
      this.voteExclusions = new Set();
      await this.announce('🛑 Le vote de jour est annulé suite à l’utilisation d’un vote prioritaire.');
      return;
    }

    this.phase = 'vote';

    // Announce the voting phase and mute all players to prevent discussion.
    await this.announcePhase('🗳️ **Phase de vote** — 45 secondes.');
    await this.muteAllPlayers();

    // Ask players who they think the Gnosia are.
    const gnosiaCount = this.config?.gnosiaCount ?? 1;
    await this.tts?.say(gnosiaCount > 1
      ? 'Phase de vote, qui sont les Gnosia ?'
      : 'Phase de vote, qui est le Gnosia ?');

    // Start vote background music.
    this.audio?.playLoop(process.env.VOTE_BGM);

    // Collect votes from all alive players.
    const voteData = await collectDayVote({
      alivePlayers: this.getAlivePlayers(),
      privateChannels: this.privateChannels,
      durationMs: DURATIONS.VOTE,
      signal: this.phaseSignal,
      excludeIds: [...(this.voteExclusions ?? [])],

      // If there is a tie, run a short discussion phase before a revote.
      onTie: async ({ firstVotes, firstResult }) => {
        await this.announce(this.formatVoteResults('Résultat du premier vote', firstVotes, firstResult));

        const tiedPlayerNames = firstResult.tiedIds?.map(id => this.getPlayerName(id)) ?? [];

        await runRevoteDiscussionPhase(this, tiedPlayerNames);

        await this.announcePhase('🔁 **Phase de revote** — 45 secondes.');
        await this.muteAllPlayers();
        await this.tts?.say('Il est temps de revoter, faites le bon choix.');

        this.audio?.playLoop(process.env.VOTE_BGM);
      },
    });

    // Stop vote music once voting is over.
    this.audio?.stop();

    // Announce the final vote or revote results.
    await this.announce(
      this.formatVoteResults(
        voteData.revote ? 'Résultat du revote' : 'Résultat du vote',
        voteData.revote ?? voteData.firstVotes,
        voteData.revoteResult ?? voteData.firstResult,
      ),
    );

    // Converts raw vote data into readable log entries.
    const formatVotes = votes => {
      if (!votes) return null;

      return [...votes.entries()].map(([voterId, targetId]) => ({
        voterId,
        voterName: this.getPlayerName(voterId),
        targetId,
        targetName: this.getPlayerName(targetId),
      }));
    };

    // Converts vote counts into readable log entries.
    const formatCounts = counts => {
      if (!counts) return null;

      return [...counts.entries()].map(([targetId, count]) => ({
        targetId,
        targetName: this.getPlayerName(targetId),
        votes: count,
      }));
    };

    // Save vote results in the game log.
    this.gameLogger?.write('Résultat du vote', {
      votes: formatVotes(voteData.firstVotes),
      counts: formatCounts(voteData.firstResult.counts),
      tied: voteData.firstResult.tied,
      tiedPlayers: voteData.firstResult.tiedIds?.map(id => ({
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
      eliminatedName: voteData.targetId ? this.getPlayerName(voteData.targetId) : null,
    });

    // Store vote results in the end-of-game summary.
    this.recordVoteSummary(this.turn, voteData);
    this.voteExclusions = new Set();

    // If no player received a majority after the revote, nobody is put into biostasis.
    if (!voteData.targetId) {
      await this.announce('🟦 Vote terminé : égalité. Personne n’est mis en biostase.');
      await playSignal(this);
      return;
    }

    // Store the last biostasis target so the Doctor can inspect them during the night.
    this.lastBiostasisId = voteData.targetId;

    // Allow Supplier skill to request a plea before applying biostasis.
    try {
      if (this.hasSkill(voteData.targetId, 'supplier')) {
        const spared = await supplierSkill.offerPlea(this, voteData.targetId).catch(() => false);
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
    await this.eliminatePlayer(voteData.targetId, 'biostasis', {
      publicMessage: `🗳️ **${this.getPlayerName(voteData.targetId)}** a été mis en biostase.`,
    });

    await this.tts?.say(`${this.getPlayerName(voteData.targetId)} a été mis en biostase.`);

    logger.info('Résultat vote de jour', {
      targetId: voteData.targetId,
      targetName: this.getPlayerName(voteData.targetId),
    });

    await playSignal(this);
  },

  // Handles all night actions: Doctor report, Engineer scan, Guardian protection, and Gnosia attack.
  async resolveNightActions() {
    this.phase = 'night';

    // Announce the night phase and mute everyone.
    await this.announcePhase('🌙 **Phase de nuit** — 3 minutes.');
    await this.muteAllPlayers();

    await this.tts?.say('Saut temporel en cours, veuillez ne pas bouger de votre chambre.');

    // Start night background music.
    this.audio?.playLoop(process.env.NIGHT_BGM);

    // Send the Doctor their report about the last player put into biostasis.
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
    });

    // Stop night music once actions are collected.
    this.audio?.stop();

    logger.info('Actions de nuit reçues', {
      engineerTargetId: actions.engineerTargetId,
      engineerTargetName: actions.engineerTargetId ? this.getPlayerName(actions.engineerTargetId) : null,
      guardianTargetId: actions.guardianTargetId,
      guardianTargetName: actions.guardianTargetId ? this.getPlayerName(actions.guardianTargetId) : null,
      gnosiaTargetId: actions.gnosiaTargetId,
      gnosiaTargetName: actions.gnosiaTargetId ? this.getPlayerName(actions.gnosiaTargetId) : null,
    });

    // Save night actions in the game log.
    this.gameLogger?.write('Actions de nuit', {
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
    await this.resolveGnosiaAttack(actions.gnosiaTargetId, actions.guardianTargetId);

    // Prepare public announcement if anyone disappeared during the night.
    if (this.pendingNightDisappearances.length > 0) {
      this.pendingNightDisappearances = [...this.pendingNightDisappearances].sort(() => Math.random() - 0.5);

      const names = this.pendingNightDisappearances.map(id => `**${this.getPlayerName(id)}**`);
      const verb = names.length > 1 ? 'ont' : 'a';

      this.pendingPublicAnnouncements.push(`🌙 Cette nuit, ${formatFrenchList(names)} ${verb} disparu.`);
    }

    // Announce the morning result.
    if (this.pendingPublicAnnouncements.length === 0) {
      await this.announce('🌅 Au matin, personne n’a disparu.');
      await this.tts?.say('Cette nuit, personne n’a disparu.');
    } else {
      for (const message of this.pendingPublicAnnouncements) {
        await this.announce(message);
      }

      const disappearedNames = this.pendingNightDisappearances.map(id => this.getPlayerName(id));

      if (disappearedNames.length === 1) {
        await this.tts?.say(`${disappearedNames[0]} a disparu.`);
      } else if (disappearedNames.length > 1) {
        await this.tts?.say(`${formatFrenchList(disappearedNames)} ont disparu.`);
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

    lines.push('\n**Votes reçus :**');
    for (const [targetId, count] of result.counts.entries()) {
      lines.push(`- **${this.getPlayerName(targetId)}** : ${count} vote(s)`);
    }

    lines.push('\n**Détail des votes :**');
    for (const [voterId, targetId] of votes.entries()) {
      lines.push(`- **${this.getPlayerName(voterId)}** → **${this.getPlayerName(targetId)}**`);
    }

    if (result.tied) {
      lines.push('\n🔁 **Égalité. Revote nécessaire.**');
    }

    return lines.join('\n');
  },

  // Resolves the Engineer scan result.
  async resolveEngineer(targetId) {
    if (!targetId || !this.alive.has(targetId)) return;

    const targetRole = this.roles.get(targetId);
    const engineer = this.getAlivePlayers().find(
      p => this.roles.get(p.id) === ROLE_NAMES.ENGINEER
    );

    if (!engineer) return;

    const engineerChannel = this.privateChannels.get(engineer.id);

    // If the Engineer scans the Bug, the Bug appears human but is eliminated immediately.
    if (targetRole === ROLE_NAMES.BUG) {
      await engineerChannel.send(
        `🔬 Analyse : **${this.getPlayerName(targetId)}** est **Humain**.`
      );

      await this.eliminatePlayer(targetId, 'engineer_bug', {
        publicMessage: null,
        notifyDoctor: false,
      });

      this.pendingNightDisappearances ??= [];
      this.pendingNightDisappearances.push(targetId);

      return;
    }

    // Normal scan result: Gnosia appears as Gnosia, all others appear as Human.
    const result = isHumanForScan(targetRole) ? 'Humain' : 'Gnosia';

    await engineerChannel.send(
      `🔬 Analyse : **${this.getPlayerName(targetId)}** est **${result}**.`
    );
  },

  // Resolves the Gnosia night attack.
  async resolveGnosiaAttack(targetId, protectedId) {
    if (!targetId || !this.alive.has(targetId)) return;

    const targetRole = this.roles.get(targetId);

    // If the Guardian protected the target, the attack fails.
    if (targetId === protectedId) {
      return;
    }

    // The Bug cannot be killed by the Gnosia during the night.
    if (targetRole === ROLE_NAMES.BUG) {
      return;
    }

    // Otherwise, the target disappears during the night.
    await this.eliminatePlayer(targetId, 'gnosia_attack', {
      publicMessage: null,
      notifyDoctor: false,
    });

    this.pendingNightDisappearances ??= [];
    this.pendingNightDisappearances.push(targetId);
  },

  // Sends the Doctor their report about the player put into biostasis during the previous day.
  async notifyDoctorAboutBiostasis() {
    if (!this.lastBiostasisId) return;

    const doctor = this.getAlivePlayers().find(
      p => this.roles.get(p.id) === ROLE_NAMES.DOCTOR
    );

    if (!doctor) return;

    const channel = this.privateChannels.get(doctor.id);
    const role = this.roles.get(this.lastBiostasisId);
    const result = role === ROLE_NAMES.GNOSIA ? 'Gnosia' : 'Humain';

    await channel.send(
      `🩺 Autopsie : **${this.getPlayerName(this.lastBiostasisId)}** était **${result}**.`
    );

    // Clear the stored biostasis target after the Doctor report is sent.
    this.lastBiostasisId = null;
  },

  // Eliminates a player from the game and applies the required Discord restrictions.
  async eliminatePlayer(playerId, reason, options = {}) {
    if (!this.alive.has(playerId)) return;

    const {
      publicMessage = null,
    } = options;

    // Move player from alive to eliminated.
    this.alive.delete(playerId);
    this.eliminated.add(playerId);

    if (
      this.guardRevealPending
      && (
        this.guardRevealPending.initiatorId === playerId
        || this.guardRevealPending.partnerId === playerId
      )
    ) {
      await this.cancelPendingGuardReveal('Un joueur du binôme Garde a été éliminé.');
    }

    // Prevent eliminated players from sending messages in game channels.
    await this.lockEliminatedPlayerChannels(playerId);

    await this.stripRevealPanel?.(playerId);

    this.gameLogger?.write('Joueur éliminé', {
      playerId,
      playerName: this.getPlayerName(playerId),
      role: this.roles.get(playerId),
      reason,
    });

    // Mute eliminated players in voice.
    const member = this.players.find(p => p.id === playerId);
    await member?.voice?.setMute(true).catch(() => null);

    if (publicMessage) {
      await this.announce(publicMessage);
    }

    logger.info('Joueur éliminé', {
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

    const aliveGnosia = alivePlayers.filter(p => this.roles.get(p.id) === ROLE_NAMES.GNOSIA);
    const aliveBug = alivePlayers.find(p => this.roles.get(p.id) === ROLE_NAMES.BUG);

    // Every non-Gnosia player counts as human for the Gnosia parity win condition.
    const aliveHumans = alivePlayers.filter(p => this.roles.get(p.id) !== ROLE_NAMES.GNOSIA);

    let winner = null;

    // Humans win when all Gnosia are gone.
    if (aliveGnosia.length === 0) {
      winner = 'humans';

    // Gnosia win when they are equal to or outnumber the remaining humans.
    } else if (aliveGnosia.length >= aliveHumans.length) {
      winner = 'gnosia';
    }

    logger.info('Check victoire', {
      alive: alivePlayers.map(p => ({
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

    if (winner === 'humans') {
      let message = '🧑‍🚀 **Victoire des Humains !** Tous les Gnosia ont été éliminés.';

      // If the Bug is alive when the game ends, the Bug overrides the normal ending.
      if (bugDestroyedUniverse) {
        message += `\n🐞 Mais **${aliveBug.displayName}**, le Bug, est encore en vie : **le Bug détruit l’univers.**`;
      }

      await this.announce(message);
      await this.tts?.say('Victoire des Humains.');

      if (bugDestroyedUniverse) {
        await this.tts?.say(`${aliveBug.displayName} était en réalité une erreur dans l'existence, sa survie provoque la fin de l'univers. Il gagne.`);
      }

      this.summary.winner = 'Humains';
      this.summary.bugDestroyedUniverse = bugDestroyedUniverse;

      this.gameLogger?.write('Victoire', {
        winner: 'Humains',
        bugDestroyedUniverse,
      });

      this.finished = true;
      return true;
    }

    if (winner === 'gnosia') {
      const acFollowerAlive = alivePlayers.find(
        p => this.roles.get(p.id) === ROLE_NAMES.AC_FOLLOWER
      );

      let message = '🟥 **Victoire des Gnosia !** Ils sont aussi nombreux ou plus nombreux que les humains.';

      // The AC Follower wins only if they are alive when the Gnosia win.
      if (acFollowerAlive) {
        message += `\n🤝 **${acFollowerAlive.displayName}**, Fidèle AC, gagne aussi avec eux.`;
      }

      // The Bug still overrides the ending if alive.
      if (bugDestroyedUniverse) {
        message += `\n🐞 Mais **${aliveBug.displayName}**, le Bug, est encore en vie : **le Bug détruit l’univers.**`;
      }

      await this.announce(message);
      await this.tts?.say('Victoire des Gnosia.');

      if (acFollowerAlive) {
        await this.tts?.say(`Le fidèle AC, ${acFollowerAlive.displayName}, a gagné avec les Gnosia.`);
      }

      if (bugDestroyedUniverse) {
        await this.tts?.say(`${aliveBug.displayName} était en réalité une erreur dans l'existence, sa survie provoque la fin de l'univers. Il gagne.`);
      }

      this.summary.winner = 'Gnosia';
      this.summary.acFollowerWon = Boolean(acFollowerAlive);
      this.summary.bugDestroyedUniverse = bugDestroyedUniverse;

      this.gameLogger?.write('Victoire', {
        winner: 'Gnosia',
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