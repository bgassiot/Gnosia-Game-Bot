const logger = require('../utils/logger');
const GameLogger = require('../utils/gameLogger');
const { createTtsController, getAccreditedRoles, formatFrenchList } = require('./gnosia/tts');

const { EventEmitter } = require('node:events');

const {
  ROLE_NAMES,
  assignRoles,
} = require('./roles');

const {
  runDiscussionPhase,
  AudioController,
} = require('./phases');

// Import modularized logic (channels, actions, voice, summary, cleanup)
const channelMethods = require('./gnosia/channels');
const actionMethods = require('./gnosia/actions');
const voiceMethods = require('./gnosia/voice');
const summaryMethods = require('./gnosia/summary');
const cleanupMethods = require('./gnosia/cleanup');

class GnosiaGame {
  constructor({ guild, players, voiceChannel }) {
    // Core Discord context
    this.guild = guild;
    this.players = players;
    this.voiceChannel = voiceChannel;

    // Game state tracking
    this.alive = new Set(players.map(p => p.id));
    this.eliminated = new Set();

    // Channels and audio
    this.leviChannel = null;       // Main public channel
    this.audio = null;             // Audio controller (music + TTS playback)
    this.tts = null;               // TTS controller

    // Used to interrupt phases (e.g. skip discussion)
    this.phaseSignal = new EventEmitter();

    // Logger for persistent game logs
    this.gameLogger = null;

    // Roles and configuration
    this.roles = new Map();
    this.config = null;

    // Private player channels + Gnosia shared channel
    this.privateChannels = new Map();
    this.gnosiaChannel = null;

    // Game flow flags
    this.finished = false;
    this.lastBiostasisId = null; // Last player eliminated during day (for Doctor)
    this.pendingPublicAnnouncements = [];

    // Turn tracking
    this.turn = 1;

    // Game summary data (used at the end)
    this.summary = {
      initialRoles: [],
      turns: [],
      winner: null,
      acFollowerWon: false,
      bugDestroyedUniverse: false,
    };
  }

  // Announces initial setup via TTS (number of players, Gnosia, and special roles).
  async ttsAnnounceInitialSetup() {
    const accreditedRoles = getAccreditedRoles(this.config, ROLE_NAMES);

    const rolesText = accreditedRoles.length > 0
      ? formatFrenchList(accreditedRoles)
      : 'aucun rôle accrédité';

    await this.tts?.say(
      `Il y a ${this.players.length} voyageurs dans le vaisseau. ` +
      `Il y a ${this.config?.gnosiaCount ?? 0} Gnosia. ` +
      `Les rôles accrédités sont: ${rolesText}.`
    );
  }

  // Main game loop: initializes everything and runs turn cycles until victory.
  async start() {
    try {
      // Initialize logger
      this.gameLogger = new GameLogger();

      // Log initial player list
      this.gameLogger.write('Joueurs inscrits', {
        players: this.players.map(p => ({
          id: p.id,
          name: p.displayName,
        })),
      });

      logger.info('Démarrage partie Gnosia', {
        players: this.players.map(p => ({
          id: p.id,
          name: p.displayName,
        })),
      });

      // Fetch main announcement channel
      this.leviChannel = await this.guild.channels.fetch(process.env.LEVI_CHANNEL_ID);

      // Initialize audio and TTS systems
      this.audio = new AudioController(this.voiceChannel);
      this.tts = createTtsController(this);

      // Assign temporary game role to players
      await this.assignGameRole();
      logger.info('Salon Levi chargé');

      // Assign roles randomly and store config
      const assignment = assignRoles(this.players);
      this.roles = assignment.roles;
      this.config = assignment.config;

      // Store initial roles for summary
      this.summary.initialRoles = this.players.map(p => ({
        id: p.id,
        name: p.displayName,
        role: this.roles.get(p.id),
      }));

      logger.info('Rôles assignés', {
        config: this.config,
        roles: this.players.map(p => ({
          id: p.id,
          name: p.displayName,
          role: this.roles.get(p.id),
        })),
      });

      // Log roles
      this.gameLogger.write('Rôles assignés', {
        config: this.config,
        roles: this.players.map(p => ({
          id: p.id,
          name: p.displayName,
          role: this.roles.get(p.id),
        })),
      });

      // Create private player channels
      await this.createPrivateChannels();
      logger.info('Salons privés créés');

      // Setup Gnosia shared channel
      await this.setupGnosiaChannel();
      logger.info('Salon Gnosia configuré');

      // Send each player their role
      await this.sendRoleMessages();
      logger.info('Rôles envoyés aux joueurs');

      // Start the game
      await this.announce('🚀 **La partie commence.**');

      let turn = 1;

      // Main game loop
      while (!this.finished) {
        this.turn = turn;

        // Initialize turn summary
        this.startTurnSummary(turn);

        // === DISCUSSION PHASE ===
        this.recordPhase(turn, 'Discussion');
        this.gameLogger.phase('Discussion', turn);
        await runDiscussionPhase(this, this.phaseSignal);

        // === VOTE PHASE ===
        this.recordPhase(turn, 'Vote');
        this.gameLogger.phase('Vote', turn);
        await this.resolveDayVote();
        this.recordAliveCount(turn);

        // Check victory after vote
        if (await this.checkVictory()) break;

        // === NIGHT PHASE ===
        this.recordPhase(turn, 'Nuit');
        this.gameLogger.phase('Nuit', turn);
        await this.resolveNightActions();
        this.recordAliveCount(turn);

        // Check victory after night
        if (await this.checkVictory()) break;

        turn++;
      }

    } catch (error) {
      // Fatal error handling
      logger.error('Erreur fatale dans GnosiaGame.start()', {
        message: error.message,
        stack: error.stack,
      });

      await this.announce('⚠️ Une erreur est survenue pendant la partie. Consulte les logs.');
      throw error;

    } finally {
      // Always run cleanup and summary even if error occurs
      logger.info('Nettoyage de la partie');

      // Wait for all TTS to finish before cleanup
      await this.tts?.waitForIdle?.();

      // Send game summary
      await this.sendGameSummary();

      // Close logger
      this.gameLogger?.end();

      // Cleanup all resources (channels, roles, audio, etc.)
      await this.cleanup();
    }
  }
}

// Mix in modular behaviors into the class prototype
Object.assign(
  GnosiaGame.prototype,
  channelMethods,
  actionMethods,
  voiceMethods,
  summaryMethods,
  cleanupMethods,
);

module.exports = GnosiaGame;