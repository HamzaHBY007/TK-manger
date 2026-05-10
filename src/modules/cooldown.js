import { loadAccounts, saveAccounts, updateAccount } from './accountManager.js';
import logger from '../utils/logger.js';
import config from '../config.js';

/**
 * Record a comment action for rate limiting
 * @param {string} accountId - Account ID
 */
function recordComment(accountId) {
  const accounts = loadAccounts();
  const index = accounts.findIndex(a => a.id === accountId);
  if (index === -1) return;

  const account = accounts[index];
  const now = Date.now();

  // Initialize hourly comments array if not present
  if (!Array.isArray(account.hourlyComments)) {
    account.hourlyComments = [];
  }

  // Add current timestamp
  account.hourlyComments.push(now);

  // Clean up entries older than 1 hour
  const oneHourAgo = now - (60 * 60 * 1000);
  account.hourlyComments = account.hourlyComments.filter(ts => ts > oneHourAgo);

  // Increment total count
  account.commentCount = (account.commentCount || 0) + 1;

  // Check if rate limit exceeded
  const maxPerHour = config.rateLimiting.maxCommentsPerHour;
  if (account.hourlyComments.length >= maxPerHour) {
    const pauseMinutes = config.rateLimiting.pauseDurationMinutes;
    account.pausedUntil = new Date(now + pauseMinutes * 60 * 1000).toISOString();
    account.status = 'paused';
    logger.warn('Cooldown', `Account ${account.username} paused for ${pauseMinutes} minutes (${account.hourlyComments.length} comments in last hour)`);
  }

  accounts[index] = account;
  saveAccounts(accounts);
}

/**
 * Check if an account is currently in cooldown/paused state
 * @param {string} accountId - Account ID
 * @returns {object} { isPaused, remainingMs, remainingFormatted }
 */
function checkCooldown(accountId) {
  const accounts = loadAccounts();
  const account = accounts.find(a => a.id === accountId);

  if (!account) {
    return { isPaused: false, remainingMs: 0, remainingFormatted: '0:00' };
  }

  if (!account.pausedUntil) {
    return { isPaused: false, remainingMs: 0, remainingFormatted: '0:00' };
  }

  const pausedUntil = new Date(account.pausedUntil).getTime();
  const now = Date.now();

  if (now >= pausedUntil) {
    // Pause period is over, reactivate
    updateAccount(accountId, { pausedUntil: null, status: 'active', hourlyComments: [] });
    logger.info('Cooldown', `Account ${account.username} cooldown expired, reactivated`);
    return { isPaused: false, remainingMs: 0, remainingFormatted: '0:00' };
  }

  const remainingMs = pausedUntil - now;
  const minutes = Math.floor(remainingMs / 60000);
  const seconds = Math.floor((remainingMs % 60000) / 1000);

  return {
    isPaused: true,
    remainingMs,
    remainingFormatted: `${minutes}:${seconds.toString().padStart(2, '0')}`
  };
}

/**
 * Get the number of comments posted in the last hour
 * @param {string} accountId - Account ID
 * @returns {number} Comment count in last hour
 */
function getHourlyCommentCount(accountId) {
  const accounts = loadAccounts();
  const account = accounts.find(a => a.id === accountId);
  if (!account || !Array.isArray(account.hourlyComments)) return 0;

  const oneHourAgo = Date.now() - (60 * 60 * 1000);
  return account.hourlyComments.filter(ts => ts > oneHourAgo).length;
}

/**
 * Generate a random delay between configured min and max
 * @param {number} minSeconds - Minimum delay in seconds (default from config)
 * @param {number} maxSeconds - Maximum delay in seconds (default from config)
 * @returns {number} Delay in milliseconds
 */
function getRandomDelay(minSeconds, maxSeconds) {
  const min = minSeconds || config.delays.minCommentDelay;
  const max = maxSeconds || config.delays.maxCommentDelay;
  const delaySeconds = Math.floor(Math.random() * (max - min + 1)) + min;
  return delaySeconds * 1000;
}

/**
 * Wait for the random cooldown delay
 * @param {number} minSeconds - Minimum delay
 * @param {number} maxSeconds - Maximum delay
 * @returns {Promise<number>} Actual delay waited (ms)
 */
async function waitCooldown(minSeconds, maxSeconds) {
  const delay = getRandomDelay(minSeconds, maxSeconds);
  logger.info('Cooldown', `Waiting ${(delay / 1000).toFixed(1)}s before next action`);
  await new Promise(resolve => setTimeout(resolve, delay));
  return delay;
}

/**
 * Force pause an account
 * @param {string} accountId - Account ID
 * @param {number} minutes - Duration in minutes
 */
function pauseAccount(accountId, minutes) {
  const pauseMinutes = minutes || config.rateLimiting.pauseDurationMinutes;
  const pausedUntil = new Date(Date.now() + pauseMinutes * 60 * 1000).toISOString();
  updateAccount(accountId, { pausedUntil, status: 'paused' });
  logger.info('Cooldown', `Account ${accountId} manually paused for ${pauseMinutes} minutes`);
}

/**
 * Unpause an account immediately
 * @param {string} accountId - Account ID
 */
function unpauseAccount(accountId) {
  updateAccount(accountId, { pausedUntil: null, status: 'active', hourlyComments: [] });
  logger.info('Cooldown', `Account ${accountId} unpaused`);
}

/**
 * Get cooldown status for all accounts
 * @returns {Array} Array of { accountId, username, isPaused, remaining, hourlyCount }
 */
function getAllCooldownStatus() {
  const accounts = loadAccounts();
  return accounts.map(account => {
    const cooldown = checkCooldown(account.id);
    const hourlyCount = getHourlyCommentCount(account.id);
    return {
      accountId: account.id,
      username: account.username,
      isPaused: cooldown.isPaused,
      remaining: cooldown.remainingFormatted,
      remainingMs: cooldown.remainingMs,
      hourlyCount,
      maxPerHour: config.rateLimiting.maxCommentsPerHour,
      status: account.status
    };
  });
}

export {
  recordComment,
  checkCooldown,
  getHourlyCommentCount,
  getRandomDelay,
  waitCooldown,
  pauseAccount,
  unpauseAccount,
  getAllCooldownStatus
};
