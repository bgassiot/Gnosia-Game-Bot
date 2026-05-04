const logger = require('../../utils/logger');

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

module.exports = {
async resolveDayVote() {
  logger.info('Début vote de jour');

  await this.announcePhase('🗳️ **Phase de vote** — 45 secondes.');
  await this.muteAllPlayers();

  this.audio?.playLoop(process.env.VOTE_BGM);

  const voteData = await collectDayVote({
    alivePlayers: this.getAlivePlayers(),
    privateChannels: this.privateChannels,
    durationMs: DURATIONS.VOTE,
    signal: this.phaseSignal,
    onTie: async ({ firstVotes, firstResult }) => {
      await this.announce(this.formatVoteResults('Résultat du premier vote', firstVotes, firstResult));
      await runRevoteDiscussionPhase(this);
      await this.announcePhase('🔁 **Phase de revote** — 45 secondes.');
      await this.muteAllPlayers();
    },
  });

  this.audio?.stop();

  await this.announce(
    this.formatVoteResults(
      voteData.revote ? 'Résultat du revote' : 'Résultat du vote',
      voteData.revote ?? voteData.firstVotes,
      voteData.revoteResult ?? voteData.firstResult,
    ),
  );

  const formatVotes = votes => {
    if (!votes) return null;

    return [...votes.entries()].map(([voterId, targetId]) => ({
      voterId,
      voterName: this.getPlayerName(voterId),
      targetId,
      targetName: this.getPlayerName(targetId),
    }));
  };

  const formatCounts = counts => {
    if (!counts) return null;

    return [...counts.entries()].map(([targetId, count]) => ({
      targetId,
      targetName: this.getPlayerName(targetId),
      votes: count,
    }));
  };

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
  this.recordVoteSummary(this.turn, voteData);

  if (!voteData.targetId) {
    await this.announce('🟦 Vote terminé : égalité. Personne n’est mis en biostase.');
    await playSignal(this);
    return;
  }

  this.lastBiostasisId = voteData.targetId;

  await this.eliminatePlayer(voteData.targetId, 'biostasis', {
    publicMessage: `🗳️ **${this.getPlayerName(voteData.targetId)}** a été mis en biostase.`,
  });

  logger.info('Résultat vote de jour', {
    targetId: voteData.targetId,
    targetName: this.getPlayerName(voteData.targetId),
  });

  await playSignal(this);
},

async resolveNightActions() {
    await this.announcePhase('🌙 **Phase de nuit** — 3 minutes.');
    await this.muteAllPlayers();

    this.audio?.playLoop(process.env.NIGHT_BGM);

    await this.notifyDoctorAboutBiostasis();

    const actions = await collectNightActions({
      alivePlayers: this.getAlivePlayers(),
      roles: this.roles,
      privateChannels: this.privateChannels,
      gnosiaChannel: this.gnosiaChannel,
      durationMs: DURATIONS.NIGHT,
      signal: this.phaseSignal,
      roleNames: ROLE_NAMES,
    });

    this.audio?.stop();

    logger.info('Actions de nuit reçues', {
      engineerTargetId: actions.engineerTargetId,
      engineerTargetName: actions.engineerTargetId ? this.getPlayerName(actions.engineerTargetId) : null,
      guardianTargetId: actions.guardianTargetId,
      guardianTargetName: actions.guardianTargetId ? this.getPlayerName(actions.guardianTargetId) : null,
      gnosiaTargetId: actions.gnosiaTargetId,
      gnosiaTargetName: actions.gnosiaTargetId ? this.getPlayerName(actions.gnosiaTargetId) : null,
    });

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

  this.recordNightSummary(this.turn, actions);

    this.pendingNightDisappearances = [];

    await this.resolveEngineer(actions.engineerTargetId);
    await this.resolveGnosiaAttack(actions.gnosiaTargetId, actions.guardianTargetId);

    const nightDisappearances = this.shuffleNightDisappearances(
      this.pendingNightDisappearances ?? [],
    );

    if (nightDisappearances.length === 0 && this.pendingPublicAnnouncements.length === 0) {
      await this.announce('🌅 Au matin, personne n’a disparu.');
    } else {
      for (const message of this.pendingPublicAnnouncements) {
        await this.announce(message);
      }

      if (nightDisappearances.length > 0) {
        await this.announce(this.formatNightDisappearances(nightDisappearances));
      }
    }

    this.pendingNightDisappearances = [];
    this.pendingPublicAnnouncements = [];

    await playSignal(this);
    await this.unmuteAlivePlayers();
  },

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

async resolveEngineer(targetId) {
    if (!targetId || !this.alive.has(targetId)) return;

    const targetRole = this.roles.get(targetId);
    const engineer = this.getAlivePlayers().find(
        p => this.roles.get(p.id) === ROLE_NAMES.ENGINEER
    );

    if (!engineer) return;

    const engineerChannel = this.privateChannels.get(engineer.id);
    const result = isHumanForScan(targetRole) ? 'Humain•e' : 'Gnosia';

    await engineerChannel.send(
        `le scan a révélé que **${this.getPlayerName(targetId)}** était **${result}**.`
    );

    if (targetRole !== ROLE_NAMES.BUG) return;

    await this.eliminatePlayer(targetId, 'engineer_bug', {
      publicMessage: null,
      notifyDoctor: false,
    });

    this.addNightDisappearance(targetId);
  },

async resolveGnosiaAttack(targetId, protectedId) {
    if (!targetId || !this.alive.has(targetId)) return;

    const targetRole = this.roles.get(targetId);

    if (targetId === protectedId) {
        return;
    }

    if (targetRole === ROLE_NAMES.BUG) {
        return;
    }

    await this.eliminatePlayer(targetId, 'gnosia_attack', {
        publicMessage: null,
        notifyDoctor: false,
    });

    this.addNightDisappearance(targetId);
  },

addNightDisappearance(playerId) {
    if (!playerId) return;

    if (!Array.isArray(this.pendingNightDisappearances)) {
      this.pendingNightDisappearances = [];
    }

    if (!this.pendingNightDisappearances.includes(playerId)) {
      this.pendingNightDisappearances.push(playerId);
    }
  },

shuffleNightDisappearances(playerIds) {
    const shuffled = [...playerIds];

    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    return shuffled;
  },

formatNightDisappearances(playerIds) {
    const names = playerIds.map(id => `**${this.getPlayerName(id)}**`);

    if (names.length === 1) {
      return `🌙 Cette nuit, ${names[0]} a•ont disparu.`;
    }

    const lastName = names.pop();

    return `🌙 Cette nuit, ${names.join(', ')} et ${lastName} a•ont disparu.`;
  },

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

    this.lastBiostasisId = null;
  },

async eliminatePlayer(playerId, reason, options = {}) {
    if (!this.alive.has(playerId)) return;

    const {
        publicMessage = null,
    } = options;

    this.alive.delete(playerId);
    this.eliminated.add(playerId);
    await this.lockEliminatedPlayerChannels(playerId);

    this.gameLogger?.write('Joueur éliminé', {
      playerId,
      playerName: this.getPlayerName(playerId),
      role: this.roles.get(playerId),
      reason,
    });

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

async checkVictory() {
    const alivePlayers = this.getAlivePlayers();

    const aliveGnosia = alivePlayers.filter(p => this.roles.get(p.id) === ROLE_NAMES.GNOSIA);
    const aliveBug = alivePlayers.find(p => this.roles.get(p.id) === ROLE_NAMES.BUG);

    const aliveHumans = alivePlayers.filter(p => this.roles.get(p.id) !== ROLE_NAMES.GNOSIA);

    let winner = null;

    if (aliveGnosia.length === 0) {
      winner = 'humans';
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

    if (bugDestroyedUniverse) {
      message += `\n🐞 Mais **${aliveBug.displayName}**, le Bug, est encore en vie : **le Bug détruit l’univers.**`;
    }

    await this.announce(message);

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

    if (acFollowerAlive) {
      message += `\n🤝 **${acFollowerAlive.displayName}**, Fidèle AC, gagne aussi avec eux.`;
    }

    if (bugDestroyedUniverse) {
      message += `\n🐞 Mais **${aliveBug.displayName}**, le Bug, est encore en vie : **le Bug détruit l’univers.**`;
    }

    await this.announce(message);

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
  }
};
