import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { getApiEnv } from './env.js';
import {
  AwsSqsIngestQueuePublisher,
  type IngestQueuePublisher,
} from './queue.js';
import { AwsS3ContentStore, type ContentStore } from './s3-storage.js';
import { DynamoOmniRepo, type OmniRepo } from '../repo/omni-repo.js';

export interface ApiDependencies {
  readonly stage: string;
  readonly repo: OmniRepo;
  readonly contentStore: ContentStore;
  readonly queue: IngestQueuePublisher;
  readonly now?: () => string;
}

let cachedDeps: ApiDependencies | null = null;

export function getDefaultApiDependencies(): ApiDependencies {
  if (cachedDeps) {
    return cachedDeps;
  }

  const env = getApiEnv();
  const ddbClient = new DynamoDBClient({});
  const docClient = DynamoDBDocumentClient.from(ddbClient, {
    marshallOptions: {
      removeUndefinedValues: true,
    },
  });
  const s3Client = new S3Client({});
  const sqsClient = new SQSClient({});

  cachedDeps = {
    stage: env.stage,
    repo: new DynamoOmniRepo(docClient, env.tableName),
    contentStore: new AwsS3ContentStore(s3Client, env.contentBucketName),
    queue: new AwsSqsIngestQueuePublisher(sqsClient, env.ingestQueueUrl),
  };

  return cachedDeps;
}
