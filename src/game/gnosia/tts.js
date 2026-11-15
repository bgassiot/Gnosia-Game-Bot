const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const https = require("node:https");

const logger = require("../../utils/logger");

// TTS configuration (language, provider, cache directory)
const TTS_LANGUAGE = process.env.TTS_LANGUAGE ?? "fr-FR";
const TTS_PROVIDER = (process.env.TTS_PROVIDER ?? "google").toLowerCase();
const TTS_CACHE_DIR = process.env.TTS_CACHE_DIR
  ? path.resolve(process.env.TTS_CACHE_DIR)
  : path.join(os.tmpdir(), "gnosia-tts-cache");
const TTS_AUDIO_DIR = path.resolve(__dirname, "../../../sound/tts");
const AUDIO_EXTENSIONS = [".ogg", ".wav", ".mp3", ".flac"];

// Checks whether TTS is enabled via environment variable.
function isTtsEnabled() {
  return process.env.TTS_ENABLED !== "false";
}

// Normalizes text for speech synthesis (removes extra spaces, trims).
function normalizeForSpeech(text) {
  // Keep “Gnosia” spelling: in French TTS, "s" between vowels sounds more natural.
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function audioClip(category, label) {
  const slug = String(label ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  return `${category}/${slug}`;
}

function resolveAudioSegments(segments, audioDirectory = TTS_AUDIO_DIR) {
  if (!Array.isArray(segments) || segments.length === 0) return null;

  const paths = [];

  for (const segment of segments) {
    if (typeof segment !== "string" || !segment) return null;

    const relativePath = path.normalize(segment);
    if (
      path.isAbsolute(relativePath) ||
      relativePath.startsWith(`..${path.sep}`)
    ) {
      return null;
    }

    const matchingPath = AUDIO_EXTENSIONS.map((extension) =>
      path.join(audioDirectory, `${relativePath}${extension}`),
    ).find((filePath) => fs.existsSync(filePath) && fs.statSync(filePath).isFile());

    if (!matchingPath) return null;
    paths.push(matchingPath);
  }

  return paths;
}

function audioListSegments(items, category) {
  const segments = [];

  items.forEach((item, index) => {
    if (index > 0) {
      segments.push(
        audioClip(
          "connectors",
          index === items.length - 1 ? "et" : "comma",
        ),
      );
    }

    segments.push(audioClip(category, item));
  });

  return segments;
}

// Splits long text into smaller chunks suitable for TTS requests.
function splitText(text, maxLength = 180) {
  const normalized = normalizeForSpeech(text);

  // If short enough, return as a single chunk.
  if (normalized.length <= maxLength) return [normalized];

  const chunks = [];
  let remaining = normalized;

  while (remaining.length > maxLength) {
    // Prefer cutting at sentence boundaries.
    let cut = remaining.lastIndexOf(". ", maxLength);

    // Fallback to commas.
    if (cut < 80) cut = remaining.lastIndexOf(", ", maxLength);

    // Fallback to spaces.
    if (cut < 80) cut = remaining.lastIndexOf(" ", maxLength);

    // Last fallback: hard cut.
    if (cut < 80) cut = maxLength;

    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

// Ensures the TTS cache directory exists.
function ensureCacheDir() {
  fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
}

// Generates a unique cache file path based on text + config.
function getCachePath(text) {
  const hash = crypto
    .createHash("sha1")
    .update(`${TTS_PROVIDER}:${TTS_LANGUAGE}:${text}`)
    .digest("hex");

  return path.join(TTS_CACHE_DIR, `${hash}.mp3`);
}

// Downloads a file from a URL and saves it locally.
function download(url, destination) {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      {
        headers: {
          "User-Agent": "Mozilla/5.0",
        },
      },
      (response) => {
        // Handle HTTP redirects.
        if (
          response.statusCode &&
          response.statusCode >= 300 &&
          response.statusCode < 400 &&
          response.headers.location
        ) {
          response.resume();
          download(response.headers.location, destination).then(
            resolve,
            reject,
          );
          return;
        }

        // Reject non-200 responses.
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`TTS HTTP ${response.statusCode}`));
          return;
        }

        // Pipe response to file.
        const file = fs.createWriteStream(destination);
        response.pipe(file);

        file.on("finish", () => file.close(resolve));
        file.on("error", reject);
      },
    );

    request.on("error", reject);
  });
}

// Creates a TTS audio file using Google Translate TTS.
async function createGoogleTtsFile(text) {
  ensureCacheDir();

  const normalized = normalizeForSpeech(text);
  const outputPath = getCachePath(normalized);

  // Return cached file if it already exists.
  if (fs.existsSync(outputPath)) {
    return outputPath;
  }

  // Build Google TTS request URL.
  const url = new URL("https://translate.google.com/translate_tts");
  url.searchParams.set("ie", "UTF-8");
  url.searchParams.set("client", "tw-ob");
  url.searchParams.set("tl", TTS_LANGUAGE);
  url.searchParams.set("q", normalized);

  const tempPath = `${outputPath}.tmp`;

  // Download audio file then rename it to final path.
  await download(url.toString(), tempPath);
  fs.renameSync(tempPath, outputPath);

  return outputPath;
}

// Creates a TTS file using the configured provider (currently Google fallback).
async function createTtsFile(text) {
  if (TTS_PROVIDER !== "google") {
    logger.warn("Provider TTS non reconnu, fallback Google Translate TTS", {
      provider: TTS_PROVIDER,
    });
  }

  return createGoogleTtsFile(text);
}

// Formats a list into a natural French sentence (e.g. "A, B et C").
function formatFrenchList(items) {
  const values = items.filter(Boolean).map(String);

  if (values.length === 0) return "";
  if (values.length === 1) return values[0];
  if (values.length === 2) return `${values[0]} et ${values[1]}`;

  return `${values.slice(0, -1).join(", ")} et ${values[values.length - 1]}`;
}

// Returns the list of "accredited roles" enabled in the current game config.
function getAccreditedRoles(config, roleNames) {
  if (!config?.options) return [];

  const roles = [];

  if (config.options.engineer) roles.push(roleNames.ENGINEER);
  if (config.options.doctor) roles.push(roleNames.DOCTOR);
  if (config.options.guardian) roles.push(roleNames.GUARDIAN);
  if (config.options.acFollower) roles.push(roleNames.AC_FOLLOWER);
  if (config.options.bug) roles.push(roleNames.BUG);
  if (config.options.guardDuty) roles.push(roleNames.GUARD_DUTY);
  if (config.customRoles?.parasite) roles.push(roleNames.PARASITE);
  if (config.customRoles?.revolutionary) roles.push(roleNames.REVOLUTIONARY);

  return roles;
}

// Creates a TTS controller bound to a specific game instance.
function createTtsController(
  game,
  {
    audioDirectory = TTS_AUDIO_DIR,
    createTtsFile: generateTtsFile = createTtsFile,
  } = {},
) {
  // Queue ensures TTS messages are played sequentially.
  let queue = Promise.resolve();

  // Plays voice clips when the full set exists; otherwise uses TTS.
  async function play(text, audioSegments) {
    if (!isTtsEnabled() || !game.audio) return;

    const customAudioPaths = resolveAudioSegments(audioSegments, audioDirectory);
    const playFile = async (filePath) => {
      // Use TTS-specific playback if available, otherwise fallback.
      if (typeof game.audio.playTtsFileAndWait === "function") {
        await game.audio.playTtsFileAndWait(filePath);
      } else {
        await game.audio.playFileAndWait(filePath);
      }
    };

    if (customAudioPaths) {
      for (const filePath of customAudioPaths) {
        await playFile(filePath);
      }
      return;
    }

    for (const chunk of splitText(text)) {
      await playFile(await generateTtsFile(chunk));
    }
  }

  // Queues a TTS message (optionally waits until finished).
  function say(text, { wait = true, audioSegments = null } = {}) {
    if (!isTtsEnabled()) return wait ? Promise.resolve() : undefined;

    queue = queue
      .then(() => play(text, audioSegments))
      .catch((error) => {
        logger.warn("Erreur TTS", {
          message: error.message,
          stack: error.stack,
        });
      });

    return wait ? queue : undefined;
  }

  // Waits until all queued TTS messages are finished.
  async function waitForIdle() {
    await queue;
  }

  return {
    say,
    waitForIdle,
  };
}

module.exports = {
  audioClip,
  audioListSegments,
  createTtsController,
  formatFrenchList,
  getAccreditedRoles,
  resolveAudioSegments,
};
