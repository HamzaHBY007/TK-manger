import { v4 as uuidv4 } from 'uuid';
import { saveEncrypted, loadEncrypted, encryptProxy, decryptProxy } from '../utils/encryption.js';
import { createStealthBrowser, getDeviceProfileForAccount } from './stealth.js';
import logger from '../utils/logger.js';
import config from '../config.js';

const ACCOUNTS_PATH = config.paths.accounts;

/**
 * Load all accounts from encrypted storage
 * @returns {Array} Array of account objects
 */
function loadAccounts() {
  const accounts = loadEncrypted(ACCOUNTS_PATH);
  return accounts || [];
}

/**
 * Save all accounts to encrypted storage
 * @param {Array} accounts - Array of account objects
 */
function saveAccounts(accounts) {
  saveEncrypted(ACCOUNTS_PATH, accounts);
}

/**
 * Add a new account
 * @param {object} accountData - Account configuration
 * @param {string} accountData.username - TikTok username
 * @param {string} accountData.loginMethod - 'cookie' | 'credential' | 'session_token'
 * @param {object} accountData.credentials - Login credentials based on method
 * @param {string} accountData.proxy - Proxy string (host:port:user:pass)
 * @param {string} accountData.geoCode - Geo code for fingerprint
 * @returns {object} Created account object
 */
function addAccount(accountData) {
  const accounts = loadAccounts();

  const account = {
    id: uuidv4(),
    username: accountData.username,
    loginMethod: accountData.loginMethod,
    credentials: accountData.credentials,
    proxy: encryptProxy(accountData.proxy),
    geoCode: accountData.geoCode || 'US',
    deviceProfileIndex: null,
    status: 'active',
    lastLogin: null,
    sessionCookies: null,
    commentCount: 0,
    hourlyComments: [],
    pausedUntil: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  // Assign consistent device profile
  account.deviceProfileIndex = getDeviceProfileForAccount(account.id);

  accounts.push(account);
  saveAccounts(accounts);

  logger.info('AccountManager', `Account added: ${account.username} (${account.loginMethod})`);
  return { ...account, proxy: accountData.proxy };
}

/**
 * Remove an account by ID
 * @param {string} accountId - Account ID to remove
 * @returns {boolean} Success status
 */
function removeAccount(accountId) {
  const accounts = loadAccounts();
  const index = accounts.findIndex(a => a.id === accountId);
  if (index === -1) return false;

  accounts.splice(index, 1);
  saveAccounts(accounts);
  logger.info('AccountManager', `Account removed: ${accountId}`);
  return true;
}

/**
 * Get account by ID
 * @param {string} accountId - Account ID
 * @returns {object|null} Account object or null
 */
function getAccount(accountId) {
  const accounts = loadAccounts();
  const account = accounts.find(a => a.id === accountId);
  if (!account) return null;
  return { ...account, proxyDecrypted: decryptProxy(account.proxy) };
}

/**
 * Get all accounts (with decrypted proxy for display)
 * @returns {Array} Array of accounts
 */
function getAllAccounts() {
  const accounts = loadAccounts();
  return accounts.map(account => ({
    ...account,
    proxyDecrypted: decryptProxy(account.proxy)
  }));
}

/**
 * Update account status
 * @param {string} accountId - Account ID
 * @param {object} updates - Fields to update
 */
function updateAccount(accountId, updates) {
  const accounts = loadAccounts();
  const index = accounts.findIndex(a => a.id === accountId);
  if (index === -1) return null;

  accounts[index] = {
    ...accounts[index],
    ...updates,
    updatedAt: new Date().toISOString()
  };
  saveAccounts(accounts);
  return accounts[index];
}

/**
 * Human-like typing simulation
 * @param {object} page - Playwright page
 * @param {string} selector - Element selector
 * @param {string} text - Text to type
 */
async function humanType(page, selector, text) {
  await page.click(selector);
  await page.waitForTimeout(randomDelay(200, 500));

  for (const char of text) {
    await page.type(selector, char, { delay: randomDelay(50, 150) });
    // Occasional longer pause (simulates thinking)
    if (Math.random() < 0.1) {
      await page.waitForTimeout(randomDelay(200, 400));
    }
  }
}

/**
 * Random mouse movement to simulate human behavior
 * @param {object} page - Playwright page
 */
async function randomMouseMovement(page) {
  const moves = Math.floor(Math.random() * 3) + 2;
  for (let i = 0; i < moves; i++) {
    const x = Math.floor(Math.random() * 800) + 100;
    const y = Math.floor(Math.random() * 500) + 100;
    await page.mouse.move(x, y, { steps: Math.floor(Math.random() * 10) + 5 });
    await page.waitForTimeout(randomDelay(100, 300));
  }
}

/**
 * Generate random delay between min and max
 * @param {number} min - Minimum ms
 * @param {number} max - Maximum ms
 * @returns {number} Random delay
 */
function randomDelay(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Login via cookies (EditThisCookie JSON export)
 * @param {object} page - Playwright page
 * @param {object} context - Browser context
 * @param {Array} cookies - Cookie array from EditThisCookie
 * @returns {boolean} Login success
 */
async function loginWithCookies(page, context, cookies) {
  logger.info('AccountManager', 'Attempting cookie login...');

  const formattedCookies = cookies.map(cookie => ({
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain || '.tiktok.com',
    path: cookie.path || '/',
    httpOnly: cookie.httpOnly !== undefined ? cookie.httpOnly : false,
    secure: cookie.secure !== undefined ? cookie.secure : true,
    sameSite: cookie.sameSite || 'None'
  }));

  await context.addCookies(formattedCookies);
  await page.goto('https://www.tiktok.com', { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(3000);

  // Verify login by checking for avatar or profile elements
  const isLoggedIn = await page.evaluate(() => {
    return !!document.querySelector('[data-e2e="profile-icon"]') ||
           !!document.querySelector('.avatar-anchor') ||
           !!document.querySelector('[class*="DivAvatarContainer"]');
  });

  if (isLoggedIn) {
    logger.info('AccountManager', 'Cookie login successful');
  } else {
    logger.warn('AccountManager', 'Cookie login may have failed - could not verify');
  }

  return isLoggedIn;
}

/**
 * Login via credentials (username + password)
 * @param {object} page - Playwright page
 * @param {string} username - TikTok username
 * @param {string} password - TikTok password
 * @returns {boolean} Login success
 */
async function loginWithCredentials(page, username, password) {
  logger.info('AccountManager', `Attempting credential login for: ${username}`);

  await page.goto('https://www.tiktok.com/login/phone-or-email/email', {
    waitUntil: 'networkidle',
    timeout: 30000
  });

  await page.waitForTimeout(randomDelay(2000, 4000));
  await randomMouseMovement(page);

  // Type username
  const usernameSelector = 'input[name="username"], input[placeholder*="Email"], input[placeholder*="email"], input[placeholder*="Phone"]';
  await page.waitForSelector(usernameSelector, { timeout: 10000 });
  await humanType(page, usernameSelector, username);

  await page.waitForTimeout(randomDelay(500, 1000));
  await randomMouseMovement(page);

  // Type password
  const passwordSelector = 'input[type="password"]';
  await page.waitForSelector(passwordSelector, { timeout: 10000 });
  await humanType(page, passwordSelector, password);

  await page.waitForTimeout(randomDelay(1000, 2000));
  await randomMouseMovement(page);

  // Click login button
  const loginBtnSelector = 'button[type="submit"], button[data-e2e="login-button"]';
  await page.waitForSelector(loginBtnSelector, { timeout: 5000 });
  await page.click(loginBtnSelector);

  // Wait for navigation or error
  await page.waitForTimeout(5000);

  // Check for login success
  const isLoggedIn = await page.evaluate(() => {
    return !!document.querySelector('[data-e2e="profile-icon"]') ||
           !!document.querySelector('.avatar-anchor') ||
           window.location.pathname === '/foryou' ||
           window.location.pathname === '/';
  });

  if (isLoggedIn) {
    logger.info('AccountManager', `Credential login successful for: ${username}`);
  } else {
    logger.warn('AccountManager', `Credential login may have failed for: ${username}`);
  }

  return isLoggedIn;
}

/**
 * Login via session token (sessionid cookie value)
 * @param {object} page - Playwright page
 * @param {object} context - Browser context
 * @param {string} sessionId - The sessionid cookie value
 * @returns {boolean} Login success
 */
async function loginWithSessionToken(page, context, sessionId) {
  logger.info('AccountManager', 'Attempting session token login...');

  const cookies = [
    {
      name: 'sessionid',
      value: sessionId,
      domain: '.tiktok.com',
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'None'
    },
    {
      name: 'sessionid_ss',
      value: sessionId,
      domain: '.tiktok.com',
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'None'
    }
  ];

  await context.addCookies(cookies);
  await page.goto('https://www.tiktok.com', { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(3000);

  const isLoggedIn = await page.evaluate(() => {
    return !!document.querySelector('[data-e2e="profile-icon"]') ||
           !!document.querySelector('.avatar-anchor') ||
           !!document.querySelector('[class*="DivAvatarContainer"]');
  });

  if (isLoggedIn) {
    logger.info('AccountManager', 'Session token login successful');
  } else {
    logger.warn('AccountManager', 'Session token login may have failed');
  }

  return isLoggedIn;
}

/**
 * Perform login based on account's configured method
 * @param {object} account - Account object
 * @param {object} page - Playwright page
 * @param {object} context - Browser context
 * @returns {boolean} Login success
 */
async function performLogin(account, page, context) {
  let success = false;

  switch (account.loginMethod) {
    case 'cookie':
      success = await loginWithCookies(page, context, account.credentials.cookies);
      break;

    case 'credential':
      success = await loginWithCredentials(page, account.credentials.username, account.credentials.password);
      if (success) {
        // Save session cookies for future reuse
        const sessionCookies = await context.cookies();
        updateAccount(account.id, { sessionCookies });
        logger.info('AccountManager', 'Session cookies saved for future reuse');
      }
      break;

    case 'session_token':
      success = await loginWithSessionToken(page, context, account.credentials.sessionId);
      break;

    default:
      logger.error('AccountManager', `Unknown login method: ${account.loginMethod}`);
  }

  if (success) {
    updateAccount(account.id, { lastLogin: new Date().toISOString(), status: 'active' });
  }

  return success;
}

/**
 * Test account connection (login test)
 * @param {string} accountId - Account ID to test
 * @returns {object} { success, message }
 */
async function testAccountConnection(accountId) {
  const account = getAccount(accountId);
  if (!account) {
    return { success: false, message: 'Account not found' };
  }

  let browser, context, page;
  try {
    const proxyParts = account.proxyDecrypted.split(':');
    const proxyUrl = `http://${proxyParts[2]}:${proxyParts[3]}@${proxyParts[0]}:${proxyParts[1]}`;

    const result = await createStealthBrowser({
      proxyUrl,
      geoCode: account.geoCode,
      deviceProfileIndex: account.deviceProfileIndex
    });

    browser = result.browser;
    context = result.context;
    page = result.page;

    const loginSuccess = await performLogin(account, page, context);

    return {
      success: loginSuccess,
      message: loginSuccess ? 'Connection successful' : 'Login failed'
    };
  } catch (error) {
    logger.error('AccountManager', `Connection test failed: ${error.message}`);
    return { success: false, message: error.message };
  } finally {
    if (browser) await browser.close();
  }
}

export {
  loadAccounts,
  saveAccounts,
  addAccount,
  removeAccount,
  getAccount,
  getAllAccounts,
  updateAccount,
  performLogin,
  testAccountConnection,
  humanType,
  randomMouseMovement,
  randomDelay
};
