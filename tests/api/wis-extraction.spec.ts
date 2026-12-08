
import { test, expect, request, APIRequestContext } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';

import expectedData from '../../test-data/expected-wis.json';

import { waitForExpectedParagraphs } from '../../utils/dynamicParagraphPolling';

import {
  cfg,
  authHeaders,
  assertLiveApiConfiguration
} from '../../utils/config';

import {
  getJson,
  postJson,
  postMultipart,
  findIdDeep,
  findStringDeep,
  sleep,
  checkBackendConnectivity
} from '../../utils/http';

import {
  validateActivity,
  summarize
} from '../../utils/validator';

import { writeReport } from '../../utils/report';

// ============================================================
// CONFIGURATION
// ============================================================

const filePath = path.resolve(
  'test-data',
  expectedData.sourceFile
);

const sourceFilename = path.basename(filePath);

const FILE_LIST_PATH = cfg.formFileListPath;

// ============================================================
// MAIN WIS TEST
// ============================================================

test(
  'WIS upload -> extraction -> activity/entity accuracy validation',
  async () => {

    // Overall test timeout: default 20 minutes.
    test.setTimeout(cfg.wisTestTimeoutMs);

    // Validate configuration before making API calls.
    assertLiveApiConfiguration();

    if (!fs.existsSync(filePath)) {
      throw new Error(
        `WIS source PDF not found: ${filePath}`
      );
    }

    console.log('================================================');
    console.log('[WIS] Starting WIS extraction validation');
    console.log('================================================');

    console.log(`[WIS] Source PDF: ${sourceFilename}`);
    console.log(`[WIS] Backend: ${cfg.baseURL}`);

    // Verify backend before creating the API workflow.
    await checkBackendConnectivity();

    // Create Playwright API context.
    const api: APIRequestContext = await request.newContext({
      baseURL: cfg.baseURL,
      extraHTTPHeaders: authHeaders,
      ignoreHTTPSErrors: cfg.ignoreHttpsErrors,
      timeout: 60000
    });

    const diagnostics: Record<string, any> = {};
    const allResults: any[] = [];

    let formId: string | number | undefined;
    let fileId: string | undefined;

    try {

      // ======================================================
      // STEP 1: DELETE EXISTING FILE WITH SAME FILENAME
      // ======================================================

      console.log('\n[WIS] STEP 1: Duplicate file cleanup');

      console.log(
        `[WIS] Checking existing file: ${sourceFilename}`
      );

      const cleanupResult = await deleteExistingFileByName(
        api,
        sourceFilename
      );

      diagnostics.duplicateCleanup = cleanupResult;

      // ======================================================
      // STEP 2: CREATE WIS FORM
      // ======================================================

      console.log('\n[WIS] STEP 2: Creating WIS form');

      const formCreate = await postJson(
        api,
        cfg.formCreatePath,
        expectedData.form
      );

      diagnostics.formCreate = formCreate;

      formId = findIdDeep(
        formCreate,
        ['form_id', 'id']
      );

      expect(
        formId,
        `Could not identify form_id in create response: ${JSON.stringify(formCreate)}`
      ).toBeTruthy();

      console.log(`[WIS] Created form ID: ${formId}`);

      // ======================================================
      // STEP 3: UPLOAD SOURCE PDF
      // ======================================================

      console.log('\n[WIS] STEP 3: Uploading WIS PDF');

      const upload = await postMultipart(
        api,
        cfg.formUploadPath,
        {
          user_id: cfg.userId,
          form_id: String(formId),
          file_type: 'unstructured'
        },
        filePath
      );

      diagnostics.upload = upload;

      console.log('[WIS] Upload response received');

      // ======================================================
      // STEP 4: RESOLVE SERVER FILE PATH
      // ======================================================

      console.log('\n[WIS] STEP 4: Resolving server file path');

      const filePathOnServer =
        process.env.FILE_PATH_ON_SERVER ||
        findStringDeep(
          upload,
          ['file_path', 'path', 'sftp_path']
        );

      expect(
        filePathOnServer,
        `Upload response did not return file_path. Configure FILE_PATH_ON_SERVER if required. Response: ${JSON.stringify(upload)}`
      ).toBeTruthy();

      console.log(
        `[WIS] Server file path: ${filePathOnServer}`
      );

      // ======================================================
      // STEP 5: VERIFY SFTP UPLOAD STATUS
      // ======================================================

      console.log('\n[WIS] STEP 5: Checking SFTP upload status');

      const sftpStatusResponse = await api.post(
        cfg.sftpStatusPath,
        {
          headers: authHeaders,
          multipart: {
            file_path: String(filePathOnServer)
          },
          timeout: 60000
        }
      );

      const sftpText = await sftpStatusResponse.text();

      expect(
        sftpStatusResponse.status(),
        `SFTP status API failed. HTTP ${sftpStatusResponse.status()}: ${sftpText}`
      ).toBeLessThan(400);

      const sftpStatus = safeJson(sftpText);

      diagnostics.sftpStatus = sftpStatus;

      console.log('[WIS] SFTP status:', sftpStatus);

      // ======================================================
      // STEP 6: UPDATE FORM FILE STATUS
      // ======================================================

      console.log('\n[WIS] STEP 6: Updating form-file status');

      const update = await postJson(
        api,
        cfg.formFileUpdatePath,
        {
          file_path: String(filePathOnServer),
          form_id: String(formId),
          model_type: 'unstructured',
          form_type: 'unstructured',
          agency_name: '',
          sftp_path: '/home/app/fatboy/',
          status: '1'
        },
        [400]
      );

      diagnostics.formFileUpdate = update;

      let duplicateFileHash: string | undefined;
      let duplicateFileDetected = false;

      if (update?.output?.status === 'file_already_exists') {

        duplicateFileDetected = true;

        duplicateFileHash = update.output.hash
          ? String(update.output.hash)
          : undefined;

        console.warn(
          '[WIS] Duplicate detected during form-file update.',
          duplicateFileHash || 'Hash not returned'
        );

        diagnostics.duplicateFile = {
          detected: true,
          hash: duplicateFileHash,
          message: update.detail
        };

      } else {

        expect(
          update?.output?.status,
          `Unexpected form-file-update response: ${JSON.stringify(update)}`
        ).toBe('success');

        expect(
          Number(update?.output?.inserted_rows ?? 0),
          `form-file-update did not insert any rows: ${JSON.stringify(update)}`
        ).toBeGreaterThan(0);

        expect(
          update?.output?.hash,
          `form-file-update response did not include a file hash: ${JSON.stringify(update)}`
        ).toBeTruthy();

        diagnostics.duplicateFile = {
          detected: false,
          hash: update.output.hash
        };
      }

      // ======================================================
      // STEP 7: RESOLVE FILE ID FROM FILE LIST
      // ======================================================

      console.log('\n[WIS] STEP 7: Resolving uploaded file ID');

      const fileDeadline =
        Date.now() + cfg.processingTimeoutMs;

      let fileList: any;

      while (Date.now() < fileDeadline) {

        fileList = await postJson(
          api,
          FILE_LIST_PATH,
          {}
        );

        fileId = findMatchingFileId(
          fileList,
          String(formId),
          sourceFilename,
          duplicateFileHash
        );

        if (fileId) {
          break;
        }

        console.log(
          '[WIS] File record not available yet. Retrying...'
        );

        await sleep(cfg.pollIntervalMs);
      }

      diagnostics.fileList = fileList;

      diagnostics.fileResolution = {
        formId: String(formId),
        filename: sourceFilename,
        duplicateFileDetected,
        duplicateFileHash,
        resolvedFileId: fileId
      };

      expect(
        fileId,
        `Could not resolve matching file record. formId=${formId}, filename=${sourceFilename}, duplicateHash=${duplicateFileHash || 'N/A'}`
      ).toBeTruthy();

      console.log(`[WIS] Resolved file ID: ${fileId}`);

      // ======================================================
      // STEP 8: WAIT FOR PARAGRAPH EXTRACTION
      // ======================================================

      console.log(
        '\n[WIS] STEP 8: Waiting for paragraph extraction'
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

      const paraList = paragraphResult.response;

      const paragraphRecords =
        paragraphResult.records || [];

      diagnostics.paragraphRecords = paragraphRecords;

      diagnostics.paragraphPolling = {
        elapsedMs: paragraphResult.elapsedMs,
        pollCount: paragraphResult.pollCount,
        missingParagraphs: paragraphResult.missingParagraphs
      };

      console.log('[WIS] Paragraph extraction summary:', {
        fileId,
        paragraphCount: paragraphRecords.length,
        apiTotalData: paraList?.total_data,
        elapsedMs: paragraphResult.elapsedMs,
        pollCount: paragraphResult.pollCount,
        missingParagraphs: paragraphResult.missingParagraphs
      });

      expect(
        paragraphRecords.length,
        `Paragraph extraction returned no records. fileId=${fileId}`
      ).toBeGreaterThan(0);

      expect(
        paragraphResult.missingParagraphs,
        `Missing expected paragraphs: ${paragraphResult.missingParagraphs.join(', ')}`
      ).toEqual([]);

      // ======================================================
      // STEP 9: COLLECT ALL UNIQUE PARAGRAPH HASHES
      // ======================================================

      console.log(
        '\n[WIS] STEP 9: Collecting paragraph hashes'
      );

      // Use recursive collector to support different
      // paragraph hash field names and nested responses.
      const paragraphHashes = [
        ...new Set([
          ...collectParagraphHashes(paragraphRecords),
          ...collectParagraphHashes(paraList)
        ])
      ];

      diagnostics.paragraphHashes = paragraphHashes;

      console.log(
        `[WIS] Collected ${paragraphHashes.length} unique paragraph hashes`
      );

      expect(
        paragraphHashes.length,
        `No paragraph hashes found. Inspect paragraph records: ${JSON.stringify(paragraphRecords)}`
      ).toBeGreaterThan(0);

      // ======================================================
      // STEP 10: RETRIEVE ACTIVITY LIST FOR EVERY HASH
      // ======================================================

      console.log(
        '\n[WIS] STEP 10: Retrieving activity lists'
      );

      const activityListResponses: any[] = [];
      const activityDetails: any[] = [];

      const activityListFormIds = new Set<string>();
      const retrievedDetailIds = new Set<string>();

      for (const paragraphHash of paragraphHashes) {

        console.log(
          `[WIS] Retrieving activity list for hash: ${paragraphHash}`
        );

        const activityList = await postJson(
          api,
          cfg.activityListPath,
          {
            file_id: Number(fileId),
            description_hash: paragraphHash
          }
        );

        activityListResponses.push({
          paragraphHash,
          response: activityList
        });

        // Collect all returned form IDs.
        const returnedFormIds = collectValuesByKey(
          activityList,
          ['form_id']
        );

        if (returnedFormIds.length > 0) {

          for (const returnedFormId of returnedFormIds) {

            activityListFormIds.add(returnedFormId);

            if (retrievedDetailIds.has(returnedFormId)) {
              continue;
            }

            retrievedDetailIds.add(returnedFormId);

            console.log(
              `[WIS] Retrieving activity detail: ${returnedFormId}`
            );

            const detail = await getJson(
              api,
              `${cfg.activityRetrievePath}${encodeURIComponent(returnedFormId)}/`
            );

            activityDetails.push(detail);
          }

        } else {

          // Fallback if activity-list response does not
          // return form_id.
          const activityIds = collectIds(activityList);

          for (const id of activityIds) {

            if (retrievedDetailIds.has(id)) {
              continue;
            }

            retrievedDetailIds.add(id);

            console.log(
              `[WIS] Retrieving activity detail by ID: ${id}`
            );

            const detail = await getJson(
              api,
              `${cfg.activityRetrievePath}${encodeURIComponent(id)}/`
            );

            activityDetails.push(detail);
          }
        }
      }

      diagnostics.activityList = activityListResponses;

      diagnostics.activityListFormIds = [
        ...activityListFormIds
      ];

      diagnostics.activityDetails = activityDetails;

      console.log('[WIS] Activity retrieval summary:', {
        paragraphHashes: paragraphHashes.length,
        activityListResponses: activityListResponses.length,
        activityDetailRecords: activityDetails.length,
        activityIds: retrievedDetailIds.size
      });

      // ======================================================
      // STEP 11: VALIDATE ACTIVITIES AND ENTITIES
      // ======================================================

      console.log(
        '\n[WIS] STEP 11: Validating activities and entities'
      );

      const validationSource =
        activityDetails.length > 0
          ? activityDetails
          : activityListResponses.map(item => item.response);

      expect(
        validationSource.length,
        'No activity data was returned for validation.'
      ).toBeGreaterThan(0);

      expect(
        expectedData.activities.length,
        'No expected activities were configured in expected-wis.json.'
      ).toBeGreaterThan(0);

      for (const expected of expectedData.activities) {

        console.log(
  `[WIS] Validating expected activity: ${expected.activityType} | Key: ${expected.key}`
);

        const results = validateActivity(
          expected,
          validationSource
        );

        allResults.push(...results);
      }

      diagnostics.validationResults = allResults;

      // ======================================================
      // STEP 12: GENERATE REPORTS
      // ======================================================

      console.log(
        '\n[WIS] STEP 12: Generating validation reports'
      );

      const summary = summarize(allResults);

      diagnostics.summary = summary;

      writeReport(
        summary,
        {
          formId,
          fileId,
          sourceFile: expectedData.sourceFile,
          diagnostics
        }
      );

      console.log('\n================================================');
      console.log('[WIS] VALIDATION SUMMARY');
      console.log('================================================');

      console.log(
        `Activities passed: ${summary.passed}/${summary.total}`
      );

      console.log(
        `Activity accuracy: ${summary.accuracyPercent}%`
      );

      console.log(
        `Fields passed: ${summary.fieldPassed}/${summary.fieldTotal}`
      );

      console.log(
        `Field accuracy: ${summary.fieldAccuracyPercent}%`
      );

      console.log(
        `Failed activities: ${summary.failed}`
      );

      console.log('\n[WIS] Reports generated:');

      console.log(
        ' - reports/wis-validation-report.json'
      );

      console.log(
        ' - reports/wis-validation-report.md'
      );

      console.log('================================================');

      // ======================================================
      // STEP 13: FINAL QUALITY GATE
      // ======================================================

      expect(
        summary.failed,
        [
          `One or more activities did not meet the configured minimum of ${summary.minimumMatchesPerActivity} matched values.`,
          `Activity results: ${JSON.stringify(summary.activityResults, null, 2)}`,
          `Field mismatches: ${JSON.stringify(
            summary.results.filter((result: any) => !result.found),
            null,
            2
          )}`
        ].join('\n')
      ).toBe(0);

      console.log(
        '\n[WIS] WIS extraction and validation completed successfully.'
      );

    } catch (error) {

      diagnostics.testFailure = {
        message:
          error instanceof Error
            ? error.message
            : String(error),

        timestamp: new Date().toISOString()
      };

      // Preserve diagnostics when the workflow fails.
      try {

        const reportsDir = path.resolve('reports');

        fs.mkdirSync(reportsDir, {
          recursive: true
        });

        fs.writeFileSync(
          path.join(
            reportsDir,
            'wis-validation-diagnostics.json'
          ),
          JSON.stringify(
            {
              sourceFile: expectedData.sourceFile,
              formId,
              fileId,
              diagnostics,
              error: diagnostics.testFailure
            },
            null,
            2
          ),
          'utf-8'
        );

        console.error(
          '[WIS] Failure diagnostics saved to reports/wis-validation-diagnostics.json'
        );

      } catch (reportError) {

        console.error(
          '[WIS] Could not save failure diagnostics:',
          reportError
        );
      }

      throw error;

    } finally {

      await api.dispose();

      console.log(
        '[WIS] API request context disposed.'
      );
    }
  }
);

// ============================================================
// HELPER 1: DELETE EXISTING FILE BY EXACT FILENAME
// ============================================================

async function deleteExistingFileByName(
  api: APIRequestContext,
  filename: string
): Promise<Record<string, any>> {

  console.log(
    `[WIS] Checking for duplicate filename: ${filename}`
  );

  const fileList = await postJson(
    api,
    cfg.formFileListPath,
    {}
  );

  const records = Array.isArray(fileList?.data)
    ? fileList.data
    : [];

  const filenameLower = filename.trim().toLowerCase();

  const matchingFiles = records.filter((record: any) => {

    const recordName = String(
      record?.name ??
      record?.file_name ??
      record?.filename ??
      ''
    ).trim().toLowerCase();

    return recordName === filenameLower;
  });

  if (matchingFiles.length === 0) {

    console.log(
      '[WIS] No duplicate file found. Continuing.'
    );

    return {
      filename,
      found: false,
      deleted: false,
      verified: true,
      deletedIds: []
    };
  }

  console.log(
    `[WIS] Found ${matchingFiles.length} matching file record(s).`
  );

  const fileIds = [
    ...new Set(
      matchingFiles
        .map((record: any) => record?.files_meta_details_id)
        .filter((id: any) =>
          id !== null &&
          id !== undefined &&
          String(id).trim() !== '' &&
          Number.isSafeInteger(Number(id)) &&
          Number(id) > 0
        )
        .map((id: any) => Number(id))
    )
  ];

  expect(
    fileIds.length,
    `Matching file found, but no valid files_meta_details_id was returned. Records: ${JSON.stringify(matchingFiles)}`
  ).toBeGreaterThan(0);

  console.log(
    '[WIS] Existing file IDs:',
    fileIds
  );

  // Keep the payload key that your existing API test used.
  const deleteResponse = await postJson(
    api,
    cfg.fileDeletePath,
    {
      files_meta_details_id: fileIds
    }
  );

  expect(
    deleteResponse?.success,
    `File deletion failed for ${filename}: ${JSON.stringify(deleteResponse)}`
  ).toBe(true);

  console.log(
    '[WIS] Delete API successful. Verifying deletion.'
  );

  const verifyList = await postJson(
    api,
    cfg.formFileListPath,
    {}
  );

  const verifyRecords = Array.isArray(verifyList?.data)
    ? verifyList.data
    : [];

  const remainingFiles = verifyRecords.filter((record: any) => {

    const recordName = String(
      record?.name ??
      record?.file_name ??
      record?.filename ??
      ''
    ).trim().toLowerCase();

    return recordName === filenameLower;
  });

  expect(
    remainingFiles,
    `Duplicate file still exists after deletion: ${filename}. Remaining records: ${JSON.stringify(remainingFiles)}`
  ).toHaveLength(0);

  console.log(
    '[WIS] Duplicate file deleted and verified successfully.'
  );

  return {
    filename,
    found: true,
    deleted: true,
    verified: true,
    deletedIds: fileIds,
    deleteResponse
  };
}

// ============================================================
// HELPER 2: SAFE JSON PARSING
// ============================================================

function safeJson(text: string): any {

  try {
    return JSON.parse(text);
  } catch {
    return {
      raw: text
    };
  }
}

// ============================================================
// HELPER 3: COLLECT VALUES BY KEY RECURSIVELY
// ============================================================

function collectValuesByKey(
  response: any,
  keys: string[]
): string[] {

  const values = new Set<string>();

  const accepted = new Set(
    keys.map(key => key.toLowerCase())
  );

  const walk = (value: any): void => {

    if (Array.isArray(value)) {

      value.forEach(walk);

    } else if (value && typeof value === 'object') {

      for (const [key, child] of Object.entries(value)) {

        if (
          accepted.has(key.toLowerCase()) &&
          (
            typeof child === 'string' ||
            typeof child === 'number'
          )
        ) {

          const text = String(child).trim();

          if (text) {
            values.add(text);
          }

        } else {

          walk(child);
        }
      }
    }
  };

  walk(response);

  return [...values];
}

// ============================================================
// HELPER 4: COLLECT ALL PARAGRAPH HASHES RECURSIVELY
// ============================================================

function collectParagraphHashes(
  response: any
): string[] {

  const hashes = new Set<string>();

  const hashKeys = new Set([
    'paragraph_hash',
    'paragraphhash',
    'description_hash',
    'descriptionhash'
  ]);

  const walk = (value: any): void => {

    if (Array.isArray(value)) {

      value.forEach(walk);

    } else if (value && typeof value === 'object') {

      for (const [key, child] of Object.entries(value)) {

        if (
          hashKeys.has(key.toLowerCase()) &&
          (
            typeof child === 'string' ||
            typeof child === 'number'
          )
        ) {

          const hash = String(child).trim();

          if (hash) {
            hashes.add(hash);
          }

        } else {

          walk(child);
        }
      }
    }
  };

  walk(response);

  return [...hashes];
}

// ============================================================
// HELPER 5: FIND MATCHING FILE ID
// ============================================================

function findMatchingFileId(
  response: any,
  formId: string,
  filename: string,
  duplicateHash?: string
): string | undefined {

  const records = Array.isArray(response?.data)
    ? response.data
    : [];

  const filenameLower = filename.trim().toLowerCase();

  if (duplicateHash) {

    const hashMatches = records.filter((record: any) =>
      JSON.stringify(record)
        .toLowerCase()
        .includes(duplicateHash.toLowerCase())
    );

    if (hashMatches.length === 1) {
      return getDirectFileId(hashMatches[0]);
    }

    if (hashMatches.length > 1) {

      throw new Error(
        `Multiple file records matched duplicate hash ${duplicateHash}. Cannot safely select a file.`
      );
    }
  }

  const matches = records.filter((record: any) => {

    const recordName = String(
      record?.name ??
      record?.file_name ??
      record?.filename ??
      ''
    ).trim().toLowerCase();

    return (
      String(record?.form_id ?? '') === String(formId) &&
      recordName === filenameLower
    );
  });

  if (matches.length === 1) {
    return getDirectFileId(matches[0]);
  }

  if (matches.length > 1) {

    throw new Error(
      `Multiple file records matched formId=${formId} and filename=${filename}.`
    );
  }

  return undefined;
}

// ============================================================
// HELPER 6: GET FILE ID FROM RECORD
// ============================================================

function getDirectFileId(
  record: any
): string | undefined {

  for (const key of [
    'files_meta_details_id',
    'file_id',
    'id'
  ]) {

    const value = record?.[key];

    if (
      value !== undefined &&
      value !== null &&
      (
        typeof value === 'string' ||
        typeof value === 'number'
      )
    ) {

      return String(value);
    }
  }

  return undefined;
}

// ============================================================
// HELPER 7: COLLECT ACTIVITY IDS RECURSIVELY
// ============================================================

function collectIds(
  response: any
): string[] {

  const ids = new Set<string>();

  const accepted = new Set([
    'activity_id',
    'data_id',
    'record_id',
    'id'
  ]);

  const walk = (value: any): void => {

    if (Array.isArray(value)) {

      value.forEach(walk);

    } else if (value && typeof value === 'object') {

      for (const [key, child] of Object.entries(value)) {

        if (
          accepted.has(key.toLowerCase()) &&
          (
            typeof child === 'string' ||
            typeof child === 'number'
          )
        ) {

          ids.add(String(child));

        } else {

          walk(child);
        }
      }
    }
  };

  walk(response);

  return [...ids];
}
