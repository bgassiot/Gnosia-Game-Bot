const assert = require("node:assert/strict");
const { test } = require("node:test");

const noVote = require("../src/game/gnosia/skills/noVote");
const votePriority = require("../src/game/gnosia/skills/votePriority");
const {
  createMockGame,
  createMockInteraction,
  flushMicrotasks,
  getActiveRequest,
} = require("../test-support/mockDiscord");

const voteSkills = [
  {
    id: "noVote",
    module: noVote,
    action: "noVoteYes",
    rejectionAction: "noVoteNo",
    name: "Ne pas voter",
  },
  {
    id: "votePriority",
    module: votePriority,
    action: "voteYes",
    rejectionAction: "voteNo",
    name: "Vote prioritaire",
  },
];

async function startVoteSkill(skill, game) {
  await skill.module[
    skill.id === "noVote" ? "startNoVote" : "startPriorityVote"
  ](game, createMockInteraction("player-1"), "player-1", "player-2");
  return getActiveRequest(game);
}

async function answerVote(skill, game, request, voterId, action) {
  const message = request.messages.get(voterId);
  const collector = message.collectors[0];
  const customId = `gnosiaSkill:${game.gameSessionId}:${action}:${request.id}:${voterId}`;
  await collector.collect(createMockInteraction(voterId, customId));
}

for (const skill of voteSkills) {
  test(`${skill.name} accepte une majorité`, async () => {
    const game = createMockGame([
      "Gnosia",
      "Membre d’équipage",
      "Membre d’équipage",
    ]);
    const request = await startVoteSkill(skill, game);

    await answerVote(skill, game, request, "player-2", skill.action);

    assert.equal(request.finished, true);
    assert.equal(
      game.skillUses[0].result,
      skill.id === "noVote" ? "blocked" : "success",
    );
    if (skill.id === "noVote") {
      assert.equal(game.voteExclusions.has("player-2"), true);
    } else {
      assert.equal(game.alive.has("player-2"), false);
      assert.equal(game.skipCount, 1);
    }
  });

  test(`${skill.name} est refusé par une majorité`, async () => {
    const game = createMockGame([
      "Gnosia",
      "Membre d’équipage",
      "Membre d’équipage",
    ]);
    const request = await startVoteSkill(skill, game);

    await answerVote(skill, game, request, "player-2", skill.rejectionAction);
    await answerVote(skill, game, request, "player-3", skill.rejectionAction);

    assert.equal(request.finished, true);
    assert.equal(
      game.skillUses[0].result,
      skill.id === "noVote" ? "failed" : "failed",
    );
    assert.equal(game.eliminations.length, 0);
    assert.equal(game.voteExclusions?.has("player-2") ?? false, false);
  });

  test(`${skill.name} termine sans réponse après expiration`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const game = createMockGame([
      "Gnosia",
      "Membre d’équipage",
      "Membre d’équipage",
    ]);
    const request = await startVoteSkill(skill, game);

    t.mock.timers.tick(30_000);
    await flushMicrotasks();

    assert.equal(request.finished, true);
    assert.equal(game.skillUses[0].result, "failed");
    assert.equal(game.eliminations.length, 0);
  });

  test(`${skill.name} refuse une cible invalide`, async () => {
    const game = createMockGame(["Gnosia", "Membre d’équipage"]);
    const interaction = createMockInteraction("player-1");
    const startMethod =
      skill.id === "noVote" ? "startNoVote" : "startPriorityVote";

    await skill.module[startMethod](
      game,
      interaction,
      "player-1",
      "missing-player",
    );

    assert.match(interaction.replies[0].content, /Cible invalide/);
    assert.equal(game.activeSkillRequests.size, 0);
  });

  test(`${skill.name} annule le vote si la cible est éliminée en cours de scrutin`, async () => {
    const game = createMockGame([
      "Gnosia",
      "Membre d’équipage",
      "Membre d’équipage",
    ]);
    const request = await startVoteSkill(skill, game);
    game.alive.delete("player-2");
    game.eliminated.add("player-2");

    await answerVote(skill, game, request, "player-3", skill.action);

    assert.equal(request.finished, true);
    assert.equal(game.skillUses[0].result, "invalid_target");
    assert.equal(game.eliminations.length, 0);
    assert.equal(game.skipCount, 0);
    assert.equal(game.voteExclusions?.has("player-2") ?? false, false);
  });
}
