const {
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ComponentType,
} = require("discord.js");

// Private ballots for the daytime vote; a tie triggers one discussion and one revote.
function createPlayerSelectMenu(
  customId,
  players,
  placeholder = "Choisis un joueur",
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

function resolveMajority(votes) {
  const counts = new Map();

  for (const targetId of votes.values()) {
    counts.set(targetId, (counts.get(targetId) ?? 0) + 1);
  }

  if (counts.size === 0) {
    return {
      winnerId: null,
      tied: false,
      counts,
    };
  }

  const highest = Math.max(...counts.values());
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

// Creates one private collector per voter and ends early when all votes arrive or the phase is skipped.
async function collectVotes({
  phaseName,
  voters,
  candidates,
  privateChannels,
  durationMs,
  excludeSelf = false,
  excludeIds = [],
  signal = null,
  onVote = null,
}) {
  const votes = new Map();
  const collectors = [];
  let allVotesReceived = false;
  let finishWaiting = null;

  await Promise.all(
    voters.map(async (voter) => {
      const channel = privateChannels.get(voter.id);
      if (!channel) return;

      const availableCandidates = candidates.filter((candidate) => {
        if (excludeIds.includes(candidate.id)) return false;
        if (!excludeSelf) return true;
        return candidate.id !== voter.id;
      });

      if (availableCandidates.length === 0) return;

      const customId = `${phaseName}_${voter.id}_${Date.now()}`;
      const row = createPlayerSelectMenu(customId, availableCandidates);
      const message = await channel.send({
        content: `**${phaseName}** — ${voter}, choisis une cible.`,
        components: [row],
      });

      const collector = message.createMessageComponentCollector({
        componentType: ComponentType.StringSelect,
        time: durationMs,
        filter: (interaction) => interaction.user.id === voter.id,
        max: 1,
      });

      collectors.push(collector);

      collector.on("collect", async (interaction) => {
        votes.set(voter.id, interaction.values[0]);

        await interaction.update({
          content: "✅ Vote enregistré.",
          components: [],
        });

        if (onVote) {
          await Promise.resolve(onVote(voter.id)).catch(() => null);
        }

        if (votes.size >= voters.length) {
          allVotesReceived = true;
          for (const activeCollector of collectors) {
            activeCollector.stop("all_votes_received");
          }
          finishWaiting?.("all_votes_received");
        }
      });

      collector.on("end", async () => {
        await message.edit({ components: [] }).catch(() => null);
      });
    }),
  );

  await new Promise((resolve) => {
    let finished = false;
    const finish = (reason) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      signal?.off?.("skip", onSkip);

      for (const collector of collectors) {
        collector.stop(reason);
      }

      resolve(undefined);
    };
    finishWaiting = finish;
    const onSkip = () => finish("skip");
    const timeout = setTimeout(() => finish("time"), durationMs + 500);

    signal?.once?.("skip", onSkip);
    if (allVotesReceived || votes.size >= voters.length) {
      finish("all_votes_received");
    }
  });

  return votes;
}

async function handleTieRevote({
  voters,
  tiedCandidates,
  privateChannels,
  durationMs,
  signal = null,
  onVote = null,
}) {
  const revote = await collectVotes({
    phaseName: "Revote",
    voters,
    candidates: tiedCandidates,
    privateChannels,
    durationMs,
    excludeSelf: true,
    signal,
    onVote,
  });

  const result = resolveMajority(revote);
  if (result.tied || !result.winnerId) return null;

  return result.winnerId;
}

// Returns the first result and, only on a tie, the revote result used by the game loop.
async function collectDayVote({
  alivePlayers,
  privateChannels,
  durationMs,
  excludeIds = [],
  signal = null,
  onTie = null,
  onVote = null,
}) {
  const firstVotes = await collectVotes({
    phaseName: "Vote",
    voters: alivePlayers,
    candidates: alivePlayers,
    privateChannels,
    durationMs,
    excludeSelf: true,
    excludeIds,
    signal,
    onVote,
  });

  const firstResult = resolveMajority(firstVotes);
  if (!firstResult.tied) {
    return {
      targetId: firstResult.winnerId,
      firstVotes,
      firstResult,
      revote: null,
      revoteResult: null,
    };
  }

  if (onTie) {
    await onTie({ firstVotes, firstResult });
  }

  const tiedCandidates = alivePlayers.filter((player) =>
    firstResult.tiedIds.includes(player.id),
  );
  const revoteVotes = await collectVotes({
    phaseName: "Revote",
    voters: alivePlayers,
    candidates: tiedCandidates,
    privateChannels,
    durationMs,
    excludeSelf: true,
    excludeIds,
    signal,
    onVote,
  });

  const revoteResult = resolveMajority(revoteVotes);
  return {
    targetId:
      revoteResult.tied || !revoteResult.winnerId
        ? null
        : revoteResult.winnerId,
    firstVotes,
    firstResult,
    revote: revoteVotes,
    revoteResult,
  };
}

module.exports = {
  createPlayerSelectMenu,
  collectVotes,
  resolveMajority,
  handleTieRevote,
  collectDayVote,
};
