# Deploy WarmRoute to your AWS account from Windows PowerShell.
# Needs: AWS CLI (run `aws configure` first), AWS SAM CLI, Node.js 20+.
# The first run asks a few questions and saves the answers to samconfig.toml.
# When it asks for AdminEmails, enter your own email so you can verify shelters.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$Stack = if ($env:STACK) { $env:STACK } else { 'warmroute' }
$Region = if ($env:AWS_REGION) { $env:AWS_REGION } else { 'ap-south-1' }

# A first deploy that failed leaves the stack in ROLLBACK_COMPLETE, which can't be updated. Remove it first.
$ErrorActionPreference = 'Continue'
$Status = aws cloudformation describe-stacks --stack-name $Stack --region $Region --query 'Stacks[0].StackStatus' --output text 2>&1
$ErrorActionPreference = 'Stop'
if ("$Status" -eq 'ROLLBACK_COMPLETE') {
  Write-Host 'Removing the earlier failed attempt (takes a minute)...'
  aws cloudformation delete-stack --stack-name $Stack --region $Region
  aws cloudformation wait stack-delete-complete --stack-name $Stack --region $Region
}

sam build
if ($LASTEXITCODE -ne 0) { throw 'sam build failed' }
if (Test-Path samconfig.toml) { sam deploy } else { sam deploy --guided --stack-name $Stack --region $Region --capabilities CAPABILITY_IAM }
if ($LASTEXITCODE -ne 0) { throw 'sam deploy failed' }

function Get-Output($Key) {
  aws cloudformation describe-stacks --stack-name $Stack --region $Region --query "Stacks[0].Outputs[?OutputKey=='$Key'].OutputValue" --output text
}
$Url = Get-Output 'AppUrl'
$Bucket = Get-Output 'WebBucketName'
$Dist = Get-Output 'DistributionId'

# Only when deployed with UseCloudFront=true. Otherwise the site is served by the API function itself.
if ($Bucket -and $Bucket -ne 'None') {
  aws s3 sync web/ "s3://$Bucket/" --delete --region $Region
  aws cloudfront create-invalidation --distribution-id $Dist --paths '/*' | Out-Null
}

Write-Host 'Loading demo data and tonight''s forecast...'
try { Invoke-RestMethod -Method Post -Uri "$Url/api/demo/reset" | Out-Null } catch { Write-Host '(Demo data already loaded. Fine to ignore.)' }

Write-Host ''
Write-Host "WarmRoute is live at: $Url"
