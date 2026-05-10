import PQueue from 'p-queue';
import { v4 as uuidv4 } from 'uuid';
import { saveEncrypted, loadEncrypted } from '../utils/encryption.js';
import { postComment, postBatchComments } from './commentEngine.js';
import logger from '../utils/logger.js';
import config from '../config.js';

const JOBS_PATH = config.paths.jobs;

// Single concurrency queue - process one job at a time
const queue = new PQueue({ concurrency: 1 });

/**
 * Job statuses
 */
const JOB_STATUS = {
  PENDING: 'pending',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  PAUSED: 'paused',
  SCHEDULED: 'scheduled',
  RETRYING: 'retrying',
  CANCELLED: 'cancelled'
};

/**
 * Load all jobs from storage
 * @returns {Array} Array of job objects
 */
function loadJobs() {
  return loadEncrypted(JOBS_PATH) || [];
}

/**
 * Save all jobs to storage
 * @param {Array} jobs - Array of job objects
 */
function saveJobs(jobs) {
  saveEncrypted(JOBS_PATH, jobs);
}

/**
 * Create a new job
 * @param {object} jobData - Job configuration
 * @returns {object} Created job
 */
function createJob(jobData) {
  const job = {
    id: uuidv4(),
    videoUrl: jobData.videoUrl,
    comments: jobData.comments,
    accountIds: jobData.accountIds,
    minDelay: jobData.minDelay || config.delays.minCommentDelay,
    maxDelay: jobData.maxDelay || config.delays.maxCommentDelay,
    status: jobData.scheduledAt ? JOB_STATUS.SCHEDULED : JOB_STATUS.PENDING,
    scheduledAt: jobData.scheduledAt || null,
    results: [],
    currentIndex: 0,
    totalComments: jobData.comments.length,
    retryCount: 0,
    maxRetries: config.retries.maxRetries,
    createdAt: new Date().toISOString(),
    startedAt: null,
    completedAt: null,
    error: null
  };

  const jobs = loadJobs();
  jobs.push(job);
  saveJobs(jobs);

  logger.info('JobQueue', `Job created: ${job.id} (${job.totalComments} comments)`);
  return job;
}

/**
 * Update a job's status and data
 * @param {string} jobId - Job ID
 * @param {object} updates - Fields to update
 */
function updateJob(jobId, updates) {
  const jobs = loadJobs();
  const index = jobs.findIndex(j => j.id === jobId);
  if (index === -1) return null;

  jobs[index] = { ...jobs[index], ...updates };
  saveJobs(jobs);
  return jobs[index];
}

/**
 * Get a job by ID
 * @param {string} jobId - Job ID
 * @returns {object|null} Job or null
 */
function getJob(jobId) {
  const jobs = loadJobs();
  return jobs.find(j => j.id === jobId) || null;
}

/**
 * Get all jobs with optional status filter
 * @param {string} statusFilter - Optional status filter
 * @returns {Array} Filtered jobs
 */
function getAllJobs(statusFilter) {
  const jobs = loadJobs();
  if (statusFilter) {
    return jobs.filter(j => j.status === statusFilter);
  }
  return jobs;
}

/**
 * Execute a single job
 * @param {string} jobId - Job ID to execute
 */
async function executeJob(jobId) {
  const job = getJob(jobId);
  if (!job) {
    logger.error('JobQueue', `Job not found: ${jobId}`);
    return;
  }

  if (job.status === JOB_STATUS.CANCELLED) {
    logger.info('JobQueue', `Job ${jobId} was cancelled, skipping`);
    return;
  }

  updateJob(jobId, { status: JOB_STATUS.RUNNING, startedAt: new Date().toISOString() });
  logger.info('JobQueue', `Executing job: ${jobId}`);

  const results = [];
  let failCount = 0;

  for (let i = job.currentIndex; i < job.comments.length; i++) {
    // Check if job was cancelled during execution
    const currentJob = getJob(jobId);
    if (currentJob.status === JOB_STATUS.CANCELLED) {
      logger.info('JobQueue', `Job ${jobId} cancelled during execution`);
      return;
    }

    const accountId = job.accountIds[i % job.accountIds.length];
    const comment = job.comments[i];

    logger.info('JobQueue', `Job ${jobId}: Comment ${i + 1}/${job.totalComments}`);

    const result = await postComment({
      accountId,
      videoUrl: job.videoUrl,
      comment,
      minDelay: job.minDelay,
      maxDelay: job.maxDelay
    });

    results.push({
      index: i,
      accountId,
      comment: comment.substring(0, 50),
      timestamp: new Date().toISOString(),
      ...result
    });

    // Update progress
    updateJob(jobId, { currentIndex: i + 1, results });

    if (!result.success) {
      failCount++;

      // If too many failures, pause or retry
      if (failCount >= 3) {
        if (job.retryCount < job.maxRetries) {
          updateJob(jobId, {
            status: JOB_STATUS.RETRYING,
            retryCount: job.retryCount + 1,
            error: `Multiple failures, retry ${job.retryCount + 1}/${job.maxRetries}`
          });
          logger.warn('JobQueue', `Job ${jobId} retrying (${job.retryCount + 1}/${job.maxRetries})`);
          // Wait before retry
          await new Promise(resolve => setTimeout(resolve, config.retries.retryDelayMs));
          failCount = 0;
        } else {
          updateJob(jobId, {
            status: JOB_STATUS.FAILED,
            completedAt: new Date().toISOString(),
            error: 'Max retries exceeded'
          });
          logger.error('JobQueue', `Job ${jobId} failed after max retries`);
          return;
        }
      }
    } else {
      failCount = 0;
    }
  }

  // Job completed
  updateJob(jobId, {
    status: JOB_STATUS.COMPLETED,
    completedAt: new Date().toISOString(),
    results
  });

  logger.info('JobQueue', `Job ${jobId} completed. ${results.filter(r => r.success).length}/${results.length} successful`);
}

/**
 * Add a job to the processing queue
 * @param {string} jobId - Job ID to queue
 */
function enqueueJob(jobId) {
  queue.add(async () => {
    await executeJob(jobId);
  });
  logger.info('JobQueue', `Job ${jobId} enqueued. Queue size: ${queue.size + queue.pending}`);
}

/**
 * Cancel a job
 * @param {string} jobId - Job ID to cancel
 */
function cancelJob(jobId) {
  updateJob(jobId, { status: JOB_STATUS.CANCELLED });
  logger.info('JobQueue', `Job ${jobId} cancelled`);
}

/**
 * Retry a failed job
 * @param {string} jobId - Job ID to retry
 */
function retryJob(jobId) {
  const job = getJob(jobId);
  if (!job) return;

  updateJob(jobId, {
    status: JOB_STATUS.PENDING,
    retryCount: 0,
    error: null
  });

  enqueueJob(jobId);
  logger.info('JobQueue', `Job ${jobId} queued for retry`);
}

/**
 * Get queue statistics
 * @returns {object} Queue stats
 */
function getQueueStats() {
  const jobs = loadJobs();
  return {
    queueSize: queue.size,
    pending: queue.pending,
    totalJobs: jobs.length,
    running: jobs.filter(j => j.status === JOB_STATUS.RUNNING).length,
    completed: jobs.filter(j => j.status === JOB_STATUS.COMPLETED).length,
    failed: jobs.filter(j => j.status === JOB_STATUS.FAILED).length,
    scheduled: jobs.filter(j => j.status === JOB_STATUS.SCHEDULED).length,
    paused: jobs.filter(j => j.status === JOB_STATUS.PAUSED).length
  };
}

/**
 * Delete a job from storage
 * @param {string} jobId - Job ID to delete
 */
function deleteJob(jobId) {
  const jobs = loadJobs();
  const filtered = jobs.filter(j => j.id !== jobId);
  saveJobs(filtered);
  logger.info('JobQueue', `Job ${jobId} deleted`);
}

export {
  createJob,
  updateJob,
  getJob,
  getAllJobs,
  executeJob,
  enqueueJob,
  cancelJob,
  retryJob,
  getQueueStats,
  deleteJob,
  JOB_STATUS
};
