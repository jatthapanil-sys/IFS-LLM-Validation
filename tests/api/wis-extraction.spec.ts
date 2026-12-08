import { test, expect, request } from '@playwright/test';
import path from 'node:path';
import expectedData from '../../test-data/expected-wis.json';
import { waitForExpectedParagraphs } from '../../utils/dynamicParagraphPolling';
import { cfg, authHeaders, assertLiveApiConfiguration } from '../../utils/config';
import {
  getJson,
  postJson,
  postMultipart,
  findIdDeep,
  findStringDeep,
  sleep
} from '../../utils/http';

import { validateActivity, summarize } from '../../utils/validator';
import { writeReport } from '../../utils/report';

const filePath = path.resolve('test-data', expectedData.sourceFile);
const sourceFilename = path.basename(filePath);

test('WIS upload -> extraction -> activity/entity accuracy validation', async () => {
  assertLiveApiConfiguration();

// Set overall Playwright test timeout to 20 minutes.
test.setTimeout(cfg.wisTestTimeoutMs);

// Create API request context.
  const api = await request.newContext({
  baseURL: cfg.baseURL,
  extraHTTPHeaders: authHeaders,
  ignoreHTTPSErrors: cfg.ignoreHttpsErrors,
  timeout: 60000
});

  const diagnostics: Record<string, unknown> = {};
  const allResults: any[] = [];

  try {
    // 0. Remove any existing record for this exact source filename.
    await deleteExistingFileByName(api, sourceFilename);
    diagnostics.duplicateCleanup = { filename: sourceFilename, completed: true };

    // 1. Create WIS form.
    const formCreate = await postJson(api, cfg.formCreatePath, expectedData.form);
    diagnostics.formCreate = formCreate;
    const formId = findIdDeep(formCreate, ['form_id', 'id']);
    expect(formId, `Could not identify form_id in create response: ${JSON.stringify(formCreate)}`).toBeTruthy();

    // 2. Upload source PDF.
    const upload = await postMultipart(api, cfg.formUploadPath, {
      user_id: cfg.userId,
      form_id: String(formId),
      file_type: 'unstructured'
    }, filePath);
    diagnostics.upload = upload;

    // 3. Resolve server-side file path.
    const filePathOnServer = process.env.FILE_PATH_ON_SERVER || findStringDeep(upload, ['file_path', 'path', 'sftp_path']);
    expect(filePathOnServer, `Upload response did not return file_path. Configure FILE_PATH_ON_SERVER if required. Response: ${JSON.stringify(upload)}`).toBeTruthy();

    // 4. Check SFTP upload status.
    const sftpStatusResponse = await api.post(cfg.sftpStatusPath, {
      headers: authHeaders,
      multipart: { file_path: String(filePathOnServer) }
    });
    const sftpText = await sftpStatusResponse.text();
    expect(sftpStatusResponse.status(), `SFTP status API failed: ${sftpText}`).toBeLessThan(400);
    diagnostics.sftpStatus = safeJson(sftpText);

    // 5. Update form-file status. HTTP 400 is allowed only to inspect duplicate response.
    const update = await postJson(api, cfg.formFileUpdatePath, {
      file_path: String(filePathOnServer),
      form_id: String(formId),
      model_type: 'unstructured',
      form_type: 'unstructured',
      agency_name: '',
      sftp_path: '/home/app/fatboy/',
      status: '1'
    }, [400]);
    diagnostics.formFileUpdate = update;

    let duplicateFileHash: string | undefined;
    let duplicateFileDetected = false;

    if (update?.output?.status === 'file_already_exists') {
      duplicateFileDetected = true;
      duplicateFileHash = update.output.hash ? String(update.output.hash) : undefined;
      console.warn('Duplicate file detected after cleanup. Existing file hash:', duplicateFileHash || 'Not returned');
      diagnostics.duplicateFile = { detected: true, hash: duplicateFileHash, message: update.detail };
    } else {
      expect(update?.output?.status, `Unexpected form-file-update response: ${JSON.stringify(update)}`).toBe('success');
      expect(Number(update?.output?.inserted_rows ?? 0), `form-file-update did not insert any rows: ${JSON.stringify(update)}`).toBeGreaterThan(0);
      expect(update?.output?.hash, `form-file-update response did not include a file hash: ${JSON.stringify(update)}`).toBeTruthy();
      diagnostics.duplicateFile = { detected: false };
    }

    // 6. Poll Show Data file listing until the exact file record is available.
    const deadline = Date.now() + cfg.processingTimeoutMs;
    let fileList: any;
    let fileId: string | undefined;
    while (Date.now() < deadline) {
      fileList = await postJson(api, cfg.formFileListPath, {});
      fileId = findMatchingFileId(fileList, String(formId), sourceFilename, duplicateFileHash);
      if (fileId) break;
      await sleep(cfg.pollIntervalMs);
    }
    diagnostics.fileList = fileList;
    diagnostics.fileResolution = {
      formId: String(formId), filename: sourceFilename, duplicateFileDetected,
      duplicateFileHash, resolvedFileId: fileId
    };
    expect(fileId, `Could not resolve a matching file record. formId=${formId}, filename=${sourceFilename}, duplicateHash=${duplicateFileHash || 'N/A'}. Inspect diagnostics.fileList.`).toBeTruthy();

    
// ============================================================
// 7. WAIT FOR PARAGRAPH EXTRACTION USING DYNAMIC POLLING
// ============================================================

console.log(
  '[WIS] Waiting for paragraph extraction to complete...'
);

const expectedParagraphs: string[] =
  expectedData.expectedParagraphs || [];

const paragraphResult = await waitForExpectedParagraphs(
  async () => {
    return await postJson(
      api,
      cfg.paraListPath,
      {
        file_id: Number(fileId)
      }
    );
  },
  expectedParagraphs
);

// Latest API response and accumulated paragraph records.
const paraList = paragraphResult.response;
const paragraphRecords = paragraphResult.records;

// Save paragraph records in diagnostics.
diagnostics.paragraphRecords = paragraphRecords;

console.log('[WIS] Paragraph extraction result:', {
  fileId,
  paragraphCount: paragraphRecords.length,
  apiTotalData: paraList.total_data,
  elapsedMs: paragraphResult.elapsedMs,
  pollCount: paragraphResult.pollCount,
  missingParagraphs: paragraphResult.missingParagraphs
});

// Validate paragraph records.
expect(
  paragraphRecords.length,
  `Paragraph extraction returned no records. fileId=${fileId}`
).toBeGreaterThan(0);

// Validate all expected paragraph names.
expect(
  paragraphResult.missingParagraphs,
  `Missing expected paragraphs: ${
    paragraphResult.missingParagraphs.join(', ')
  }`
).toEqual([]);

// ============================================================
// 8. COLLECT PARAGRAPH HASHES
// ============================================================

const paragraphHashes = [
  ...new Set(
    paragraphRecords
      .map(paragraph => paragraph.description_hash)
      .filter((hash): hash is string => Boolean(hash))
  )
];

console.log(
  `[WIS] Collected ${paragraphHashes.length} unique paragraph hashes.`
);

// Continue with your existing activity-list validation below.


    // 9. Retrieve activity-list and detail records for every paragraph hash.
    const activityListResponses: any[] = [];
    const activityDetails: any[] = [];
    const activityListFormIds: string[] = [];

    for (const paragraphHash of paragraphHashes) {
      const activityList = await postJson(api, cfg.activityListPath, {
        file_id: Number(fileId), description_hash: paragraphHash
      });
      activityListResponses.push({ paragraphHash, response: activityList });

      const returnedFormIds = collectValuesByKey(activityList, ['form_id']);
      if (returnedFormIds.length > 0) {
        for (const returnedFormId of returnedFormIds) {
          activityListFormIds.push(returnedFormId);
          const detail = await getJson(api, `${cfg.activityRetrievePath}${encodeURIComponent(returnedFormId)}/`);
          activityDetails.push(detail);
        }
      } else {
        const activityIds = collectIds(activityList);
        for (const id of activityIds) {
          const detail = await getJson(api, `${cfg.activityRetrievePath}${encodeURIComponent(id)}/`);
          activityDetails.push(detail);
        }
      }
    }

    diagnostics.activityList = activityListResponses;
    diagnostics.activityListFormIds = [...new Set(activityListFormIds)];
    diagnostics.activityDetails = activityDetails;

    // 10. Validate each expected activity against one best-matching activity record.
    // The validator never combines values across different locations/records.
    const validationSource = activityDetails.length ? activityDetails : activityListResponses.map(item => item.response);
    for (const expected of expectedData.activities) {
      allResults.push(...validateActivity(expected, validationSource));
    }

    // 11. Generate reports. A test passes when each expected activity meets the
    // configured minimum number of matched values (default: four).
    const summary = summarize(allResults);
    writeReport(summary, {
      formId, fileId, sourceFile: expectedData.sourceFile, diagnostics
    });
    console.log('WIS validation reports generated:');
    console.log(' - reports/wis-validation-report.json');
    console.log(' - reports/wis-validation-report.md');
    console.log(`Activity pass rate: ${summary.passed}/${summary.total} (${summary.accuracyPercent}%)`);
    console.log(`Field accuracy: ${summary.fieldPassed}/${summary.fieldTotal} (${summary.fieldAccuracyPercent}%)`);

    expect(
      summary.failed,
      `One or more activities did not meet the minimum of ${summary.minimumMatchesPerActivity} matched values. Activity results: ${JSON.stringify(summary.activityResults, null, 2)}. Field mismatches: ${JSON.stringify(summary.results.filter(result => !result.found), null, 2)}`
    ).toBe(0);
  } finally {
    await api.dispose();
  }
});

/** Delete exact-filename matches and verify removal. */
async function deleteExistingFileByName(api: any, filename: string): Promise<void> {
  console.log(`Checking for existing file: ${filename}`);
  const fileList = await postJson(api, cfg.formFileListPath, {});
  const records = Array.isArray(fileList?.data) ? fileList.data : [];
  const matchingFiles = records.filter((record: any) => String(record?.name ?? '').trim().toLowerCase() === filename.trim().toLowerCase());
  if (matchingFiles.length === 0) {
    console.log('No duplicate file found. Continuing...');
    return;
  }

  console.log(`Found ${matchingFiles.length} matching file record(s).`);
  const fileIds = [...new Set(matchingFiles
    .map((record: any) => record?.files_meta_details_id)
    .filter((id: any) => id !== null && id !== undefined && String(id).trim() !== '' && Number.isSafeInteger(Number(id)) && Number(id) > 0)
    .map((id: any) => Number(id)))];
  expect(fileIds.length, `Matching file found, but no valid files_meta_details_id was returned for ${filename}. Records: ${JSON.stringify(matchingFiles)}`).toBeGreaterThan(0);

  console.log('Existing file IDs:', fileIds);
  const deleteResponse = await postJson(api, cfg.fileDeletePath, { files_meta_details_id: fileIds });
  expect(deleteResponse?.success, `File deletion failed for ${filename}: ${JSON.stringify(deleteResponse)}`).toBe(true);

  console.log('Delete API successful. Verifying deletion...');
  const verifyList = await postJson(api, cfg.formFileListPath, {});
  const remainingFiles = Array.isArray(verifyList?.data)
    ? verifyList.data.filter((record: any) => String(record?.name ?? '').trim().toLowerCase() === filename.trim().toLowerCase())
    : [];
  expect(remainingFiles, `Duplicate file still exists after deletion: ${filename}. Remaining records: ${JSON.stringify(remainingFiles)}`).toHaveLength(0);
  console.log('Duplicate file deleted and verified successfully.');
  console.log('Continuing WIS extraction workflow...');
}

function safeJson(text: string) {
  try { return JSON.parse(text); } catch { return { raw: text }; }
}

function collectValuesByKey(response: any, keys: string[]): string[] {
  const values = new Set<string>();
  const accepted = new Set(keys.map(key => key.toLowerCase()));
  const walk = (value: any) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (accepted.has(key.toLowerCase()) && (typeof child === 'string' || typeof child === 'number')) {
          const text = String(child).trim();
          if (text) values.add(text);
        } else walk(child);
      }
    }
  };
  walk(response);
  return [...values];
}

function collectParagraphHashes(response: any): string[] {
  const hashes = new Set<string>();
  const hashKeys = new Set(['paragraph_hash', 'paragraphhash', 'description_hash', 'descriptionhash']);
  const walk = (value: any) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (hashKeys.has(key.toLowerCase()) && (typeof child === 'string' || typeof child === 'number')) {
          const hash = String(child).trim();
          if (hash) hashes.add(hash);
        } else walk(child);
      }
    }
  };
  walk(response);
  return [...hashes];
}

function findMatchingFileId(response: any, formId: string, filename: string, duplicateHash?: string): string | undefined {
  const records = Array.isArray(response?.data) ? response.data : [];
  const filenameLower = filename.trim().toLowerCase();

  if (duplicateHash) {
    const hashMatches = records.filter((record: any) => JSON.stringify(record).toLowerCase().includes(duplicateHash.toLowerCase()));
    if (hashMatches.length === 1) return getDirectFileId(hashMatches[0]);
    if (hashMatches.length > 1) throw new Error(`Multiple file records matched duplicate hash ${duplicateHash}. Cannot safely select a file.`);
  }

  const matches = records.filter((record: any) =>
    String(record?.form_id ?? '') === String(formId) && String(record?.name ?? '').trim().toLowerCase() === filenameLower
  );
  if (matches.length === 1) return getDirectFileId(matches[0]);
  if (matches.length > 1) throw new Error(`Multiple file records matched formId=${formId} and filename=${filename}.`);
  return undefined;
}

function getDirectFileId(record: any): string | undefined {
  for (const key of ['files_meta_details_id', 'file_id', 'id']) {
    const value = record?.[key];
    if (value !== undefined && value !== null && (typeof value === 'string' || typeof value === 'number')) return String(value);
  }
  return undefined;
}

function collectIds(response: any): string[] {
  const ids = new Set<string>();
  const accepted = new Set(['activity_id', 'data_id', 'record_id', 'id']);
  const walk = (value: any) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (accepted.has(key.toLowerCase()) && (typeof child === 'string' || typeof child === 'number')) ids.add(String(child));
        else walk(child);
      }
    }
  };
  walk(response);
  return [...ids];
}
