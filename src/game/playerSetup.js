// Shared by /play and the remote API so both entry points admit the same players.
function getIgnoredPlayerIds() {
  return new Set(
    String(process.env.IGNORE_PLAYER_IDS ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
}

function getEligiblePlayers(voiceChannel, ignoredIds = getIgnoredPlayerIds()) {
  return [...voiceChannel.members.values()].filter(
    (member) => !member.user.bot && !ignoredIds.has(member.id),
  );
}

// Normal games require 5-15 players; TEST_MODE permits smaller test tables.
function getPlayerCountError(
  playerCount,
  testMode = process.env.TEST_MODE === "true",
) {
  if (!testMode && (playerCount < 5 || playerCount > 15)) {
    return `Nombre de joueurs invalide : ${playerCount}. Il faut entre 5 et 15 joueurs.`;
  }

  if (testMode && playerCount < 2) {
    return "Mode test actif : il faut au moins 2 joueurs dans le vocal.";
  }

  return null;
}

module.exports = {
  getIgnoredPlayerIds,
  getEligiblePlayers,
  getPlayerCountError,
};
