const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { test } = require("node:test");

const { ROLE_NAMES } = require("../src/game/roles");
const GameManager = require("../src/game/GameManager");
const { AudioController, playSignal } = require("../src/game/phases");
const cleanupMethods = require("../src/game/gnosia/cleanup");
const summaryMethods = require("../src/game/gnosia/summary");
const sleep = require("../src/utils/sleep");
const { MockChannel, createMockGame } = require("../test-support/mockDiscord");

test("Une attente terminée retire son écouteur de saut", async () => {
  const signal = new EventEmitter();

  await sleep(0, signal);

  assert.equal(signal.listenerCount("skip"), 0);
});

test("L’arrêt attend la fin de la partie sans polling", async () => {
  const manager = new GameManager();
  let resolveGame;
  let skipCount = 0;
  const game = {
    finished: false,
    phaseSignal: new EventEmitter(),
    audio: { stop() {} },
  };
  game.phaseSignal.on("skip", () => {
    skipCount += 1;
  });
  manager.currentGame = game;
  manager.currentGamePromise = new Promise((resolve) => {
    resolveGame = resolve;
  });

  let stopped = false;
  const stopping = manager.stopGame().then(() => {
    stopped = true;
  });

  await Promise.resolve();
  assert.equal(game.finished, true);
  assert.equal(skipCount, 1);
  assert.equal(stopped, false);

  resolveGame();
  await stopping;
  assert.equal(stopped, true);
});

test("Une OST prise dans le dossier de phase est jouée et évite de répéter la piste", (t) => {
  const directory = path.resolve("sound", "test-selection");
  const tracks = ["one.ogg", "two.mp3"].map((file) =>
    path.join(directory, file),
  );
  const realExistsSync = fs.existsSync.bind(fs);
  const realStatSync = fs.statSync.bind(fs);
  const realReaddirSync = fs.readdirSync.bind(fs);

  t.mock.method(
    fs,
    "existsSync",
    (filePath) =>
      filePath === directory ||
      tracks.includes(filePath) ||
      realExistsSync(filePath),
  );
  t.mock.method(fs, "statSync", (filePath) => {
    if (filePath === directory) return { isDirectory: () => true };
    if (tracks.includes(filePath)) return { isFile: () => true };
    return realStatSync(filePath);
  });
  t.mock.method(fs, "readdirSync", (filePath) =>
    filePath === directory
      ? ["one.ogg", "two.mp3", "notes.txt"]
      : realReaddirSync(filePath),
  );

  const played = [];
  const recorded = [];
  const audio = Object.create(AudioController.prototype);
  audio.onTrackPlayed = (entry) => recorded.push(entry);
  audio.playLoop = (filePath) => {
    played.push(filePath);
    return true;
  };

  assert.equal(audio.playPhase("test-selection"), true);
  assert.equal(audio.playPhase("test-selection"), true);
  assert.notEqual(played[0], played[1]);
  assert.equal(
    played.every((filePath) => tracks.includes(filePath)),
    true,
  );
  assert.equal(recorded.length, 2);
  assert.equal(
    recorded.every((entry) => entry.phase === "test-selection"),
    true,
  );
  assert.deepEqual(
    recorded.map((entry) => entry.trackPath),
    played,
  );
});

test("Le résumé de fin affiche le moment des skills et les OST jouées par phase", () => {
  const game = Object.assign(Object.create(summaryMethods), {
    turn: 2,
    summary: {
      startedAt: "2026-10-18T12:00:00.000Z",
      endedAt: "2026-10-18T13:00:00.000Z",
      initialRoles: [{ name: "Player 1", role: ROLE_NAMES.CREW }],
      turns: [
        {
          turn: 2,
          phases: ["Discussion"],
          votes: null,
          night: null,
          aliveCounts: [],
        },
      ],
      publicReveals: [],
      skills: {
        assignments: [],
        uses: [
          {
            turn: 2,
            phase: "discussion",
            usedAt: "2026-10-18T12:34:56.000Z",
            playerId: "player-1",
            playerName: "Player 1",
            skillName: "Révélation forcée",
            result: "completed",
          },
        ],
      },
      osts: [],
      winner: "Humains",
      acFollowerWon: false,
      bugDestroyedUniverse: false,
    },
    getPlayerName(playerId) {
      return playerId === "player-1" ? "Player 1" : "Joueur inconnu";
    },
  });

  game.recordOstPlayback("night", "/game/sound/night/theme.ogg");
  const text = game.buildGameSummaryText();

  assert.match(
    text,
    /Player 1 — \*\*Révélation forcée\*\* — Tour 2 · Discussion · \d{2}:\d{2}:\d{2} : completed/,
  );
  assert.match(text, /Nuit — \*\*theme\.ogg\*\* \(\d{2}:\d{2}:\d{2}\)/);
});

test("Aucune OST disponible déclenche le fallback configuré", (t) => {
  const directory = path.resolve("sound", "test-fallback");
  const realExistsSync = fs.existsSync.bind(fs);
  const realStatSync = fs.statSync.bind(fs);
  const realReaddirSync = fs.readdirSync.bind(fs);

  t.mock.method(
    fs,
    "existsSync",
    (filePath) => filePath === directory || realExistsSync(filePath),
  );
  t.mock.method(fs, "statSync", (filePath) =>
    filePath === directory
      ? { isDirectory: () => true }
      : realStatSync(filePath),
  );
  t.mock.method(fs, "readdirSync", (filePath) =>
    filePath === directory ? [] : realReaddirSync(filePath),
  );

  const played = [];
  const audio = Object.create(AudioController.prototype);
  audio.playLoop = (filePath) => {
    played.push(filePath);
    return true;
  };

  assert.equal(audio.playPhase("test-fallback", "/fallback/theme.mp3"), true);
  assert.deepEqual(played, ["/fallback/theme.mp3"]);
  assert.equal(audio.playPhase("test-fallback"), false);
});

test("Le signal de transition est joué via le contrôleur audio", async () => {
  const previousSignal = process.env.SIGNAL_FILE;
  process.env.SIGNAL_FILE = "/sound/transition.wav";
  const played = [];

  try {
    await playSignal({
      audio: {
        async playFileAndWait(filePath) {
          played.push(filePath);
        },
      },
    });
  } finally {
    if (previousSignal === undefined) delete process.env.SIGNAL_FILE;
    else process.env.SIGNAL_FILE = previousSignal;
  }

  assert.deepEqual(played, ["/sound/transition.wav"]);
});

test("Le cleanup supprime les salons, restaure permissions et vide l’état temporaire", async () => {
  const game = createMockGame([ROLE_NAMES.CREW, ROLE_NAMES.GNOSIA]);
  const privateChannels = [...game.privateChannels.values()];
  const collaborationChannel = new MockChannel();
  const gnosiaChannel = new MockChannel();
  game.gnosiaChannel = gnosiaChannel;
  game.collabChannels.set("player-1-player-2", collaborationChannel);
  game.collaborations.set("player-1", "player-2");
  game.voteExclusions = new Set(["player-1"]);
  game.skipNextVote = true;
  game.confirmedHumanUsedToday = true;
  game.lastBiostasisId = "player-1";
  game.pendingNightDisappearances = ["player-2"];
  game.pendingPublicAnnouncements = ["secret"];
  game.revealPanelMessages = new Map([["player-1", {}]]);
  game.skillPanelMessages = new Map([["player-1", {}]]);
  game.skills.set("player-1", new Set(["noVote"]));
  game.claimedRoles.set(ROLE_NAMES.ENGINEER, new Set(["player-1"]));
  game.revealConsumed = new Set(["player-1"]);
  game.activeSkillRequests.set("request-1", {});
  game.guardRevealPending = { initiatorId: "player-1" };
  let removedGameRole = false;
  game.removeGameRole = async () => {
    removedGameRole = true;
  };

  await cleanupMethods.cleanup.call(game);

  assert.equal(game.audio, null);
  assert.equal(
    game.audioCalls.some(([method]) => method === "destroy"),
    true,
  );
  assert.equal(game.mutedEveryone, 1);
  assert.equal(removedGameRole, true);
  assert.deepEqual(gnosiaChannel.permissionOverwrites.deleted, [
    "player-1",
    "player-2",
  ]);
  assert.equal(
    privateChannels.every(
      (channel) => channel.deleted === "Fin de partie Gnosia",
    ),
    true,
  );
  assert.equal(collaborationChannel.deleted, "Fin de partie - collaboration");
  assert.equal(game.players.length, 0);
  assert.equal(game.roles.size, 0);
  assert.equal(game.alive.size, 0);
  assert.equal(game.eliminated.size, 0);
  assert.equal(game.privateChannels.size, 0);
  assert.equal(game.collaborations.size, 0);
  assert.equal(game.collabChannels.size, 0);
  assert.equal(game.voteExclusions.size, 0);
  assert.equal(game.skills.size, 0);
  assert.equal(game.claimedRoles.size, 0);
  assert.equal(game.activeSkillRequests.size, 0);
  assert.equal(game.revealConsumed.size, 0);
  assert.equal(game.guardRevealPending, null);
  assert.equal(game.gnosiaChannel, null);
  assert.equal(game.skipNextVote, false);
  assert.equal(game.confirmedHumanUsedToday, false);
  assert.equal(game.lastBiostasisId, null);
  assert.deepEqual(game.pendingNightDisappearances, []);
  assert.deepEqual(game.pendingPublicAnnouncements, []);
});
