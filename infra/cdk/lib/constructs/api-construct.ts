import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import type * as cognito from 'aws-cdk-lib/aws-cognito';
import type * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import type * as s3 from 'aws-cdk-lib/aws-s3';
import type * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import type { OmniStage } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');

export interface ApiConstructProps {
  readonly stage: OmniStage;
  readonly userPool: cognito.IUserPool;
  readonly userPoolClient: cognito.IUserPoolClient;
  readonly table: dynamodb.ITable;
  readonly contentBucket: s3.IBucket;
  readonly ingestQueue: sqs.IQueue;
}

export class ApiConstruct extends Construct {
  public readonly httpApi: apigwv2.HttpApi;
  public readonly jwtAuthorizer: HttpJwtAuthorizer;
  public readonly apiCoreFn: NodejsFunction;
  public readonly urlIngestFn: NodejsFunction;

  constructor(scope: Construct, id: string, props: ApiConstructProps) {
    super(scope, id);

    const isProd = props.stage === 'prod';
    const stack = Stack.of(this);
    const logRemovalPolicy = isProd
      ? RemovalPolicy.RETAIN
      : RemovalPolicy.DESTROY;

    const apiCoreLogGroup = new logs.LogGroup(this, 'ApiCoreLogGroup', {
      logGroupName: `/aws/lambda/omni-api-core-${props.stage}`,
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: logRemovalPolicy,
    });

    this.apiCoreFn = new NodejsFunction(this, 'ApiCoreFn', {
      functionName: `omni-api-core-${props.stage}`,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(10),
      entry: path.join(REPO_ROOT, 'services/api/src/handlers/api-core.ts'),
      handler: 'handler',
      logGroup: apiCoreLogGroup,
      depsLockFilePath: path.join(REPO_ROOT, 'pnpm-lock.yaml'),
      bundling: {
        format: OutputFormat.ESM,
        minify: true,
        sourceMap: true,
        target: 'node22',
        mainFields: ['module', 'main'],
        banner:
          "import { createRequire as __omniCreateRequire } from 'node:module'; const require = __omniCreateRequire(import.meta.url);",
      },
      environment: {
        STAGE: props.stage,
        TABLE_NAME: props.table.tableName,
        CONTENT_BUCKET_NAME: props.contentBucket.bucketName,
        INGEST_QUEUE_URL: props.ingestQueue.queueUrl,
        NODE_OPTIONS: '--enable-source-maps',
      },
    });

    props.table.grantReadWriteData(this.apiCoreFn);
    props.contentBucket.grantReadWrite(this.apiCoreFn);
    props.ingestQueue.grantSendMessages(this.apiCoreFn);

    const urlIngestLogGroup = new logs.LogGroup(this, 'UrlIngestLogGroup', {
      logGroupName: `/aws/lambda/omni-url-ingest-${props.stage}`,
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: logRemovalPolicy,
    });

    this.urlIngestFn = new NodejsFunction(this, 'UrlIngestFn', {
      functionName: `omni-url-ingest-${props.stage}`,
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 1024,
      timeout: Duration.seconds(30),
      reservedConcurrentExecutions: 5,
      entry: path.join(REPO_ROOT, 'services/api/src/handlers/url-ingest.ts'),
      handler: 'handler',
      logGroup: urlIngestLogGroup,
      depsLockFilePath: path.join(REPO_ROOT, 'pnpm-lock.yaml'),
      bundling: {
        format: OutputFormat.ESM,
        minify: true,
        sourceMap: true,
        target: 'node22',
        mainFields: ['module', 'main'],
        banner:
          "import { createRequire as __omniCreateRequire } from 'node:module'; const require = __omniCreateRequire(import.meta.url);",
      },
      environment: {
        STAGE: props.stage,
        TABLE_NAME: props.table.tableName,
        CONTENT_BUCKET_NAME: props.contentBucket.bucketName,
        NODE_OPTIONS: '--enable-source-maps',
      },
    });

    props.table.grantReadWriteData(this.urlIngestFn);
    props.contentBucket.grantReadWrite(this.urlIngestFn);
    this.urlIngestFn.addEventSource(
      new SqsEventSource(props.ingestQueue, {
        batchSize: 1,
        reportBatchItemFailures: true,
      }),
    );

    const issuer = `https://cognito-idp.${stack.region}.amazonaws.com/${props.userPool.userPoolId}`;
    this.jwtAuthorizer = new HttpJwtAuthorizer('CognitoJwtAuthorizer', issuer, {
      jwtAudience: [props.userPoolClient.userPoolClientId],
    });

    this.httpApi = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: `omni-api-${props.stage}`,
      createDefaultStage: true,
      ...(!isProd
        ? {
            corsPreflight: {
              allowOrigins: ['http://localhost:5173'],
              allowHeaders: ['Authorization', 'Content-Type'],
              allowMethods: [
                apigwv2.CorsHttpMethod.GET,
                apigwv2.CorsHttpMethod.POST,
                apigwv2.CorsHttpMethod.PUT,
                apigwv2.CorsHttpMethod.PATCH,
                apigwv2.CorsHttpMethod.DELETE,
                apigwv2.CorsHttpMethod.OPTIONS,
              ],
            },
          }
        : {}),
    });

    const cfnStage = this.httpApi.defaultStage?.node
      .defaultChild as apigwv2.CfnStage | undefined;
    if (cfnStage) {
      cfnStage.defaultRouteSettings = {
        throttlingRateLimit: 25,
        throttlingBurstLimit: 50,
      };
    }

    const apiCoreIntegration = new HttpLambdaIntegration(
      'ApiCoreIntegration',
      this.apiCoreFn,
    );

    this.httpApi.addRoutes({
      path: '/api/v1/health',
      methods: [apigwv2.HttpMethod.GET],
      integration: apiCoreIntegration,
    });

    this.httpApi.addRoutes({
      path: '/api/v1/{proxy+}',
      methods: [apigwv2.HttpMethod.ANY],
      integration: apiCoreIntegration,
      authorizer: this.jwtAuthorizer,
    });
  }
}
