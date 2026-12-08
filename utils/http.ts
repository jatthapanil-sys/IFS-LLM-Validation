
import {
  APIRequestContext,
  expect,
  request
} from '@playwright/test';
import { authHeaders, cfg } from './config';
import fs from 'node:fs';


/**
 * Default API request timeout.
 */
const API_TIMEOUT_MS = 30000;

/**
 * Backend connectivity timeout.
 */
const CONNECTIVITY_TIMEOUT_MS = 10000;

/**
 * Parse API response safely.
 */
function parseBody(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

/**
 * Format network errors with actionable diagnostics.
 */
function formatNetworkError(
  error: unknown,
  url: string,
  operation: string
): Error {
  const message =
    error instanceof Error ? error.message : String(error);

  const isConnectionRefused =
    /ECONNREFUSED|connection refused/i.test(message);

  const isTimeout =
    /ETIMEDOUT|timeout|timed out/i.test(message);

  const isNetworkError =
    /ENETUNREACH|EHOSTUNREACH|ENOTFOUND|ECONNRESET/i.test(message);

  const reasons = [
    `API operation: ${operation}`,
    `URL: ${url}`,
    `Base URL: ${cfg.baseURL}`,
    `Original error: ${message}`,
    '',
    'Troubleshooting suggestions:'
  ];

  if (isConnectionRefused) {
    reasons.push(
      '1. Backend server may be stopped.',
      '2. Verify that the backend is listening on the configured port.',
      '3. Verify the configured IP address and port.',
      '4. Check firewall and network/VPN connectivity.',
      '5. If using a private IP, ensure the test machine is on the authorized network.'
    );
  } else if (isTimeout) {
    reasons.push(
      '1. Backend may be overloaded or responding slowly.',
      '2. Check network latency.',
      '3. Verify API server health.',
      '4. Review API timeout configuration.'
    );
  } else if (isNetworkError) {
    reasons.push(
      '1. Check network connectivity.',
      '2. Verify backend hostname and IP address.',
      '3. Check VPN, firewall and routing configuration.'
    );
  } else {
    reasons.push(
      '1. Check backend availability.',
      '2. Verify API URL and request configuration.',
      '3. Review the original error message.'
    );
  }

  return new Error(
    `IFS API Network Error\n${reasons.join('\n')}`
  );
}

/**
 * Validate API HTTP status.
 */
function assertApiStatus(
  status: number,
  url: string,
  bodyText: string,
  allowedStatuses: number[] = []
) {
  if (allowedStatuses.includes(status)) return;

  if (status === 401) {
    throw new Error(
      [
        'IFS Authentication Failed (401).',
        `Server: ${cfg.baseURL}`,
        `Authentication scheme: ${cfg.authScheme}`,
        `Token loaded: ${Boolean(cfg.token)}`,
        'Possible causes:',
        '1. Token is invalid, expired or revoked.',
        '2. Authentication scheme is incorrect.',
        '3. Token belongs to another IFS environment.',
        '4. Backend expects a different authentication mechanism.',
        `URL: ${url}`,
        `Response: ${bodyText}`
      ].join('\n')
    );
  }

  if (status === 403) {
    throw new Error(
      [
        'IFS Access Denied (403).',
        'Check API user permissions.',
        `URL: ${url}`,
        `Response: ${bodyText}`
      ].join('\n')
    );
  }

  expect(
    status,
    `${url} returned HTTP ${status}: ${bodyText}`
  ).toBeLessThan(400);
}

/**
 * Return authentication headers.
 */
function requestHeaders() {
  return { ...authHeaders };
}

export async function checkBackendConnectivity(): Promise<void> {
  console.log('\n========================================');
  console.log('IFS BACKEND CONNECTIVITY CHECK');
  console.log('========================================');
  console.log(`Backend URL: ${cfg.baseURL}`);

  let apiContext: APIRequestContext | undefined;

  try {
    apiContext = await request.newContext({
      ignoreHTTPSErrors: cfg.ignoreHttpsErrors,
      timeout: 10000
    });

    const response = await apiContext.get(cfg.baseURL);

    console.log(
      `[WIS] Backend connectivity: SUCCESS (HTTP ${response.status()})`
    );

  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error);

    console.error('[WIS] Backend connectivity: FAILED');
    console.error(`Reason: ${message}`);

    throw new Error(
      `IFS backend connectivity failed: ${cfg.baseURL}\n${message}`
    );

  } finally {
    await apiContext?.dispose();
  }
}/**
 * POST JSON request.
 */
export async function postJson(
  request: APIRequestContext,
  url: string,
  body: unknown,
  allowedStatuses: number[] = []
) {
  console.log(`[API POST] ${url}`);

  try {
    const response = await request.post(url, {
      headers: requestHeaders(),
      data: body,
      timeout: API_TIMEOUT_MS
    });

    const bodyText = await response.text();

    console.log(
      `[API POST] HTTP ${response.status()}`
    );

    assertApiStatus(
      response.status(),
      url,
      bodyText,
      allowedStatuses
    );

    return parseBody(bodyText);
  } catch (error) {
    if (
      error instanceof Error &&
      /IFS Authentication Failed|IFS Access Denied|returned HTTP/.test(
        error.message
      )
    ) {
      throw error;
    }

    throw formatNetworkError(error, url, 'POST JSON');
  }
}

/**
 * GET JSON request.
 */
export async function getJson(
  request: APIRequestContext,
  url: string
) {
  console.log(`[API GET] ${url}`);

  try {
    const response = await request.get(url, {
      headers: requestHeaders(),
      timeout: API_TIMEOUT_MS
    });

    const bodyText = await response.text();

    console.log(
      `[API GET] HTTP ${response.status()}`
    );

    assertApiStatus(
      response.status(),
      url,
      bodyText
    );

    return parseBody(bodyText);
  } catch (error) {
    if (
      error instanceof Error &&
      /IFS Authentication Failed|IFS Access Denied|returned HTTP/.test(
        error.message
      )
    ) {
      throw error;
    }

    throw formatNetworkError(error, url, 'GET JSON');
  }
}

/**
 * POST multipart file upload.
 */
export async function postMultipart(
  request: APIRequestContext,
  url: string,
  fields: Record<string, string>,
  filePath: string
) {
  if (!fs.existsSync(filePath)) {
    throw new Error(
      `Upload file does not exist: ${filePath}`
    );
  }

  const lower = filePath.toLowerCase();

  const mimeType = lower.endsWith('.docx')
    ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    : lower.endsWith('.png')
      ? 'image/png'
      : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
        ? 'image/jpeg'
        : lower.endsWith('.txt')
          ? 'text/plain'
          : 'application/pdf';

  console.log(`[API UPLOAD] ${url}`);
  console.log(
    `[API UPLOAD] File: ${filePath.split(/[\\/]/).pop()}`
  );

  try {
    const response = await request.post(url, {
      headers: requestHeaders(),
      multipart: {
        ...fields,
        file: {
          name: filePath.split(/[\\/]/).pop() || 'wis-upload.pdf',
          mimeType,
          buffer: fs.readFileSync(filePath)
        }
      },
      timeout: API_TIMEOUT_MS
    });

    const bodyText = await response.text();

    console.log(
      `[API UPLOAD] HTTP ${response.status()}`
    );

    assertApiStatus(
      response.status(),
      url,
      bodyText
    );

    return parseBody(bodyText);
  } catch (error) {
    if (
      error instanceof Error &&
      /IFS Authentication Failed|IFS Access Denied|returned HTTP/.test(
        error.message
      )
    ) {
      throw error;
    }

    throw formatNetworkError(
      error,
      url,
      'POST Multipart Upload'
    );
  }
}

/**
 * Find a string or numeric value recursively.
 */
export function findStringDeep(
  value: unknown,
  keys: string[]
): string | undefined {
  const accepted = new Set(
    keys.map(key => key.toLowerCase())
  );

  const walk = (node: unknown): string | undefined => {
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = walk(child);
        if (found !== undefined) return found;
      }
    } else if (node && typeof node === 'object') {
      for (const [key, child] of Object.entries(
        node as Record<string, unknown>
      )) {
        if (
          accepted.has(key.toLowerCase()) &&
          (
            typeof child === 'string' ||
            typeof child === 'number'
          )
        ) {
          return String(child);
        }

        const found = walk(child);

        if (found !== undefined) return found;
      }
    }

    return undefined;
  };

  return walk(value);
}

/**
 * Find common ID fields recursively.
 */
export function findIdDeep(
  value: unknown,
  preferredKeys = ['form_id', 'file_id', 'id']
): string | undefined {
  return findStringDeep(value, preferredKeys);
}

/**
 * Sleep utility.
 */
export function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
