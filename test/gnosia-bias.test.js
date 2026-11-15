const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  getGnosiaGroupWeight,
  getPreferredGnosiaGroups,
  selectGnosiaPlayers,
} = require("../src/game/roles");

function setPlayerIdEnvironment(t) {
  const originalValues = new Map();
  const players = Array.from({ length: 13 }, (_, index) => ({
    id: `test-player-${index + 1}`,
  }));

  players.forEach((player, index) => {
    const key = `PLAYER_ID_${index + 1}`;
    originalValues.set(key, process.env[key]);
    process.env[key] = player.id;
  });

  t.after(() => {
    for (const [key, value] of originalValues) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  return players;
}

test("Les groupes configurés ne sont pris en compte que si présents et assez petits", (t) => {
  const players = setPlayerIdEnvironment(t);
  const groupsForPair = getPreferredGnosiaGroups(players, 2);
  const groupsForTriple = getPreferredGnosiaGroups(players, 3);

  assert.equal(
    groupsForPair.some((group) => group.length === 3),
    false,
  );
  assert.equal(
    groupsForPair.some(
      (group) =>
        group.includes("test-player-1") && group.includes("test-player-2"),
    ),
    true,
  );
  assert.equal(
    groupsForTriple.some(
      (group) =>
        group.length === 3 &&
        group.includes("test-player-1") &&
        group.includes("test-player-2") &&
        group.includes("test-player-6"),
    ),
    true,
  );
  assert.deepEqual(getPreferredGnosiaGroups(players.slice(0, 4), 2), [
    ["test-player-1", "test-player-2"],
    ["test-player-1", "test-player-3"],
  ]);
});

test("Les groupes préféres ont un bonus relatif très limité, y compris avec des Gnosia en plus", (t) => {
  const players = setPlayerIdEnvironment(t);
  const groups = getPreferredGnosiaGroups(players, 4);

  assert.equal(
    getGnosiaGroupWeight(["test-player-1", "test-player-2"], groups),
    1.01,
  );
  assert.equal(
    getGnosiaGroupWeight(
      ["test-player-1", "test-player-2", "test-player-6"],
      groups,
    ),
    1.045,
  );
  assert.equal(
    getGnosiaGroupWeight(
      ["test-player-1", "test-player-2", "test-player-6", "test-player-4"],
      groups,
    ),
    1.045,
  );
  assert.equal(
    getGnosiaGroupWeight(["test-player-1", "test-player-4"], groups),
    1,
  );
});

test("Le bonus élargit très légèrement la plage du groupe préféré sans imposer ce groupe", (t) => {
  const players = setPlayerIdEnvironment(t).filter((player) =>
    [1, 2, 4].includes(Number(player.id.split("-").at(-1))),
  );

  const withinSmallBonus = selectGnosiaPlayers(players, 2, () => 0.334)
    .map((player) => player.id)
    .sort();
  const nonPreferredDrawStillPossible = selectGnosiaPlayers(
    players,
    2,
    () => 0.5,
  )
    .map((player) => player.id)
    .sort();

  assert.deepEqual(withinSmallBonus, ["test-player-1", "test-player-2"]);
  assert.deepEqual(nonPreferredDrawStillPossible, [
    "test-player-1",
    "test-player-4",
  ]);
});
