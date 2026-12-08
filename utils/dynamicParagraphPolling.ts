
import { cfg } from './config';

export interface ParagraphRecord {
  file_id?: number;
  para_id?: number;
  description?: string;
  description_hash?: string;
  [key: string]: unknown;
}

export interface ParagraphResponse {
  data?: ParagraphRecord[];
  total_data?: number;
  [key: string]: unknown;
}

export interface ParagraphPollingResult {
  response: ParagraphResponse;
  records: ParagraphRecord[];
  elapsedMs: number;
  pollCount: number;
  missingParagraphs: string[];
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function getRecordKey(record: ParagraphRecord): string {
  if (record.description_hash) {
    return `hash:${record.description_hash}`;
  }

  if (record.para_id !== undefined) {
    return `para:${record.file_id ?? ''}:${record.para_id}`;
  }

  return `description:${normalizeText(record.description || '')}`;
}

function mergeParagraphRecords(
  existing: ParagraphRecord[],
  incoming: ParagraphRecord[]
): ParagraphRecord[] {
  const records = new Map<string, ParagraphRecord>();

  for (const record of existing) {
    records.set(getRecordKey(record), record);
  }

  for (const record of incoming) {
    records.set(getRecordKey(record), record);
  }

  return [...records.values()];
}

function findMissingParagraphs(
  records: ParagraphRecord[],
  expectedParagraphs: string[]
): string[] {
  const extractedText = normalizeText(
    records.map(record => record.description || '').join(' ')
  );

  return expectedParagraphs.filter(
    expected => !extractedText.includes(normalizeText(expected))
  );
}

export async function waitForExpectedParagraphs(
  fetchLatest: () => Promise<ParagraphResponse>,
  expectedParagraphs: string[]
): Promise<ParagraphPollingResult> {

  const startTime = Date.now();

  let lastProgressTime = startTime;
  let lastRecordSignature = '';

  let paragraphRecords: ParagraphRecord[] = [];
  let lastResponse: ParagraphResponse = {};

  let pollCount = 0;
  let missingParagraphs = [...expectedParagraphs];

  while (true) {
    pollCount++;

    lastResponse = await fetchLatest();

    const incomingRecords = Array.isArray(lastResponse.data)
      ? lastResponse.data
      : [];

    paragraphRecords = mergeParagraphRecords(
      paragraphRecords,
      incomingRecords
    );

    const currentSignature = paragraphRecords
      .map(getRecordKey)
      .sort()
      .join('|');

    // Detect newly received or changed paragraph records.
    if (currentSignature !== lastRecordSignature) {
      lastRecordSignature = currentSignature;
      lastProgressTime = Date.now();
    }

    missingParagraphs = findMissingParagraphs(
      paragraphRecords,
      expectedParagraphs
    );

    const elapsedMs = Date.now() - startTime;

    console.log(
      `[WIS Paragraph Poll ${pollCount}] ` +
      `Returned=${paragraphRecords.length}; ` +
      `API total_data=${lastResponse.total_data ?? 'N/A'}; ` +
      `Missing=${missingParagraphs.join(', ') || 'None'}; ` +
      `Elapsed=${Math.round(elapsedMs / 1000)} sec`
    );

    // All expected paragraphs have been extracted.
    if (missingParagraphs.length === 0) {
      console.log(
        `[WIS] Paragraph extraction completed in ${elapsedMs} ms.`
      );

      return {
        response: lastResponse,
        records: paragraphRecords,
        elapsedMs,
        pollCount,
        missingParagraphs: []
      };
    }

    const inactivityMs = Date.now() - lastProgressTime;

    // Check maximum total extraction time.
    if (
      cfg.paragraphMaxTotalTimeMs > 0 &&
      elapsedMs >= cfg.paragraphMaxTotalTimeMs
    ) {
      throw new Error(
        `Maximum paragraph extraction time reached. ` +
        `Elapsed=${elapsedMs} ms; ` +
        `Returned=${paragraphRecords.length}; ` +
        `API total_data=${lastResponse.total_data ?? 'N/A'}; ` +
        `Missing=${missingParagraphs.join(', ')}; ` +
        `Polls=${pollCount}; ` +
        `Last response=${JSON.stringify(lastResponse)}`
      );
    }

    // Check whether extraction has stopped making progress.
    if (
      cfg.paragraphInactivityTimeoutMs > 0 &&
      inactivityMs >= cfg.paragraphInactivityTimeoutMs
    ) {
      throw new Error(
        `Paragraph extraction made no progress. ` +
        `Inactive=${inactivityMs} ms; ` +
        `Elapsed=${elapsedMs} ms; ` +
        `Returned=${paragraphRecords.length}; ` +
        `API total_data=${lastResponse.total_data ?? 'N/A'}; ` +
        `Missing=${missingParagraphs.join(', ')}; ` +
        `Polls=${pollCount}; ` +
        `Last response=${JSON.stringify(lastResponse)}`
      );
    }

    await new Promise(resolve =>
      setTimeout(resolve, cfg.paragraphPollIntervalMs)
    );
  }
}
