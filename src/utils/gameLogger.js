const fs = require("node:fs");
const path = require("node:path");

// Directory where all game logs will be stored.
const logsDir = path.join(__dirname, "../logs/games");

// Ensure the logs directory exists (create it if missing).
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

// Generates a safe filename based on the current date (no invalid characters).
function safeDateName(date = new Date()) {
  return date
    .toISOString()
    .replace(/:/g, "-") // Replace ":" (invalid in filenames on some systems)
    .replace(/\..+$/, ""); // Remove milliseconds
}

// Logger class dedicated to a single Gnosia game.
class GameLogger {
  constructor() {
    // Store game start time.
    this.startedAt = new Date();

    // Create a unique log file based on start time.
    this.filePath = path.join(logsDir, `${safeDateName(this.startedAt)}.log`);

    // Write initial marker in the log file.
    this.write("=== DÉBUT DE PARTIE GNOSIA ===");
  }

  // Writes a log entry with optional structured data.
  write(title, data = null) {
    const time = new Date().toISOString();

    // Base log line with timestamp and title.
    let line = `\n[${time}] ${title}\n`;

    // Append JSON-formatted data if provided.
    if (data) {
      line += `${JSON.stringify(data, null, 2)}\n`;
    }

    // Append log entry to the file (synchronous write for simplicity).
    fs.appendFileSync(this.filePath, line, "utf8");
  }

  // Logs a phase change (optionally including the turn number).
  phase(name, turn = null) {
    this.write(`PHASE${turn ? ` TOUR ${turn}` : ""} : ${name}`);
  }

  // Marks the end of the game in the log file.
  end() {
    this.write("=== FIN DE PARTIE GNOSIA ===");
  }
}

module.exports = GameLogger;
