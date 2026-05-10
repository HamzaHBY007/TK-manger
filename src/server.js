import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  addAccount,
  removeAccount,
  getAccount,
  getAllAccounts,
  updateAccount,
  testAccountConnection,
  reloginWithCredentials
} from './modules/accountManager.js';
import {
  createJob,
  getJob,
  getAllJobs,
  enqueueJob,
  cancelJob,
  retryJob,
  deleteJob,
  getQueueStats
} from './modules/jobQueue.js';
import {
  checkCooldown,
  getAllCooldownStatus,
  pauseAccount,
  unpauseAccount
} from './modules/cooldown.js';
import { testProxy, validateProxyFormat } from './modules/proxyManager.js';
import { getScheduledJobs } from './modules/scheduler.js';
import { loadEncrypted, saveEncrypted } from './utils/encryption.js';
import config from './config.js';
import logger from './utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Middleware
app.use(cors());
app.use(bodyParser.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// ============ ACCOUNT ROUTES ============

// Get all accounts
app.get('/api/accounts', (req, res) => {
  try {
    const accounts = getAllAccounts();
    // Don't send sensitive data to frontend
    const sanitized = accounts.map(a => ({
      id: a.id,
      username: a.username,
      loginMethod: a.loginMethod,
      geoCode: a.geoCode,
      status: a.status,
      lastLogin: a.lastLogin,
      commentCount: a.commentCount,
      pausedUntil: a.pausedUntil,
      proxy: a.proxyDecrypted ? maskProxy(a.proxyDecrypted) : '***',
      createdAt: a.createdAt
    }));
    res.json({ success: true, accounts: sanitized });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Add account
app.post('/api/accounts', (req, res) => {
  try {
    const { username, loginMethod, credentials, proxy, geoCode } = req.body;

    // Validate required fields
    if (!username || !loginMethod || !credentials || !proxy) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    // Validate proxy format
    const proxyValidation = validateProxyFormat(proxy);
    if (!proxyValidation.valid) {
      return res.status(400).json({ success: false, error: proxyValidation.message });
    }

    // Validate login method and credentials
    switch (loginMethod) {
      case 'cookie':
        if (!credentials.cookies || !Array.isArray(credentials.cookies)) {
          return res.status(400).json({ success: false, error: 'Cookie login requires a cookies array' });
        }
        break;
      case 'credential':
        if (!credentials.username || !credentials.password) {
          return res.status(400).json({ success: false, error: 'Credential login requires username and password' });
        }
        break;
      case 'session_token':
        if (!credentials.sessionId) {
          return res.status(400).json({ success: false, error: 'Session token login requires sessionId' });
        }
        break;
      default:
        return res.status(400).json({ success: false, error: 'Invalid login method' });
    }

    const account = addAccount({ username, loginMethod, credentials, proxy, geoCode });
    res.json({ success: true, account: { id: account.id, username: account.username } });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Delete account
app.delete('/api/accounts/:id', (req, res) => {
  try {
    const success = removeAccount(req.params.id);
    if (!success) {
      return res.status(404).json({ success: false, error: 'Account not found' });
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Test account connection
app.post('/api/accounts/:id/test', async (req, res) => {
  try {
    const result = await testAccountConnection(req.params.id);
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Pause account
app.post('/api/accounts/:id/pause', (req, res) => {
  try {
    const { minutes } = req.body;
    pauseAccount(req.params.id, minutes || 30);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Unpause account
app.post('/api/accounts/:id/unpause', (req, res) => {
  try {
    unpauseAccount(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Re-login with credentials (clears saved cookies and runs fresh credential login)
app.post('/api/accounts/:id/relogin', async (req, res) => {
  try {
    const result = await reloginWithCredentials(req.params.id);
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Test proxy
app.post('/api/accounts/test-proxy', async (req, res) => {
  try {
    const { proxy } = req.body;
    if (!proxy) {
      return res.status(400).json({ success: false, error: 'Proxy string required' });
    }
    const result = await testProxy(proxy);
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get cooldown status for all accounts
app.get('/api/accounts/cooldown', (req, res) => {
  try {
    const status = getAllCooldownStatus();
    res.json({ success: true, cooldowns: status });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============ JOB ROUTES ============

// Get all jobs
app.get('/api/jobs', (req, res) => {
  try {
    const { status } = req.query;
    const jobs = getAllJobs(status || undefined);
    res.json({ success: true, jobs });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get single job
app.get('/api/jobs/:id', (req, res) => {
  try {
    const job = getJob(req.params.id);
    if (!job) {
      return res.status(404).json({ success: false, error: 'Job not found' });
    }
    res.json({ success: true, job });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Create and queue a new job
app.post('/api/jobs', (req, res) => {
  try {
    const { videoUrl, comments, accountIds, minDelay, maxDelay, scheduledAt } = req.body;

    if (!videoUrl || !comments || !accountIds) {
      return res.status(400).json({ success: false, error: 'Missing required fields (videoUrl, comments, accountIds)' });
    }

    if (!Array.isArray(comments) || comments.length === 0) {
      return res.status(400).json({ success: false, error: 'Comments must be a non-empty array' });
    }

    if (!Array.isArray(accountIds) || accountIds.length === 0) {
      return res.status(400).json({ success: false, error: 'AccountIds must be a non-empty array' });
    }

    const job = createJob({ videoUrl, comments, accountIds, minDelay, maxDelay, scheduledAt });

    // Only enqueue immediately if not scheduled
    if (!scheduledAt) {
      enqueueJob(job.id);
    }

    res.json({ success: true, job });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Cancel a job
app.post('/api/jobs/:id/cancel', (req, res) => {
  try {
    cancelJob(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Retry a job
app.post('/api/jobs/:id/retry', (req, res) => {
  try {
    retryJob(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Delete a job
app.delete('/api/jobs/:id', (req, res) => {
  try {
    deleteJob(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get queue stats
app.get('/api/jobs/stats/overview', (req, res) => {
  try {
    const stats = getQueueStats();
    res.json({ success: true, stats });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============ SCHEDULER ROUTES ============

// Get scheduled jobs
app.get('/api/scheduler', (req, res) => {
  try {
    const scheduled = getScheduledJobs();
    res.json({ success: true, scheduled });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Schedule a job for a specific date/time
app.post('/api/scheduler', (req, res) => {
  try {
    const { videoUrl, comments, accountIds, minDelay, maxDelay, scheduledAt } = req.body;

    if (!scheduledAt) {
      return res.status(400).json({ success: false, error: 'scheduledAt is required' });
    }

    if (!videoUrl || !comments || !accountIds) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const scheduledDate = new Date(scheduledAt);
    if (scheduledDate <= new Date()) {
      return res.status(400).json({ success: false, error: 'Scheduled time must be in the future' });
    }

    const job = createJob({ videoUrl, comments, accountIds, minDelay, maxDelay, scheduledAt });
    res.json({ success: true, job });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============ SETTINGS ROUTES ============

// Get settings
app.get('/api/settings', (req, res) => {
  try {
    const settings = loadEncrypted(config.paths.settings);
    res.json({ success: true, settings: settings || {} });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Update settings
app.put('/api/settings', (req, res) => {
  try {
    const settings = req.body;
    saveEncrypted(config.paths.settings, settings);
    res.json({ success: true, settings });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============ UTILITY ============

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Mask proxy for display (show host:port but hide credentials)
function maskProxy(proxyString) {
  const parts = proxyString.split(':');
  if (parts.length >= 4) {
    return `${parts[0]}:${parts[1]}:***:***`;
  }
  return '***';
}

/**
 * Start the Express server
 */
function startServer() {
  const port = config.server.port;
  const host = config.server.host;

  app.listen(port, host, () => {
    logger.info('Server', `Dashboard running at http://${host}:${port}`);
    logger.info('Server', `API available at http://${host}:${port}/api`);
  });
}

export { app, startServer };
