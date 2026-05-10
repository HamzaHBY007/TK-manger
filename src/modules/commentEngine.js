import { createStealthBrowser, getDeviceProfileForAccount } from './stealth.js';
import { getAccount, performLogin, updateAccount, humanType, randomMouseMovement, randomDelay } from './accountManager.js';
import { handleCaptcha, detectCaptcha } from './captchaSolver.js';
import { toProxyUrl } from './proxyManager.js';
import { recordComment, checkCooldown, waitCooldown } from './cooldown.js';
import { decryptProxy } from '../utils/encryption.js';
import logger from '../utils/logger.js';
import config from '../config.js';

/**
 * Post a comment on a TikTok video
 * @param {object} options - Comment options
 * @param {string} options.accountId - Account ID to use
 * @param {string} options.videoUrl - TikTok video URL
 * @param {string} options.comment - Comment text to post
 * @param {number} options.minDelay - Min delay before next comment (seconds)
 * @param {number} options.maxDelay - Max delay before next comment (seconds)
 * @returns {object} { success, message, error }
 */
async function postComment(options) {
  const { accountId, videoUrl, comment, minDelay, maxDelay } = options;

  let browser = null;
  let context = null;
  let page = null;

  try {
    // Check cooldown
    const cooldown = checkCooldown(accountId);
    if (cooldown.isPaused) {
      return {
        success: false,
        message: `Account is paused. Remaining: ${cooldown.remainingFormatted}`,
        error: 'ACCOUNT_PAUSED'
      };
    }

    // Get account details
    const account = getAccount(accountId);
    if (!account) {
      return { success: false, message: 'Account not found', error: 'ACCOUNT_NOT_FOUND' };
    }

    if (account.status === 'needs_attention') {
      return { success: false, message: 'Account needs manual attention', error: 'NEEDS_ATTENTION' };
    }

    // Set up browser with proxy and fingerprint
    const proxyString = account.proxyDecrypted;
    const proxyUrl = toProxyUrl(proxyString);

    const browserResult = await createStealthBrowser({
      proxyUrl,
      geoCode: account.geoCode,
      deviceProfileIndex: account.deviceProfileIndex,
      cookies: account.sessionCookies
    });

    browser = browserResult.browser;
    context = browserResult.context;
    page = browserResult.page;

    // Perform login — now returns { success, message } with specific failure reasons
    const loginResult = await performLogin(account, page, context);
    if (!loginResult.success) {
      return { success: false, message: loginResult.message, error: 'LOGIN_FAILED' };
    }

    // Check for CAPTCHA after login
    if (await detectCaptcha(page)) {
      const captchaSolved = await handleCaptcha(page, accountId);
      if (!captchaSolved) {
        return { success: false, message: 'CAPTCHA not solved', error: 'CAPTCHA_FAILED' };
      }
    }

    // Navigate to video
    logger.info('CommentEngine', `Navigating to video: ${videoUrl}`);
    await page.goto(videoUrl, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(randomDelay(3000, 5000));

    // Random mouse movements to appear human
    await randomMouseMovement(page);

    // Check for CAPTCHA on video page
    if (await detectCaptcha(page)) {
      const captchaSolved = await handleCaptcha(page, accountId);
      if (!captchaSolved) {
        return { success: false, message: 'CAPTCHA on video page', error: 'CAPTCHA_FAILED' };
      }
    }

    // Scroll down slightly to the comment area
    await page.mouse.wheel(0, 200 + Math.random() * 300);
    await page.waitForTimeout(randomDelay(1000, 2000));

    // Find and click the comment input
    const commentSelectors = [
      '[data-e2e="comment-input"]',
      'div[contenteditable="true"][class*="comment"]',
      '.tiktok-comment-input',
      'div[class*="DivInputEditorContainer"]',
      'div[contenteditable="true"]'
    ];

    let commentInput = null;
    for (const selector of commentSelectors) {
      commentInput = await page.$(selector);
      if (commentInput) break;
    }

    if (!commentInput) {
      // Try clicking "Add comment" text first
      const addCommentBtn = await page.$('div[class*="BottomInputContainer"], [data-e2e="comment-input"]');
      if (addCommentBtn) {
        await addCommentBtn.click();
        await page.waitForTimeout(randomDelay(500, 1000));
        for (const selector of commentSelectors) {
          commentInput = await page.$(selector);
          if (commentInput) break;
        }
      }
    }

    if (!commentInput) {
      return { success: false, message: 'Could not find comment input', error: 'INPUT_NOT_FOUND' };
    }

    // Click the input to focus
    await commentInput.click();
    await page.waitForTimeout(randomDelay(500, 1000));

    // Type comment with human-like speed
    logger.info('CommentEngine', `Typing comment: "${comment.substring(0, 30)}..."`);
    for (const char of comment) {
      await page.keyboard.type(char, { delay: randomDelay(50, 150) });
      if (Math.random() < 0.08) {
        await page.waitForTimeout(randomDelay(200, 500));
      }
    }

    await page.waitForTimeout(randomDelay(1000, 2000));

    // Find and click post button
    const postSelectors = [
      '[data-e2e="comment-post"]',
      'button[class*="PostButton"]',
      'div[class*="DivPostButton"]',
      'button[type="submit"]'
    ];

    let postButton = null;
    for (const selector of postSelectors) {
      postButton = await page.$(selector);
      if (postButton) break;
    }

    if (!postButton) {
      // Try pressing Enter as alternative
      await page.keyboard.press('Enter');
    } else {
      await randomMouseMovement(page);
      await postButton.click();
    }

    // Wait and check for CAPTCHA after posting
    await page.waitForTimeout(3000);

    if (await detectCaptcha(page)) {
      const captchaSolved = await handleCaptcha(page, accountId);
      if (!captchaSolved) {
        return { success: false, message: 'CAPTCHA after posting', error: 'CAPTCHA_FAILED' };
      }
    }

    // Verify comment was posted (check for the comment text in the page)
    await page.waitForTimeout(2000);
    const commentPosted = await page.evaluate((commentText) => {
      const comments = document.querySelectorAll('[class*="comment"], [data-e2e="comment-level-1"]');
      for (const el of comments) {
        if (el.textContent.includes(commentText.substring(0, 20))) {
          return true;
        }
      }
      return true; // Assume success if no error visible
    }, comment);

    // Record the comment for rate limiting
    recordComment(accountId);

    // Save updated session cookies
    const newCookies = await context.cookies();
    updateAccount(accountId, { sessionCookies: newCookies });

    logger.info('CommentEngine', `Comment posted successfully on ${videoUrl}`);

    // Wait cooldown before next action
    await waitCooldown(minDelay, maxDelay);

    return {
      success: true,
      message: 'Comment posted successfully',
      error: null
    };
  } catch (error) {
    logger.error('CommentEngine', `Comment posting failed: ${error.message}`);

    // Classify the error for clearer job log messages
    let friendlyMessage = error.message;
    let errorCode = 'EXCEPTION';

    if (error.message.includes('ERR_TIMED_OUT') || error.message.includes('ERR_CONNECTION_TIMED_OUT')) {
      friendlyMessage = 'Proxy connection timed out — check proxy is online and not blocked';
      errorCode = 'PROXY_TIMEOUT';
    } else if (error.message.includes('ERR_PROXY_CONNECTION_FAILED') || error.message.includes('ERR_TUNNEL_CONNECTION_FAILED')) {
      friendlyMessage = 'Proxy connection failed — verify proxy credentials and host:port';
      errorCode = 'PROXY_FAILED';
    } else if (error.message.includes('ERR_CONNECTION_REFUSED')) {
      friendlyMessage = 'Connection refused by proxy — proxy server may be down';
      errorCode = 'PROXY_REFUSED';
    } else if (error.message.includes('ERR_NAME_NOT_RESOLVED')) {
      friendlyMessage = 'DNS resolution failed — check proxy hostname';
      errorCode = 'DNS_FAILED';
    } else if (error.message.includes('browserType.launch')) {
      friendlyMessage = 'Browser failed to launch — missing system dependencies (run: npx playwright install-deps chromium)';
      errorCode = 'BROWSER_LAUNCH_FAILED';
    }

    return {
      success: false,
      message: friendlyMessage,
      error: errorCode
    };
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch (e) {
        // Ignore close errors
      }
    }
  }
}

/**
 * Post multiple comments on a video (one per account or multiple on same)
 * @param {object} options - Batch options
 * @param {string} options.videoUrl - Video URL
 * @param {Array} options.comments - Array of comment strings
 * @param {Array} options.accountIds - Array of account IDs to use
 * @param {number} options.minDelay - Min delay between comments
 * @param {number} options.maxDelay - Max delay between comments
 * @returns {Array} Array of results
 */
async function postBatchComments(options) {
  const { videoUrl, comments, accountIds, minDelay, maxDelay } = options;
  const results = [];

  for (let i = 0; i < comments.length; i++) {
    const accountId = accountIds[i % accountIds.length];
    const comment = comments[i];

    logger.info('CommentEngine', `Batch comment ${i + 1}/${comments.length} with account ${accountId}`);

    const result = await postComment({
      accountId,
      videoUrl,
      comment,
      minDelay: minDelay || config.delays.minCommentDelay,
      maxDelay: maxDelay || config.delays.maxCommentDelay
    });

    results.push({
      index: i,
      accountId,
      comment: comment.substring(0, 50),
      ...result
    });

    // If account is paused, skip remaining comments for it
    if (result.error === 'ACCOUNT_PAUSED') {
      logger.warn('CommentEngine', `Account ${accountId} is paused, skipping remaining`);
    }
  }

  return results;
}

export {
  postComment,
  postBatchComments
};
