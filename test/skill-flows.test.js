const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const biostasis = require("../src/game/gnosia/skills/biostasisSuspects");
const collaboration = require("../src/game/gnosia/skills/collaboration");
const confirmedHuman = require("../src/game/gnosia/skills/confirmedHuman");
const forcedReveal = require("../src/game/gnosia/skills/forcedReveal");
const skillMethods = require("../src/game/gnosia/skills");
const supplier = require("../src/game/gnosia/skills/supplier");
const { ROLE_NAMES } = require("../src/game/roles");
const {
  createMockGame,
  createMockInteraction,
  flushMicrotasks,
  getActiveRequest,
} = require("../test-support/mockDiscord");

async function answerSkillVote(game, request, voterId, action) {
  const message =
    request.messages?.get(voterId) ??
    game.privateChannels.get(voterId).messages.at(-1);
  const collector = message.collectors[0];
  const customId = `gnosiaSkill:${game.gameSessionId}:${action}:${request.id}:${voterId}`;
  await collector.collect(createMockInteraction(voterId, customId));
}

async function startBiostasis(game) {
  const interaction = createMockInteraction("player-1");
  interaction.values = [ROLE_NAMES.ENGINEER];

  await biostasis.handleInteraction(game, interaction, {
    action: "biostasisSelect",
    payload: "player-1",
  });

  return getActiveRequest(game);
}

test("Biostase des suspects élimine tous les joueurs revendiquant le rôle choisi après acceptation", async () => {
  const game = createMockGame([
    ROLE_NAMES.CREW,
    ROLE_NAMES.ENGINEER,
    ROLE_NAMES.GNOSIA,
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
  ]);
  game.claimedRoles.set(ROLE_NAMES.ENGINEER, new Set(["player-2", "player-3"]));
  const request = await startBiostasis(game);

  await answerSkillVote(game, request, "player-4", "biostasisYes");
  await answerSkillVote(game, request, "player-5", "biostasisYes");

  assert.equal(request.finished, true);
  assert.equal(game.alive.has("player-2"), false);
  assert.equal(game.alive.has("player-3"), false);
  assert.equal(game.skillUses[0].result, "accepted");
  assert.equal(game.skipCount, 1);
});

test("Biostase des suspects conserve les suspects si la majorité refuse", async () => {
  const game = createMockGame([
    ROLE_NAMES.CREW,
    ROLE_NAMES.ENGINEER,
    ROLE_NAMES.GNOSIA,
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
  ]);
  game.claimedRoles.set(ROLE_NAMES.ENGINEER, new Set(["player-2", "player-3"]));
  const request = await startBiostasis(game);

  await answerSkillVote(game, request, "player-2", "biostasisNo");
  await answerSkillVote(game, request, "player-3", "biostasisNo");
  await answerSkillVote(game, request, "player-4", "biostasisNo");

  assert.equal(request.finished, true);
  assert.equal(game.alive.has("player-2"), true);
  assert.equal(game.alive.has("player-3"), true);
  assert.equal(game.skillUses[0].result, "refused");
});

test("Biostase des suspects est refusée si personne ne vote", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const game = createMockGame([
    ROLE_NAMES.CREW,
    ROLE_NAMES.ENGINEER,
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
  ]);
  game.claimedRoles.set(ROLE_NAMES.ENGINEER, new Set(["player-2"]));
  const request = await startBiostasis(game);

  t.mock.timers.tick(30_000);
  await flushMicrotasks();

  assert.equal(request.finished, true);
  assert.equal(game.alive.has("player-2"), true);
  assert.equal(game.skillUses[0].result, "refused");
});

test("Biostase des suspects ignore un claimant éliminé avant la résolution", async () => {
  const game = createMockGame([
    ROLE_NAMES.CREW,
    ROLE_NAMES.ENGINEER,
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
  ]);
  game.claimedRoles.set(ROLE_NAMES.ENGINEER, new Set(["player-2"]));
  const request = await startBiostasis(game);
  game.alive.delete("player-2");

  await answerSkillVote(game, request, "player-3", "biostasisYes");
  await answerSkillVote(game, request, "player-4", "biostasisYes");

  assert.equal(game.alive.has("player-2"), false);
  assert.equal(game.eliminations.length, 0);
  assert.equal(game.skillUses[0].result, "no_claimants");
});

async function startCollaboration(game) {
  await collaboration.startCollabRequest(
    game,
    createMockInteraction("player-1"),
    "player-1",
    "player-2",
  );
  return getActiveRequest(game);
}

async function answerCollaboration(game, request, action) {
  const customId = `gnosiaSkill:${game.gameSessionId}:${action}:${request.id}:player-2`;
  await request.collector.collect(createMockInteraction("player-2", customId));
}

test("Collaboration acceptée crée un lien dans les deux sens et ouvre le salon", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  const request = await startCollaboration(game);

  await answerCollaboration(game, request, "collabYes");

  assert.equal(game.collaborations.get("player-1"), "player-2");
  assert.equal(game.collaborations.get("player-2"), "player-1");
  assert.equal(game.collaborationPermissionEdits.length, 2);
  assert.equal(
    game.skillUses.filter((use) => use.skillId === "collaboration").at(-1)
      .result,
    "accepted",
  );
  assert.equal(game.activeSkillRequests.size, 0);
});

test("Collaboration refusée ne crée pas de lien", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  const request = await startCollaboration(game);

  await answerCollaboration(game, request, "collabNo");

  assert.equal(game.collaborations.size, 0);
  assert.equal(
    game.skillUses.filter((use) => use.skillId === "collaboration").at(-1)
      .result,
    "refused",
  );
});

test("Collaboration sans réponse expire et retire la demande", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  const request = await startCollaboration(game);

  request.collector.stop("time");

  assert.equal(game.activeSkillRequests.size, 0);
  assert.equal(
    game.skillUses.filter((use) => use.skillId === "collaboration").at(-1)
      .result,
    "no_response",
  );
});

test("Collaboration refuse une cible éliminée avant son acceptation", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  const request = await startCollaboration(game);
  game.alive.delete("player-2");

  await answerCollaboration(game, request, "collabYes");

  assert.equal(game.collaborations.size, 0);
  assert.equal(
    game.skillUses.some(
      (use) => use.skillId === "collaboration" && use.result === "accepted",
    ),
    false,
  );
});

async function startHumanCheck(game) {
  await confirmedHuman.startHumanConfirmation(
    game,
    createMockInteraction("player-1"),
    "player-1",
  );
  return getActiveRequest(game);
}

async function answerHumanCheck(game, request, playerId, accepted) {
  const action = accepted ? "confirmedHumanYes" : "confirmedHumanNo";
  const customId = `gnosiaSkill:${game.gameSessionId}:${action}:${request.id}:${playerId}`;
  await request.messages
    .get(playerId)
    .collectors[0].collect(createMockInteraction(playerId, customId));
}

test("Confirmé humain enregistre une confirmation et un refus", async () => {
  const game = createMockGame([
    ROLE_NAMES.CREW,
    ROLE_NAMES.GNOSIA,
    ROLE_NAMES.CREW,
  ]);
  const request = await startHumanCheck(game);

  await answerHumanCheck(game, request, "player-2", true);
  await answerHumanCheck(game, request, "player-3", false);

  assert.equal(request.finished, true);
  assert.equal(game.activeSkillRequests.size, 0);
  assert.equal(game.skillUses[0].result, "completed");
  const summary = game.privateChannels
    .get("player-1")
    .messages.map((message) => message.payload.content)
    .join("\n");
  assert.match(summary, /a confirmé/);
  assert.match(summary, /a refusé de répondre/);
});

test("Confirmé humain marque les joueurs silencieux après expiration", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  const request = await startHumanCheck(game);

  t.mock.timers.tick(30_000);
  await flushMicrotasks();

  assert.equal(request.finished, true);
  assert.equal(game.skillUses[0].result, "timeout");
  const summary = game.privateChannels
    .get("player-1")
    .messages.map((message) => message.payload.content)
    .join("\n");
  assert.match(summary, /n’a pas répondu/);
});

test("Confirmé humain reste disponible si aucun joueur ne peut être contacté", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  game.privateChannels.delete("player-2");
  const interaction = createMockInteraction("player-1");

  await confirmedHuman.startHumanConfirmation(game, interaction, "player-1");

  assert.equal(game.confirmedHumanUsedToday, false);
  assert.equal(game.activeSkillRequests.size, 0);
  assert.match(interaction.replies[0].content, /Impossible de contacter/);
});

async function startForcedReveal(game, requestedRole) {
  const interaction = createMockInteraction("player-1");
  interaction.values = [requestedRole];
  await forcedReveal.handleInteraction(game, interaction, {
    action: "forcedRevealSelect",
    payload: "player-1",
  });
  return getActiveRequest(game);
}

async function answerForcedReveal(game, request, playerId, accepted) {
  const action = accepted ? "forcedRevealYes" : "forcedRevealNo";
  const customId = `gnosiaSkill:${game.gameSessionId}:${action}:${request.id}:${playerId}`;
  await request.messages
    .get(playerId)
    .collectors[0].collect(createMockInteraction(playerId, customId));
}

test("Révélation forcée enregistre la déclaration acceptée de l’Ingénieur", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const game = createMockGame([
    ROLE_NAMES.CREW,
    ROLE_NAMES.ENGINEER,
    ROLE_NAMES.CREW,
  ]);
  const request = await startForcedReveal(game, ROLE_NAMES.ENGINEER);

  await answerForcedReveal(game, request, "player-2", true);
  assert.equal(request.answers.get("player-2"), true);
  t.mock.timers.tick(30_000);
  await flushMicrotasks();

  assert.equal(request.finished, true);
  assert.equal(
    game.claimedRoles.get(ROLE_NAMES.ENGINEER)?.has("player-2"),
    true,
  );
  assert.equal(game.publicChannel.messages.length, 2);
  assert.equal(game.ttsLines.length, 2);
  assert.equal(game.skillUses[0].result, "claimed");
  assert.equal(
    game.publicChannel.messages.some((message) =>
      /Player 2/.test(message.payload),
    ),
    true,
  );
});

test("Révélation forcée respecte le refus du Docteur", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const game = createMockGame([
    ROLE_NAMES.CREW,
    ROLE_NAMES.DOCTOR,
    ROLE_NAMES.CREW,
  ]);
  const request = await startForcedReveal(game, ROLE_NAMES.DOCTOR);

  await answerForcedReveal(game, request, "player-2", false);
  t.mock.timers.tick(30_000);
  await flushMicrotasks();

  assert.equal(request.finished, true);
  assert.equal(game.skillUses[0].result, "no_claim");
  assert.equal(game.claimedRoles.size, 0);
  assert.match(
    game.publicChannel.messages.at(-1).payload,
    /personne ne se déclare/,
  );
});

test("Révélation forcée sans réponse ne crée aucune déclaration", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const game = createMockGame([
    ROLE_NAMES.CREW,
    ROLE_NAMES.DOCTOR,
    ROLE_NAMES.CREW,
  ]);
  const request = await startForcedReveal(game, ROLE_NAMES.DOCTOR);

  t.mock.timers.tick(30_000);
  await flushMicrotasks();

  assert.equal(game.skillUses[0].result, "no_claim");
  assert.equal(game.claimedRoles.size, 0);
});

test("Révélation forcée refuse un rôle absent de la partie", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  const interaction = createMockInteraction("player-1");
  interaction.values = [ROLE_NAMES.ENGINEER];

  await forcedReveal.handleInteraction(game, interaction, {
    action: "forcedRevealSelect",
    payload: "player-1",
  });

  assert.match(interaction.replies[0].content, /absent/);
  assert.equal(game.activeSkillRequests.size, 0);
});

async function startSupplierPlea(game, targetId = "player-2") {
  const result = supplier.offerPlea(game, targetId);
  await flushMicrotasks();
  return { result, request: getActiveRequest(game) };
}

test("En mode test, PLAYER_ID_6 reçoit toujours Supplier", (t) => {
  const originalTestMode = process.env.TEST_MODE;
  const originalPlayerId = process.env.PLAYER_ID_6;
  process.env.TEST_MODE = "true";
  process.env.PLAYER_ID_6 = "player-6";
  t.after(() => {
    if (originalTestMode === undefined) delete process.env.TEST_MODE;
    else process.env.TEST_MODE = originalTestMode;
    if (originalPlayerId === undefined) delete process.env.PLAYER_ID_6;
    else process.env.PLAYER_ID_6 = originalPlayerId;
  });

  const game = createMockGame(Array(6).fill(ROLE_NAMES.CREW));
  Object.assign(game, skillMethods);
  game.config = { gnosiaCount: 1, options: {} };
  game.initializeSkills();
  game.assignSkills();

  assert.equal(game.hasSkill("player-6", "supplier"), true);
});

test("Supplier peut refuser de supplier", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  const { result, request } = await startSupplierPlea(game);
  const customId = `gnosiaSkill:${game.gameSessionId}:supplierDecline:${request.id}:player-2`;

  await request.collector.collect(createMockInteraction("player-2", customId));

  assert.equal(await result, false);
  assert.equal(game.skillUses[0].result, "declined");
  assert.equal(game.activeSkillRequests.size, 0);
});

test("Supplier sans réponse est traité comme un refus", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  const { result, request } = await startSupplierPlea(game);

  request.collector.stop("time");

  assert.equal(await result, false);
  assert.equal(game.skillUses[0].result, "no_response");
});

for (const accepted of [true, false]) {
  test(`Supplier est ${accepted ? "épargné" : "maintenu en biostase"} selon le vote`, async () => {
    const game = createMockGame([
      ROLE_NAMES.CREW,
      ROLE_NAMES.CREW,
      ROLE_NAMES.CREW,
    ]);
    const { result, request } = await startSupplierPlea(game);
    const pleaId = `gnosiaSkill:${game.gameSessionId}:supplierPlead:${request.id}:player-2`;

    await request.collector.collect(createMockInteraction("player-2", pleaId));
    await flushMicrotasks();

    const voteRequest = [...game.activeSkillRequests.values()].find((active) =>
      active.id.startsWith("supplier_"),
    );
    assert.ok(voteRequest);
    const voterId = "player-1";
    const action = accepted ? "supplierYes" : "supplierNo";
    const customId = `gnosiaSkill:${game.gameSessionId}:${action}:${voteRequest.id}:${voterId}`;
    await voteRequest.messages
      .get(voterId)
      .collectors[0].collect(createMockInteraction(voterId, customId));
    if (!accepted) {
      const secondVoterId = "player-3";
      const secondId = `gnosiaSkill:${game.gameSessionId}:supplierNo:${voteRequest.id}:${secondVoterId}`;
      await voteRequest.messages
        .get(secondVoterId)
        .collectors[0].collect(createMockInteraction(secondVoterId, secondId));
    }
    await flushMicrotasks();

    assert.equal(await result, accepted);
    assert.equal(
      game.skillUses.at(-1).result,
      accepted ? "spared" : "maintained",
    );
    assert.equal(
      game.audioCalls.some(
        ([method, phase]) => method === "playPhase" && phase === "supply",
      ),
      true,
    );
  });
}

test("PLAYER_ID_1 déclenche aléatoirement un de ses thèmes lorsqu’il supplie", async (t) => {
  const originalPlayerId = process.env.PLAYER_ID_1;
  process.env.PLAYER_ID_1 = "player-2";
  t.after(() => {
    if (originalPlayerId === undefined) delete process.env.PLAYER_ID_1;
    else process.env.PLAYER_ID_1 = originalPlayerId;
  });

  const game = createMockGame([
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
  ]);
  const { result, request } = await startSupplierPlea(game);
  const pleaId = `gnosiaSkill:${game.gameSessionId}:supplierPlead:${request.id}:player-2`;

  await request.collector.collect(createMockInteraction("player-2", pleaId));
  await flushMicrotasks();

  const voteRequest = [...game.activeSkillRequests.values()].find((active) =>
    active.id.startsWith("supplier_"),
  );
  const yesId = `gnosiaSkill:${game.gameSessionId}:supplierYes:${voteRequest.id}:player-1`;
  await voteRequest.messages
    .get("player-1")
    .collectors[0].collect(createMockInteraction("player-1", yesId));
  await flushMicrotasks();

  assert.equal(await result, true);
  const playedTrack = game.audioCalls.find(
    ([method]) => method === "playLoop",
  )?.[1];
  assert.ok(
    [
      path.resolve(
        __dirname,
        "../sound/supply/Persona 4 Arena Ultimax - A Fool or a Clown.ogg",
      ),
      path.resolve(__dirname, "../sound/supply/Mad Father - Old Doll.ogg"),
    ].includes(playedTrack),
  );
  assert.equal(
    game.audioCalls.some(
      ([method, phase]) => method === "playPhase" && phase === "supply",
    ),
    false,
  );
});

test("Supplier ne démarre pas si le joueur ne peut pas être contacté", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.CREW]);
  game.privateChannels.delete("player-2");

  assert.equal(await supplier.offerPlea(game, "player-2"), false);
  assert.equal(game.activeSkillRequests.size, 0);
});
