const {
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ComponentType,
} = require('discord.js');

// Creates a Discord select menu containing a list of players.
function createPlayerSelectMenu(customId, players, placeholder = 'Choisis un joueur') {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .addOptions(
        players.map(player => ({
          label: player.displayName.slice(0, 100),
          value: player.id,
        })),
      ),
  );
}

// Resolves the winner of a vote based on the highest number of votes.
function resolveMajority(votes) {
  const counts = new Map();

  // Count how many votes each target received.
  for (const targetId of votes.values()) {
    counts.set(targetId, (counts.get(targetId) ?? 0) + 1);
  }

  // No votes received.
  if (counts.size === 0) {
    return {
      winnerId: null,
      tied: false,
      counts,
    };
  }

  // Find the highest vote count.
  const highest = Math.max(...counts.values());

  // Find all players who reached the highest count.
  const winners = [...counts.entries()]
    .filter(([, count]) => count === highest)
    .map(([id]) => id);

  return {
    winnerId: winners.length === 1 ? winners[0] : null,
    tied: winners.length > 1,
    tiedIds: winners,
    counts,
  };
}

// Collects votes from a list of voters using private Discord select menus.
async function collectVotes({
  phaseName,
  voters,
  candidates,
  privateChannels,
  durationMs,
  excludeSelf = false,
  excludeIds = [],
  signal = null,
}) {
  const votes = new Map();
  const collectors = [];

  await Promise.all(voters.map(async voter => {
    const channel = privateChannels.get(voter.id);
    if (!channel) return;

    // Remove the voter from the candidate list when self-targeting is forbidden
    // and when a player has been excluded from the next vote.
    const availableCandidates = candidates.filter(candidate => {
      if (excludeIds.includes(candidate.id)) return false;
      if (!excludeSelf) return true;
      return candidate.id !== voter.id;
    });

    if (availableCandidates.length === 0) return;

    const customId = `${phaseName}_${voter.id}_${Date.now()}`;
    const row = createPlayerSelectMenu(customId, availableCandidates);

    // Send the vote menu to the voter's private channel.
    const message = await channel.send({
      content: `**${phaseName}** — ${voter}, choisis une cible.`,
      components: [row],
    });

    // Only the intended voter can use this menu.
    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: durationMs,
      filter: interaction => interaction.user.id === voter.id,
      max: 1,
    });

    collectors.push(collector);

    collector.on('collect', async interaction => {
      const targetId = interaction.values[0];

      // Store the vote.
      votes.set(voter.id, targetId);

      await interaction.update({
        content: '✅ Vote enregistré.',
        components: [],
      });

      // Stop all collectors once every voter has voted.
      if (votes.size >= voters.length) {
        for (const c of collectors) {
          c.stop('all_votes_received');
        }
      }
    });

    // Remove the select menu when the collector ends.
    collector.on('end', async () => {
      await message.edit({ components: [] }).catch(() => null);
    });
  }));

  // Wait until the timer ends, all votes are received, or the phase is skipped.
  await new Promise(resolve => {
    const timeout = setTimeout(resolve, durationMs + 500);

    const interval = setInterval(() => {
      if (votes.size >= voters.length) {
        clearTimeout(timeout);
        clearInterval(interval);

        for (const collector of collectors) {
          collector.stop('all_votes_received');
        }

        resolve();
      }
    }, 500);

    // Allows an external phase skip signal to stop vote collection.
    if (signal) {
      signal.once('skip', () => {
        clearTimeout(timeout);
        clearInterval(interval);

        for (const collector of collectors) {
          collector.stop('skip');
        }

        resolve();
      });
    }
  });

  return votes;
}

// Performs a revote between tied candidates only.
async function handleTieRevote({
  voters,
  tiedCandidates,
  privateChannels,
  durationMs,
  signal = null,
}) {
  const revote = await collectVotes({
    phaseName: 'Revote',
    voters,
    candidates: tiedCandidates,
    privateChannels,
    durationMs,
    excludeSelf: true,
    signal,
  });

  const result = resolveMajority(revote);

  // If the revote is still tied, no winner is selected.
  if (result.tied || !result.winnerId) return null;

  return result.winnerId;
}

// Collects the daytime vote, including one optional revote if there is a tie.
async function collectDayVote({
  alivePlayers,
  privateChannels,
  durationMs,
  excludeIds = [],
  signal = null,
  onTie = null,
}) {
  // First vote: all alive players vote among all alive players except themselves.
  const firstVotes = await collectVotes({
    phaseName: 'Vote',
    voters: alivePlayers,
    candidates: alivePlayers,
    privateChannels,
    durationMs,
    excludeSelf: true,
    excludeIds,
    signal,
  });

  const firstResult = resolveMajority(firstVotes);

  // If there is no tie, return the first vote result immediately.
  if (!firstResult.tied) {
    return {
      targetId: firstResult.winnerId,
      firstVotes,
      firstResult,
      revote: null,
      revoteResult: null,
    };
  }

  // Optional hook used to announce tie results and run a short discussion.
  if (onTie) {
    await onTie({ firstVotes, firstResult });
  }

  // Only tied players are available as revote candidates.
  const tiedCandidates = alivePlayers.filter(player =>
    firstResult.tiedIds.includes(player.id),
  );

  const revoteVotes = await collectVotes({
    phaseName: 'Revote',
    voters: alivePlayers,
    candidates: tiedCandidates,
    privateChannels,
    durationMs,
    excludeSelf: true,
    excludeIds,
    signal,
  });

  const revoteResult = resolveMajority(revoteVotes);

  return {
    // If the revote is still tied, nobody is eliminated.
    targetId: revoteResult.tied || !revoteResult.winnerId ? null : revoteResult.winnerId,
    firstVotes,
    firstResult,
    revote: revoteVotes,
    revoteResult,
  };
}

// Collects a single role action from one actor using a private select menu.
async function collectSingleAction({
  actor,
  candidates,
  channel,
  durationMs,
  actionName,
  excludeSelf = false,
  signal = null,
}) {
  if (!actor || !channel) return null;

  // Remove the actor from targets if self-targeting is not allowed.
  const availableCandidates = candidates.filter(candidate => {
    if (!excludeSelf) return true;
    return candidate.id !== actor.id;
  });

  if (availableCandidates.length === 0) return null;

  const customId = `${actionName}_${actor.id}_${Date.now()}`;
  const row = createPlayerSelectMenu(customId, availableCandidates);

  // Send the action menu.
  const message = await channel.send({
    content: `**${actionName}** — ${actor}, choisis une cible.`,
    components: [row],
  });

  return new Promise(resolve => {
    const collector = message.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: durationMs,
      filter: interaction => interaction.user.id === actor.id,
      max: 1,
    });

    // Allow external skip signal to cancel the action.
    if (signal) {
      signal.once('skip', () => collector.stop('skip'));
    }

    let value = null;

    collector.on('collect', async interaction => {
      value = interaction.values[0];

      await interaction.update({
        content: '✅ Action enregistrée.',
        components: [],
      });
    });

    // Remove menu and return selected target when done.
    collector.on('end', async () => {
      await message.edit({ components: [] }).catch(() => null);
      resolve(value);
    });
  });
}

// Collects all night actions: Engineer scan, Guardian protection, and Gnosia attack.
async function collectNightActions({
  alivePlayers,
  roles,
  privateChannels,
  gnosiaChannel,
  durationMs,
  roleNames,
  signal = null,
}) {
  const actions = {
    engineerTargetId: null,
    guardianTargetId: null,
    gnosiaTargetId: null,
  };

  // Find alive players with night-action roles.
  const engineer = alivePlayers.find(p => roles.get(p.id) === roleNames.ENGINEER);
  const guardian = alivePlayers.find(p => roles.get(p.id) === roleNames.GUARDIAN);

  // Find Gnosia players and valid Gnosia attack targets.
  const gnosiaPlayers = alivePlayers.filter(p => roles.get(p.id) === roleNames.GNOSIA);
  const gnosiaCandidates = alivePlayers.filter(p => roles.get(p.id) !== roleNames.GNOSIA);

  const promises = [];

  // Engineer chooses one player to scan.
  if (engineer) {
    promises.push(
      collectSingleAction({
        actor: engineer,
        candidates: alivePlayers.filter(p => p.id !== engineer.id),
        channel: privateChannels.get(engineer.id),
        durationMs,
        actionName: 'Analyse Ingénieur',
        signal,
      }).then(id => {
        actions.engineerTargetId = id;
      }),
    );
  }

  // Guardian chooses one player to protect, excluding themselves.
  if (guardian) {
    promises.push(
      collectSingleAction({
        actor: guardian,
        candidates: alivePlayers,
        channel: privateChannels.get(guardian.id),
        durationMs,
        actionName: 'Protection Ange Gardien',
        excludeSelf: true,
        signal,
      }).then(id => {
        actions.guardianTargetId = id;
      }),
    );
  }

  // One random alive Gnosia is selected to submit the Gnosia attack.
  if (gnosiaPlayers.length > 0 && gnosiaCandidates.length > 0 && gnosiaChannel) {
    const chosenGnosia = gnosiaPlayers[Math.floor(Math.random() * gnosiaPlayers.length)];

    promises.push(
      collectSingleAction({
        actor: chosenGnosia,
        candidates: gnosiaCandidates,
        channel: gnosiaChannel,
        durationMs,
        actionName: 'Attaque Gnosia',
        signal,
      }).then(id => {
        actions.gnosiaTargetId = id;
      }),
    );
  }

  // Wait for all available night actions to finish.
  await Promise.all(promises);

  return actions;
}

module.exports = {
  createPlayerSelectMenu,
  collectVotes,
  resolveMajority,
  handleTieRevote,
  collectDayVote,
  collectNightActions,
};