import * as cdk from 'aws-cdk-lib';
import { OmniStack } from '../lib/omni-stack.js';
import type { OmniStage } from '../lib/types.js';

const app = new cdk.App();

const rawStage = String(app.node.tryGetContext('stage') ?? 'dev');
if (rawStage !== 'dev' && rawStage !== 'prod') {
  throw new Error(
    `Invalid CDK context stage "${rawStage}". Expected "dev" or "prod".`,
  );
}
const stage: OmniStage = rawStage;

const extraCorsRaw = app.node.tryGetContext('extraCorsOrigins');
const extraCorsOrigins =
  typeof extraCorsRaw === 'string' && extraCorsRaw.trim().length > 0
    ? extraCorsRaw
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
    : undefined;

const account = process.env.CDK_DEFAULT_ACCOUNT;
const region = process.env.CDK_DEFAULT_REGION ?? 'us-east-1';

new OmniStack(app, `OmniStack-${stage}`, {
  stage,
  extraCorsOrigins,
  ...(account ? { env: { account, region } } : {}),
  tags: {
    Project: 'Omni',
    Stage: stage,
    ManagedBy: 'CDK',
  },
});
