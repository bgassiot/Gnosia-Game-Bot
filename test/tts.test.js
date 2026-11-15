const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  audioClip,
  audioListSegments,
  createTtsController,
  resolveAudioSegments,
} = require("../src/game/gnosia/tts");

function createAudioDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "levi-tts-test-"));
}

function addClip(directory, relativePath) {
  const filePath = path.join(directory, `${relativePath}.ogg`);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "mock audio");
  return filePath;
}

test("les identifiants de clips normalisent accents et espaces", () => {
  assert.equal(audioClip("roles", "Fidèle AC"), "roles/fidele-ac");
  assert.equal(audioClip("names", "Player 2"), "names/player-2");
});

test("les listes de noms utilisent virgule et conjonction française", () => {
  assert.deepEqual(audioListSegments(["Ada", "Bastien", "Zoé"], "names"), [
    "names/ada",
    "connectors/comma",
    "names/bastien",
    "connectors/et",
    "names/zoe",
  ]);
});

test("les clips personnalisés complets remplacent le TTS", async (t) => {
  const audioDirectory = createAudioDirectory();
  t.after(() => fs.rmSync(audioDirectory, { recursive: true, force: true }));
  const expectedPaths = [
    addClip(audioDirectory, "phrases/welcome"),
    addClip(audioDirectory, "names/claistien"),
  ];
  const playedPaths = [];
  let ttsGenerationCount = 0;
  const previousTtsEnabled = process.env.TTS_ENABLED;
  process.env.TTS_ENABLED = "true";
  t.after(() => {
    if (previousTtsEnabled === undefined) delete process.env.TTS_ENABLED;
    else process.env.TTS_ENABLED = previousTtsEnabled;
  });

  const controller = createTtsController(
    {
      audio: {
        async playTtsFileAndWait(filePath) {
          playedPaths.push(filePath);
        },
      },
    },
    {
      audioDirectory,
      async createTtsFile() {
        ttsGenerationCount += 1;
        return "unused.mp3";
      },
    },
  );

  await controller.say("Bonjour Claistien.", {
    audioSegments: ["phrases/welcome", "names/claistien"],
  });

  assert.deepEqual(playedPaths, expectedPaths);
  assert.equal(ttsGenerationCount, 0);
});

test("un clip manquant déclenche le TTS pour toute la réplique", async (t) => {
  const audioDirectory = createAudioDirectory();
  t.after(() => fs.rmSync(audioDirectory, { recursive: true, force: true }));
  addClip(audioDirectory, "phrases/welcome");
  const playedPaths = [];
  const generatedTexts = [];
  const previousTtsEnabled = process.env.TTS_ENABLED;
  process.env.TTS_ENABLED = "true";
  t.after(() => {
    if (previousTtsEnabled === undefined) delete process.env.TTS_ENABLED;
    else process.env.TTS_ENABLED = previousTtsEnabled;
  });

  const controller = createTtsController(
    {
      audio: {
        async playTtsFileAndWait(filePath) {
          playedPaths.push(filePath);
        },
      },
    },
    {
      audioDirectory,
      async createTtsFile(text) {
        generatedTexts.push(text);
        return "fallback.mp3";
      },
    },
  );

  await controller.say("Bonjour Claistien.", {
    audioSegments: ["phrases/welcome", "names/claistien"],
  });

  assert.deepEqual(generatedTexts, ["Bonjour Claistien."]);
  assert.deepEqual(playedPaths, ["fallback.mp3"]);
});

test("les identifiants de clip ne peuvent pas sortir du dossier audio", () => {
  assert.equal(resolveAudioSegments(["../outside"]), null);
});
