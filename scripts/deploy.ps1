# Deploy WarmRoute to your AWS account from Windows PowerShell.
# Needs: AWS CLI (run `aws configure` first), AWS SAM CLI, Node.js 20+.
# The first run asks a few questions and saves the answers to samconfig.toml.
# When it asks for AdminEmails, enter your own email so you can verify shelters.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$Stack = if ($env:STACK) { $env:STACK } else { 'warmroute' }
$Region = if ($env:AWS_REGION) { $env:AWS_REGION } else { 'ap-south-1' }

sam build
if ($LASTEXITCODE -ne 0) { throw 'sam build failed' }
if (Test-Path samconfig.toml) { sam deploy } else { sam deploy --guided --stack-name $Stack --region $Region --capabilities CAPABILITY_IAM }
if ($LASTEXITCODE -ne 0) { throw 'sam deploy failed' }

function Get-Output($Key) {
  aws cloudformation describe-stacks --stack-name $Stack --region $Region --query "Stacks[0].Outputs[?OutputKey=='$Key'].OutputValue" --output text
}
$Bucket = Get-Output 'WebBucketName'
$Dist = Get-Output 'DistributionId'
$Url = Get-Output 'AppUrl'

aws s3 sync web/ "s3://$Bucket/" --delete --region $Region
aws cloudfront create-invalidation --distribution-id $Dist --paths '/*' | Out-Null

Write-Host 'Loading demo data and tonight''s forecast...'
try { Invoke-RestMethod -Method Post -Uri "$Url/api/demo/reset" | Out-Null } catch { Write-Host '(Demo data already loaded, or CloudFront is still starting. Fine to ignore.)' }

Write-Host ''
Write-Host "WarmRoute is live at: $Url"
