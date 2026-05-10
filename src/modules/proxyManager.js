import { encryptProxy, decryptProxy } from '../utils/encryption.js';
import logger from '../utils/logger.js';
import axios from 'axios';

/**
 * Parse a proxy string into components
 * @param {string} proxyString - Proxy in format host:port:user:pass
 * @returns {object} Parsed proxy object
 */
function parseProxy(proxyString) {
  const parts = proxyString.split(':');
  if (parts.length < 4) {
    throw new Error('Proxy must be in format host:port:user:pass');
  }

  return {
    host: parts[0],
    port: parseInt(parts[1], 10),
    username: parts[2],
    password: parts.slice(3).join(':') // Password might contain colons
  };
}

/**
 * Convert parsed proxy to Playwright proxy format
 * @param {string} proxyString - Proxy in format host:port:user:pass
 * @returns {object} Playwright-compatible proxy config
 */
function toPlaywrightProxy(proxyString) {
  const parsed = parseProxy(proxyString);
  return {
    server: `http://${parsed.host}:${parsed.port}`,
    username: parsed.username,
    password: parsed.password
  };
}

/**
 * Convert proxy string to URL format
 * @param {string} proxyString - Proxy in format host:port:user:pass
 * @returns {string} Proxy URL (http://user:pass@host:port)
 */
function toProxyUrl(proxyString) {
  const parsed = parseProxy(proxyString);
  return `http://${parsed.username}:${parsed.password}@${parsed.host}:${parsed.port}`;
}

/**
 * Test if a proxy is working
 * @param {string} proxyString - Proxy in format host:port:user:pass
 * @returns {object} { success, ip, country, latency }
 */
async function testProxy(proxyString) {
  const startTime = Date.now();

  try {
    const parsed = parseProxy(proxyString);
    const proxyUrl = `http://${parsed.username}:${parsed.password}@${parsed.host}:${parsed.port}`;

    const response = await axios.get('https://api.ipify.org?format=json', {
      proxy: {
        protocol: 'http',
        host: parsed.host,
        port: parsed.port,
        auth: {
          username: parsed.username,
          password: parsed.password
        }
      },
      timeout: 15000
    });

    const latency = Date.now() - startTime;
    const ip = response.data.ip;

    // Get geo information
    let country = 'Unknown';
    try {
      const geoResponse = await axios.get(`https://ipapi.co/${ip}/json/`, {
        timeout: 10000
      });
      country = geoResponse.data.country_name || 'Unknown';
    } catch {
      // Geo lookup failed, continue with Unknown
    }

    logger.info('ProxyManager', `Proxy test passed: ${ip} (${country}), latency: ${latency}ms`);
    return {
      success: true,
      ip,
      country,
      latency,
      message: `Connected via ${ip} (${country}) - ${latency}ms`
    };
  } catch (error) {
    const latency = Date.now() - startTime;
    logger.error('ProxyManager', `Proxy test failed: ${error.message}`);
    return {
      success: false,
      ip: null,
      country: null,
      latency,
      message: `Proxy failed: ${error.message}`
    };
  }
}

/**
 * Validate proxy format
 * @param {string} proxyString - Proxy string to validate
 * @returns {object} { valid, message }
 */
function validateProxyFormat(proxyString) {
  if (!proxyString || typeof proxyString !== 'string') {
    return { valid: false, message: 'Proxy string is required' };
  }

  const parts = proxyString.split(':');
  if (parts.length < 4) {
    return { valid: false, message: 'Proxy must be in format host:port:user:pass' };
  }

  const port = parseInt(parts[1], 10);
  if (isNaN(port) || port < 1 || port > 65535) {
    return { valid: false, message: 'Invalid port number (must be 1-65535)' };
  }

  if (!parts[0] || parts[0].length === 0) {
    return { valid: false, message: 'Host cannot be empty' };
  }

  if (!parts[2] || parts[2].length === 0) {
    return { valid: false, message: 'Username cannot be empty' };
  }

  if (!parts[3] || parts[3].length === 0) {
    return { valid: false, message: 'Password cannot be empty' };
  }

  return { valid: true, message: 'Valid proxy format' };
}

/**
 * Get the geo code based on proxy location
 * @param {string} proxyString - Proxy string
 * @returns {string} Geo code (e.g., 'US', 'UK')
 */
async function detectProxyGeo(proxyString) {
  try {
    const parsed = parseProxy(proxyString);

    const response = await axios.get('https://ipapi.co/json/', {
      proxy: {
        protocol: 'http',
        host: parsed.host,
        port: parsed.port,
        auth: {
          username: parsed.username,
          password: parsed.password
        }
      },
      timeout: 15000
    });

    const countryCode = response.data.country_code;

    // Map country codes to our geo profiles
    const geoMapping = {
      'US': 'US',
      'GB': 'UK',
      'DE': 'DE',
      'FR': 'FR',
      'JP': 'JP',
      'BR': 'BR',
      'IN': 'IN',
      'AU': 'AU',
      'CA': 'CA'
    };

    return geoMapping[countryCode] || 'US';
  } catch (error) {
    logger.warn('ProxyManager', `Geo detection failed: ${error.message}, defaulting to US`);
    return 'US';
  }
}

export {
  parseProxy,
  toPlaywrightProxy,
  toProxyUrl,
  testProxy,
  validateProxyFormat,
  detectProxyGeo
};
