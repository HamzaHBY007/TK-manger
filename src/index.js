import dotenv from 'dotenv';
dotenv.config();

import { initializeDataFiles } from './utils/encryption.js';
import { startServer } from './server.js';
import { startScheduler } from './modules/scheduler.js';
import logger from './utils/logger.js';

/**
 * Main application entry point
 */
async function main() {
  console.log(`
  ╔══════════════════════════════════════════╗
  ║     TikTok Auto Commenter v1.0          ║
  ║     Multi-Account Comment Automation    ║
  ╚══════════════════════════════════════════╝
  `);

  // Initialize encrypted data files
  logger.info('Main', 'Initializing data storage...');
  initializeDataFiles();

  // Start the job scheduler
  logger.info('Main', 'Starting job scheduler...');
  startScheduler();

  // Start the web server / dashboard
  logger.info('Main', 'Starting dashboard server...');
  startServer();

  logger.info('Main', 'Application started successfully');
}

main().catch(error => {
  logger.error('Main', `Fatal error: ${error.message}`);
  console.error(error);
  process.exit(1);
});
