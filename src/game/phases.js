const fs = require("node:fs");
const path = require("node:path");

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} = require("discord.js");

const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  NoSubscriberBehavior,
} = require("@discordjs/voice");

const sleep = require("../utils/sleep");
const logger = require("../utils/logger");
const {
  audioClip,
  audioListSegments,
  formatFrenchList,
} = require("./gnosia/tts");

// Phase durations (in ms), configurable via environment variables.
const DURATIONS = {
  DISCUSSION: Number(process.env.DISCUSSION_MS ?? 300000),
  REVOTE_DISCUSSION: Number(process.env.REVOTE_DISCUSSION_MS ?? 120000),
  VOTE: Number(process.env.VOTE_MS ?? 45000),
  NIGHT: Number(process.env.NIGHT_MS ?? 180000),
};

// Audio volume configuration
const VOLUME = Number(process.env.AUDIO_VOLUME ?? 0.05);
const TTS_VOLUME = Number(process.env.TTS_VOLUME ?? 0.5);

// Resolves and validates an audio file path.
function resolveAudioPath(filePath) {
  if (!filePath) return null;

  const fullPath = path.resolve(filePath);

  // Warn if file does not exist.
  if (!fs.existsSync(fullPath)) {
    logger.warn("Fichier audio introuvable", { filePath, fullPath });
    return null;
  }

  return fullPath;
}

// Handles all audio playback (music, signals, TTS).
class AudioController {
  constructor(voiceChannel, onTrackPlayed = null) {
    this.voiceChannel = voiceChannel;
    this.onTrackPlayed = onTrackPlayed;
    this.connection = null;

    // Audio player configured to continue playing even without listeners.
    this.player = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Play,
      },
    });
    this.player.setMaxListeners(20);

    this.loopPath = null;
    this.looping = false;
    this.loopIdleListener = null;
  }

  // Connects the bot to the voice channel.
  connect() {
    if (this.connection) return;

    this.connection = joinVoiceChannel({
      channelId: this.voiceChannel.id,
      guildId: this.voiceChannel.guild.id,
      adapterCreator: this.voiceChannel.guild.voiceAdapterCreator,
      selfDeaf: false,
    });

    this.connection.subscribe(this.player);
  }

  // Creates an audio resource with a given volume.
  createResource(filePath, volume = VOLUME) {
    const fullPath = resolveAudioPath(filePath);
    if (!fullPath) return null;

    const resource = createAudioResource(fullPath, {
      inlineVolume: true,
    });

    resource.volume.setVolume(volume);
    return { resource, fullPath };
  }

  // Plays a single audio file (no loop).
  playFile(filePath) {
    const created = this.createResource(filePath);
    if (!created) return false;

    this.looping = false;
    this.loopPath = null;

    this.connect();
    this.player.play(created.resource);
    return true;
  }

  // Chooses a random OST from sound/<phase>/, with the old .env as fallback.
  // Supports .ogg, .wav, .mp3 and .flac; avoids repeating the previous track.
  playPhase(phase, fallbackPath = null) {
    const directory = path.resolve("sound", phase);
    let tracks = [];

    if (fs.existsSync(directory) && fs.statSync(directory).isDirectory()) {
      tracks = fs
        .readdirSync(directory)
        .filter((file) => /\.(ogg|wav|mp3|flac)$/i.test(file))
        .map((file) => path.join(directory, file))
        .filter((file) => fs.statSync(file).isFile());
    }

    if (tracks.length === 0) {
      if (!fallbackPath) return false;

      const played = this.playLoop(fallbackPath);
      if (played) this.onTrackPlayed?.({ phase, trackPath: fallbackPath });
      return played;
    }

    if (!this.previousTracks) this.previousTracks = new Map();
    const previous = this.previousTracks.get(phase);
    const candidates =
      tracks.length > 1 ? tracks.filter((track) => track !== previous) : tracks;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    this.previousTracks.set(phase, chosen);
    const played = this.playLoop(chosen);
    if (played) this.onTrackPlayed?.({ phase, trackPath: chosen });
    return played;
  }

  // Plays an audio file in a loop (used for background music).
  playLoop(filePath) {
    const created = this.createResource(filePath);
    if (!created) return false;

    this.connect();

    this.looping = true;
    this.loopPath = created.fullPath;

    if (this.loopIdleListener) {
      this.player.off(AudioPlayerStatus.Idle, this.loopIdleListener);
    }

    this.loopIdleListener = () => {
      if (!this.looping || !this.loopPath) return;

      const next = this.createResource(this.loopPath);
      if (next) this.player.play(next.resource);
    };

    this.player.on(AudioPlayerStatus.Idle, this.loopIdleListener);

    this.player.play(created.resource);
    return true;
  }

  waitForPlayerIdleOrError() {
    return new Promise((resolve) => {
      const onIdle = () => {
        cleanup();
        resolve(undefined);
      };
      const onError = () => {
        cleanup();
        resolve(undefined);
      };

      const cleanup = () => {
        this.player.off(AudioPlayerStatus.Idle, onIdle);
        this.player.off("error", onError);
      };

      this.player.once(AudioPlayerStatus.Idle, onIdle);
      this.player.once("error", onError);
    });
  }

  // Plays a file and waits until it finishes.
  async playFileAndWait(filePath) {
    const created = this.createResource(filePath);
    if (!created) return;

    this.looping = false;
    this.loopPath = null;

    this.connect();
    this.player.play(created.resource);

    await this.waitForPlayerIdleOrError();
  }

  // Plays a TTS file (higher volume), temporarily interrupting looping music.
  async playTtsFileAndWait(filePath) {
    const wasLooping = this.looping;
    const previousLoopPath = this.loopPath;

    const created = this.createResource(filePath, TTS_VOLUME);
    if (!created) return;

    this.connect();

    this.player.play(created.resource);

    await this.waitForPlayerIdleOrError();

    // Resume background loop after TTS ends.
    if (wasLooping && previousLoopPath) {
      this.playLoop(previousLoopPath);
    }
  }

  // Stops current playback and looping.
  stop() {
    this.looping = false;
    this.loopPath = null;
    if (this.loopIdleListener) {
      this.player.off(AudioPlayerStatus.Idle, this.loopIdleListener);
      this.loopIdleListener = null;
    }
    this.player.stop(true);
  }

  // Fully destroys the audio connection.
  destroy() {
    this.stop();

    if (this.connection) {
      this.connection.destroy();
      this.connection = null;
    }
  }
}

// Runs a short discussion phase before a revote in case of tie.
async function runRevoteDiscussionPhase(game, tiedPlayerNames = []) {
  // Mark the transition out of the vote phase with the usual phase-change
  // chime, just like every other phase switch in the game.
  game.audio?.stop();
  await playSignal(game);

  await game.announcePhase(
    "🔁 **Égalité. Discussion avant revote** — 2 minutes.",
  );

  const tiedNames = formatFrenchList(tiedPlayerNames);

  if (tiedNames) {
    await game.tts?.say(`Le vote est à égalité entre ${tiedNames}.`, {
      audioSegments: [
        audioClip("phrases", "tie_prefix"),
        ...audioListSegments(tiedPlayerNames, "names"),
        audioClip("connectors", "period"),
      ],
    });
  }

  await game.tts?.say(
    "Je vous invite à vous accorder avant le prochain vote.",
    { audioSegments: [audioClip("phrases", "discussion_before_revote")] },
  );

  await game.unmuteAlivePlayers();

  game.phase = "discussion";
  await game.refreshRevealPanels?.();
  await game.refreshSkillPanels?.();
  await game.openCollabChannels?.();

  game.audio?.playPhase(
    "rediscussion",
    process.env.REDISCUSSION_BGM || process.env.DISCUSSION_BGM,
  );

  await waitDiscussionWithSkipButton(
    game,
    DURATIONS.REVOTE_DISCUSSION,
    "⏳ **Il reste 30 secondes avant le revote.**",
    "Il vous reste trente secondes avant le revote.",
    [audioClip("phrases", "revote_discussion_30_seconds")],
  );

  await game.disableRevealPanels?.();
  await game.disableSkillPanels?.();
  await game.closeCollabChannels?.();
  game.phase = "idle";

  game.audio?.stop();
  await playSignal(game);
}

// Plays a short transition sound (phase change signal).
async function playSignal(game) {
  if (!game.audio) return;
  await game.audio.playFileAndWait(process.env.SIGNAL_FILE);
}

// Generic helper for phases with background music and timer.
async function runTimedBgmPhase(game, { label, durationMs, bgm, beforeWait }) {
  await game.announce(label);

  if (beforeWait) {
    await beforeWait();
  }

  game.audio?.playLoop(bgm);

  await sleep(durationMs, game.phaseSignal);

  game.audio?.stop();

  await playSignal(game);
}

// Main discussion phase logic.
async function runDiscussionPhase(game) {
  await game.announcePhase("💬 **Phase de discussion** — 5 minutes.");

  // On first turn, announce initial setup.
  if (game.turn === 1) {
    await game.announceInitialSetup();
    await game.ttsAnnounceInitialSetup?.();
  }

  // TTS narration for immersion.
  await game.tts?.say(`Nous entamons le jour ${game.turn}.`, {
    audioSegments: [
      audioClip("phrases", "day_number_prefix"),
      audioClip("numbers", game.turn),
      audioClip("connectors", "period"),
    ],
  });
  await game.tts?.say(
    "La phase de discussion commence. Je vous invite à identifier les Gnosia et à les placer en biostase.",
    { audioSegments: [audioClip("phrases", "discussion_start")] },
  );

  // Allow players to speak.
  await game.unmuteAlivePlayers();

  game.phase = "discussion";
  game.confirmedHumanUsedToday = false;
  await game.refreshRevealPanels?.();
  await game.refreshSkillPanels?.();
  await game.openCollabChannels?.();

  // Play discussion background music.
  game.audio?.playPhase("discussion", process.env.DISCUSSION_BGM);

  // Wait for discussion or skip.
  await waitDiscussionWithSkipButton(
    game,
    DURATIONS.DISCUSSION,
    "⏳ **Il reste 30 secondes de discussion.**",
    "Il vous reste trente secondes pour cette discussion.",
    [audioClip("phrases", "discussion_30_seconds")],
  );

  await game.disableRevealPanels?.();
  await game.disableSkillPanels?.();
  await game.closeCollabChannels?.();
  game.phase = "idle";

  game.audio?.stop();
  await playSignal(game);
}

// Handles discussion timing with a "skip phase" button requiring unanimous agreement.
async function waitDiscussionWithSkipButton(
  game,
  durationMs,
  label30s,
  tts30s = null,
  ttsAudioSegments = null,
) {
  const alivePlayers = game.getAlivePlayers();
  const accepted = new Set();

  // Create skip button UI.
  const button = new ButtonBuilder()
    .setCustomId(`skip_discussion_${Date.now()}`)
    .setLabel("Passer la discussion")
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder().addComponents(button);

  // Send message with skip button.
  const message = await game.leviChannel.send({
    content: `${game.getGameRoleMention()} ⏭️ Un bouton est disponible pour passer la discussion si **tous les joueurs vivants** sont d'accord.\n\nAccords : **0/${alivePlayers.length}**`,
    components: [row],
  });

  let finished = false;

  // Ends the discussion phase.
  const finish = async (reason) => {
    if (finished) return;
    finished = true;

    clearTimeout(mainTimeout);
    clearTimeout(warningTimeout);

    collector.stop(reason);

    await message.edit({ components: [] }).catch(() => null);
    game.phaseSignal?.off?.("skip", onExternalSkip);

    // If everyone agreed, skip phase immediately.
    if (reason === "all_skip") {
      game.skipCurrentPhase?.();
    }
  };

  const onExternalSkip = () => {
    finish("external_skip").catch(() => null);
  };
  game.phaseSignal?.once?.("skip", onExternalSkip);

  // Collect button interactions.
  const collector = message.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: durationMs,
  });

  collector.on("collect", async (interaction) => {
    // Prevent eliminated players from interacting.
    if (!game.alive.has(interaction.user.id)) {
      return interaction.reply({
        content: "Tu es éliminé, tu ne peux plus voter pour passer la phase.",
        flags: 64,
      });
    }

    accepted.add(interaction.user.id);

    // Update agreement count.
    await interaction.update({
      content: `${game.getGameRoleMention()} ⏭️ Un joueur souhaite passer la phase de discussion.\n\nAccords : **${accepted.size}/${game.getAlivePlayers().length}**`,
      components: [row],
    });

    // If all alive players agreed, skip.
    if (accepted.size >= game.getAlivePlayers().length) {
      await finish("all_skip");
    }
  });

  // Warning 30 seconds before end.
  const warningTimeout = setTimeout(
    async () => {
      if (!finished) {
        await game.announcePhase(label30s);
        if (tts30s) {
          game.tts?.say(tts30s, {
            wait: false,
            audioSegments: ttsAudioSegments,
          });
        }
      }
    },
    Math.max(0, durationMs - 30000),
  );

  // End phase when time is up.
  const mainTimeout = setTimeout(async () => {
    await finish("time");
  }, durationMs);

  // Wait until collector ends.
  await new Promise((resolve) => {
    collector.once("end", resolve);
  });
}

module.exports = {
  DURATIONS,
  AudioController,
  playSignal,
  runDiscussionPhase,
  runRevoteDiscussionPhase,
};
