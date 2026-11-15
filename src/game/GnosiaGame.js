const crypto = require("node:crypto");
const logger = require("../utils/logger");
const GameLogger = require("../utils/gameLogger");
const {
  audioClip,
  audioListSegments,
  createTtsController,
  getAccreditedRoles,
  formatFrenchList,
} = require("./gnosia/tts");

const { EventEmitter } = require("node:events");

const { ROLE_NAMES, assignRoles } = require("./roles");

const { runDiscussionPhase, AudioController } = require("./phases");

// Import modularized logic (channels, actions, voice, summary, cleanup)
const channelMethods = require("./gnosia/channels");
const actionMethods = require("./gnosia/actions");
const voiceMethods = require("./gnosia/voice");
const summaryMethods = require("./gnosia/summary");
const cleanupMethods = require("./gnosia/cleanup");
const revealMethods = require("./gnosia/reveal");
const skillMethods = require("./gnosia/skills");

class GnosiaGame {
  constructor({ guild, players, voiceChannel, mode = "normal" }) {
    // Core Discord context
    this.guild = guild;
    this.players = players;
    this.voiceChannel = voiceChannel;
    this.mode = mode;

    // Game state tracking
    this.alive = new Set(players.map((p) => p.id));
    this.eliminated = new Set();

    // Channels and audio
    this.leviChannel = null; // Main public channel
    this.audio = null; // Audio controller (music + TTS playback)
    this.tts = null; // TTS controller

    // Used to interrupt phases (e.g. skip discussion)
    this.phaseSignal = new EventEmitter();

    // Logger for persistent game logs
    this.gameLogger = null;

    // Roles and configuration
    this.roles = new Map();
    this.config = null;
    this.gnosiaConverted = new Set();
    this.infected = new Set();
    this.revolutionaryPaths = new Map();
    this.gnosiaConversionUsed = false;
    this.parasiteId = null;
    this.gnosiaSenderId = null;

    // Private player channels + Gnosia shared channel
    this.privateChannels = new Map();
    this.gnosiaChannel = null;

    // Game flow flags
    this.finished = false;
    this.lastBiostasisId = null; // Last player eliminated during day (for Doctor)
    this.pendingPublicAnnouncements = [];

    // Turn tracking
    this.turn = 1;

    // Discussion / vote / night — used for reveal UI and interactions
    this.phase = "idle";

    // Public reveal (Discord components) — one-shot per player (sauf procédure Garde annulée sans refus)
    this.gameSessionId = crypto.randomBytes(8).toString("hex");
    this.revealPanelMessages = new Map();
    this.revealConsumed = new Set();
    this.guardRevealPending = null;

    // Collaboration pairs: map playerId -> partnerId
    this.collaborations = new Map();
    // Map pairKey -> channel
    this.collabChannels = new Map();

    // Vote control state
    this.voteExclusions = new Set();
    this.skipNextVote = false;
    this.confirmedHumanUsedToday = false;

    // Skills (Discord components) — assigned after roles, active during discussion.
    this.skills = new Map();
    this.skillPanelMessages = new Map();
    this.activeSkillRequests = new Map();
    this.claimedRoles = new Map();

    // Game summary data (used at the end)
    this.summary = {
      startedAt: null,
      initialRoles: [],
      turns: [],
      publicReveals: [],
      osts: [],
      winner: null,
      acFollowerWon: false,
      bugDestroyedUniverse: false,
      skills: {
        assignments: [],
        uses: [],
      },
    };
  }

  // Announces initial setup via TTS (number of players, Gnosia, and special roles).
  async ttsAnnounceInitialSetup() {
    const accreditedRoles = getAccreditedRoles(this.config, ROLE_NAMES);

    const rolesText =
      accreditedRoles.length > 0
        ? formatFrenchList(accreditedRoles)
        : "aucun";

    await this.tts?.say(
      `Bienvenue à bord. L'équipage compte ${this.players.length} voyageurs. ` +
        `Le vaisseau abrite ${this.config?.gnosiaCount ?? 0} Gnosia. ` +
        `Rôles accrédités : ${rolesText}.`,
      {
        audioSegments: [
          audioClip("phrases", "welcome"),
          audioClip("phrases", "crew_count_prefix"),
          audioClip("numbers", this.players.length),
          audioClip("phrases", "crew_count_suffix"),
          audioClip("phrases", "gnosia_count_prefix"),
          audioClip("numbers", this.config?.gnosiaCount ?? 0),
          audioClip("phrases", "gnosia_count_suffix"),
          ...(accreditedRoles.length > 0
            ? [
                audioClip("phrases", "roles_prefix"),
                ...audioListSegments(accreditedRoles, "roles"),
                audioClip("connectors", "period"),
              ]
            : [audioClip("phrases", "no_accredited_roles")]),
        ],
      },
    );
  }

  // Main game loop: initializes everything and runs turn cycles until victory.
  async start() {
    // These methods are mixed into the prototype below; the declaration gives them a type here.
    const game = /** @type {GnosiaGame & import("./gnosia/gameMethods").GameMethods} */ (
      /** @type {unknown} */ (this)
    );

    try {
      // Startup order matters: connect services, assign roles/skills, create private channels, then begin turns.
      // Initialize logger
      this.gameLogger = new GameLogger();
      this.summary.startedAt = new Date().toISOString();

      // Log initial player list
      this.gameLogger.write("Joueurs inscrits", {
        players: this.players.map((p) => ({
          id: p.id,
          name: p.displayName,
        })),
      });

      logger.info("Démarrage partie Gnosia", {
        players: this.players.map((p) => ({
          id: p.id,
          name: p.displayName,
        })),
      });

      // Fetch main announcement channel
      this.leviChannel = await this.guild.channels.fetch(
        process.env.LEVI_CHANNEL_ID,
      );

      // Initialize audio and TTS systems
      this.audio = new AudioController(
        this.voiceChannel,
        ({ phase, trackPath }) => {
          summaryMethods.recordOstPlayback.call(this, phase, trackPath);
        },
      );
      this.tts = createTtsController(this);

      // Assign temporary game role to players
      await game.assignGameRole();
      logger.info("Salon Levi chargé");

      // Assign roles randomly and store config
      const assignment = assignRoles(this.players, { mode: this.mode });
      this.roles = assignment.roles;
      this.config = assignment.config;
      this.parasiteId = this.players.find(
        (player) => this.roles.get(player.id) === ROLE_NAMES.PARASITE,
      )?.id ?? null;
      if (this.config.customRoles?.sendGnos) {
        const gnosiaPlayers = this.players.filter(
          (player) => this.roles.get(player.id) === ROLE_NAMES.GNOSIA,
        );
        this.gnosiaSenderId =
          gnosiaPlayers[Math.floor(Math.random() * gnosiaPlayers.length)]?.id ?? null;
        if (this.gnosiaSenderId) {
          this.roles.set(this.gnosiaSenderId, ROLE_NAMES.GNOSIA_SENDER);
        }
      }

      // Assign one skill minimum to every player.
      game.initializeSkills();
      game.assignSkills();

      // Store initial roles for summary
      this.summary.initialRoles = this.players.map((p) => ({
        id: p.id,
        name: p.displayName,
        role: this.roles.get(p.id),
      }));

      logger.info("Rôles assignés", {
        config: this.config,
        roles: this.players.map((p) => ({
          id: p.id,
          name: p.displayName,
          role: this.roles.get(p.id),
        })),
      });

      // Log roles
      this.gameLogger.write("Rôles assignés", {
        config: this.config,
        roles: this.players.map((p) => ({
          id: p.id,
          name: p.displayName,
          role: this.roles.get(p.id),
        })),
      });

      // Create private player channels
      await game.createPrivateChannels();
      logger.info("Salons privés créés");

      // Setup Gnosia shared channel
      await game.setupGnosiaChannel();
      logger.info("Salon Gnosia configuré");

      // Send each player their role
      await game.sendRoleMessages();
      logger.info("Rôles envoyés aux joueurs");

      // Start the game
      await game.announce("🚀 **La partie commence.**");

      let turn = 1;

      // Main game loop
      while (!this.finished) {
        this.turn = turn;

        // Initialize turn summary
        game.startTurnSummary(turn);

        // === DISCUSSION PHASE ===
        game.recordPhase(turn, "Discussion");
        this.gameLogger.phase("Discussion", turn);
        await runDiscussionPhase(this);

        // A skill can end the game during discussion (for example, Biostaser les suspects
        // can put every remaining Gnosia in biostasis). Do not continue into the vote phase
        // if a victory condition is already met.
        game.recordAliveCount(turn);
        if (await game.checkVictory()) break;

        // === VOTE PHASE ===
        game.recordPhase(turn, "Vote");
        this.gameLogger.phase("Vote", turn);
        await game.resolveDayVote();
        game.recordAliveCount(turn);

        // Stop at each phase boundary as soon as a camp's victory condition is met.
        // Check victory after vote
        if (await game.checkVictory()) break;

        // === NIGHT PHASE ===
        game.recordPhase(turn, "Nuit");
        this.gameLogger.phase("Nuit", turn);
        await game.resolveNightActions();
        game.recordAliveCount(turn);

        // Check victory after night
        if (await game.checkVictory()) break;

        turn++;
      }
    } catch (error) {
      // Fatal error handling
      logger.error("Erreur fatale dans GnosiaGame.start()", {
        message: error.message,
        stack: error.stack,
      });

      await game.announce(
        "⚠️ Une erreur est survenue pendant la partie. Consulte les logs.",
      );
      throw error;
    } finally {
      // Always finish queued narration, publish the summary, then release Discord resources.
      logger.info("Nettoyage de la partie");

      // Wait for all TTS to finish before cleanup
      await this.tts?.waitForIdle?.();

      // Send game summary
      await game.sendGameSummary();

      // Close logger
      this.gameLogger?.end();

      // Cleanup all resources (channels, roles, audio, etc.)
      await game.cleanup();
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
  revealMethods,
  skillMethods,
);

module.exports = GnosiaGame;
