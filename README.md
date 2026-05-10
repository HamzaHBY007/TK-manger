# TikTok Auto Commenter

A fully automated TikTok comment posting tool with multi-account management, anti-detection browser stealth, CAPTCHA solving, proxy isolation, cooldown system, job queue, scheduler, and a web dashboard.

## Features

- **Multi-Account Management** — Support for unlimited TikTok accounts with three login methods
- **Browser Stealth** — Playwright-extra with stealth plugin + custom fingerprint patches (WebGL, Canvas, AudioContext, screen spoofing)
- **Anti-Detection** — Removes webdriver property via CDP, spoofs plugins/languages/platform, applies per-session fingerprint noise
- **CAPTCHA Handling** — Primary: SadCaptcha API; Fallback: Capsolver; Desktop notification on failure
- **Proxy Isolation** — Each account routes through its own dedicated proxy (never shared)
- **Cooldown System** — Configurable random delays (5–60s), auto-pause at 10 comments/hour for 30 minutes
- **Job Queue** — Sequential processing via p-queue (one job at a time)
- **Scheduler** — Schedule jobs for future execution with node-cron
- **Encrypted Storage** — All data (accounts, jobs, settings) encrypted with AES-256 in JSON files
- **Web Dashboard** — Dark-themed single-page app with tabs for Accounts, Comments, Jobs, Scheduler, Settings

## Prerequisites

- Node.js 18+ 
- Residential or mobile proxies (one per account)
- SadCaptcha API key and/or Capsolver API key
- TikTok accounts with valid sessions

## Proxy Requirements

**Residential or Mobile proxies are required.** Datacenter proxies will be detected and blocked by TikTok.

Recommended providers:
- Bright Data (Residential)
- Oxylabs (Residential)
- Smartproxy (Residential)
- IPRoyal (Residential/Mobile)

Each account MUST have its own dedicated proxy. Never share proxies between accounts.

Proxy format: `host:port:username:password`

## Installation

```bash
# Clone the repository
git clone https://github.com/HamzaHBY007/tiktok-auto-commenter.git
cd tiktok-auto-commenter

# Install dependencies
npm install

# Install Playwright Chromium browser
npx playwright install chromium

# Copy environment file and configure
cp .env.example .env
# Edit .env with your API keys and settings

# Start the application
npm start
```

## Configuration (.env)

```env
# Server
PORT=3000
HOST=localhost

# Encryption key (CHANGE THIS - use a random 32+ char string)
ENCRYPTION_KEY=your-32-character-encryption-key-here

# CAPTCHA Solver API Keys
SADCAPTCHA_API_KEY=your-sadcaptcha-api-key
CAPSOLVER_API_KEY=your-capsolver-api-key

# Delays (seconds)
MIN_COMMENT_DELAY=5
MAX_COMMENT_DELAY=60

# Rate Limiting
MAX_COMMENTS_PER_HOUR=10
PAUSE_DURATION_MINUTES=30

# Retries
MAX_RETRIES=3
RETRY_DELAY_MS=5000
```

## Usage

### Dashboard

After starting the application, open your browser to `http://localhost:3000`.

### Adding Accounts

Three login methods are supported:

#### 1. Cookie Login
Export cookies from TikTok using the "EditThisCookie" browser extension (export as JSON), then paste in the dashboard.

#### 2. Credential Login
Enter email/phone and password. The system types with human-like delays (50-150ms per keystroke) and saves session cookies for reuse.

#### 3. Session Token Login
Paste the raw `sessionid` cookie value from your browser's developer tools.

### Posting Comments

1. Go to the "Post Comments" tab
2. Enter the TikTok video URL
3. Enter comments (one per line)
4. Select which accounts to use
5. Configure delays
6. Click "Start Posting"

### Scheduling

1. Go to the "Scheduler" tab
2. Fill in video URL, comments, and accounts
3. Pick a future date/time
4. Click "Schedule Job"

The scheduler checks every minute for due jobs and automatically enqueues them.

## Architecture

```
tiktok-auto-commenter/
├── public/
│   └── index.html          # Dashboard (single-page dark theme)
├── src/
│   ├── index.js            # Main entry point
│   ├── config.js           # Configuration from .env
│   ├── server.js           # Express API server
│   ├── modules/
│   │   ├── stealth.js      # Browser stealth & fingerprint patches
│   │   ├── accountManager.js   # Account CRUD & login methods
│   │   ├── captchaSolver.js    # SadCaptcha + Capsolver integration
│   │   ├── proxyManager.js     # Proxy parsing, testing, geo detection
│   │   ├── cooldown.js         # Rate limiting & cooldown system
│   │   ├── commentEngine.js    # Comment posting logic
│   │   ├── jobQueue.js         # p-queue job processing
│   │   └── scheduler.js        # node-cron job scheduling
│   └── utils/
│       ├── encryption.js   # AES-256 encrypt/decrypt utilities
│       └── logger.js       # File & console logging
├── data/                   # Encrypted data storage (auto-created)
├── .env.example            # Environment template
├── .gitignore
├── package.json
└── README.md
```

## Anti-Detection Details

The stealth system applies these fingerprint patches per session:

1. **Webdriver Removal** — `navigator.webdriver` deleted via CDP `Page.addScriptToEvaluateOnNewDocument`
2. **Plugin Spoofing** — Realistic `navigator.plugins` array injected
3. **Language Spoofing** — `navigator.languages` matches proxy geo
4. **WebGL Noise** — Renderer/vendor strings spoofed with per-session seed
5. **Canvas Noise** — Pixel-level noise added to `toDataURL()` output
6. **AudioContext Noise** — Frequency data offset per session
7. **Screen Spoofing** — `screen.width`, `screen.height`, `devicePixelRatio` match device profile
8. **Timezone + Accept-Language** — Matches proxy geolocation
9. **Chrome Runtime** — `window.chrome` object spoofed
10. **Hardware Concurrency** — Randomized per session
11. **Device Memory** — Randomized per session

## Cooldown System

- After each comment: random delay between MIN and MAX (default 5–60 seconds)
- After 10 comments in one hour: account auto-pauses for 30 minutes
- All values configurable via dashboard Settings tab or .env

## CAPTCHA Flow

1. CAPTCHA detected → Try SadCaptcha API
2. SadCaptcha fails → Try Capsolver API
3. Both fail → Mark account as `needs_attention` → Send desktop notification via node-notifier
4. Job pauses for that account

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/accounts | List all accounts |
| POST | /api/accounts | Add new account |
| DELETE | /api/accounts/:id | Remove account |
| POST | /api/accounts/:id/test | Test account login |
| POST | /api/accounts/:id/pause | Pause account |
| POST | /api/accounts/:id/unpause | Unpause account |
| POST | /api/accounts/test-proxy | Test a proxy |
| GET | /api/accounts/cooldown | Get cooldown status |
| GET | /api/jobs | List all jobs |
| POST | /api/jobs | Create and queue job |
| POST | /api/jobs/:id/cancel | Cancel job |
| POST | /api/jobs/:id/retry | Retry failed job |
| DELETE | /api/jobs/:id | Delete job |
| GET | /api/scheduler | Get scheduled jobs |
| POST | /api/scheduler | Schedule a job |
| GET | /api/settings | Get settings |
| PUT | /api/settings | Update settings |

## License

MIT
