import cron from 'node-cron';
import { getAllJobs, enqueueJob, updateJob, JOB_STATUS } from './jobQueue.js';
import logger from '../utils/logger.js';

// Store active cron jobs
const scheduledTasks = new Map();

/**
 * Check for scheduled jobs that are ready to execute
 */
function checkScheduledJobs() {
  const jobs = getAllJobs(JOB_STATUS.SCHEDULED);
  const now = new Date();

  for (const job of jobs) {
    if (!job.scheduledAt) continue;

    const scheduledTime = new Date(job.scheduledAt);
    if (scheduledTime <= now) {
      logger.info('Scheduler', `Scheduled job ${job.id} is ready, enqueueing...`);
      updateJob(job.id, { status: JOB_STATUS.PENDING });
      enqueueJob(job.id);
    }
  }
}

/**
 * Start the scheduler - checks every minute for due jobs
 */
function startScheduler() {
  // Check every minute for scheduled jobs
  const task = cron.schedule('* * * * *', () => {
    checkScheduledJobs();
  });

  scheduledTasks.set('main-scheduler', task);
  logger.info('Scheduler', 'Job scheduler started (checking every minute)');

  // Also check immediately on start
  checkScheduledJobs();
}

/**
 * Stop the scheduler
 */
function stopScheduler() {
  for (const [name, task] of scheduledTasks) {
    task.stop();
    logger.info('Scheduler', `Stopped scheduled task: ${name}`);
  }
  scheduledTasks.clear();
}

/**
 * Schedule a recurring job with a cron expression
 * @param {string} cronExpression - Cron expression (e.g., '0 9 * * *' for daily at 9 AM)
 * @param {object} jobConfig - Job configuration to create
 * @param {string} name - Identifier for this recurring schedule
 */
function scheduleRecurring(cronExpression, jobConfig, name) {
  if (!cron.validate(cronExpression)) {
    throw new Error(`Invalid cron expression: ${cronExpression}`);
  }

  const task = cron.schedule(cronExpression, () => {
    logger.info('Scheduler', `Recurring job "${name}" triggered`);
    const { createJob, enqueueJob: enq } = require('./jobQueue.js');
    const job = createJob(jobConfig);
    enq(job.id);
  });

  scheduledTasks.set(name, task);
  logger.info('Scheduler', `Recurring job "${name}" scheduled: ${cronExpression}`);
}

/**
 * Remove a recurring schedule
 * @param {string} name - Schedule name
 */
function removeSchedule(name) {
  const task = scheduledTasks.get(name);
  if (task) {
    task.stop();
    scheduledTasks.delete(name);
    logger.info('Scheduler', `Removed recurring schedule: ${name}`);
    return true;
  }
  return false;
}

/**
 * Get all active schedules
 * @returns {Array} Active schedule names
 */
function getActiveSchedules() {
  return Array.from(scheduledTasks.keys());
}

/**
 * Get scheduled jobs from storage
 * @returns {Array} Scheduled jobs with their times
 */
function getScheduledJobs() {
  const jobs = getAllJobs(JOB_STATUS.SCHEDULED);
  return jobs.map(job => ({
    id: job.id,
    videoUrl: job.videoUrl,
    commentCount: job.totalComments,
    scheduledAt: job.scheduledAt,
    accountIds: job.accountIds,
    createdAt: job.createdAt
  }));
}

export {
  startScheduler,
  stopScheduler,
  scheduleRecurring,
  removeSchedule,
  getActiveSchedules,
  getScheduledJobs,
  checkScheduledJobs
};
