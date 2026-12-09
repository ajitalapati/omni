import { PDF_CONTENT_TYPE } from '@omni/shared';
import { describe, expect, it } from 'vitest';
import { generateSamplePdfBytes } from '../src/lib/pdf-utils';
import {
  consumeStagedShare,
  extractFirstHttpUrl,
  parseShareQueryParams,
  stageShareRecordForTest,
} from '../src/lib/share-target';

describe('Web Share Target & iOS Shortcut parsing', () => {
  it('parses GET /share-target?url=...&title=... from iOS Shortcut', () => {
    const parsed = parseShareQueryParams(
      '?url=https%3A%2F%2Fexample.com%2Fessay&title=Great%20Essay',
    );
    expect(parsed.pendingId).toBeNull();
    expect(parsed.directShare).toEqual({
      kind: 'url',
      url: 'https://example.com/essay',
      title: 'Great Essay',
    });
  });

  it('extracts URL embedded inside Android share text field', () => {
    expect(
      extractFirstHttpUrl(
        undefined,
        'Check out this paper https://arxiv.org/abs/2401.00001!',
      ),
    ).toBe('https://arxiv.org/abs/2401.00001');
  });

  it('parses pending staged ID from SW 303 redirect and consumes URL & PDF payloads once', async () => {
    const parsed = parseShareQueryParams('?pending=share-pdf-1');
    expect(parsed.pendingId).toBe('share-pdf-1');

    const pdfBytes = generateSamplePdfBytes();
    await stageShareRecordForTest({
      id: 'share-pdf-1',
      createdAt: new Date().toISOString(),
      title: 'Shared Paper',
      fileName: 'paper.pdf',
      fileType: PDF_CONTENT_TYPE,
      fileBytes: pdfBytes.buffer,
    });

    const consumed = await consumeStagedShare('share-pdf-1');
    expect(consumed?.kind).toBe('pdf');
    expect(consumed?.file?.name).toBe('paper.pdf');
    expect(consumed?.file?.size).toBe(pdfBytes.byteLength);

    // Consuming a second time returns null (deleted after consumption).
    expect(await consumeStagedShare('share-pdf-1')).toBeNull();
  });
});
