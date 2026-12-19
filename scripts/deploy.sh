#!/usr/bin/env bash
# Deploy WarmRoute to your AWS account. Needs: AWS CLI (configured), SAM CLI, Node 20+.
# First run asks a few questions (stack name, region) and saves them to samconfig.toml.
set -euo pipefail
cd "$(dirname "$0")/.."

STACK="${STACK:-warmroute}"
REGION="${AWS_REGION:-ap-south-1}"

sam build
if [ -f samconfig.toml ]; then
  sam deploy
else
  sam deploy --guided --stack-name "$STACK" --region "$REGION" --capabilities CAPABILITY_IAM
fi

out() { aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }

BUCKET=$(out WebBucketName)
DIST=$(out DistributionId)
URL=$(out AppUrl)

aws s3 sync web/ "s3://$BUCKET/" --delete --region "$REGION"
aws cloudfront create-invalidation --distribution-id "$DIST" --paths '/*' >/dev/null

echo "Loading demo data and tonight's forecast..."
curl -fsS -X POST "$URL/api/demo/reset" >/dev/null || echo "(reset failed; CloudFront may still be deploying, retry in a few minutes)"
curl -fsS -X POST "$URL/api/weather/refresh" >/dev/null || true

echo
echo "WarmRoute is live at: $URL"
