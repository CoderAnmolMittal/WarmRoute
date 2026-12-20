#!/usr/bin/env bash
# Deploy WarmRoute to your AWS account. Needs: AWS CLI (configured), AWS SAM CLI, Node.js 20+.
# The first run asks a few questions and saves them to samconfig.toml.
# When it asks for AdminEmails, enter your own email so you can verify shelters.
set -euo pipefail
cd "$(dirname "$0")/.."

STACK="${STACK:-warmroute}"
REGION="${AWS_REGION:-ap-south-1}"

status=$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || true)
if [ "$status" = "ROLLBACK_COMPLETE" ]; then
  echo "Removing the earlier failed attempt..."
  aws cloudformation delete-stack --stack-name "$STACK" --region "$REGION"
  aws cloudformation wait stack-delete-complete --stack-name "$STACK" --region "$REGION"
fi

sam build
if [ -f samconfig.toml ]; then sam deploy; else sam deploy --guided --stack-name "$STACK" --region "$REGION" --capabilities CAPABILITY_IAM; fi

out() { aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
BUCKET=$(out WebBucketName); DIST=$(out DistributionId); URL=$(out AppUrl)

# Only with UseCloudFront=true. Otherwise the API function serves the site itself.
if [ -n "$BUCKET" ] && [ "$BUCKET" != "None" ]; then
  aws s3 sync web/ "s3://$BUCKET/" --delete --region "$REGION"
  aws cloudfront create-invalidation --distribution-id "$DIST" --paths '/*' >/dev/null
fi

echo "Loading demo data..."
curl -fsS -X POST "$URL/api/demo/reset" >/dev/null || echo "(Demo data already loaded, fine to ignore.)"
echo
echo "WarmRoute is live at: $URL"
