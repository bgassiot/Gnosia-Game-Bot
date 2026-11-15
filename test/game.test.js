const assert = require("node:assert/strict");
const { after, test } = require("node:test");

const logger = require("../src/utils/logger");
const actionMethods = require("../src/game/gnosia/actions");
const {
  assignRoles,
  canAssignGnosiaConverter,
  generateRoleConfig,
  isGnosiaPlayer,
  ROLE_NAMES,
  TEST_ROLE_CONFIG,
  validateConfig,
} = require("../src/game/roles");
const revealMethods = require("../src/game/gnosia/reveal");
const { collectNightActions, resolveMajority } = require("../src/game/votes");
const {
  MockChannel,
  createMockInteraction,
  flushMicrotasks,
} = require("../test-support/mockDiscord");

const originalInfo = logger.info;
logger.info = () => {};

after(() => {
  logger.info = originalInfo;
});

function createGame(roleNames) {
  const players = roleNames.map((role, index) => ({
    id: `player-${index + 1}`,
    displayName: `Player ${index + 1}`,
    role,
  }));
  const announcements = [];
  const spokenLines = [];
  const privateMessages = new Map(players.map((player) => [player.id, []]));
  const eliminations = [];

  const game = {
    players,
    alive: new Set(players.map((player) => player.id)),
    eliminated: new Set(),
    roles: new Map(players.map((player) => [player.id, player.role])),
    privateChannels: new Map(
      players.map((player) => [
        player.id,
        {
          send: async (message) => privateMessages.get(player.id).push(message),
        },
      ]),
    ),
    summary: {},
    finished: false,
    getAlivePlayers() {
      return this.players.filter((player) => this.alive.has(player.id));
    },
    getPlayerName(playerId) {
      return (
        this.players.find((player) => player.id === playerId)?.displayName ??
        "Joueur inconnu"
      );
    },
    async eliminatePlayer(playerId, reason, options) {
      this.alive.delete(playerId);
      this.eliminated.add(playerId);
      eliminations.push({ playerId, reason, options });
    },
    announce: async (message) => announcements.push(message),
    tts: {
      say: async (line) => spokenLines.push(line),
    },
    gameLogger: {
      write() {},
    },
  };

  return { game, announcements, spokenLines, privateMessages, eliminations };
}

function createRevealGame(roleNames) {
  const fixture = createGame(roleNames);
  const { game, privateMessages } = fixture;
  const publicMessages = [];

  const createMessage = (content) => ({
    content: typeof content === "string" ? content : content.content,
    edits: [],
    async edit(payload) {
      this.content = payload.content;
      this.edits.push(payload);
      return this;
    },
  });

  game.phase = "discussion";
  game.turn = 1;
  game.gameSessionId = "test-session";
  game.config = { options: { engineer: true, doctor: true } };
  game.revealConsumed = new Set();
  game.revealPanelMessages = new Map();
  game.guardRevealPending = null;
  game.summary.publicReveals = [];
  game.claimedRoles = new Map();
  game.leviChannel = {
    send: async (content) => {
      const message = createMessage(content);
      publicMessages.push(message);
      return message;
    },
  };
  game.getGameRoleMention = () => "<@&game-role>";
  game.recordPublicReveal = (entry) => game.summary.publicReveals.push(entry);
  game.rememberClaim = (playerId, roleName) => {
    if (!game.claimedRoles.has(roleName))
      game.claimedRoles.set(roleName, new Set());
    game.claimedRoles.get(roleName).add(playerId);
  };
  game.refreshRevealPanels = async () => {};
  game.refreshSkillPanels = async () => {};

  for (const player of game.players) {
    game.privateChannels.set(player.id, {
      send: async (content) => {
        privateMessages.get(player.id).push(content);
        return createMessage(content);
      },
    });
  }

  Object.assign(game, revealMethods);

  return { ...fixture, game, publicMessages };
}

function createRevealInteraction(game, playerId, action, subjectId = playerId) {
  const replies = [];
  const updates = [];

  return {
    customId: `gnosiaReveal:${game.gameSessionId}:${action}:${subjectId}`,
    user: {
      id: playerId,
      toString: () => game.getPlayerName(playerId),
    },
    replies,
    updates,
    isRepliable: () => true,
    async reply(payload) {
      replies.push(payload);
    },
    async update(payload) {
      updates.push(payload);
    },
  };
}

async function chooseNightMenu(channel, messageIndex, playerId, value) {
  const message = channel.messages[messageIndex];
  assert.ok(message, `Menu de nuit ${messageIndex} manquant`);
  const collector = message.collectors[0];
  await collector.collect(
    Object.assign(createMockInteraction(playerId), { values: [value] }),
  );
  if (!collector.ended) collector.stop("selected");
}

const victoryScenarios = [
  {
    name: "Humains gagnants après élimination des Gnosia",
    roles: [ROLE_NAMES.CREW, ROLE_NAMES.DOCTOR],
    winner: "Humains",
  },
  {
    name: "Gnosia gagnants à parité",
    roles: [ROLE_NAMES.GNOSIA, ROLE_NAMES.CREW],
    winner: "Gnosia",
  },
  {
    name: "Fidèle AC gagnant avec les Gnosia",
    roles: [ROLE_NAMES.GNOSIA, ROLE_NAMES.AC_FOLLOWER],
    winner: "Gnosia",
    acFollowerWon: true,
  },
  {
    name: "Fidèle AC ne gagne pas avec les Humains",
    roles: [ROLE_NAMES.CREW, ROLE_NAMES.AC_FOLLOWER],
    winner: "Humains",
    acFollowerWon: false,
  },
  {
    name: "Bug gagnant seul avec la victoire humaine",
    roles: [ROLE_NAMES.CREW, ROLE_NAMES.BUG],
    winner: "Humains",
    bugDestroyedUniverse: true,
  },
  {
    name: "Bug prioritaire sur la victoire des Gnosia",
    roles: [ROLE_NAMES.GNOSIA, ROLE_NAMES.BUG],
    winner: "Gnosia",
    bugDestroyedUniverse: true,
  },
];

for (const scenario of victoryScenarios) {
  test(`Victoire : ${scenario.name}`, async () => {
    const { game, announcements } = createGame(scenario.roles);

    const victoryReached = await actionMethods.checkVictory.call(game);

    assert.equal(victoryReached, true);
    assert.equal(game.finished, true);
    assert.equal(game.summary.winner, scenario.winner);
    assert.equal(
      game.summary.acFollowerWon ?? false,
      scenario.acFollowerWon ?? false,
    );
    assert.equal(
      game.summary.bugDestroyedUniverse ?? false,
      scenario.bugDestroyedUniverse ?? false,
    );
    assert.equal(announcements.length, 1);
  });
}

test("La partie continue tant que les Gnosia sont en minorité", async () => {
  const { game, announcements } = createGame([
    ROLE_NAMES.GNOSIA,
    ROLE_NAMES.CREW,
    ROLE_NAMES.ENGINEER,
  ]);

  const victoryReached = await actionMethods.checkVictory.call(game);

  assert.equal(victoryReached, false);
  assert.equal(game.finished, false);
  assert.equal(announcements.length, 0);
});

test("Le vote désigne le joueur le plus voté", () => {
  const result = resolveMajority(
    new Map([
      ["voter-1", "target-a"],
      ["voter-2", "target-b"],
      ["voter-3", "target-a"],
    ]),
  );

  assert.equal(result.winnerId, "target-a");
  assert.equal(result.tied, false);
  assert.equal(result.counts.get("target-a"), 2);
});

test("Le vote signale une égalité", () => {
  const result = resolveMajority(
    new Map([
      ["voter-1", "target-a"],
      ["voter-2", "target-b"],
    ]),
  );

  assert.equal(result.winnerId, null);
  assert.equal(result.tied, true);
  assert.deepEqual(new Set(result.tiedIds), new Set(["target-a", "target-b"]));
});

test("Le vote sans réponse ne désigne personne", () => {
  const result = resolveMajority(new Map());

  assert.equal(result.winnerId, null);
  assert.equal(result.tied, false);
  assert.equal(result.counts.size, 0);
});

for (const playerCount of [5, 8, 12, 15]) {
  test(`L’attribution des rôles respecte la configuration pour ${playerCount} joueurs`, () => {
    const players = Array.from({ length: playerCount }, (_, index) => ({
      id: `assignment-${playerCount}-${index}`,
    }));
    const { roles, config } = assignRoles(players);
    const counts = new Map();

    for (const roleName of roles.values()) {
      counts.set(roleName, (counts.get(roleName) ?? 0) + 1);
    }

    assert.equal(roles.size, playerCount);
    assert.deepEqual(
      [...roles.keys()].sort(),
      players.map((player) => player.id).sort(),
    );
    assert.equal(counts.get(ROLE_NAMES.GNOSIA), config.gnosiaCount);

    for (const [option, roleName] of [
      ["engineer", ROLE_NAMES.ENGINEER],
      ["doctor", ROLE_NAMES.DOCTOR],
      ["guardian", ROLE_NAMES.GUARDIAN],
      ["acFollower", ROLE_NAMES.AC_FOLLOWER],
      ["bug", ROLE_NAMES.BUG],
    ]) {
      assert.equal(counts.get(roleName) ?? 0, config.options[option] ? 1 : 0);
    }

    assert.equal(
      counts.get(ROLE_NAMES.GUARD_DUTY) ?? 0,
      config.options.guardDuty ? 2 : 0,
    );
    assert.ok((counts.get(ROLE_NAMES.CREW) ?? 0) >= 1);
  });
}

test("Le mode test attribue un Gnosia et un équipier pour deux joueurs", (t) => {
  const originalTestMode = process.env.TEST_MODE;
  process.env.TEST_MODE = "true";
  t.after(() => {
    if (originalTestMode === undefined) delete process.env.TEST_MODE;
    else process.env.TEST_MODE = originalTestMode;
  });

  const players = [{ id: "test-player-1" }, { id: "test-player-2" }];
  const { roles, config } = assignRoles(players);

  assert.equal(roles.size, 2);
  assert.equal(
    [...roles.values()].filter((role) => role === ROLE_NAMES.GNOSIA).length,
    1,
  );
  assert.equal(
    [...roles.values()].filter((role) => role === ROLE_NAMES.CREW).length,
    1,
  );
  assert.equal(config.gnosiaCount, 1);
  assert.equal(
    Object.values(config.options).every((enabled) => !enabled),
    true,
  );
});

test("Le mode test peut activer Envoyé du Gnos avec un seul Gnosia à 5 joueurs", (t) => {
  const originalTestMode = process.env.TEST_MODE;
  const originalCustomRoles = { ...TEST_ROLE_CONFIG.customRoles };
  process.env.TEST_MODE = "true";
  Object.assign(TEST_ROLE_CONFIG.customRoles, {
    parasite: false,
    revolutionary: false,
    sendGnos: true,
  });
  t.after(() => {
    if (originalTestMode === undefined) delete process.env.TEST_MODE;
    else process.env.TEST_MODE = originalTestMode;
    Object.assign(TEST_ROLE_CONFIG.customRoles, originalCustomRoles);
  });

  const players = Array.from({ length: 5 }, (_, index) => ({
    id: `test-player-${index + 1}`,
  }));
  const { roles, config } = assignRoles(players);

  assert.equal(config.gnosiaCount, 1);
  assert.equal(config.customRoles.sendGnos, true);
  assert.equal(
    [...roles.values()].filter((role) => role === ROLE_NAMES.GNOSIA).length,
    1,
  );
});

test("Le mode test peut activer Parasite et Révolutionnaire à 5 joueurs", (t) => {
  const originalTestMode = process.env.TEST_MODE;
  const originalOptions = { ...TEST_ROLE_CONFIG.options };
  const originalCustomRoles = { ...TEST_ROLE_CONFIG.customRoles };
  process.env.TEST_MODE = "true";
  Object.assign(TEST_ROLE_CONFIG.options, {
    engineer: true,
    doctor: false,
    guardian: false,
    acFollower: false,
    bug: false,
    guardDuty: false,
  });
  Object.assign(TEST_ROLE_CONFIG.customRoles, {
    parasite: true,
    revolutionary: true,
    sendGnos: true,
  });
  t.after(() => {
    if (originalTestMode === undefined) delete process.env.TEST_MODE;
    else process.env.TEST_MODE = originalTestMode;
    Object.assign(TEST_ROLE_CONFIG.options, originalOptions);
    Object.assign(TEST_ROLE_CONFIG.customRoles, originalCustomRoles);
  });

  const players = Array.from({ length: 5 }, (_, index) => ({
    id: `test-player-${index + 1}`,
  }));
  const { roles, config } = assignRoles(players);

  assert.equal(config.customRoles.parasite, true);
  assert.equal(config.customRoles.revolutionary, true);
  assert.equal(config.customRoles.sendGnos, true);
  assert.equal([...roles.values()].filter((role) => role === ROLE_NAMES.GNOSIA).length, 1);
  assert.equal([...roles.values()].filter((role) => role === ROLE_NAMES.PARASITE).length, 1);
  assert.equal(
    [...roles.values()].filter((role) => role === ROLE_NAMES.REVOLUTIONARY)
      .length,
    1,
  );
  assert.equal([...roles.values()].filter((role) => role === ROLE_NAMES.CREW).length, 1);
});

test("Le mode test rejette les rôles custom s'il ne reste pas d'équipier simple", (t) => {
  const originalTestMode = process.env.TEST_MODE;
  const originalOptions = { ...TEST_ROLE_CONFIG.options };
  const originalCustomRoles = { ...TEST_ROLE_CONFIG.customRoles };
  process.env.TEST_MODE = "true";
  Object.assign(TEST_ROLE_CONFIG.options, {
    engineer: true,
    acFollower: true,
    bug: true,
  });
  Object.assign(TEST_ROLE_CONFIG.customRoles, {
    parasite: true,
    revolutionary: true,
    sendGnos: false,
  });
  t.after(() => {
    if (originalTestMode === undefined) delete process.env.TEST_MODE;
    else process.env.TEST_MODE = originalTestMode;
    Object.assign(TEST_ROLE_CONFIG.options, originalOptions);
    Object.assign(TEST_ROLE_CONFIG.customRoles, originalCustomRoles);
  });

  assert.throws(() => generateRoleConfig(5), /Configuration TEST_ROLE_CONFIG invalide/);
});

test("Le mode normal n'attribue aucun rôle custom", () => {
  const players = Array.from({ length: 10 }, (_, index) => ({
    id: `normal-player-${index}`,
  }));

  const { roles, config } = assignRoles(players);

  assert.equal(config.mode, "normal");
  assert.deepEqual(config.customRoles, {
    parasite: false,
    revolutionary: false,
    sendGnos: false,
  });
  assert.equal(
    [...roles.values()].some(
      (role) =>
        role === ROLE_NAMES.PARASITE || role === ROLE_NAMES.REVOLUTIONARY,
    ),
    false,
  );
});

test("Les Chargés de Garde sont exclus à 5 et 6 joueurs hors mode test", (t) => {
  const originalTestMode = process.env.TEST_MODE;
  delete process.env.TEST_MODE;
  t.after(() => {
    if (originalTestMode === undefined) delete process.env.TEST_MODE;
    else process.env.TEST_MODE = originalTestMode;
  });

  const options = {
    engineer: false,
    doctor: false,
    guardian: false,
    acFollower: false,
    bug: false,
    guardDuty: true,
  };

  for (const playerCount of [5, 6]) {
    const players = Array.from({ length: playerCount }, (_, index) => `P${index}`);
    assert.equal(validateConfig(players, 1, options)[0], false);
  }

  process.env.TEST_MODE = "true";
  for (const playerCount of [5, 6]) {
    const players = Array.from({ length: playerCount }, (_, index) => `P${index}`);
    assert.equal(validateConfig(players, 1, options)[0], true);
  }
});

test("Le Bug est moins fréquent dans les parties à 5 et 6 joueurs", (t) => {
  const originalTestMode = process.env.TEST_MODE;
  delete process.env.TEST_MODE;
  t.after(() => {
    if (originalTestMode === undefined) delete process.env.TEST_MODE;
    else process.env.TEST_MODE = originalTestMode;
  });

  for (const playerCount of [5, 6]) {
    let draws = 0;
    let bugConfigs = 0;
    const sampleCount = 1000;

    for (let index = 0; index < sampleCount; index++) {
      const { options } = generateRoleConfig(
        playerCount,
        () => (draws++ % sampleCount) / sampleCount,
      );
      if (options.bug) bugConfigs++;
    }

    assert.ok(bugConfigs / sampleCount < 0.35);
  }
});

test("Envoyer du Gnos n'est éligible que si la partie est sous le plafond de Gnosia", () => {
  for (const [playerCount, gnosiaCount, expected] of [
    [5, 1, false],
    [7, 2, false],
    [8, 1, true],
    [15, 3, true],
    [15, 6, false],
  ]) {
    assert.equal(
      canAssignGnosiaConverter(playerCount, gnosiaCount),
      expected,
      `${playerCount} joueurs et ${gnosiaCount} Gnosia`,
    );
  }
});

test("Le mode custom respecte les limites de roles et garde un equipier simple", () => {
  for (const playerCount of [5, 8, 12, 15]) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const players = Array.from({ length: playerCount }, (_, index) => ({
        id: `custom-${playerCount}-${attempt}-${index}`,
      }));
      const { roles, config } = assignRoles(players, { mode: "custom" });
      const counts = new Map();

      for (const role of roles.values()) {
        counts.set(role, (counts.get(role) ?? 0) + 1);
      }

      assert.equal(roles.size, playerCount);
      assert.equal(counts.get(ROLE_NAMES.GNOSIA), config.gnosiaCount);
      assert.ok((counts.get(ROLE_NAMES.CREW) ?? 0) >= 1);
      assert.ok((counts.get(ROLE_NAMES.PARASITE) ?? 0) <= 1);
      assert.ok((counts.get(ROLE_NAMES.REVOLUTIONARY) ?? 0) <= 1);
      assert.equal(
        Boolean(counts.get(ROLE_NAMES.PARASITE)),
        config.customRoles.parasite,
      );
      assert.equal(
        Boolean(counts.get(ROLE_NAMES.REVOLUTIONARY)),
        config.customRoles.revolutionary,
      );
      if (config.customRoles.sendGnos) {
        assert.ok(config.gnosiaCount < Math.floor((playerCount - 3) / 2));
      }
    }
  }
});

test("Le Gnosia converti garde son role et rejoint le camp Gnosia", async () => {
  const { game, privateMessages } = createGame([
    ROLE_NAMES.GNOSIA,
    ROLE_NAMES.ENGINEER,
    ROLE_NAMES.CREW,
  ]);
  const permissionUpdates = [];
  const gnosiaMessages = [];
  game.gnosiaConverted = new Set();
  game.gnosiaConversionUsed = false;
  game.setGnosiaChannelAccess = async (playerId, enabled) =>
    permissionUpdates.push([playerId, enabled]);
  game.gnosiaChannel = {
    async send(message) {
      gnosiaMessages.push(message);
    },
  };

  assert.equal(
    await actionMethods.convertToGnosia.call(game, "player-2"),
    true,
  );
  assert.equal(game.roles.get("player-2"), ROLE_NAMES.ENGINEER);
  assert.equal(isGnosiaPlayer(game, "player-2"), true);
  assert.equal(game.gnosiaConversionUsed, true);
  assert.deepEqual(permissionUpdates, [["player-2", true]]);
  assert.match(privateMessages.get("player-2").join(" "), /converti en Gnosia/);
  assert.match(gnosiaMessages[0], /Player 2/);
  assert.equal(await actionMethods.convertToGnosia.call(game, "player-3"), false);
});

test("L'Envoyé du Gnos reste Gnosia et peut convertir une cible", async () => {
  const players = [
    { id: "sender", displayName: "Envoyé" },
    { id: "crew", displayName: "Équipier" },
  ];
  const roles = new Map([
    ["sender", ROLE_NAMES.GNOSIA_SENDER],
    ["crew", ROLE_NAMES.CREW],
  ]);
  const gnosiaChannel = new MockChannel();
  const senderChannel = new MockChannel();
  const pendingActions = collectNightActions({
    alivePlayers: players,
    roles,
    privateChannels: new Map([["sender", senderChannel]]),
    gnosiaChannel,
    durationMs: 30_000,
    roleNames: ROLE_NAMES,
    gnosiaSenderId: "sender",
  });

  await flushMicrotasks();
  await chooseNightMenu(gnosiaChannel, 0, "sender", "crew");
  await flushMicrotasks();

  const confirmationMessage = senderChannel.messages[0];
  assert.match(confirmationMessage.payload.content, /choisi.*cible/i);
  assert.match(
    confirmationMessage.payload.components[0].components[0].data.label,
    /Confirmer l’infection/,
  );
  const confirmId =
    confirmationMessage.payload.components[0].components[0].data.custom_id;
  await confirmationMessage.collectors[0].collect(
    createMockInteraction("sender", confirmId),
  );

  const actions = await pendingActions;
  assert.equal(isGnosiaPlayer({ roles }, "sender"), true);
  assert.equal(actions.gnosiaConversionTargetId, "crew");
  assert.equal(actions.gnosiaTargetId, null);
});

test("L’Envoyé du Gnos peut refuser la conversion après le choix de cible", async () => {
  const players = [
    { id: "sender", displayName: "Envoyé" },
    { id: "crew", displayName: "Équipier" },
  ];
  const gnosiaChannel = new MockChannel();
  const senderChannel = new MockChannel();
  const pendingActions = collectNightActions({
    alivePlayers: players,
    roles: new Map([
      ["sender", ROLE_NAMES.GNOSIA_SENDER],
      ["crew", ROLE_NAMES.CREW],
    ]),
    privateChannels: new Map([["sender", senderChannel]]),
    gnosiaChannel,
    durationMs: 30_000,
    roleNames: ROLE_NAMES,
    gnosiaSenderId: "sender",
  });

  await flushMicrotasks();
  await chooseNightMenu(gnosiaChannel, 0, "sender", "crew");
  await flushMicrotasks();

  const confirmationMessage = senderChannel.messages[0];
  const declineId =
    confirmationMessage.payload.components[0].components[1].data.custom_id;
  await confirmationMessage.collectors[0].collect(
    createMockInteraction("sender", declineId),
  );

  const actions = await pendingActions;
  assert.equal(actions.gnosiaTargetId, "crew");
  assert.equal(actions.gnosiaConversionTargetId, null);
});

test("Les Gnosia doivent tous être prêts avant l'ouverture du vote nocturne", async (t) => {
  t.mock.method(Math, "random", () => 0);
  const players = [
    { id: "gnosia-1", displayName: "Gnosia 1" },
    { id: "gnosia-2", displayName: "Gnosia 2" },
    { id: "crew", displayName: "Equipier" },
  ];
  const gnosiaChannel = new MockChannel();
  const pendingActions = collectNightActions({
    alivePlayers: players,
    roles: new Map([
      ["gnosia-1", ROLE_NAMES.GNOSIA],
      ["gnosia-2", ROLE_NAMES.GNOSIA],
      ["crew", ROLE_NAMES.CREW],
    ]),
    privateChannels: new Map(),
    gnosiaChannel,
    durationMs: 30_000,
    roleNames: ROLE_NAMES,
  });

  await flushMicrotasks();

  const readinessMessage = gnosiaChannel.messages[0];
  assert.match(
    readinessMessage.payload.components[0].components[0].data.label,
    /Prêt à voter/,
  );
  assert.equal(gnosiaChannel.messages.length, 1);
  const readinessId =
    readinessMessage.payload.components[0].components[0].data.custom_id;

  await readinessMessage.collectors[0].collect(
    createMockInteraction("gnosia-1", readinessId),
  );
  await flushMicrotasks();
  assert.equal(gnosiaChannel.messages.length, 1);

  await readinessMessage.collectors[0].collect(
    createMockInteraction("gnosia-2", readinessId),
  );
  await flushMicrotasks();

  const attackMessageIndex = gnosiaChannel.messages.findIndex((message) =>
    message.payload.content.includes("Attaque Gnosia"),
  );
  assert.notEqual(attackMessageIndex, -1);
  await chooseNightMenu(gnosiaChannel, attackMessageIndex, "gnosia-1", "crew");

  const actions = await pendingActions;
  assert.equal(actions.gnosiaTargetId, "crew");
});

test("Le Parasite infecte une cible une seule fois et le Docteur peut la soigner", async () => {
  const { game, announcements, spokenLines, privateMessages } = createGame([
    ROLE_NAMES.PARASITE,
    ROLE_NAMES.CREW,
  ]);
  game.parasiteId = "player-1";
  game.infected = new Set();
  game.turn = 1;

  assert.equal(await actionMethods.infectPlayer.call(game, "player-1"), false);
  assert.equal(await actionMethods.infectPlayer.call(game, "player-2"), true);
  assert.equal(await actionMethods.infectPlayer.call(game, "player-2"), false);
  assert.equal(game.infected.has("player-2"), true);
  assert.equal(announcements.length, 1);
  assert.match(announcements[0], /nouvelle présence Gnosia/);
  assert.match(spokenLines[0], /nouvelle présence Gnosia/);
  assert.equal(await actionMethods.cureInfection.call(game, "player-2"), true);
  assert.equal(game.infected.has("player-2"), false);
  assert.match(privateMessages.get("player-2").join(" "), /parasité/);
  assert.match(privateMessages.get("player-2").join(" "), /soignée/);
});

test("Les infectés gagnent en plus du camp normal si tous les autres survivants le sont", async () => {
  const { game, announcements } = createGame([
    ROLE_NAMES.PARASITE,
    ROLE_NAMES.CREW,
  ]);
  game.parasiteId = "player-1";
  game.infected = new Set(["player-2"]);

  assert.equal(await actionMethods.checkVictory.call(game), true);
  assert.equal(game.summary.winner, "Humains");
  assert.equal(game.summary.infectedWon, true);
  assert.equal(announcements.length, 2);
  assert.match(announcements[1], /infectés remportent aussi/);
});

test("Le Parasite gagne avec les Gnosia si tous les Gnosia survivants sont infectés", async () => {
  const { game, announcements } = createGame([
    ROLE_NAMES.GNOSIA,
    ROLE_NAMES.CREW,
    ROLE_NAMES.PARASITE,
  ]);
  game.alive.delete("player-3");
  game.parasiteId = "player-3";
  game.infected = new Set(["player-1"]);

  assert.equal(await actionMethods.checkVictory.call(game), true);
  assert.equal(game.summary.winner, "Gnosia");
  assert.equal(game.summary.infectedWon, true);
  assert.match(announcements[1], /infectés remportent aussi/);
});

test("Le Révolutionnaire ennemi gagne s'il est le dernier survivant", async () => {
  const { game, announcements } = createGame([ROLE_NAMES.REVOLUTIONARY]);
  game.revolutionaryPaths = new Map([["player-1", "enemy"]]);

  assert.equal(await actionMethods.checkVictory.call(game), true);
  assert.equal(game.summary.winner, "Révolutionnaire");
  assert.match(announcements[0], /dernier survivant/);
});

test("Le Révolutionnaire ennemi laisse continuer la partie sans Gnosia", async () => {
  const { game, announcements } = createGame([
    ROLE_NAMES.REVOLUTIONARY,
    ROLE_NAMES.CREW,
    ROLE_NAMES.CREW,
  ]);
  game.revolutionaryPaths = new Map([["player-1", "enemy"]]);

  assert.equal(await actionMethods.checkVictory.call(game), false);
  assert.equal(game.finished, false);
  assert.equal(announcements.length, 0);
});

test("Le Révolutionnaire ennemi gagne contre le dernier humain sans Gnosia", async () => {
  const { game, announcements } = createGame([
    ROLE_NAMES.REVOLUTIONARY,
    ROLE_NAMES.CREW,
  ]);
  game.revolutionaryPaths = new Map([["player-1", "enemy"]]);

  assert.equal(await actionMethods.checkVictory.call(game), true);
  assert.equal(game.summary.winner, "Révolutionnaire");
  assert.match(announcements[0], /dernier face à Player 2/);
});

test("Le Bug gagne contre le Révolutionnaire ennemi sans Gnosia", async () => {
  const { game, announcements } = createGame([
    ROLE_NAMES.REVOLUTIONARY,
    ROLE_NAMES.BUG,
  ]);
  game.revolutionaryPaths = new Map([["player-1", "enemy"]]);

  assert.equal(await actionMethods.checkVictory.call(game), true);
  assert.equal(game.summary.winner, "Humains");
  assert.equal(game.summary.bugDestroyedUniverse, true);
  assert.match(announcements[0], /le Bug détruit l’univers/);
});

test("Le Révolutionnaire suspect est humain au départ puis apparaît Gnosia aux scans", async () => {
  const { game, privateMessages } = createGame([
    ROLE_NAMES.REVOLUTIONARY,
    ROLE_NAMES.ENGINEER,
  ]);
  game.revolutionaryPaths = new Map();

  await actionMethods.resolveEngineer.call(game, "player-1");
  assert.match(privateMessages.get("player-2").join(" "), /Humain/);

  game.revolutionaryPaths.set("player-1", "suspect");
  await actionMethods.resolveEngineer.call(game, "player-1");
  assert.match(privateMessages.get("player-2").join(" "), /Gnosia/);
});

test("Le Parasite ne reçoit que des cibles non infectées", async () => {
  const players = [
    { id: "parasite", displayName: "Parasite" },
    { id: "already-infected", displayName: "Infecté" },
    { id: "healthy", displayName: "Sain" },
  ];
  const channel = new MockChannel();
  const pendingActions = collectNightActions({
    alivePlayers: players,
    roles: new Map([
      ["parasite", ROLE_NAMES.PARASITE],
      ["already-infected", ROLE_NAMES.CREW],
      ["healthy", ROLE_NAMES.CREW],
    ]),
    privateChannels: new Map([["parasite", channel]]),
    durationMs: 30_000,
    roleNames: ROLE_NAMES,
    parasiteId: "parasite",
    infected: new Set(["already-infected"]),
  });

  await flushMicrotasks();
  await chooseNightMenu(channel, 0, "parasite", "healthy");
  const actions = await pendingActions;

  assert.equal(actions.parasiteTargetId, "healthy");
});

test("Le Docteur peut explicitement passer son tour de soin", async () => {
  const players = [
    { id: "doctor", displayName: "Docteur" },
    { id: "crew", displayName: "Equipier" },
  ];
  const channel = new MockChannel();
  const pendingActions = collectNightActions({
    alivePlayers: players,
    roles: new Map([
      ["doctor", ROLE_NAMES.DOCTOR],
      ["crew", ROLE_NAMES.CREW],
    ]),
    privateChannels: new Map([["doctor", channel]]),
    durationMs: 30_000,
    roleNames: ROLE_NAMES,
    parasiteId: "parasite",
  });

  await flushMicrotasks();
  await chooseNightMenu(channel, 0, "doctor", "none");
  const actions = await pendingActions;

  assert.equal(actions.doctorHealTargetId, null);
});

test("Le Révolutionnaire peut choisir l'ennemi et une cible hors Bug", async () => {
  const players = [
    { id: "revolutionary", displayName: "Revolutionnaire" },
    { id: "gnosia", displayName: "Gnosia" },
    { id: "bug", displayName: "Bug" },
  ];
  const channel = new MockChannel();
  const pendingActions = collectNightActions({
    alivePlayers: players,
    roles: new Map([
      ["revolutionary", ROLE_NAMES.REVOLUTIONARY],
      ["gnosia", ROLE_NAMES.GNOSIA],
      ["bug", ROLE_NAMES.BUG],
    ]),
    privateChannels: new Map([["revolutionary", channel]]),
    durationMs: 30_000,
    roleNames: ROLE_NAMES,
  });

  await flushMicrotasks();
  await chooseNightMenu(channel, 0, "revolutionary", "enemy");
  await flushMicrotasks();
  await chooseNightMenu(channel, 1, "revolutionary", "gnosia");
  const actions = await pendingActions;

  assert.equal(actions.revolutionaryChoice, "enemy");
  assert.equal(actions.revolutionaryTargetId, "gnosia");
});

const engineerScenarios = [
  { name: "un Humain", targetRole: ROLE_NAMES.CREW, result: "Humain" },
  { name: "un Gnosia", targetRole: ROLE_NAMES.GNOSIA, result: "Gnosia" },
  {
    name: "le Bug",
    targetRole: ROLE_NAMES.BUG,
    result: "Humain",
    eliminatesTarget: true,
  },
];

for (const scenario of engineerScenarios) {
  test(`L’Ingénieur analyse ${scenario.name}`, async () => {
    const { game, privateMessages, eliminations } = createGame([
      ROLE_NAMES.ENGINEER,
      scenario.targetRole,
    ]);
    const targetId = "player-2";

    await actionMethods.resolveEngineer.call(game, targetId);

    const report = privateMessages.get("player-1").join("\n");
    assert.match(report, new RegExp(`\\*\\*${scenario.result}\\*\\*`));
    assert.equal(game.alive.has(targetId), !scenario.eliminatesTarget);
    assert.equal(eliminations.length, scenario.eliminatesTarget ? 1 : 0);

    if (scenario.eliminatesTarget) {
      assert.equal(eliminations[0].reason, "engineer_bug");
      assert.deepEqual(game.pendingNightDisappearances, [targetId]);
    }
  });
}

test("Un Gnosia qui revendique Ingénieur choisit une cible puis un résultat avant la fin de nuit", async () => {
  const players = [
    { id: "player-1", displayName: "Player 1" },
    { id: "player-2", displayName: "Player 2" },
  ];
  const channel = new MockChannel();
  let resolved = false;
  const pendingActions = collectNightActions({
    alivePlayers: players,
    roles: new Map([
      ["player-1", ROLE_NAMES.GNOSIA],
      ["player-2", ROLE_NAMES.CREW],
    ]),
    privateChannels: new Map([["player-1", channel]]),
    durationMs: 30_000,
    roleNames: ROLE_NAMES,
    claimedRoles: new Map([[ROLE_NAMES.ENGINEER, new Set(["player-1"])]]),
  }).then((result) => {
    resolved = true;
    return result;
  });

  await flushMicrotasks();
  assert.match(
    channel.messages[0].payload.content,
    /Analyse Ingénieur revendiquée/,
  );
  await channel.messages[0].collectors[0].collect(
    Object.assign(createMockInteraction("player-1"), { values: ["player-2"] }),
  );
  await flushMicrotasks();

  assert.equal(resolved, false);
  assert.match(channel.messages[1].payload.content, /Résultat de l’analyse/);
  await channel.messages[1].collectors[0].collect(
    Object.assign(createMockInteraction("player-1"), { values: ["Gnosia"] }),
  );

  await pendingActions;
  assert.equal(resolved, true);
  assert.match(channel.messages[2].payload, /Player 2.*Gnosia/);
});

test("Un menteur qui revendique Docteur choisit le résultat de son autopsie", async () => {
  const players = [
    { id: "player-1", displayName: "Player 1" },
    { id: "player-2", displayName: "Player 2" },
  ];
  const channel = new MockChannel();
  const pendingActions = collectNightActions({
    alivePlayers: players,
    roles: new Map([
      ["player-1", ROLE_NAMES.AC_FOLLOWER],
      ["player-2", ROLE_NAMES.CREW],
    ]),
    privateChannels: new Map([["player-1", channel]]),
    durationMs: 30_000,
    roleNames: ROLE_NAMES,
    claimedRoles: new Map([[ROLE_NAMES.DOCTOR, new Set(["player-1"])]]),
    lastBiostasisId: "player-2",
  });

  await flushMicrotasks();
  assert.match(channel.messages[0].payload.content, /Autopsie revendiquée/);
  await channel.messages[0].collectors[0].collect(
    Object.assign(createMockInteraction("player-1"), { values: ["Humain"] }),
  );

  await pendingActions;
  assert.match(channel.messages[1].payload, /Player 2.*Humain/);
});

test("L’Ange Gardien bloque l’attaque des Gnosia sur sa cible", async () => {
  const { game, eliminations } = createGame([
    ROLE_NAMES.GNOSIA,
    ROLE_NAMES.GUARDIAN,
    ROLE_NAMES.CREW,
  ]);
  const targetId = "player-3";

  await actionMethods.resolveGnosiaAttack.call(game, targetId, targetId);

  assert.equal(game.alive.has(targetId), true);
  assert.equal(eliminations.length, 0);
  assert.deepEqual(game.pendingNightDisappearances ?? [], []);
});

test("L’attaque des Gnosia élimine sa cible sans protection", async () => {
  const { game, eliminations } = createGame([
    ROLE_NAMES.GNOSIA,
    ROLE_NAMES.CREW,
  ]);
  const targetId = "player-2";

  await actionMethods.resolveGnosiaAttack.call(game, targetId, null);

  assert.equal(game.alive.has(targetId), false);
  assert.equal(eliminations.length, 1);
  assert.equal(eliminations[0].reason, "gnosia_attack");
  assert.deepEqual(game.pendingNightDisappearances, [targetId]);
});

test("Les Gnosia ne peuvent pas éliminer le Révolutionnaire de voie suspecte", async () => {
  const { game, eliminations } = createGame([
    ROLE_NAMES.GNOSIA,
    ROLE_NAMES.REVOLUTIONARY,
  ]);
  const targetId = "player-2";
  game.revolutionaryPaths = new Map([[targetId, "suspect"]]);

  await actionMethods.resolveGnosiaAttack.call(game, targetId, null);

  assert.equal(game.alive.has(targetId), true);
  assert.equal(eliminations.length, 0);
  assert.deepEqual(game.pendingNightDisappearances ?? [], []);
});

test("Les Gnosia ne peuvent pas éliminer le Bug pendant la nuit", async () => {
  const { game, eliminations } = createGame([
    ROLE_NAMES.GNOSIA,
    ROLE_NAMES.BUG,
  ]);
  const bugId = "player-2";

  await actionMethods.resolveGnosiaAttack.call(game, bugId, null);

  assert.equal(game.alive.has(bugId), true);
  assert.equal(eliminations.length, 0);
  assert.deepEqual(game.pendingNightDisappearances ?? [], []);
});

for (const scenario of [
  { name: "un Gnosia", targetRole: ROLE_NAMES.GNOSIA, result: "Gnosia" },
  { name: "un Humain", targetRole: ROLE_NAMES.CREW, result: "Humain" },
]) {
  test(`Le Docteur reçoit le rapport de biostase pour ${scenario.name}`, async () => {
    const { game, privateMessages } = createGame([
      ROLE_NAMES.DOCTOR,
      scenario.targetRole,
    ]);
    const targetId = "player-2";
    game.lastBiostasisId = targetId;
    game.alive.delete(targetId);
    game.eliminated.add(targetId);

    await actionMethods.notifyDoctorAboutBiostasis.call(game);

    const report = privateMessages.get("player-1").join("\n");
    assert.match(report, new RegExp(`était .*\\*\\*${scenario.result}\\*\\*`));
    assert.equal(game.lastBiostasisId, null);
  });
}

for (const scenario of [
  { name: "un Gnosia infecté", role: ROLE_NAMES.GNOSIA },
  { name: "le Parasite", role: ROLE_NAMES.PARASITE },
]) {
  test(`Le Docteur voit une cible contaminée comme humaine : ${scenario.name}`, async () => {
    const { game, privateMessages } = createGame([
      ROLE_NAMES.DOCTOR,
      scenario.role,
    ]);
    const targetId = "player-2";
    game.lastBiostasisId = targetId;
    game.alive.delete(targetId);
    game.eliminated.add(targetId);
    game.infected = new Set(
      scenario.role === ROLE_NAMES.PARASITE ? [] : [targetId],
    );

    await actionMethods.notifyDoctorAboutBiostasis.call(game);

    const report = privateMessages.get("player-1").join("\n");
    assert.match(report, /était .*\*\*Humain\*\*/);
    assert.match(report, /Était infecté/);
  });
}

for (const roleName of [ROLE_NAMES.ENGINEER, ROLE_NAMES.DOCTOR]) {
  test(`Le vrai ${roleName} peut se dévoiler une seule fois`, async () => {
    const { game, publicMessages } = createRevealGame([
      roleName,
      ROLE_NAMES.CREW,
    ]);
    const playerId = "player-1";
    const interaction = createRevealInteraction(game, playerId, "trueRole");

    await game.handleRevealInteraction(interaction);
    const repeatedInteraction = createRevealInteraction(
      game,
      playerId,
      "trueRole",
    );
    await game.handleRevealInteraction(repeatedInteraction);

    assert.equal(publicMessages.length, 1);
    assert.equal(game.summary.publicReveals.length, 1);
    assert.equal(game.summary.publicReveals[0].kind, "true_role");
    assert.equal(game.summary.publicReveals[0].claimedRole, roleName);
    assert.equal(game.revealConsumed.has(playerId), true);
    assert.match(
      repeatedInteraction.replies[0].content,
      /plus utiliser ce dévoilement/,
    );
  });
}

for (const actualRole of [
  ROLE_NAMES.GNOSIA,
  ROLE_NAMES.AC_FOLLOWER,
  ROLE_NAMES.BUG,
]) {
  for (const fakeRole of [ROLE_NAMES.ENGINEER, ROLE_NAMES.DOCTOR]) {
    test(`${actualRole} peut usurper le rôle ${fakeRole}`, async () => {
      const { game, publicMessages } = createRevealGame([
        actualRole,
        ROLE_NAMES.CREW,
      ]);
      const playerId = "player-1";
      const interaction = createRevealInteraction(
        game,
        playerId,
        "fakeRole",
        `${playerId}:${fakeRole}`,
      );

      await game.handleRevealInteraction(interaction);

      assert.equal(publicMessages.length, 1);
      assert.equal(game.summary.publicReveals.length, 1);
      assert.equal(game.summary.publicReveals[0].kind, "fake_role");
      assert.equal(game.summary.publicReveals[0].claimedRole, fakeRole);
      assert.equal(game.summary.publicReveals[0].actualRole, actualRole);
      assert.equal(game.revealConsumed.has(playerId), true);
    });
  }
}

for (const accepted of [true, false]) {
  test(`Le binôme Garde ${accepted ? "accepte" : "refuse"} le dévoilement`, async () => {
    const { game, publicMessages } = createRevealGame([
      ROLE_NAMES.GUARD_DUTY,
      ROLE_NAMES.GUARD_DUTY,
      ROLE_NAMES.CREW,
    ]);
    const initiatorId = "player-1";
    const partnerId = "player-2";

    await game.handleRevealInteraction(
      createRevealInteraction(game, initiatorId, "guardRequest"),
    );
    await game.handleRevealInteraction(
      createRevealInteraction(
        game,
        partnerId,
        accepted ? "guardYes" : "guardNo",
        initiatorId,
      ),
    );

    assert.equal(game.guardRevealPending, null);
    assert.equal(game.summary.publicReveals.length, accepted ? 1 : 0);
    assert.equal(game.revealConsumed.has(initiatorId), accepted);
    assert.equal(game.revealConsumed.has(partnerId), accepted);

    if (accepted) {
      assert.equal(game.summary.publicReveals[0].kind, "guard_pair");
      assert.deepEqual(game.summary.publicReveals[0].playerIds, [
        initiatorId,
        partnerId,
      ]);
      assert.match(publicMessages[0].content, /s’est déclaré/);
    } else {
      assert.match(publicMessages[0].content, /sans annonce de binôme/);
      assert.equal(
        publicMessages.some((message) => /se déclarent/.test(message.content)),
        false,
      );
    }
  });
}

test("Un rôle sans dévoilement valide ne peut pas se déclarer Ingénieur", async () => {
  const { game, publicMessages } = createRevealGame([ROLE_NAMES.CREW]);
  const interaction = createRevealInteraction(game, "player-1", "trueRole");

  await game.handleRevealInteraction(interaction);

  assert.equal(interaction.replies.length, 1);
  assert.match(interaction.replies[0].content, /Rôle invalide/);
  assert.equal(publicMessages.length, 0);
  assert.equal(game.summary.publicReveals.length, 0);
});

test("Un dévoilement tenté hors discussion est refusé", async () => {
  const { game, publicMessages } = createRevealGame([ROLE_NAMES.ENGINEER]);
  game.phase = "vote";
  const interaction = createRevealInteraction(game, "player-1", "trueRole");

  await game.handleRevealInteraction(interaction);

  assert.equal(interaction.replies.length, 1);
  assert.match(interaction.replies[0].content, /que pendant la/);
  assert.equal(publicMessages.length, 0);
  assert.equal(game.summary.publicReveals.length, 0);
});
