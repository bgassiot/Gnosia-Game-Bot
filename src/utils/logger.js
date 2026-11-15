const fs = require("node:fs");
const path = require("node:path");

// Directory for global logs (outside game-specific logs).
const logsDir = path.join(__dirname, "../logs");

// Ensure the logs directory exists.
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

// Returns the log file path for the current day (one file per day).
function getLogFile() {
  const date = new Date().toISOString().split("T")[0]; // Format: YYYY-MM-DD
  return path.join(logsDir, `${date}.log`);
}

// Generic log writer function used by all log levels.
function write(level, message, data = null) {
  const time = new Date().toISOString();
  const logFile = getLogFile();

  // Format the log line with timestamp, level, and message.
  const line = data
    ? `[${time}] [${level}] ${message}\n${JSON.stringify(data, null, 2)}\n`
    : `[${time}] [${level}] ${message}\n`;

  // Output to console for real-time debugging.
  console.log(line.trim());

  try {
    // Append the log entry to the daily log file.
    fs.appendFileSync(logFile, line, "utf8");
  } catch (err) {
    // Fallback error logging if file write fails.
    console.error("Erreur écriture log fichier:", err);
  }
}

// Export helper methods for each log level.
module.exports = {
  info: (message, data) => write("INFO", message, data),
  warn: (message, data) => write("WARN", message, data),
  error: (message, data) => write("ERROR", message, data),
};
