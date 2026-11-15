const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { test } = require("node:test");

const logger = require("../src/utils/logger");
const voteMethods = require("../src/game/votes");
const dayVoting = require("../src/game/voting/day");
const nightVoting = require("../src/game/voting/night");
const { ROLE_NAMES } = require("../src/game/roles");
const {
  createMockGame,
  createMockInteraction,
  flushMicrotasks,
} = require("../test-support/mockDiscord");

let nextDayVote;
let nextNightActions;
const originalCollectDayVote = dayVoting.collectDayVote;
const originalCollectNightActions = nightVoting.collectNightActions;
dayVoting.collectDayVote = async () => nextDayVote;
nightVoting.collectNightActions = async () => nextNightActions;
const originalInfo = logger.info;
logger.info = () => {};
const actionMethods = require("../src/game/gnosia/actions");
const {
  runDiscussionPhase,
  runRevoteDiscussionPhase,
} = require("../src/game/phases");
dayVoting.collectDayVote = originalCollectDayVote;
nightVoting.collectNightActions = originalCollectNightActions;

function getBallotMessage(game, voterId, phaseName, round = 0) {
  return game.privateChannels
    .get(voterId)
    .messages.filter((message) =>
      message.payload.content.startsWith(`**${phaseName}**`),
    )[round];
}

async function castBallot(game, voterId, phaseName, targetId, round = 0) {
  const message = getBallotMessage(game, voterId, phaseName, round);
  assert.ok(message, `Message ${phaseName} manquant pour ${voterId}`);
  await message.collectors[0].collect({
    user: { id: voterId },
    values: [targetId],
    async update() {},
  });
}

const tiedFirstRound = [
  ["player-1", "player-2"],
  ["player-2", "player-1"],
  ["player-3", "player-1"],
  ["player-4", "player-2"],
];

async function runTieScenario(t, revoteTargets) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const game = createMockGame(Array(4).fill(ROLE_NAMES.CREW));
  let tieCount = 0;
  const alivePlayers = game.getAlivePlayers();
  const votePromise = voteMethods.collectDayVote({
    alivePlayers,
    privateChannels: game.privateChannels,
    durationMs: 10_000,
    onTie: async () => {
      tieCount += 1;
    },
  });

  await flushMicrotasks();
  for (const [voterId, targetId] of tiedFirstRound) {
    await castBallot(game, voterId, "Vote", targetId);
  }
  t.mock.timers.tick(500);
  await flushMicrotasks();

  for (let index = 0; index < 4; index++) {
    assert.ok(getBallotMessage(game, `player-${index + 1}`, "Revote"));
  }

  for (let index = 0; index < 4; index++) {
    const message = getBallotMessage(game, `player-${index + 1}`, "Revote");
    const options = message.payload.components[0]
      .toJSON()
      .components[0].options.map((option) => option.value);
    const expectedOptions = ["player-1", "player-2"].filter(
      (playerId) => playerId !== `player-${index + 1}`,
    );
    assert.deepEqual(new Set(options), new Set(expectedOptions));
    await castBallot(
      game,
      `player-${index + 1}`,
      "Revote",
      revoteTargets[index],
    );
  }

  t.mock.timers.tick(500);
  await flushMicrotasks();
  const result = await votePromise;

  assert.equal(tieCount, 1);
  assert.equal(result.firstResult.tied, true);
  return result;
}

test("Le vote de jour passe en revote après une égalité et élit le gagnant du revote", async (t) => {
  const result = await runTieScenario(t, [
    "player-2",
    "player-1",
    "player-1",
    "player-1",
  ]);

  assert.equal(result.targetId, "player-1");
  assert.equal(result.revoteResult.tied, false);
});

test("Une égalité persistante au revote ne met personne en biostase", async (t) => {
  const result = await runTieScenario(t, [
    "player-2",
    "player-1",
    "player-1",
    "player-2",
  ]);

  assert.equal(result.revoteResult.tied, true);
  assert.equal(result.targetId, null);
});

test("Le vote sans égalité se termine sans lancer de revote", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const game = createMockGame(Array(3).fill(ROLE_NAMES.CREW));
  game.phaseSignal = new EventEmitter();
  const votePromise = voteMethods.collectDayVote({
    alivePlayers: game.getAlivePlayers(),
    privateChannels: game.privateChannels,
    durationMs: 10_000,
    signal: game.phaseSignal,
  });

  await flushMicrotasks();
  await castBallot(game, "player-1", "Vote", "player-2");
  await castBallot(game, "player-2", "Vote", "player-1");
  await castBallot(game, "player-3", "Vote", "player-2");
  t.mock.timers.tick(500);
  await flushMicrotasks();

  const result = await votePromise;
  assert.equal(result.targetId, "player-2");
  assert.equal(result.revote, null);
  assert.equal(game.phaseSignal.listenerCount("skip"), 0);
});

test("Une action de nuit retire son écouteur de saut après une réponse", async () => {
  const game = createMockGame([ROLE_NAMES.ENGINEER, ROLE_NAMES.CREW]);
  game.phaseSignal = new EventEmitter();
  const actionsPromise = voteMethods.collectNightActions({
    alivePlayers: game.getAlivePlayers(),
    roles: game.roles,
    privateChannels: game.privateChannels,
    gnosiaChannel: null,
    durationMs: 10_000,
    roleNames: ROLE_NAMES,
    signal: game.phaseSignal,
  });

  await flushMicrotasks();
  const message = game.privateChannels.get("player-1").messages[0];
  const collector = message.collectors[0];
  await collector.collect({
    values: ["player-2"],
    async update() {},
  });
  collector.stop("selected");

  const actions = await actionsPromise;
  assert.equal(actions.engineerTargetId, "player-2");
  assert.equal(game.phaseSignal.listenerCount("skip"), 0);
});

test("La discussion se termine au consentement unanime et déclenche le saut de phase", async () => {
  const game = createMockGame([
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
  ]);
  game.turn = 2;
  game.phaseSignal = new EventEmitter();
  const phasePromise = runDiscussionPhase(game);

  await flushMicrotasks();
  const skipMessage = game.publicChannel.messages.at(-1);
  const collector = skipMessage.collectors[0];
  assert.equal(game.phase, "discussion");

  for (const player of game.players) {
    await collector.collect(createMockInteraction(player.id));
  }
  await phasePromise;

  assert.equal(game.phase, "idle");
  assert.equal(game.skipCount, 1);
  assert.equal(
    game.audioCalls.some(
      ([method, phase]) => method === "playPhase" && phase === "discussion",
    ),
    true,
  );
  assert.equal(
    game.audioCalls.some(([method]) => method === "playFileAndWait"),
    true,
  );
  assert.deepEqual(skipMessage.edits.at(-1).components, []);
});

test("La rediscussion de revote se ferme sur le signal externe de saut", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  game.phaseSignal = new EventEmitter();
  const phasePromise = runRevoteDiscussionPhase(game, ["Player 1", "Player 2"]);

  await flushMicrotasks();
  assert.equal(game.phase, "discussion");
  assert.equal(
    game.audioCalls.some(
      ([method, phase]) => method === "playPhase" && phase === "rediscussion",
    ),
    true,
  );
  game.phaseSignal.emit("skip");
  await flushMicrotasks();
  await phasePromise;

  assert.equal(game.phase, "idle");
  assert.equal(game.skipCount, 0);
  assert.equal(
    game.audioCalls.filter(([method]) => method === "playFileAndWait").length,
    2,
  );
});

test("La résolution du vote entre en phase vote et élimine la cible choisie", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.GNOSIA]);
  const targetId = "player-2";
  game.phaseSignal = new EventEmitter();
  game.config = { gnosiaCount: 1 };
  game.voteExclusions = new Set();
  game.formatVoteResults = () => "Résultat simulé";
  game.recordVoteSummary = () => {};
  game.gameLogger = { write() {} };
  nextDayVote = {
    targetId,
    firstVotes: new Map([["player-1", targetId]]),
    firstResult: { counts: new Map([[targetId, 1]]), tied: false },
    revote: null,
    revoteResult: null,
  };

  await actionMethods.resolveDayVote.call(game);

  assert.equal(game.phase, "vote");
  assert.equal(game.alive.has(targetId), false);
  assert.equal(game.lastBiostasisId, targetId);
  assert.equal(
    game.audioCalls.some(
      ([method, phase]) => method === "playPhase" && phase === "vote",
    ),
    true,
  );
});

test("La résolution des actions de nuit entre en phase nuit et rend la parole aux survivants", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.GNOSIA]);
  game.phaseSignal = new EventEmitter();
  game.pendingPublicAnnouncements = [];
  game.pendingNightDisappearances = [];
  game.gameLogger = { write() {} };
  game.recordNightSummary = () => {};
  game.notifyDoctorAboutBiostasis = async () => {};
  game.resolveEngineer = async () => {};
  game.resolveGnosiaAttack = async () => {};
  nextNightActions = {
    engineerTargetId: null,
    guardianTargetId: null,
    gnosiaTargetId: null,
  };

  await actionMethods.resolveNightActions.call(game);

  assert.equal(game.phase, "night");
  assert.equal(
    game.audioCalls.some(
      ([method, phase]) => method === "playPhase" && phase === "night",
    ),
    true,
  );
  assert.equal(
    game.audioCalls.some(([method]) => method === "stop"),
    true,
  );
  assert.equal(game.unmutedAlive, 1);
});

test.after(() => {
  logger.info = originalInfo;
});
