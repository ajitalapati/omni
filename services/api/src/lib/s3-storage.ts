import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  OMNI_LIMITS,
  PDF_CONTENT_TYPE,
  s3ArticleHtmlKey,
  s3ArticleTextKey,
  s3OriginalPdfKey,
} from '@omni/shared';

export interface ObjectHeadInfo {
  contentLength: number;
  contentType?: string;
  eTag?: string;
}

export interface PresignedUploadResult {
  uploadUrl: string;
  expiresAt: string;
  requiredHeaders: Record<string, string>;
}

export interface PresignedGetResult {
  url: string;
  expiresAt: string;
}

export interface ContentStore {
  createPdfUploadUrl(
    key: string,
    fileSizeBytes: number,
  ): Promise<PresignedUploadResult>;
  createGetUrl(key: string): Promise<PresignedGetResult>;
  headObject(key: string): Promise<ObjectHeadInfo | null>;
  getObjectRange(
    key: string,
    start: number,
    end: number,
  ): Promise<Uint8Array | null>;
  getObjectText(key: string): Promise<string | null>;
  putObject(
    key: string,
    body: string | Uint8Array,
    contentType: string,
  ): Promise<void>;
  deleteItemObjects(userId: string, itemId: string): Promise<void>;
}

export async function putArticleBodies(
  store: ContentStore,
  userId: string,
  itemId: string,
  html: string,
  text: string,
): Promise<{ htmlKey: string; textKey: string }> {
  const htmlKey = s3ArticleHtmlKey(userId, itemId);
  const textKey = s3ArticleTextKey(userId, itemId);
  await Promise.all([
    store.putObject(htmlKey, html, 'text/html; charset=utf-8'),
    store.putObject(textKey, text, 'text/plain; charset=utf-8'),
  ]);
  return { htmlKey, textKey };
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    e.name === 'NotFound' ||
    e.name === 'NoSuchKey' ||
    e.Code === 'NoSuchKey' ||
    e.$metadata?.httpStatusCode === 404
  );
}

export class AwsS3ContentStore implements ContentStore {
  constructor(
    private readonly s3: S3Client,
    private readonly bucketName: string,
    private readonly expirySeconds: number = OMNI_LIMITS.PRESIGNED_URL_EXPIRY_SECONDS,
  ) {}

  async createPdfUploadUrl(
    key: string,
    fileSizeBytes: number,
  ): Promise<PresignedUploadResult> {
    const command = new PutObjectCommand({
      Bucket: this.bucketName,
      Key: key,
      ContentType: PDF_CONTENT_TYPE,
      ContentLength: fileSizeBytes,
    });

    const uploadUrl = await getSignedUrl(this.s3, command, {
      expiresIn: this.expirySeconds,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
    const expiresAt = new Date(
      Date.now() + this.expirySeconds * 1000,
    ).toISOString();

    return {
      uploadUrl,
      expiresAt,
      requiredHeaders: {
        'Content-Type': PDF_CONTENT_TYPE,
        'Content-Length': String(fileSizeBytes),
      },
    };
  }

  async createGetUrl(key: string): Promise<PresignedGetResult> {
    const command = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: key,
    });
    const url = await getSignedUrl(this.s3, command, {
      expiresIn: this.expirySeconds,
    });
    const expiresAt = new Date(
      Date.now() + this.expirySeconds * 1000,
    ).toISOString();
    return { url, expiresAt };
  }

  async headObject(key: string): Promise<ObjectHeadInfo | null> {
    try {
      const res = await this.s3.send(
        new HeadObjectCommand({
          Bucket: this.bucketName,
          Key: key,
        }),
      );
      return {
        contentLength: res.ContentLength ?? 0,
        contentType: res.ContentType,
        eTag: res.ETag,
      };
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  async getObjectRange(
    key: string,
    start: number,
    end: number,
  ): Promise<Uint8Array | null> {
    try {
      const res = await this.s3.send(
        new GetObjectCommand({
          Bucket: this.bucketName,
          Key: key,
          Range: `bytes=${start}-${end}`,
        }),
      );
      if (!res.Body) {
        return new Uint8Array();
      }
      return await res.Body.transformToByteArray();
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  async getObjectText(key: string): Promise<string | null> {
    try {
      const res = await this.s3.send(
        new GetObjectCommand({
          Bucket: this.bucketName,
          Key: key,
        }),
      );
      if (!res.Body) {
        return null;
      }
      return await res.Body.transformToString('utf-8');
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  async putObject(
    key: string,
    body: string | Uint8Array,
    contentType: string,
  ): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async deleteItemObjects(userId: string, itemId: string): Promise<void> {
    const keys = [
      s3ArticleHtmlKey(userId, itemId),
      s3ArticleTextKey(userId, itemId),
      s3OriginalPdfKey(userId, itemId),
    ];

    await this.s3.send(
      new DeleteObjectsCommand({
        Bucket: this.bucketName,
        Delete: {
          Objects: keys.map((Key) => ({ Key })),
          Quiet: true,
        },
      }),
    );
  }
}
