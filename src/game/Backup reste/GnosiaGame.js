const logger = require('../utils/logger');
const GameLogger = require('../utils/gameLogger');

const { EventEmitter } = require('node:events');

const { assignRoles } = require('./roles');

const {
  runDiscussionPhase,
  AudioController,
} = require('./phases');

const actions = require('./gnosia/actions');
const channels = require('./gnosia/channels');
const cleanup = require('./gnosia/cleanup');
const summary = require('./gnosia/summary');
const voice = require('./gnosia/voice');

class GnosiaGame {
  constructor({ guild, players, voiceChannel }) {
    this.guild = guild;
    this.players = players;
    this.voiceChannel = voiceChannel;

    this.alive = new Set(players.map(player => player.id));
    this.eliminated = new Set();

    this.leviChannel = null;
    this.audio = null;
    this.phaseSignal = new EventEmitter();
    this.gameLogger = null;

    this.roles = new Map();
    this.config = null;

    this.privateChannels = new Map();
    this.gnosiaChannel = null;

    this.finished = false;
    this.lastBiostasisId = null;
    this.pendingPublicAnnouncements = [];

    this.turn = 1;
    this.summary = {
      startedAt: new Date().toISOString(),
      endedAt: null,
      initialRoles: [],
      turns: [],
      winner: null,
      acFollowerWon: false,
      bugDestroyedUniverse: false,
    };
  }

  async start() {
    try {
      this.gameLogger = new GameLogger();

      this.gameLogger.write('Joueurs inscrits', {
        players: this.players.map(player => ({
          id: player.id,
          name: player.displayName,
        })),
      });

      logger.info('Démarrage partie Gnosia', {
        players: this.players.map(player => ({
          id: player.id,
          name: player.displayName,
        })),
      });

      this.leviChannel = await this.guild.channels.fetch(process.env.LEVI_CHANNEL_ID);
      this.audio = new AudioController(this.voiceChannel);

      await this.assignGameRole();
      logger.info('Salon Levi chargé');

      const assignment = assignRoles(this.players);
      this.roles = assignment.roles;
      this.config = assignment.config;

      this.summary.initialRoles = this.players.map(player => ({
        id: player.id,
        name: player.displayName,
        role: this.roles.get(player.id),
      }));

      logger.info('Rôles assignés', {
        config: this.config,
        roles: this.summary.initialRoles,
      });

      this.gameLogger.write('Rôles assignés', {
        config: this.config,
        roles: this.summary.initialRoles,
      });

      await this.createPrivateChannels();
      logger.info('Salons privés créés');

      await this.setupGnosiaChannel();
      logger.info('Salon Gnosia configuré');

      await this.sendRoleMessages();
      logger.info('Rôles envoyés aux joueurs');

      await this.announce('🚀 **La partie commence.**');

      let turn = 1;

      while (!this.finished) {
        this.turn = turn;
        this.startTurnSummary(turn);

        this.recordPhase(turn, 'Discussion');
        this.gameLogger.phase('Discussion', turn);

        await runDiscussionPhase(this, this.phaseSignal);

        this.recordPhase(turn, 'Vote');
        this.gameLogger.phase('Vote', turn);
        await this.resolveDayVote();
        this.recordAliveCount(turn);

        if (await this.checkVictory()) break;

        this.recordPhase(turn, 'Nuit');
        this.gameLogger.phase('Nuit', turn);
        await this.resolveNightActions();
        this.recordAliveCount(turn);

        if (await this.checkVictory()) break;

        turn++;
      }
    } catch (error) {
      logger.error('Erreur fatale dans GnosiaGame.start()', {
        message: error.message,
        stack: error.stack,
      });

      await this.announce('⚠️ Une erreur est survenue pendant la partie. Consulte les logs.');
      throw error;
    } finally {
      logger.info('Nettoyage de la partie');

      await this.sendGameSummary();
      this.gameLogger?.end();
      await this.cleanup();
    }
  }
}

Object.assign(
  GnosiaGame.prototype,
  channels,
  actions,
  summary,
  voice,
  cleanup,
);

module.exports = GnosiaGame;
