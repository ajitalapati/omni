export interface ApiEnv {
  readonly stage: string;
  readonly tableName: string;
  readonly contentBucketName: string;
  readonly ingestQueueUrl: string;
}

export function getStage(): string {
  return process.env.STAGE ?? 'dev';
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function getApiEnv(): ApiEnv {
  return {
    stage: getStage(),
    tableName: requireEnv('TABLE_NAME'),
    contentBucketName: requireEnv('CONTENT_BUCKET_NAME'),
    ingestQueueUrl: process.env.INGEST_QUEUE_URL ?? '',
  };
}
