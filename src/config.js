import dotenv from 'dotenv';
dotenv.config();

const config = {
  server: {
    port: parseInt(process.env.PORT || '3000', 10),
    host: process.env.HOST || 'localhost'
  },
  encryption: {
    key: process.env.ENCRYPTION_KEY || 'default-key-change-me-in-production'
  },
  captcha: {
    sadcaptchaApiKey: process.env.SADCAPTCHA_API_KEY || '',
    capsolverApiKey: process.env.CAPSOLVER_API_KEY || ''
  },
  delays: {
    minCommentDelay: parseInt(process.env.MIN_COMMENT_DELAY || '5', 10),
    maxCommentDelay: parseInt(process.env.MAX_COMMENT_DELAY || '60', 10)
  },
  rateLimiting: {
    maxCommentsPerHour: parseInt(process.env.MAX_COMMENTS_PER_HOUR || '10', 10),
    pauseDurationMinutes: parseInt(process.env.PAUSE_DURATION_MINUTES || '30', 10)
  },
  retries: {
    maxRetries: parseInt(process.env.MAX_RETRIES || '3', 10),
    retryDelayMs: parseInt(process.env.RETRY_DELAY_MS || '5000', 10)
  },
  paths: {
    data: './data',
    accounts: './data/accounts.enc.json',
    jobs: './data/jobs.enc.json',
    settings: './data/settings.enc.json'
  }
};

export default config;
