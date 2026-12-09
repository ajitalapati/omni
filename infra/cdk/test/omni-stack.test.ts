import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OmniStack } from '../lib/omni-stack.js';

describe('OmniStack CDK assertions', () => {
  let tmpWebDist: string;

  beforeAll(() => {
    tmpWebDist = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-web-dist-'));
    fs.writeFileSync(
      path.join(tmpWebDist, 'index.html'),
      '<!doctype html><html><body>Omni</body></html>',
    );
  });

  afterAll(() => {
    fs.rmSync(tmpWebDist, { recursive: true, force: true });
  });

  function synthStack(stage: 'dev' | 'prod') {
    const app = new cdk.App();
    const stack = new OmniStack(app, `OmniStack-${stage}`, {
      stage,
      webDistPath: tmpWebDist,
      env: { account: '123456789012', region: 'us-east-1' },
    });
    return Template.fromStack(stack);
  }

  it('provisions Cognito User Pool and SRP App Client with prod retention', () => {
    const template = synthStack('prod');

    template.hasResource('AWS::Cognito::UserPool', {
      DeletionPolicy: 'Retain',
      Properties: {
        UserPoolName: 'omni-users-prod',
        AdminCreateUserConfig: {
          AllowAdminCreateUserOnly: true,
        },
        UsernameAttributes: ['email'],
        Policies: {
          PasswordPolicy: Match.objectLike({
            MinimumLength: 12,
            RequireLowercase: true,
            RequireUppercase: true,
            RequireNumbers: true,
          }),
        },
      },
    });

    template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'omni-web-prod',
      GenerateSecret: false,
      ExplicitAuthFlows: Match.arrayWith(['ALLOW_USER_SRP_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH']),
      AccessTokenValidity: 60,
      IdTokenValidity: 60,
      RefreshTokenValidity: 43200,
      EnableTokenRevocation: true,
      RefreshTokenRotation: Match.objectLike({
        Feature: 'ENABLED',
      }),
    });
  });

  it('provisions DynamoDB single-table with 3 GSIs, TTL, and prod PITR/RETAIN', () => {
    const prodTemplate = synthStack('prod');

    prodTemplate.hasResource('AWS::DynamoDB::Table', {
      DeletionPolicy: 'Retain',
      Properties: {
        TableName: 'omni-main-prod',
        BillingMode: 'PAY_PER_REQUEST',
        KeySchema: [
          { AttributeName: 'PK', KeyType: 'HASH' },
          { AttributeName: 'SK', KeyType: 'RANGE' },
        ],
        TimeToLiveSpecification: {
          AttributeName: 'ttl',
          Enabled: true,
        },
        PointInTimeRecoverySpecification: {
          PointInTimeRecoveryEnabled: true,
        },
        GlobalSecondaryIndexes: Match.arrayWith([
          Match.objectLike({
            IndexName: 'GSI1',
            KeySchema: [
              { AttributeName: 'GSI1PK', KeyType: 'HASH' },
              { AttributeName: 'GSI1SK', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          }),
          Match.objectLike({
            IndexName: 'GSI2',
            KeySchema: [
              { AttributeName: 'GSI2PK', KeyType: 'HASH' },
              { AttributeName: 'GSI2SK', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          }),
          Match.objectLike({
            IndexName: 'GSI3',
            KeySchema: [
              { AttributeName: 'GSI3PK', KeyType: 'HASH' },
              { AttributeName: 'GSI3SK', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          }),
        ]),
      },
    });

    const devTemplate = synthStack('dev');
    devTemplate.hasResource('AWS::DynamoDB::Table', {
      DeletionPolicy: 'Delete',
      Properties: {
        TableName: 'omni-main-dev',
        PointInTimeRecoverySpecification: {
          PointInTimeRecoveryEnabled: false,
        },
      },
    });
  });

  it('provisions S3 content bucket with SSE-S3, BLOCK_ALL, lifecycle, and stage-specific CORS', () => {
    const devTemplate = synthStack('dev');

    devTemplate.hasResourceProperties('AWS::S3::Bucket', {
      BucketName: {
        'Fn::Join': ['', ['omni-content-dev-', { Ref: 'AWS::AccountId' }]],
      },
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          {
            ServerSideEncryptionByDefault: {
              SSEAlgorithm: 'AES256',
            },
          },
        ],
      },
      LifecycleConfiguration: {
        Rules: Match.arrayWith([
          Match.objectLike({
            AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 },
            Status: 'Enabled',
          }),
        ]),
      },
      CorsConfiguration: {
        CorsRules: [
          Match.objectLike({
            AllowedMethods: ['PUT', 'GET', 'HEAD'],
            AllowedOrigins: Match.arrayWith(['http://localhost:5173']),
          }),
        ],
      },
    });

    const prodTemplate = synthStack('prod');
    const prodBuckets = prodTemplate.findResources('AWS::S3::Bucket', {
      Properties: {
        CorsConfiguration: Match.anyValue(),
      },
    });
    const corsOrigins = Object.values(prodBuckets).flatMap(
      (b) => b.Properties.CorsConfiguration.CorsRules[0].AllowedOrigins,
    );
    expect(corsOrigins).not.toContain('http://localhost:5173');
  });

  it('provisions SQS ingest queue with DLQ and Node 22 ARM64 Lambdas', () => {
    const template = synthStack('prod');

    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'omni-ingest-dlq-prod',
      MessageRetentionPeriod: 1209600,
    });

    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'omni-ingest-prod',
      VisibilityTimeout: 180,
      RedrivePolicy: Match.objectLike({
        maxReceiveCount: 2,
      }),
    });

    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'omni-api-core-prod',
      Runtime: 'nodejs22.x',
      Architectures: ['arm64'],
      MemorySize: 256,
      Timeout: 10,
    });

    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'omni-url-ingest-prod',
      Runtime: 'nodejs22.x',
      Architectures: ['arm64'],
      MemorySize: 1024,
      Timeout: 30,
      ReservedConcurrentExecutions: 5,
    });

    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      BatchSize: 1,
      FunctionResponseTypes: ['ReportBatchItemFailures'],
    });

    template.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/lambda/omni-api-core-prod',
      RetentionInDays: 14,
    });
    template.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/aws/lambda/omni-url-ingest-prod',
      RetentionInDays: 14,
    });
  });

  it('provisions HTTP API Gateway v2 with Cognito JWT authorizer, unauthenticated health route, and throttling', () => {
    const template = synthStack('prod');

    template.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
      AuthorizerType: 'JWT',
      IdentitySource: ['$request.header.Authorization'],
    });

    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /api/v1/health',
      AuthorizationType: 'NONE',
    });

    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'ANY /api/v1/{proxy+}',
      AuthorizationType: 'JWT',
    });

    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: {
        ThrottlingRateLimit: 25,
        ThrottlingBurstLimit: 50,
      },
    });
  });

  it('provisions CloudFront distribution with OAC, SPA rewrite function, /assets/* and /api/* behaviors, and /config.json deployment', () => {
    const template = synthStack('prod');

    template.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
      OriginAccessControlConfig: Match.objectLike({
        OriginAccessControlOriginType: 's3',
        SigningBehavior: 'always',
        SigningProtocol: 'sigv4',
      }),
    });

    template.hasResourceProperties('AWS::CloudFront::Function', {
      Name: 'omni-spa-rewrite-prod',
      FunctionConfig: Match.objectLike({
        Runtime: 'cloudfront-js-2.0',
      }),
    });

    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: 'index.html',
        DefaultCacheBehavior: Match.objectLike({
          ViewerProtocolPolicy: 'redirect-to-https',
          FunctionAssociations: [
            Match.objectLike({
              EventType: 'viewer-request',
            }),
          ],
        }),
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({
            PathPattern: '/assets/*',
            ViewerProtocolPolicy: 'redirect-to-https',
          }),
          Match.objectLike({
            PathPattern: '/api/*',
            ViewerProtocolPolicy: 'redirect-to-https',
            AllowedMethods: [
              'GET',
              'HEAD',
              'OPTIONS',
              'PUT',
              'PATCH',
              'POST',
              'DELETE',
            ],
          }),
        ]),
      }),
    });

    template.hasResourceProperties('Custom::CDKBucketDeployment', {
      DistributionPaths: [
        '/index.html',
        '/sw.js',
        '/manifest.webmanifest',
        '/config.json',
      ],
    });
  });
});
