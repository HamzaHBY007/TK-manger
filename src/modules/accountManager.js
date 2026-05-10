import { v4 as uuidv4 } from 'uuid';
import { saveEncrypted, loadEncrypted, encryptProxy, decryptProxy } from '../utils/encryption.js';
import { createStealthBrowser, getDeviceProfileForAccount } from './stealth.js';
import { handleCaptcha, detectCaptcha } from './captchaSolver.js';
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
 * Human-like typing simulation with 80-150ms per character
 * @param {object} page - Playwright page
 * @param {string} selector - Element selector
 * @param {string} text - Text to type
 */
async function humanType(page, selector, text) {
  await page.click(selector);
  await page.waitForTimeout(randomDelay(200, 500));

  for (const char of text) {
    await page.type(selector, char, { delay: randomDelay(80, 150) });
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

// ============================================================
// VERIFY LOGIN - Shared verification used after every login method
// ============================================================

/**
 * Verify that the current page reflects a logged-in state.
 * Checks for the user avatar element in the DOM and for the
 * presence of the sessionid cookie.
 *
 * @param {object} page - Playwright page
 * @returns {boolean} true if the user is logged in
 */
async function verifyLogin(page) {
  // Give the page a moment to settle after navigation
  await page.waitForTimeout(2000);

  const loggedIn = await page.evaluate(() => {
    // Check for avatar / profile icon in DOM
    const hasAvatar = !!(
      document.querySelector('[data-e2e="profile-icon"]') ||
      document.querySelector('.avatar-anchor') ||
      document.querySelector('[class*="DivAvatarContainer"]') ||
      document.querySelector('[class*="avatar"]') ||
      document.querySelector('[data-e2e="nav-user-avatar"]')
    );

    // Check if sessionid exists in document.cookie
    const hasSessionCookie = document.cookie.includes('sessionid');

    // Also check URL — if we're no longer on /login that's a good sign
    const notOnLogin = !window.location.pathname.includes('/login');

    return hasAvatar || hasSessionCookie || (notOnLogin && (hasAvatar || hasSessionCookie));
  });

  return loggedIn;
}

// ============================================================
// LOGIN METHODS
// ============================================================

/**
 * Login via cookies (EditThisCookie JSON export)
 * After loading cookies, navigates to tiktok.com and verifies login state.
 * Throws a descriptive error if login verification fails.
 *
 * @param {object} page - Playwright page
 * @param {object} context - Browser context
 * @param {Array} cookies - Cookie array from EditThisCookie
 * @returns {{ success: boolean, message: string }}
 */
async function loginWithCookies(page, context, cookies) {
  logger.info('AccountManager', 'Attempting cookie login...');

  if (!cookies || !Array.isArray(cookies) || cookies.length === 0) {
    return { success: false, message: 'Cookie login failed: no cookies provided' };
  }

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

  // Navigate to TikTok and wait for network idle
  await page.goto('https://www.tiktok.com/', { waitUntil: 'networkidle', timeout: 30000 });

  // Verify login
  const isLoggedIn = await verifyLogin(page);

  if (isLoggedIn) {
    logger.info('AccountManager', 'Cookie login successful');
    return { success: true, message: 'Cookie login successful' };
  }

  logger.error('AccountManager', 'Cookie login failed: session invalid or expired');
  return { success: false, message: 'Cookie login failed: session invalid or expired' };
}

/**
 * Login via credentials (username + password).
 * Navigates to the email login page, waits for the input fields,
 * types with human-like delays (80-150ms), submits, and checks for
 * successful redirect or error messages.
 *
 * If a CAPTCHA appears during login, passes it to the solver pipeline.
 * On success, returns all cookies for session persistence.
 *
 * @param {object} page - Playwright page
 * @param {object} context - Browser context
 * @param {string} username - TikTok email/phone
 * @param {string} password - TikTok password
 * @param {string} accountId - Account ID (for CAPTCHA solver)
 * @returns {{ success: boolean, message: string, cookies?: Array }}
 */
async function loginWithCredentials(page, context, username, password, accountId) {
  logger.info('AccountManager', `Attempting credential login for: ${username}`);

  // Navigate to the email login page
  await page.goto('https://www.tiktok.com/login/phone-or-email/email', {
    waitUntil: 'networkidle',
    timeout: 30000
  });

  await page.waitForTimeout(randomDelay(2000, 4000));
  await randomMouseMovement(page);

  // Wait for the email input field to be visible
  const usernameSelector = 'input[name="username"], input[placeholder*="Email"], input[placeholder*="email"], input[placeholder*="Phone"], input[type="text"][name]';
  try {
    await page.waitForSelector(usernameSelector, { state: 'visible', timeout: 15000 });
  } catch (e) {
    logger.error('AccountManager', 'Credential login failed: email input field not found');
    return { success: false, message: 'Credential login failed: login page did not load correctly' };
  }

  // Type username with human-like delays (80-150ms per char)
  await humanType(page, usernameSelector, username);

  await page.waitForTimeout(randomDelay(500, 1000));
  await randomMouseMovement(page);

  // Wait for password field to be visible
  const passwordSelector = 'input[type="password"]';
  try {
    await page.waitForSelector(passwordSelector, { state: 'visible', timeout: 10000 });
  } catch (e) {
    logger.error('AccountManager', 'Credential login failed: password field not found');
    return { success: false, message: 'Credential login failed: password field not visible' };
  }

  // Type password with human-like delays
  await humanType(page, passwordSelector, password);

  await page.waitForTimeout(randomDelay(1000, 2000));
  await randomMouseMovement(page);

  // Click login button
  const loginBtnSelector = 'button[type="submit"], button[data-e2e="login-button"]';
  try {
    await page.waitForSelector(loginBtnSelector, { state: 'visible', timeout: 5000 });
  } catch (e) {
    logger.error('AccountManager', 'Credential login failed: login button not found');
    return { success: false, message: 'Credential login failed: submit button not found' };
  }

  await page.click(loginBtnSelector);

  // Wait for either: redirect away from /login, or an error message to appear
  const loginOutcome = await Promise.race([
    // Success: URL no longer contains /login
    page.waitForFunction(
      () => !window.location.href.includes('/login'),
      { timeout: 20000 }
    ).then(() => 'success').catch(() => null),

    // Error message appeared
    page.waitForSelector(
      '[class*="error"], [class*="Error"], [data-e2e="login-error-message"], .tiktok-login-error, [class*="MessageContent"]',
      { state: 'visible', timeout: 20000 }
    ).then(() => 'error').catch(() => null),

    // CAPTCHA appeared
    page.waitForSelector(
      '#captcha-verify-image, .captcha_verify_img--wrapper, [class*="captcha-verify"], [class*="secsdk-captcha"], .verify-wrap',
      { state: 'visible', timeout: 20000 }
    ).then(() => 'captcha').catch(() => null),

    // Timeout fallback
    new Promise(resolve => setTimeout(() => resolve('timeout'), 22000))
  ]);

  // Handle CAPTCHA during credential login
  if (loginOutcome === 'captcha') {
    logger.info('AccountManager', 'CAPTCHA detected during credential login, attempting to solve...');
    const captchaSolved = await handleCaptcha(page, accountId);
    if (!captchaSolved) {
      logger.error('AccountManager', 'Credential login failed: CAPTCHA unsolved');
      return { success: false, message: 'Credential login failed: CAPTCHA unsolved' };
    }
    // After solving CAPTCHA, wait for redirect
    try {
      await page.waitForFunction(
        () => !window.location.href.includes('/login'),
        { timeout: 15000 }
      );
    } catch (e) {
      // Check if login succeeded anyway
    }
  }

  // If an error message was detected, extract it
  if (loginOutcome === 'error') {
    const errorText = await page.evaluate(() => {
      const errorEl = document.querySelector(
        '[class*="error"], [class*="Error"], [data-e2e="login-error-message"], .tiktok-login-error, [class*="MessageContent"]'
      );
      return errorEl ? errorEl.textContent.trim() : '';
    });
    logger.error('AccountManager', `Credential login failed: ${errorText || 'wrong email or password'}`);
    return { success: false, message: `Credential login failed: ${errorText || 'wrong email or password'}` };
  }

  // Check for CAPTCHA that may have appeared after submit (if not caught above)
  if (await detectCaptcha(page)) {
    logger.info('AccountManager', 'CAPTCHA detected post-submit, attempting to solve...');
    const captchaSolved = await handleCaptcha(page, accountId);
    if (!captchaSolved) {
      logger.error('AccountManager', 'Credential login failed: CAPTCHA unsolved');
      return { success: false, message: 'Credential login failed: CAPTCHA unsolved' };
    }
    // Wait for redirect after captcha
    await page.waitForTimeout(3000);
  }

  // Final verification using shared verifyLogin()
  const isLoggedIn = await verifyLogin(page);

  if (isLoggedIn) {
    logger.info('AccountManager', `Credential login successful for: ${username}`);
    // Save all session cookies for future reuse
    const sessionCookies = await context.cookies();
    return { success: true, message: 'Credential login successful', cookies: sessionCookies };
  }

  // If we got here with a timeout, provide a clear message
  logger.error('AccountManager', 'Credential login failed: wrong email or password');
  return { success: false, message: 'Credential login failed: wrong email or password' };
}

/**
 * Login via session token (sessionid cookie value).
 * Sets the sessionid cookie manually with httpOnly, secure, sameSite: None,
 * then navigates to tiktok.com and verifies login state.
 *
 * @param {object} page - Playwright page
 * @param {object} context - Browser context
 * @param {string} sessionId - The raw sessionid cookie value
 * @returns {{ success: boolean, message: string }}
 */
async function loginWithSessionToken(page, context, sessionId) {
  logger.info('AccountManager', 'Attempting session token login...');

  if (!sessionId || typeof sessionId !== 'string' || sessionId.trim().length === 0) {
    return { success: false, message: 'Session token login failed: empty sessionid value' };
  }

  const cookies = [
    {
      name: 'sessionid',
      value: sessionId.trim(),
      domain: '.tiktok.com',
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'None'
    },
    {
      name: 'sessionid_ss',
      value: sessionId.trim(),
      domain: '.tiktok.com',
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'None'
    }
  ];

  await context.addCookies(cookies);

  // Navigate to TikTok and wait for network idle
  await page.goto('https://www.tiktok.com/', { waitUntil: 'networkidle', timeout: 30000 });

  // Verify login using shared function
  const isLoggedIn = await verifyLogin(page);

  if (isLoggedIn) {
    logger.info('AccountManager', 'Session token login successful');
    return { success: true, message: 'Session token login successful' };
  }

  logger.error('AccountManager', 'Session token login failed: session invalid or expired');
  return { success: false, message: 'Session token login failed: session invalid or expired' };
}

// ============================================================
// PERFORM LOGIN - Orchestrates the login process
// ============================================================

/**
 * Perform login based on account's configured method.
 * Returns an object with { success, message } so callers get
 * specific failure reasons (not just a boolean).
 *
 * @param {object} account - Account object (from getAccount)
 * @param {object} page - Playwright page
 * @param {object} context - Browser context
 * @returns {{ success: boolean, message: string }}
 */
async function performLogin(account, page, context) {
  let result = { success: false, message: 'Unknown login method' };

  // If we have saved session cookies from a previous credential login, try them first
  if (account.sessionCookies && Array.isArray(account.sessionCookies) && account.sessionCookies.length > 0) {
    logger.info('AccountManager', `Trying saved session cookies for ${account.username}...`);
    const cookieResult = await loginWithCookies(page, context, account.sessionCookies);
    if (cookieResult.success) {
      updateAccount(account.id, { lastLogin: new Date().toISOString(), status: 'active' });
      return cookieResult;
    }
    // Saved cookies expired — fall through to configured login method
    logger.info('AccountManager', 'Saved session cookies expired, falling back to configured login method');
  }

  switch (account.loginMethod) {
    case 'cookie':
      result = await loginWithCookies(page, context, account.credentials.cookies);
      break;

    case 'credential':
      result = await loginWithCredentials(page, context, account.credentials.username, account.credentials.password, account.id);
      if (result.success && result.cookies) {
        // Persist session cookies for future reuse
        updateAccount(account.id, { sessionCookies: result.cookies });
        logger.info('AccountManager', 'Session cookies saved for future reuse');
      }
      break;

    case 'session_token':
      result = await loginWithSessionToken(page, context, account.credentials.sessionId);
      break;

    default:
      logger.error('AccountManager', `Unknown login method: ${account.loginMethod}`);
      result = { success: false, message: `Unknown login method: ${account.loginMethod}` };
  }

  if (result.success) {
    updateAccount(account.id, { lastLogin: new Date().toISOString(), status: 'active' });
  }

  return result;
}

// ============================================================
// RE-LOGIN (clears cookies and does fresh credential login)
// ============================================================

/**
 * Re-login with credentials — clears saved cookies and performs
 * a fresh credential-based login flow.
 *
 * @param {string} accountId - Account ID
 * @returns {{ success: boolean, message: string }}
 */
async function reloginWithCredentials(accountId) {
  const account = getAccount(accountId);
  if (!account) {
    return { success: false, message: 'Account not found' };
  }

  if (account.loginMethod !== 'credential') {
    return { success: false, message: 'Re-login only available for credential-based accounts' };
  }

  // Clear saved cookies
  updateAccount(accountId, { sessionCookies: null });
  logger.info('AccountManager', `Cleared saved cookies for ${account.username}, starting fresh login`);

  let browser, context, page;
  try {
    const proxyParts = account.proxyDecrypted.split(':');
    const proxyUrl = `http://${proxyParts[2]}:${proxyParts[3]}@${proxyParts[0]}:${proxyParts[1]}`;

    const browserResult = await createStealthBrowser({
      proxyUrl,
      geoCode: account.geoCode,
      deviceProfileIndex: account.deviceProfileIndex
    });

    browser = browserResult.browser;
    context = browserResult.context;
    page = browserResult.page;

    const result = await loginWithCredentials(
      page, context,
      account.credentials.username,
      account.credentials.password,
      accountId
    );

    if (result.success && result.cookies) {
      updateAccount(accountId, {
        sessionCookies: result.cookies,
        lastLogin: new Date().toISOString(),
        status: 'active'
      });
    }

    return { success: result.success, message: result.message };
  } catch (error) {
    logger.error('AccountManager', `Re-login failed: ${error.message}`);
    return { success: false, message: `Re-login failed: ${error.message}` };
  } finally {
    if (browser) await browser.close();
  }
}

// ============================================================
// TEST CONNECTION
// ============================================================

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

    const loginResult = await performLogin(account, page, context);

    return {
      success: loginResult.success,
      message: loginResult.message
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
  verifyLogin,
  performLogin,
  reloginWithCredentials,
  testAccountConnection,
  humanType,
  randomMouseMovement,
  randomDelay
};
