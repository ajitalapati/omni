import { DDB_INDEX_NAMES } from '@omni/shared';
import { Aws, Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import type { OmniStage } from '../types.js';

export interface DataConstructProps {
  readonly stage: OmniStage;
}

export class DataConstruct extends Construct {
  public readonly table: dynamodb.Table;
  public readonly contentBucket: s3.Bucket;
  public readonly ingestDlq: sqs.Queue;
  public readonly ingestQueue: sqs.Queue;

  constructor(scope: Construct, id: string, props: DataConstructProps) {
    super(scope, id);

    const isProd = props.stage === 'prod';
    const removalPolicy = isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    this.table = new dynamodb.Table(this, 'MainTable', {
      tableName: `omni-main-${props.stage}`,
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      timeToLiveAttribute: 'ttl',
      pointInTimeRecoverySpecification: {
        pointInTimeRecoveryEnabled: isProd,
      },
      removalPolicy,
    });

    this.table.addGlobalSecondaryIndex({
      indexName: DDB_INDEX_NAMES.GSI1,
      partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    this.table.addGlobalSecondaryIndex({
      indexName: DDB_INDEX_NAMES.GSI2,
      partitionKey: { name: 'GSI2PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI2SK', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    this.table.addGlobalSecondaryIndex({
      indexName: DDB_INDEX_NAMES.GSI3,
      partitionKey: { name: 'GSI3PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI3SK', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    this.contentBucket = new s3.Bucket(this, 'ContentBucket', {
      bucketName: `omni-content-${props.stage}-${Aws.ACCOUNT_ID}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy,
      autoDeleteObjects: !isProd,
      lifecycleRules: [
        {
          id: 'AbortIncompleteMultipartUploads',
          abortIncompleteMultipartUploadAfter: Duration.days(7),
        },
      ],
    });

    this.ingestDlq = new sqs.Queue(this, 'IngestDlq', {
      queueName: `omni-ingest-dlq-${props.stage}`,
      retentionPeriod: Duration.days(14),
      enforceSSL: true,
    });

    this.ingestQueue = new sqs.Queue(this, 'IngestQueue', {
      queueName: `omni-ingest-${props.stage}`,
      visibilityTimeout: Duration.seconds(180),
      retentionPeriod: Duration.days(14),
      enforceSSL: true,
      deadLetterQueue: {
        queue: this.ingestDlq,
        maxReceiveCount: 2,
      },
    });
  }

  public configureContentCors(allowedOrigins: readonly string[]): void {
    this.contentBucket.addCorsRule({
      allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET, s3.HttpMethods.HEAD],
      allowedOrigins: [...allowedOrigins],
      allowedHeaders: ['*'],
      exposedHeaders: ['ETag', 'Content-Length', 'Content-Type'],
      maxAge: 3600,
    });
  }
}
