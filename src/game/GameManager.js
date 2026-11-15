const GnosiaGame = require("./GnosiaGame");
const logger = require("../utils/logger");

// Singleton class responsible for managing the lifecycle of a single Gnosia game.
class GameManager {
  constructor() {
    // Holds the currently running game instance (if any).
    this.currentGame = null;
    this.currentGamePromise = null;
  }

  // Returns the singleton instance of GameManager.
  // Ensures only one manager exists across the entire application.
  static getInstance() {
    if (!global.gnosiaManager) global.gnosiaManager = new GameManager();
    return global.gnosiaManager;
  }

  // Starts a new game with the given configuration.
  async startGame(config) {
    // Prevent starting a new game if one is already running.
    if (this.currentGame) {
      logger.warn(
        "Tentative de lancer une partie alors qu’une partie existe déjà",
      );
      throw new Error("Une partie est déjà en cours.");
    }

    logger.info("Création nouvelle partie");

    // Create a new GnosiaGame instance.
    const game = new GnosiaGame(config);
    this.currentGame = game;
    // Keep the full lifecycle promise so stop/restart can await game cleanup too.
    this.currentGamePromise = game.start();

    try {
      // Start the game (this runs the full game loop).
      await this.currentGamePromise;
    } catch (error) {
      // Log any fatal error during the game execution.
      logger.error("Erreur dans GameManager.startGame()", {
        message: error.message,
        stack: error.stack,
      });

      throw error;
    } finally {
      // Always reset the current game when it ends or crashes.
      logger.info("Partie terminée, currentGame remis à null");
      this.currentGame = null;
      this.currentGamePromise = null;
    }
  }

  // Stops the currently running game and waits for cleanup.
  async stopGame() {
    if (!this.currentGame) {
      throw new Error("Aucune partie en cours.");
    }

    logger.info("Arrêt de la partie en cours");

    const game = this.currentGame;
    game.finished = true;
    // Wake any phase or vote waiting on this signal, then wait for the game's finally/cleanup.
    game.phaseSignal.emit("skip");
    game.audio?.stop?.();

    await this.currentGamePromise;
  }

  // Stops the current game, waits for cleanup, then relaunches it.
  async restartGame() {
    if (!this.currentGame) {
      throw new Error("Aucune partie en cours.");
    }

    const game = this.currentGame;
    // Snapshot config before stop: cleanup clears the old game's player state.
    const config = {
      guild: game.guild,
      players: game.players,
      voiceChannel: game.voiceChannel,
      mode: game.mode,
    };

    await this.stopGame();
    await this.startGame(config);
  }
}

module.exports = GameManager;
