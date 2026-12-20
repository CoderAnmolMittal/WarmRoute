#!/usr/bin/env bash
# Deploy WarmRoute to your AWS account. Needs: AWS CLI (configured), AWS SAM CLI, Node.js 20+.
# The first run asks a few questions and saves them to samconfig.toml.
# When it asks for AdminEmails, enter your own email so you can verify shelters.
set -euo pipefail
cd "$(dirname "$0")/.."

STACK="${STACK:-warmroute}"
REGION="${AWS_REGION:-ap-south-1}"

sam build
if [ -f samconfig.toml ]; then sam deploy; else sam deploy --guided --stack-name "$STACK" --region "$REGION" --capabilities CAPABILITY_IAM; fi

out() { aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
BUCKET=$(out WebBucketName); DIST=$(out DistributionId); URL=$(out AppUrl)

aws s3 sync web/ "s3://$BUCKET/" --delete --region "$REGION"
aws cloudfront create-invalidation --distribution-id "$DIST" --paths '/*' >/dev/null

echo "Loading demo data..."
curl -fsS -X POST "$URL/api/demo/reset" >/dev/null || echo "(Demo data already loaded, or CloudFront is still starting.)"
echo
echo "WarmRoute is live at: $URL"
