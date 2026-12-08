import 'dotenv/config';

function envNumber(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${name} must be a valid non-negative number.`);
  }
  return parsed;
}

const rawToken = (process.env.API_TOKEN || '').trim();
const authScheme = (process.env.AUTH_SCHEME || 'Token').trim();
if (!['Token', 'Bearer'].includes(authScheme)) {
  throw new Error('AUTH_SCHEME must be either Token or Bearer.');
}
const token = rawToken.replace(/^(Token|Bearer)\s+/i, '').trim();

export const cfg = {
  baseURL: (process.env.BASE_URL || 'https://192.168.1.125:8000').replace(/\/$/, ''),
  token,
  authScheme,
  userId: process.env.USER_ID || '271',
  formCreatePath: process.env.FORM_CREATE_PATH || '/form-data/create/',
  formUploadPath: process.env.FORM_UPLOAD_PATH || '/fatupload/upload/form/',
  sftpStatusPath: process.env.SFTP_STATUS_PATH || '/fatupload/sftp-file-upload-status/',
  formFileUpdatePath: process.env.FORM_FILE_UPDATE_PATH || '/fatupload/formfile-update/',
  fileNameListPath: process.env.FILE_NAME_LIST_PATH || '/activities/file-name-list/',
  fileDeletePath: process.env.FILE_DELETE_PATH || '/fatupload/file/delete/',
  formFileListPath: process.env.FORM_FILE_LIST_PATH || '/fatupload/form-file-list/?page=1&page_size=10&type=self&verify=0&form_upload_type=Bulk_Upload&not_hr=True',
  paraListPath: process.env.PARA_LIST_PATH || '/fatupload/para-list/',
  activityListPath: process.env.ACTIVITY_LIST_PATH || '/fatupload/activity-list/',
  activityRetrievePath: process.env.ACTIVITY_RETRIEVE_PATH || '/form-data/retrive/',
  processingTimeoutMs: envNumber('PROCESSING_TIMEOUT_MS', 300000),
  pollIntervalMs: envNumber('POLL_INTERVAL_MS', 5000),
  paragraphPollIntervalMs: envNumber('PARAGRAPH_POLL_INTERVAL_MS', 5000),
  paragraphInactivityTimeoutMs: envNumber('PARAGRAPH_INACTIVITY_TIMEOUT_MS', 180000),
  paragraphMaxTotalTimeMs: envNumber('PARAGRAPH_MAX_TOTAL_TIME_MS', 900000),
  wisTestTimeoutMs: envNumber('WIS_TEST_TIMEOUT_MS', 1200000),
  ignoreHttpsErrors: (process.env.IGNORE_HTTPS_ERRORS || 'true').toLowerCase() === 'true',
  minimumMatchesPerActivity: envNumber('MIN_MATCHED_VALUES_PER_ACTIVITY', 4),
  coordinateTolerance: envNumber('COORDINATE_TOLERANCE', 0.05)
};

export function assertLiveApiConfiguration(): void {
  if (!cfg.token) {
    throw new Error('API_TOKEN is required for IFS integration tests. Copy .env.example to .env and configure a valid, unexpired token.');
  }
  if (!/^https?:\/\//i.test(cfg.baseURL)) {
    throw new Error('BASE_URL must be an absolute HTTP(S) URL.');
  }
}

export const authHeaders = {
  ...(token ? { Authorization: `${authScheme} ${token}` } : {}),
  Accept: 'application/json'
};
