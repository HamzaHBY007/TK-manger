import { chromium } from 'playwright-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import logger from '../utils/logger.js';

// Apply stealth plugin to playwright-extra
chromium.use(StealthPlugin());

/**
 * Device profiles for fingerprint spoofing
 */
const DEVICE_PROFILES = [
  {
    name: 'Windows Desktop 1080p',
    screenWidth: 1920,
    screenHeight: 1080,
    devicePixelRatio: 1,
    platform: 'Win32',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  },
  {
    name: 'Windows Desktop 1440p',
    screenWidth: 2560,
    screenHeight: 1440,
    devicePixelRatio: 1.5,
    platform: 'Win32',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36'
  },
  {
    name: 'MacBook Pro 13',
    screenWidth: 2560,
    screenHeight: 1600,
    devicePixelRatio: 2,
    platform: 'MacIntel',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  },
  {
    name: 'MacBook Air',
    screenWidth: 1440,
    screenHeight: 900,
    devicePixelRatio: 2,
    platform: 'MacIntel',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15'
  },
  {
    name: 'Windows Laptop 768p',
    screenWidth: 1366,
    screenHeight: 768,
    devicePixelRatio: 1,
    platform: 'Win32',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  },
  {
    name: 'iMac 5K',
    screenWidth: 5120,
    screenHeight: 2880,
    devicePixelRatio: 2,
    platform: 'MacIntel',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  }
];

/**
 * Timezone-language mapping for geo-consistent fingerprints
 */
const GEO_PROFILES = {
  'US': { timezone: 'America/New_York', languages: ['en-US', 'en'], acceptLanguage: 'en-US,en;q=0.9' },
  'US-West': { timezone: 'America/Los_Angeles', languages: ['en-US', 'en'], acceptLanguage: 'en-US,en;q=0.9' },
  'UK': { timezone: 'Europe/London', languages: ['en-GB', 'en'], acceptLanguage: 'en-GB,en;q=0.9' },
  'DE': { timezone: 'Europe/Berlin', languages: ['de-DE', 'de', 'en'], acceptLanguage: 'de-DE,de;q=0.9,en;q=0.8' },
  'FR': { timezone: 'Europe/Paris', languages: ['fr-FR', 'fr', 'en'], acceptLanguage: 'fr-FR,fr;q=0.9,en;q=0.8' },
  'JP': { timezone: 'Asia/Tokyo', languages: ['ja-JP', 'ja', 'en'], acceptLanguage: 'ja-JP,ja;q=0.9,en;q=0.8' },
  'BR': { timezone: 'America/Sao_Paulo', languages: ['pt-BR', 'pt', 'en'], acceptLanguage: 'pt-BR,pt;q=0.9,en;q=0.8' },
  'IN': { timezone: 'Asia/Kolkata', languages: ['hi-IN', 'hi', 'en'], acceptLanguage: 'hi-IN,hi;q=0.9,en-US;q=0.8,en;q=0.7' },
  'AU': { timezone: 'Australia/Sydney', languages: ['en-AU', 'en'], acceptLanguage: 'en-AU,en;q=0.9' },
  'CA': { timezone: 'America/Toronto', languages: ['en-CA', 'en'], acceptLanguage: 'en-CA,en;q=0.9' }
};

/**
 * Generate a session-specific random seed for consistent fingerprint noise
 */
function generateSessionSeed() {
  return Math.random() * 1000000;
}

/**
 * Get fingerprint injection scripts for anti-detection
 * @param {object} deviceProfile - Device profile to spoof
 * @param {object} geoProfile - Geo profile for timezone/language
 * @param {number} sessionSeed - Random seed for this session
 * @returns {string} JavaScript code to inject
 */
function getFingerprintScript(deviceProfile, geoProfile, sessionSeed) {
  return `
    // 1. Remove webdriver property
    Object.defineProperty(navigator, 'webdriver', {
      get: () => undefined
    });
    delete navigator.__proto__.webdriver;

    // 2. Spoof navigator.plugins
    Object.defineProperty(navigator, 'plugins', {
      get: () => {
        const plugins = [
          { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
          { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai', description: '' },
          { name: 'Native Client', filename: 'internal-nacl-plugin', description: '' }
        ];
        plugins.length = 3;
        return plugins;
      }
    });

    // 3. Spoof navigator.languages
    Object.defineProperty(navigator, 'languages', {
      get: () => ${JSON.stringify(geoProfile.languages)}
    });

    Object.defineProperty(navigator, 'language', {
      get: () => '${geoProfile.languages[0]}'
    });

    // 4. Spoof platform
    Object.defineProperty(navigator, 'platform', {
      get: () => '${deviceProfile.platform}'
    });

    // 5. WebGL fingerprint noise
    const originalGetParameter = WebGLRenderingContext.prototype.getParameter;
    WebGLRenderingContext.prototype.getParameter = function(parameter) {
      const seed = ${sessionSeed};
      if (parameter === 37445) {
        return 'Intel Inc.';
      }
      if (parameter === 37446) {
        return 'Intel Iris OpenGL Engine';
      }
      return originalGetParameter.call(this, parameter);
    };

    const originalGetParameter2 = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function(parameter) {
      const seed = ${sessionSeed};
      if (parameter === 37445) {
        return 'Intel Inc.';
      }
      if (parameter === 37446) {
        return 'Intel Iris OpenGL Engine';
      }
      return originalGetParameter2.call(this, parameter);
    };

    // 6. Canvas fingerprint noise
    const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function(type) {
      const context = this.getContext('2d');
      if (context) {
        const seed = ${sessionSeed};
        const imageData = context.getImageData(0, 0, this.width, this.height);
        for (let i = 0; i < imageData.data.length; i += 4) {
          const noise = ((seed * (i + 1)) % 3) - 1;
          imageData.data[i] = Math.max(0, Math.min(255, imageData.data[i] + noise));
        }
        context.putImageData(imageData, 0, 0);
      }
      return originalToDataURL.call(this, type);
    };

    // 7. AudioContext fingerprint noise
    const originalCreateOscillator = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function() {
      const oscillator = originalCreateOscillator.call(this);
      const seed = ${sessionSeed};
      const originalConnect = oscillator.connect;
      oscillator.connect = function(destination) {
        if (destination instanceof AnalyserNode) {
          const originalGetFloatFrequencyData = destination.getFloatFrequencyData;
          destination.getFloatFrequencyData = function(array) {
            originalGetFloatFrequencyData.call(this, array);
            for (let i = 0; i < array.length; i++) {
              array[i] += (seed % 0.001) * (i % 2 === 0 ? 1 : -1);
            }
          };
        }
        return originalConnect.call(this, destination);
      };
      return oscillator;
    };

    // 8. Screen dimensions spoofing
    Object.defineProperty(screen, 'width', { get: () => ${deviceProfile.screenWidth} });
    Object.defineProperty(screen, 'height', { get: () => ${deviceProfile.screenHeight} });
    Object.defineProperty(screen, 'availWidth', { get: () => ${deviceProfile.screenWidth} });
    Object.defineProperty(screen, 'availHeight', { get: () => ${deviceProfile.screenHeight - 40} });
    Object.defineProperty(window, 'devicePixelRatio', { get: () => ${deviceProfile.devicePixelRatio} });
    Object.defineProperty(window, 'innerWidth', { get: () => ${deviceProfile.screenWidth} });
    Object.defineProperty(window, 'innerHeight', { get: () => ${deviceProfile.screenHeight - 140} });
    Object.defineProperty(window, 'outerWidth', { get: () => ${deviceProfile.screenWidth} });
    Object.defineProperty(window, 'outerHeight', { get: () => ${deviceProfile.screenHeight} });

    // 9. Permissions API spoof
    const originalQuery = Permissions.prototype.query;
    Permissions.prototype.query = function(parameters) {
      if (parameters.name === 'notifications') {
        return Promise.resolve({ state: Notification.permission });
      }
      return originalQuery.call(this, parameters);
    };

    // 10. Chrome runtime spoof
    window.chrome = {
      runtime: {
        connect: function() {},
        sendMessage: function() {}
      }
    };

    // 11. Connection info spoof
    Object.defineProperty(navigator, 'connection', {
      get: () => ({
        effectiveType: '4g',
        rtt: 50,
        downlink: 10,
        saveData: false
      })
    });

    // 12. Hardware concurrency randomization
    Object.defineProperty(navigator, 'hardwareConcurrency', {
      get: () => ${[4, 8, 12, 16][Math.floor(sessionSeed % 4)]}
    });

    // 13. Device memory spoof
    Object.defineProperty(navigator, 'deviceMemory', {
      get: () => ${[4, 8, 16][Math.floor(sessionSeed % 3)]}
    });
  `;
}

/**
 * Create a stealth browser context with full anti-detection
 * @param {object} options - Configuration options
 * @param {string} options.proxyUrl - Proxy URL (http://user:pass@host:port)
 * @param {string} options.geoCode - Geo code for timezone/language (e.g., 'US', 'UK')
 * @param {number} options.deviceProfileIndex - Index of device profile to use
 * @param {object} options.cookies - Optional cookies to inject
 * @returns {object} { browser, context, page }
 */
async function createStealthBrowser(options = {}) {
  const {
    proxyUrl = null,
    geoCode = 'US',
    deviceProfileIndex = 0,
    cookies = null
  } = options;

  const deviceProfile = DEVICE_PROFILES[deviceProfileIndex % DEVICE_PROFILES.length];
  const geoProfile = GEO_PROFILES[geoCode] || GEO_PROFILES['US'];
  const sessionSeed = generateSessionSeed();

  logger.info('Stealth', `Launching browser with device: ${deviceProfile.name}, geo: ${geoCode}`);

  const launchOptions = {
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-features=IsolateOrigins,site-per-process',
      '--disable-infobars',
      '--window-size=' + deviceProfile.screenWidth + ',' + deviceProfile.screenHeight,
      '--disable-web-security',
      '--disable-features=CrossSiteDocumentBlockingIfIsolating',
      '--disable-features=CrossSiteDocumentBlockingAlways',
      '--disable-dev-shm-usage'
    ]
  };

  if (proxyUrl) {
    const proxyUrlObj = new URL(proxyUrl);
    launchOptions.proxy = {
      server: `${proxyUrlObj.protocol}//${proxyUrlObj.hostname}:${proxyUrlObj.port}`,
      username: proxyUrlObj.username,
      password: proxyUrlObj.password
    };
  }

  const browser = await chromium.launch(launchOptions);

  const contextOptions = {
    userAgent: deviceProfile.userAgent,
    viewport: {
      width: deviceProfile.screenWidth,
      height: deviceProfile.screenHeight - 140
    },
    screen: {
      width: deviceProfile.screenWidth,
      height: deviceProfile.screenHeight
    },
    deviceScaleFactor: deviceProfile.devicePixelRatio,
    locale: geoProfile.languages[0],
    timezoneId: geoProfile.timezone,
    extraHTTPHeaders: {
      'Accept-Language': geoProfile.acceptLanguage
    },
    permissions: ['geolocation'],
    geolocation: { longitude: 0, latitude: 0 },
    colorScheme: 'light',
    ignoreHTTPSErrors: true
  };

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();

  // Inject fingerprint scripts via CDP
  const cdpSession = await context.newCDPSession(page);
  await cdpSession.send('Page.addScriptToEvaluateOnNewDocument', {
    source: getFingerprintScript(deviceProfile, geoProfile, sessionSeed)
  });

  // Inject cookies if provided
  if (cookies && Array.isArray(cookies)) {
    const formattedCookies = cookies.map(cookie => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain || '.tiktok.com',
      path: cookie.path || '/',
      httpOnly: cookie.httpOnly || false,
      secure: cookie.secure || true,
      sameSite: cookie.sameSite || 'None'
    }));
    await context.addCookies(formattedCookies);
  }

  logger.info('Stealth', 'Browser launched with full anti-detection fingerprinting');

  return { browser, context, page, cdpSession };
}

/**
 * Get a random device profile index for an account
 * @param {string} accountId - Account ID for consistent assignment
 * @returns {number} Device profile index
 */
function getDeviceProfileForAccount(accountId) {
  let hash = 0;
  for (let i = 0; i < accountId.length; i++) {
    const char = accountId.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash) % DEVICE_PROFILES.length;
}

export {
  createStealthBrowser,
  getDeviceProfileForAccount,
  DEVICE_PROFILES,
  GEO_PROFILES
};
