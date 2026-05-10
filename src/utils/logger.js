import fs from 'fs';
import path from 'path';

const LOG_DIR = './data/logs';

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function getTimestamp() {
  return new Date().toISOString();
}

function formatMessage(level, module, message, data) {
  const entry = {
    timestamp: getTimestamp(),
    level,
    module,
    message,
    ...(data ? { data } : {})
  };
  return JSON.stringify(entry);
}

function writeToFile(entry) {
  ensureLogDir();
  const date = new Date().toISOString().split('T')[0];
  const logFile = path.join(LOG_DIR, `${date}.log`);
  fs.appendFileSync(logFile, entry + '\n', 'utf8');
}

const logger = {
  info(module, message, data) {
    const entry = formatMessage('INFO', module, message, data);
    console.log(`[INFO] [${module}] ${message}`, data || '');
    writeToFile(entry);
  },

  warn(module, message, data) {
    const entry = formatMessage('WARN', module, message, data);
    console.warn(`[WARN] [${module}] ${message}`, data || '');
    writeToFile(entry);
  },

  error(module, message, data) {
    const entry = formatMessage('ERROR', module, message, data);
    console.error(`[ERROR] [${module}] ${message}`, data || '');
    writeToFile(entry);
  },

  debug(module, message, data) {
    const entry = formatMessage('DEBUG', module, message, data);
    if (process.env.DEBUG === 'true') {
      console.log(`[DEBUG] [${module}] ${message}`, data || '');
    }
    writeToFile(entry);
  }
};

export default logger;
