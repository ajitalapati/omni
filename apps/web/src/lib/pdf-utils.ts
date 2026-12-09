import { OMNI_LIMITS, PDF_MAGIC_HEADER } from '@omni/shared';

export interface PdfValidationResult {
  valid: boolean;
  error?: string;
}

async function readBlobHeadBytes(blob: Blob, length: number): Promise<Uint8Array> {
  const slice = blob.slice(0, length);
  if (typeof slice.arrayBuffer === 'function') {
    return new Uint8Array(await slice.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('Unable to read file bytes'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsArrayBuffer(slice);
  });
}

export async function validatePdfBlob(
  blob: Blob,
): Promise<PdfValidationResult> {
  if (blob.size <= 0) {
    return { valid: false, error: 'Selected PDF file is empty.' };
  }
  if (blob.size > OMNI_LIMITS.MAX_PDF_SIZE_BYTES) {
    return {
      valid: false,
      error: 'PDF exceeds the 100 MB upload limit.',
    };
  }

  const bytes = await readBlobHeadBytes(blob, PDF_MAGIC_HEADER.length);
  const header = String.fromCharCode(...bytes);
  if (header !== PDF_MAGIC_HEADER) {
    return {
      valid: false,
      error: 'File does not have a valid %PDF- header.',
    };
  }

  return { valid: true };
}

function escapePdfText(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildPageStream(
  pageNumber: number,
  totalPages: number,
  heading: string,
  paragraphs: string[],
): string {
  const lines: string[] = [
    'BT',
    '/F1 18 Tf',
    '56 750 Td',
    `(${escapePdfText(heading)}) Tj`,
    '/F1 11 Tf',
    '0 -28 Td',
  ];

  for (const para of paragraphs) {
    lines.push(`(${escapePdfText(para)}) Tj`);
    lines.push('0 -20 Td');
  }

  lines.push('ET');
  lines.push('BT');
  lines.push('/F1 9 Tf');
  lines.push('56 42 Td');
  lines.push(
    `(${escapePdfText(`Omni Offline PDF Sample  —  Page ${pageNumber} of ${totalPages}`)}) Tj`,
  );
  lines.push('ET');
  return lines.join('\n');
}

/**
 * Generates a compact, spec-compliant 3-page PDF 1.4 document locally in memory
 * for Demo Mode so PDF.js renders real pages without any external network requests.
 */
export function generateSamplePdfBytes(): Uint8Array<ArrayBuffer> {
  const pageContents = [
    buildPageStream(1, 3, 'Local-First Reading Systems', [
      'Omni treats the browser IndexedDB store as the primary read model.',
      'Every article body and pinned PDF is stored locally so reading works',
      'on flights, trains, and flaky mobile networks with zero loading delay.',
      '',
      '1. Direct-to-S3 PDF Uploads',
      'Files up to 100 MB upload straight to private S3 buckets via short-lived',
      'presigned PUT URLs and are verified for %PDF- magic bytes on confirm.',
      '',
      '2. Cross-Device Reading Progress',
      'Page index and scroll offset sync with Last-Write-Wins timestamps so',
      'switching between phone and laptop resumes at the exact same spot.',
    ]),
    buildPageStream(2, 3, 'Delta Sync & Outbox Coalescing', [
      'When you change status, add tags, or turn a page offline, Omni writes',
      'optimistically to Dexie and appends a mutation to the local outbox.',
      '',
      'Consecutive reading progress events for the same item coalesce into a',
      'single latest mutation before flushing via POST /api/v1/sync/mutations.',
      '',
      'Incremental pulls query DynamoDB GSI2 (USER#<uid>#SYNC) using the',
      'lastSyncedAt watermark, receiving creates, updates, and soft-delete',
      'tombstones in one lightweight paginated request.',
    ]),
    buildPageStream(3, 3, 'Storage Budget & Pin Offline', [
      'Unpinned PDFs follow a 250 MB Least-Recently-Used (LRU) eviction policy',
      'so large papers never silently exhaust mobile browser storage quotas.',
      '',
      'Toggle Pin Offline in the toolbar to protect important reference PDFs',
      'from LRU eviction. Pinned documents stay available indefinitely.',
      '',
      'Try zooming, toggling dark-mode invert, jumping between pages, or',
      'pinning this document offline to test the full PDF.js reader pipeline.',
    ]),
  ];

  // Objects:
  // 1: Catalog, 2: Pages, 3: Font Helvetica
  // 4,5: Page 1 + Stream 1; 6,7: Page 2 + Stream 2; 8,9: Page 3 + Stream 3
  const objects: string[] = [];
  const pageObjectIds: number[] = [];

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  const pageObjStart = 4;
  for (let i = 0; i < pageContents.length; i++) {
    pageObjectIds.push(pageObjStart + i * 2);
  }
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageContents.length} >>\nendobj\n`,
  );
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  );

  for (let i = 0; i < pageContents.length; i++) {
    const pageId = pageObjStart + i * 2;
    const contentId = pageId + 1;
    const stream = pageContents[i] ?? '';
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    const off = offsets[i] ?? 0;
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  const encoded = new TextEncoder().encode(pdf);
  const out = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  out.set(encoded);
  return out;
}
