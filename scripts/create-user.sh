#!/usr/bin/env bash
set -euo pipefail

# Provision the initial Omni Cognito user (v1 single-user mode: selfSignUpEnabled=false).
# Usage:
#   ./scripts/create-user.sh --email you@example.com [--stage prod] [--region us-east-1] [--user-pool-id us-east-1_XXXX]

STAGE="prod"
REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}"
EMAIL="${OMNI_EMAIL:-}"
USER_POOL_ID="${OMNI_USER_POOL_ID:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --email)
      EMAIL="$2"
      shift 2
      ;;
    --stage)
      STAGE="$2"
      shift 2
      ;;
    --region)
      REGION="$2"
      shift 2
      ;;
    --user-pool-id)
      USER_POOL_ID="$2"
      shift 2
      ;;
    -h|--help)
      sed -n '3,6p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if ! command -v aws >/dev/null 2>&1; then
  echo "Error: AWS CLI ('aws') is required." >&2
  exit 1
fi

if [[ -z "$EMAIL" ]]; then
  read -r -p "Email address for Omni user: " EMAIL
fi

if [[ -z "$EMAIL" ]]; then
  echo "Error: --email is required." >&2
  exit 1
fi

if [[ -z "$USER_POOL_ID" ]]; then
  STACK_NAME="OmniStack-${STAGE}"
  echo "Looking up UserPoolId from CloudFormation stack ${STACK_NAME} (${REGION})..."
  USER_POOL_ID="$(aws cloudformation describe-stacks \
    --region "$REGION" \
    --stack-name "$STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" \
    --output text)"
fi

if [[ -z "$USER_POOL_ID" || "$USER_POOL_ID" == "None" ]]; then
  echo "Error: Could not resolve UserPoolId. Deploy OmniStack-${STAGE} first or pass --user-pool-id." >&2
  exit 1
fi

read -r -s -p "Permanent password (min 12 chars, upper, lower, digit): " PASSWORD
echo
read -r -s -p "Confirm password: " PASSWORD_CONFIRM
echo

if [[ "$PASSWORD" != "$PASSWORD_CONFIRM" ]]; then
  echo "Error: Passwords do not match." >&2
  exit 1
fi

if [[ ${#PASSWORD} -lt 12 ]]; then
  echo "Error: Password must be at least 12 characters." >&2
  exit 1
fi

echo "Creating user ${EMAIL} in User Pool ${USER_POOL_ID} (${REGION})..."
if aws cognito-idp admin-get-user \
  --region "$REGION" \
  --user-pool-id "$USER_POOL_ID" \
  --username "$EMAIL" >/dev/null 2>&1; then
  echo "User already exists; updating permanent password..."
else
  aws cognito-idp admin-create-user \
    --region "$REGION" \
    --user-pool-id "$USER_POOL_ID" \
    --username "$EMAIL" \
    --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true \
    --message-action SUPPRESS >/dev/null
fi

aws cognito-idp admin-set-user-password \
  --region "$REGION" \
  --user-pool-id "$USER_POOL_ID" \
  --username "$EMAIL" \
  --password "$PASSWORD" \
  --permanent

unset PASSWORD PASSWORD_CONFIRM

echo "Done. User ${EMAIL} is ready to sign in to Omni (${STAGE})."
