# Omni

Omni is a personal, installable, offline-capable PWA for saving, organizing, and reading URLs (clean reader mode) and PDFs with synced reading progress across phone and laptop. It runs entirely on AWS serverless infrastructure managed via AWS CDK v2.

## Monorepo Layout

```text
omni/
├── packages/shared/   # Shared TS domain types, Zod schemas, ULID/URL helpers, DDB & S3 key builders, /api/v1 contracts
├── services/api/      # AWS Lambda handlers (api-core, url-ingest)
├── apps/web/          # Vite + React 19 PWA shell (loads runtime /config.json)
├── infra/cdk/         # AWS CDK v2 OmniStack (Auth, Data, Api, Web constructs)
├── scripts/           # Operational helpers (Cognito single-user provisioning)
└── .github/workflows/ # CI validation and OIDC-based AWS deployment
```

## Prerequisites

- Node.js `>= 22.0.0`
- pnpm `>= 10.0.0` (managed via `corepack enable`)
- AWS CLI v2 (only required for manual deployments and Cognito user provisioning)

## Local Development

```bash
# Install dependencies
pnpm install

# Build all packages (@omni/shared -> @omni/api, @omni/web, @omni/cdk)
pnpm build

# Run static checks and tests
pnpm lint
pnpm typecheck
pnpm test

# Synthesize CDK CloudFormation template locally
pnpm --filter @omni/cdk synth -c stage=dev

# Start the web dev server (http://localhost:5173)
pnpm dev
```

## One-Time AWS OIDC & CDK Setup

Deployments run from GitHub Actions via AWS IAM OIDC with zero long-lived AWS access keys.

1. **Bootstrap CDK** in your AWS account and target region (once per account/region):

```bash
npx aws-cdk bootstrap aws://<ACCOUNT_ID>/<REGION>
```

2. **Create the GitHub OIDC identity provider** in IAM (if not already present in the account):
   - Provider URL: `https://token.actions.githubusercontent.com`
   - Audience: `sts.amazonaws.com`

3. **Create IAM role `omni-github-deploy-role`** with trust policy restricted to this repository's `main` branch:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "repo:ajitalapati/omni:ref:refs/heads/main"
        }
      }
    }
  ]
}
```

4. **Attach a minimal policy** allowing the role to assume the CDK bootstrap roles (`cdk-hnb659fds-*`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "sts:AssumeRole",
      "Resource": "arn:aws:iam::<ACCOUNT_ID>:role/cdk-hnb659fds-*"
    }
  ]
}
```

5. **Configure GitHub repository settings**:
   - Secret `AWS_DEPLOY_ROLE_ARN`: `arn:aws:iam::<ACCOUNT_ID>:role/omni-github-deploy-role`
   - Variable `AWS_REGION` (optional, defaults to `us-east-1`): your target AWS region

Pushing to `main` or running the **Deploy** workflow manually will build `@omni/shared` and `@omni/web` and deploy `OmniStack-prod` (or `OmniStack-dev`).

## Single-User Cognito Provisioning

In v1, Cognito self-sign-up is disabled (`selfSignUpEnabled: false`). After the first deployment of `OmniStack-prod`, create your user account once:

```bash
./scripts/create-user.sh --email you@example.com --stage prod --region us-east-1
```

The script resolves `UserPoolId` from the deployed `OmniStack-<stage>` CloudFormation outputs, prompts for a permanent password (minimum 12 characters, including uppercase, lowercase, and a digit) without echoing it to the terminal, creates the user with `email_verified=true`, and sets the permanent password.

## Architecture Notes

- **Tenant isolation**: All API handlers read `userId` exclusively from API Gateway's verified Cognito JWT `sub` claim. All DynamoDB `PK`s are prefixed with `USER#<userId>` and all S3 keys with `users/<userId>/`.
- **Same-origin API**: CloudFront routes `/*` to the private S3 Web Bucket via OAC and `/api/*` to HTTP API Gateway v2.
- **Runtime frontend config**: CDK generates `/config.json` in the Web Bucket on deploy so `apps/web` builds remain environment-agnostic and cache config locally for offline boot.
