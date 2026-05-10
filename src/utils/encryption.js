import CryptoJS from 'crypto-js';
import fs from 'fs';
import path from 'path';
import config from '../config.js';

const ENCRYPTION_KEY = config.encryption.key;

/**
 * Encrypt data using AES-256
 * @param {object|string} data - Data to encrypt
 * @returns {string} Encrypted string
 */
function encrypt(data) {
  const jsonString = typeof data === 'string' ? data : JSON.stringify(data);
  return CryptoJS.AES.encrypt(jsonString, ENCRYPTION_KEY).toString();
}

/**
 * Decrypt AES-256 encrypted string
 * @param {string} encryptedData - Encrypted string
 * @returns {object|string} Decrypted data
 */
function decrypt(encryptedData) {
  const bytes = CryptoJS.AES.decrypt(encryptedData, ENCRYPTION_KEY);
  const decryptedString = bytes.toString(CryptoJS.enc.Utf8);
  try {
    return JSON.parse(decryptedString);
  } catch {
    return decryptedString;
  }
}

/**
 * Save encrypted data to a JSON file
 * @param {string} filePath - Path to the file
 * @param {object} data - Data to encrypt and save
 */
function saveEncrypted(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const encrypted = encrypt(data);
  fs.writeFileSync(filePath, JSON.stringify({ encrypted }), 'utf8');
}

/**
 * Load and decrypt data from a JSON file
 * @param {string} filePath - Path to the encrypted file
 * @returns {object|null} Decrypted data or null if file doesn't exist
 */
function loadEncrypted(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const fileContent = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(fileContent);
  return decrypt(parsed.encrypted);
}

/**
 * Encrypt a proxy string (host:port:user:pass)
 * @param {string} proxyString - Proxy in format host:port:user:pass
 * @returns {string} Encrypted proxy string
 */
function encryptProxy(proxyString) {
  return encrypt(proxyString);
}

/**
 * Decrypt a proxy string
 * @param {string} encryptedProxy - Encrypted proxy string
 * @returns {string} Decrypted proxy in format host:port:user:pass
 */
function decryptProxy(encryptedProxy) {
  return decrypt(encryptedProxy);
}

/**
 * Initialize data directory and files if they don't exist
 */
function initializeDataFiles() {
  const dataDir = config.paths.data;
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  if (!fs.existsSync(config.paths.accounts)) {
    saveEncrypted(config.paths.accounts, []);
  }

  if (!fs.existsSync(config.paths.jobs)) {
    saveEncrypted(config.paths.jobs, []);
  }

  if (!fs.existsSync(config.paths.settings)) {
    saveEncrypted(config.paths.settings, {
      minDelay: config.delays.minCommentDelay,
      maxDelay: config.delays.maxCommentDelay,
      maxCommentsPerHour: config.rateLimiting.maxCommentsPerHour,
      pauseDurationMinutes: config.rateLimiting.pauseDurationMinutes,
      maxRetries: config.retries.maxRetries,
      sadcaptchaApiKey: config.captcha.sadcaptchaApiKey,
      capsolverApiKey: config.captcha.capsolverApiKey
    });
  }
}

export {
  encrypt,
  decrypt,
  saveEncrypted,
  loadEncrypted,
  encryptProxy,
  decryptProxy,
  initializeDataFiles
};
