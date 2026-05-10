import axios from 'axios';
import notifier from 'node-notifier';
import logger from '../utils/logger.js';
import config from '../config.js';
import { updateAccount } from './accountManager.js';

/**
 * Solve CAPTCHA using SadCaptcha API (primary)
 * @param {object} page - Playwright page
 * @param {string} apiKey - SadCaptcha API key
 * @returns {boolean} Whether CAPTCHA was solved
 */
async function solveCaptchaWithSadCaptcha(page, apiKey) {
  logger.info('CaptchaSolver', 'Attempting to solve CAPTCHA with SadCaptcha...');

  try {
    // Get the CAPTCHA image/data from the page
    const captchaData = await page.evaluate(() => {
      const captchaImg = document.querySelector('#captcha-verify-image, .captcha_verify_img--wrapper img, [class*="captcha"] img');
      const puzzleImg = document.querySelector('.captcha_verify_img_slide, [class*="puzzle"]');

      return {
        captchaImageSrc: captchaImg ? captchaImg.src : null,
        puzzleImageSrc: puzzleImg ? puzzleImg.src : null,
        pageUrl: window.location.href
      };
    });

    if (!captchaData.captchaImageSrc) {
      logger.warn('CaptchaSolver', 'No CAPTCHA image found on page');
      return false;
    }

    // Submit to SadCaptcha API
    const response = await axios.post('https://www.sadcaptcha.com/api/v1/solve', {
      clientKey: apiKey,
      task: {
        type: 'TikTokCaptchaTask',
        websiteURL: captchaData.pageUrl,
        captchaImage: captchaData.captchaImageSrc,
        puzzleImage: captchaData.puzzleImageSrc || undefined
      }
    }, {
      timeout: 60000,
      headers: { 'Content-Type': 'application/json' }
    });

    if (response.data && response.data.solution) {
      const solution = response.data.solution;

      // Handle slide CAPTCHA
      if (solution.slideX !== undefined) {
        await solveSlide(page, solution.slideX);
      }

      // Handle click CAPTCHA
      if (solution.clickPoints && solution.clickPoints.length > 0) {
        for (const point of solution.clickPoints) {
          await page.mouse.click(point.x, point.y);
          await page.waitForTimeout(300 + Math.random() * 500);
        }
      }

      // Handle rotate CAPTCHA
      if (solution.angle !== undefined) {
        await solveRotate(page, solution.angle);
      }

      await page.waitForTimeout(2000);

      // Verify CAPTCHA is gone
      const captchaGone = await page.evaluate(() => {
        return !document.querySelector('#captcha-verify-image, .captcha_verify_img--wrapper, [class*="captcha-verify"]');
      });

      if (captchaGone) {
        logger.info('CaptchaSolver', 'SadCaptcha solved successfully');
        return true;
      }
    }

    logger.warn('CaptchaSolver', 'SadCaptcha solution did not work');
    return false;
  } catch (error) {
    logger.error('CaptchaSolver', `SadCaptcha failed: ${error.message}`);
    return false;
  }
}

/**
 * Solve CAPTCHA using Capsolver API (fallback)
 * @param {object} page - Playwright page
 * @param {string} apiKey - Capsolver API key
 * @returns {boolean} Whether CAPTCHA was solved
 */
async function solveCaptchaWithCapsolver(page, apiKey) {
  logger.info('CaptchaSolver', 'Attempting to solve CAPTCHA with Capsolver (fallback)...');

  try {
    const captchaData = await page.evaluate(() => {
      const captchaImg = document.querySelector('#captcha-verify-image, .captcha_verify_img--wrapper img, [class*="captcha"] img');
      const puzzleImg = document.querySelector('.captcha_verify_img_slide, [class*="puzzle"]');

      return {
        captchaImageSrc: captchaImg ? captchaImg.src : null,
        puzzleImageSrc: puzzleImg ? puzzleImg.src : null,
        pageUrl: window.location.href
      };
    });

    if (!captchaData.captchaImageSrc) {
      logger.warn('CaptchaSolver', 'No CAPTCHA image found for Capsolver');
      return false;
    }

    // Create task with Capsolver
    const createTaskResponse = await axios.post('https://api.capsolver.com/createTask', {
      clientKey: apiKey,
      task: {
        type: 'FunCaptchaClassification',
        websiteURL: captchaData.pageUrl,
        images: [captchaData.captchaImageSrc],
        question: captchaData.puzzleImageSrc ? 'slide' : 'click'
      }
    }, {
      timeout: 30000,
      headers: { 'Content-Type': 'application/json' }
    });

    if (!createTaskResponse.data || !createTaskResponse.data.taskId) {
      logger.warn('CaptchaSolver', 'Capsolver failed to create task');
      return false;
    }

    const taskId = createTaskResponse.data.taskId;

    // Poll for result
    let attempts = 0;
    while (attempts < 30) {
      await new Promise(resolve => setTimeout(resolve, 2000));

      const resultResponse = await axios.post('https://api.capsolver.com/getTaskResult', {
        clientKey: apiKey,
        taskId: taskId
      }, {
        timeout: 10000,
        headers: { 'Content-Type': 'application/json' }
      });

      if (resultResponse.data && resultResponse.data.status === 'ready') {
        const solution = resultResponse.data.solution;

        if (solution && solution.objects) {
          // Click on identified points
          for (const obj of solution.objects) {
            if (obj.x !== undefined && obj.y !== undefined) {
              await page.mouse.click(obj.x, obj.y);
              await page.waitForTimeout(300 + Math.random() * 500);
            }
          }
        }

        if (solution && solution.slideX !== undefined) {
          await solveSlide(page, solution.slideX);
        }

        await page.waitForTimeout(2000);

        const captchaGone = await page.evaluate(() => {
          return !document.querySelector('#captcha-verify-image, .captcha_verify_img--wrapper, [class*="captcha-verify"]');
        });

        if (captchaGone) {
          logger.info('CaptchaSolver', 'Capsolver solved successfully');
          return true;
        }

        logger.warn('CaptchaSolver', 'Capsolver solution did not resolve CAPTCHA');
        return false;
      }

      if (resultResponse.data && resultResponse.data.status === 'failed') {
        logger.warn('CaptchaSolver', 'Capsolver task failed');
        return false;
      }

      attempts++;
    }

    logger.warn('CaptchaSolver', 'Capsolver timed out');
    return false;
  } catch (error) {
    logger.error('CaptchaSolver', `Capsolver failed: ${error.message}`);
    return false;
  }
}

/**
 * Solve a slide CAPTCHA by dragging the slider
 * @param {object} page - Playwright page
 * @param {number} slideX - X distance to slide
 */
async function solveSlide(page, slideX) {
  const slider = await page.$('.secsdk-captcha-drag-icon, [class*="slider"], [class*="drag"]');
  if (!slider) {
    logger.warn('CaptchaSolver', 'Slider element not found');
    return;
  }

  const sliderBox = await slider.boundingBox();
  if (!sliderBox) return;

  const startX = sliderBox.x + sliderBox.width / 2;
  const startY = sliderBox.y + sliderBox.height / 2;

  // Human-like drag with slight vertical movement
  await page.mouse.move(startX, startY);
  await page.mouse.down();

  const steps = 20 + Math.floor(Math.random() * 15);
  for (let i = 0; i <= steps; i++) {
    const progress = i / steps;
    // Ease-in-out curve
    const eased = progress < 0.5
      ? 2 * progress * progress
      : 1 - Math.pow(-2 * progress + 2, 2) / 2;

    const currentX = startX + slideX * eased;
    const currentY = startY + (Math.random() * 4 - 2);
    await page.mouse.move(currentX, currentY);
    await page.waitForTimeout(10 + Math.random() * 30);
  }

  await page.waitForTimeout(100 + Math.random() * 200);
  await page.mouse.up();
}

/**
 * Solve a rotate CAPTCHA
 * @param {object} page - Playwright page
 * @param {number} angle - Rotation angle
 */
async function solveRotate(page, angle) {
  const rotateHandle = await page.$('[class*="rotate-handle"], [class*="slider"]');
  if (!rotateHandle) return;

  const handleBox = await rotateHandle.boundingBox();
  if (!handleBox) return;

  const centerX = handleBox.x + handleBox.width / 2;
  const centerY = handleBox.y + handleBox.height / 2;

  // Calculate drag distance based on angle
  const dragDistance = (angle / 360) * 280;
  await solveSlide(page, dragDistance);
}

/**
 * Main CAPTCHA handling function - tries SadCaptcha then Capsolver
 * @param {object} page - Playwright page
 * @param {string} accountId - Account ID (for status updates)
 * @returns {boolean} Whether CAPTCHA was solved
 */
async function handleCaptcha(page, accountId) {
  // First check if there's actually a CAPTCHA present
  const hasCaptcha = await page.evaluate(() => {
    return !!document.querySelector(
      '#captcha-verify-image, .captcha_verify_img--wrapper, [class*="captcha-verify"], [class*="secsdk-captcha"]'
    );
  });

  if (!hasCaptcha) {
    return true; // No CAPTCHA present
  }

  logger.info('CaptchaSolver', `CAPTCHA detected for account ${accountId}`);

  // Try SadCaptcha first
  if (config.captcha.sadcaptchaApiKey) {
    const sadResult = await solveCaptchaWithSadCaptcha(page, config.captcha.sadcaptchaApiKey);
    if (sadResult) return true;
  }

  // Fallback to Capsolver
  if (config.captcha.capsolverApiKey) {
    const capResult = await solveCaptchaWithCapsolver(page, config.captcha.capsolverApiKey);
    if (capResult) return true;
  }

  // Both failed - mark account and notify
  logger.error('CaptchaSolver', `All CAPTCHA solvers failed for account ${accountId}`);

  if (accountId) {
    updateAccount(accountId, { status: 'needs_attention' });
  }

  // Send desktop notification
  notifier.notify({
    title: 'TikTok Auto Commenter',
    message: `CAPTCHA solving failed for account. Manual intervention needed.`,
    icon: undefined,
    sound: true,
    wait: true
  });

  return false;
}

/**
 * Check if a CAPTCHA appeared after an action
 * @param {object} page - Playwright page
 * @returns {boolean} Whether a CAPTCHA is present
 */
async function detectCaptcha(page) {
  return await page.evaluate(() => {
    return !!document.querySelector(
      '#captcha-verify-image, .captcha_verify_img--wrapper, [class*="captcha-verify"], [class*="secsdk-captcha"], .verify-wrap'
    );
  });
}

export {
  handleCaptcha,
  detectCaptcha,
  solveCaptchaWithSadCaptcha,
  solveCaptchaWithCapsolver
};
