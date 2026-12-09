import { CfnOutput, Stack } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { ApiConstruct } from './constructs/api-construct.js';
import { AuthConstruct } from './constructs/auth-construct.js';
import { DataConstruct } from './constructs/data-construct.js';
import { WebConstruct } from './constructs/web-construct.js';
import type { OmniStackProps } from './types.js';

export class OmniStack extends Stack {
  public readonly auth: AuthConstruct;
  public readonly data: DataConstruct;
  public readonly api: ApiConstruct;
  public readonly web: WebConstruct;

  constructor(scope: Construct, id: string, props: OmniStackProps) {
    super(scope, id, props);

    this.auth = new AuthConstruct(this, 'Auth', {
      stage: props.stage,
    });

    this.data = new DataConstruct(this, 'Data', {
      stage: props.stage,
    });

    this.api = new ApiConstruct(this, 'Api', {
      stage: props.stage,
      userPool: this.auth.userPool,
      userPoolClient: this.auth.userPoolClient,
      table: this.data.table,
      contentBucket: this.data.contentBucket,
      ingestQueue: this.data.ingestQueue,
    });

    this.web = new WebConstruct(this, 'Web', {
      stage: props.stage,
      httpApi: this.api.httpApi,
      userPoolId: this.auth.userPool.userPoolId,
      userPoolClientId: this.auth.userPoolClient.userPoolClientId,
      webDistPath: props.webDistPath,
    });

    const corsOrigins = [
      `https://${this.web.distribution.distributionDomainName}`,
      ...(props.stage === 'dev' ? ['http://localhost:5173'] : []),
      ...(props.extraCorsOrigins ?? []),
    ];
    this.data.configureContentCors(corsOrigins);

    new CfnOutput(this, 'Stage', {
      value: props.stage,
    });
    new CfnOutput(this, 'CloudFrontUrl', {
      value: `https://${this.web.distribution.distributionDomainName}`,
    });
    new CfnOutput(this, 'CloudFrontDistributionId', {
      value: this.web.distribution.distributionId,
    });
    new CfnOutput(this, 'ApiEndpoint', {
      value: this.api.httpApi.apiEndpoint,
    });
    new CfnOutput(this, 'UserPoolId', {
      value: this.auth.userPool.userPoolId,
    });
    new CfnOutput(this, 'UserPoolClientId', {
      value: this.auth.userPoolClient.userPoolClientId,
    });
    new CfnOutput(this, 'TableName', {
      value: this.data.table.tableName,
    });
    new CfnOutput(this, 'ContentBucketName', {
      value: this.data.contentBucket.bucketName,
    });
    new CfnOutput(this, 'WebBucketName', {
      value: this.web.webBucket.bucketName,
    });
    new CfnOutput(this, 'IngestQueueUrl', {
      value: this.data.ingestQueue.queueUrl,
    });
    new CfnOutput(this, 'IngestDlqUrl', {
      value: this.data.ingestDlq.queueUrl,
    });
  }
}
