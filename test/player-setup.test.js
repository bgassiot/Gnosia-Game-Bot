const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  getEligiblePlayers,
  getIgnoredPlayerIds,
  getPlayerCountError,
} = require("../src/game/playerSetup");

test("La préparation ignore les bots et les identifiants configurés", (t) => {
  const previousIgnoreIds = process.env.IGNORE_PLAYER_IDS;
  process.env.IGNORE_PLAYER_IDS = " ignored-1, ignored-2 ";
  t.after(() => {
    if (previousIgnoreIds === undefined) delete process.env.IGNORE_PLAYER_IDS;
    else process.env.IGNORE_PLAYER_IDS = previousIgnoreIds;
  });

  const voiceChannel = {
    members: new Map([
      ["player-1", { id: "player-1", user: { bot: false } }],
      ["ignored-1", { id: "ignored-1", user: { bot: false } }],
      ["bot-1", { id: "bot-1", user: { bot: true } }],
    ]),
  };

  assert.deepEqual(
    getEligiblePlayers(voiceChannel, getIgnoredPlayerIds()).map(
      (player) => player.id,
    ),
    ["player-1"],
  );
});

test("Les limites de joueurs partagées respectent le mode normal et le mode test", () => {
  assert.match(getPlayerCountError(4, false), /entre 5 et 15/);
  assert.equal(getPlayerCountError(5, false), null);
  assert.equal(getPlayerCountError(15, false), null);
  assert.match(getPlayerCountError(16, false), /entre 5 et 15/);
  assert.match(getPlayerCountError(1, true), /au moins 2 joueurs/);
  assert.equal(getPlayerCountError(2, true), null);
});
