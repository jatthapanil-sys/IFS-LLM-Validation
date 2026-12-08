
import { APIRequestContext, expect } from '@playwright/test';
import fs from 'node:fs';
import { authHeaders, cfg } from './config';

function parseBody(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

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
      `IFS Access Denied (403). Check API user permissions. URL: ${url}. Response: ${bodyText}`
    );
  }

  expect(
    status,
    `${url} returned HTTP ${status}: ${bodyText}`
  ).toBeLessThan(400);
}

function requestHeaders() {
  return { ...authHeaders };
}

export async function postJson(
  request: APIRequestContext,
  url: string,
  body: unknown,
  allowedStatuses: number[] = []
) {
  const response = await request.post(url, {
    headers: requestHeaders(),
    data: body
  });

  const bodyText = await response.text();

  assertApiStatus(
    response.status(),
    url,
    bodyText,
    allowedStatuses
  );

  return parseBody(bodyText);
}

export async function getJson(
  request: APIRequestContext,
  url: string
) {
  const response = await request.get(url, {
    headers: requestHeaders()
  });

  const bodyText = await response.text();

  assertApiStatus(
    response.status(),
    url,
    bodyText
  );

  return parseBody(bodyText);
}

export async function postMultipart(
  request: APIRequestContext,
  url: string,
  fields: Record<string, string>,
  filePath: string
) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Upload file does not exist: ${filePath}`);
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

  const response = await request.post(url, {
    headers: requestHeaders(),
    multipart: {
      ...fields,
      file: {
        name: filePath.split(/[\\/]/).pop() || 'wis-upload.pdf',
        mimeType,
        buffer: fs.readFileSync(filePath)
      }
    }
  });

  const bodyText = await response.text();

  assertApiStatus(
    response.status(),
    url,
    bodyText
  );

  return parseBody(bodyText);
}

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
        if (found) return found;
      }
    } else if (node && typeof node === 'object') {
      for (const [key, child] of Object.entries(
        node as Record<string, unknown>
      )) {
        if (
          accepted.has(key.toLowerCase()) &&
          (typeof child === 'string' || typeof child === 'number')
        ) {
          return String(child);
        }

        const found = walk(child);
        if (found) return found;
      }
    }

    return undefined;
  };

  return walk(value);
}

export function findIdDeep(
  value: unknown,
  preferredKeys = ['form_id', 'file_id', 'id']
): string | undefined {
  return findStringDeep(value, preferredKeys);
}

export function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
