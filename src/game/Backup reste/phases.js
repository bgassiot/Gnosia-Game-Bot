const fs = require('node:fs');
const path = require('node:path');

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
} = require('discord.js');

const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  NoSubscriberBehavior,
} = require('@discordjs/voice');

const sleep = require('../utils/sleep');
const logger = require('../utils/logger');

const DURATIONS = {
  DISCUSSION: Number(process.env.DISCUSSION_MS ?? 300000),
  REVOTE_DISCUSSION: Number(process.env.REVOTE_DISCUSSION_MS ?? 120000),
  VOTE: Number(process.env.VOTE_MS ?? 45000),
  NIGHT: Number(process.env.NIGHT_MS ?? 180000),
};

const VOLUME = Number(process.env.AUDIO_VOLUME ?? 0.10);

function resolveAudioPath(filePath) {
  if (!filePath) return null;

  const fullPath = path.resolve(filePath);
  if (!fs.existsSync(fullPath)) {
    logger.warn('Fichier audio introuvable', { filePath, fullPath });
    return null;
  }

  return fullPath;
}

class AudioController {
  constructor(voiceChannel) {
    this.voiceChannel = voiceChannel;
    this.connection = null;
    this.player = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Play,
      },
    });

    this.loopPath = null;
    this.looping = false;
  }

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

  createResource(filePath) {
    const fullPath = resolveAudioPath(filePath);
    if (!fullPath) return null;

    const resource = createAudioResource(fullPath, {
      inlineVolume: true,
    });

    resource.volume.setVolume(VOLUME);
    return { resource, fullPath };
  }

  playFile(filePath) {
    const created = this.createResource(filePath);
    if (!created) return false;

    this.looping = false;
    this.loopPath = null;

    this.connect();
    this.player.play(created.resource);
    return true;
  }

  playLoop(filePath) {
    const created = this.createResource(filePath);
    if (!created) return false;

    this.connect();

    this.looping = true;
    this.loopPath = created.fullPath;

    this.player.removeAllListeners(AudioPlayerStatus.Idle);

    this.player.on(AudioPlayerStatus.Idle, () => {
      if (!this.looping || !this.loopPath) return;

      const next = this.createResource(this.loopPath);
      if (next) this.player.play(next.resource);
    });

    this.player.play(created.resource);
    return true;
  }

  async playFileAndWait(filePath) {
    const created = this.createResource(filePath);
    if (!created) return;

    this.looping = false;
    this.loopPath = null;

    this.connect();
    this.player.play(created.resource);

    await new Promise(resolve => {
      this.player.once(AudioPlayerStatus.Idle, resolve);
      this.player.once('error', resolve);
    });
  }

  

  stop() {
    this.looping = false;
    this.loopPath = null;
    this.player.removeAllListeners(AudioPlayerStatus.Idle);
    this.player.stop(true);
  }

  destroy() {
    this.stop();

    if (this.connection) {
      this.connection.destroy();
      this.connection = null;
    }
  }
}

async function runRevoteDiscussionPhase(game) {
  await game.announcePhase('🔁 **Égalité. Discussion avant revote** — 2 minutes.');
  await game.unmuteAlivePlayers();

  game.audio?.playLoop(process.env.DISCUSSION_BGM);

  await waitDiscussionWithSkipButton(
    game,
    DURATIONS.REVOTE_DISCUSSION,
    '⏳ **Il reste 30 secondes avant le revote.**',
  );

  game.audio?.stop();
  await playSignal(game);
}

async function playSignal(game) {
  if (!game.audio) return;
  await game.audio.playFileAndWait(process.env.SIGNAL_FILE);
}

async function runTimedBgmPhase(game, {
  label,
  durationMs,
  bgm,
  beforeWait,
}) {
  await game.announce(label);

  if (beforeWait) {
    await beforeWait();
  }

  game.audio?.playLoop(bgm);

  await sleep(durationMs, game.phaseSignal);

  game.audio?.stop();

  await playSignal(game);
}

async function runDiscussionPhase(game) {
  await game.announcePhase('💬 **Phase de discussion** — 5 minutes.');

  if (game.turn === 1) {
    await game.announceInitialSetup();
  }

  await game.unmuteAlivePlayers();

  game.audio?.playLoop(process.env.DISCUSSION_BGM);

  await waitDiscussionWithSkipButton(
    game,
    DURATIONS.DISCUSSION,
    '⏳ **Il reste 30 secondes de discussion.**',
  );

  game.audio?.stop();
  await playSignal(game);
}
async function waitDiscussionWithSkipButton(game, durationMs, label30s) {
  const alivePlayers = game.getAlivePlayers();
  const accepted = new Set();
  let skipStatusMessage = null;

  const button = new ButtonBuilder()
    .setCustomId(`skip_discussion_${Date.now()}`)
    .setLabel('Passer la discussion')
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder().addComponents(button);

  const message = await game.leviChannel.send({
    content: `⏭️ Un bouton est disponible pour passer la discussion si **tous les joueurs vivants** sont d'accord.`,
    components: [row],
  });

  let finished = false;

  const buildSkipStatus = () => (
    `${game.getGameRoleMention()} ⏭️ Un joueur souhaite passer la phase de discussion.\n\n` +
    `Accords : **${accepted.size}/${game.getAlivePlayers().length}**`
  );

  const updateSkipStatus = async () => {
    const content = buildSkipStatus();

    if (!skipStatusMessage) {
      skipStatusMessage = await game.leviChannel.send(content).catch(() => null);
      return;
    }

    await skipStatusMessage.edit(content).catch(() => null);
  };

  const finish = async reason => {
    if (finished) return;
    finished = true;

    clearTimeout(mainTimeout);
    clearTimeout(warningTimeout);

    collector.stop(reason);

    await message.edit({ components: [] }).catch(() => null);

    if (reason === 'all_skip') {
      game.skipCurrentPhase();
    }
  };

  const collector = message.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: durationMs,
  });

  collector.on('collect', async interaction => {
    if (!game.alive.has(interaction.user.id)) {
      return interaction.reply({
        content: 'Tu es éliminé, tu ne peux plus voter pour passer la phase.',
        flags: 64,
      });
    }

    if (accepted.has(interaction.user.id)) {
      return interaction.reply({
        content: 'Tu as déjà demandé à passer la discussion.',
        flags: 64,
      });
    }

    accepted.add(interaction.user.id);

    await interaction.deferUpdate();
    await updateSkipStatus();

    if (accepted.size >= game.getAlivePlayers().length) {
      await finish('all_skip');
    }
  });

  const warningTimeout = setTimeout(async () => {
    if (!finished) await game.announcePhase(label30s);
  }, Math.max(0, durationMs - 30000));

  const mainTimeout = setTimeout(async () => {
    await finish('time');
  }, durationMs);

  await new Promise(resolve => {
    collector.once('end', resolve);
  });
}

module.exports = {
  DURATIONS,
  AudioController,
  playSignal,
  runDiscussionPhase,
  runRevoteDiscussionPhase,
};