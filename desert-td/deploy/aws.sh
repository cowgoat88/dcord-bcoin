#!/bin/bash
# Puts Dune Bastion on AWS under your own domain, or updates it. Run it in AWS CloudShell, or anywhere
# with the AWS CLI signed in:
#   ./deploy/aws.sh play.example.com            first time: creates everything; later: updates the game
#   ./deploy/aws.sh play.example.com logs       the server's latest messages
#   ./deploy/aws.sh play.example.com remove     deletes the server and its address, keeps the results
# The region is the one the AWS CLI uses. To pick another: AWS_REGION=eu-central-1 ./deploy/aws.sh ...
set -euo pipefail
DOMAIN=${1:-} WHAT=${2:-deploy}
fail() { echo "$*" >&2; exit 1; }
[[ $DOMAIN =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || fail "Usage: $0 play.example.com [logs|remove]   (lower case, without https://)"
command -v aws >/dev/null || fail "The AWS CLI is missing. AWS CloudShell has it ready: https://console.aws.amazon.com/cloudshell"
export AWS_PAGER=""
REGION=${AWS_REGION:-${AWS_DEFAULT_REGION:-$(aws configure get region || true)}}
[ -n "$REGION" ] || fail "No region is set. Run: AWS_REGION=us-east-1 $0 $DOMAIN"
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
ACCOUNT=$(aws sts get-caller-identity --query Account --output text) || fail "The AWS CLI is not signed in."
STACK=dune-${DOMAIN//./-}
BUCKET=dune-bastion-$ACCOUNT-$REGION-$(printf %s "$DOMAIN" | cksum | cut -d' ' -f1)
HERE=$(cd "$(dirname "$0")/.." && pwd)

status() { aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || true; }
output() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
remote() { # runs a command on the server and prints what it says
  local id state params
  params=$(printf '{"commands":["%s"]}' "$1")
  id=$(aws ssm send-command --instance-ids "$(output Server)" --document-name AWS-RunShellScript --parameters "$params" --query Command.CommandId --output text)
  for _ in $(seq 100); do
    sleep 3
    state=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$(output Server)" --query Status --output text 2>/dev/null || echo Pending)
    case $state in Pending|InProgress|Delayed) ;; *) break ;; esac
  done
  aws ssm get-command-invocation --command-id "$id" --instance-id "$(output Server)" --query '[StandardOutputContent,StandardErrorContent]' --output text
  [ "$state" = Success ]
}

NOW=$(status)
if [ "$WHAT" = logs ]; then remote "journalctl -u dune -u caddy -n 60 --no-pager"; exit; fi
if [ "$WHAT" = remove ]; then
  [ -n "$NOW" ] || fail "Nothing is deployed for $DOMAIN in $REGION."
  read -rp "Delete the server for $DOMAIN? Results stay in the bucket $BUCKET. Type yes: " OK; [ "$OK" = yes ] || exit 1
  remote "systemctl start dune-backup.service" || fail "The last results could not be backed up, so nothing was deleted. See: $0 $DOMAIN logs"
  aws cloudformation delete-stack --stack-name "$STACK"; aws cloudformation wait stack-delete-complete --stack-name "$STACK"; echo "Deleted."; exit
fi
[ "$WHAT" = deploy ] || fail "Unknown: $WHAT"
case $NOW in
  ""|CREATE_COMPLETE) ;;
  ROLLBACK_COMPLETE) echo "Clearing a first attempt that failed..."; aws cloudformation delete-stack --stack-name "$STACK"; aws cloudformation wait stack-delete-complete --stack-name "$STACK"; NOW= ;;
  *) fail "The stack $STACK is in state $NOW. Look at it in the CloudFormation console first." ;;
esac

echo "Uploading the game..."
if ! aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  if [ "$REGION" = us-east-1 ]; then aws s3api create-bucket --bucket "$BUCKET" >/dev/null; else aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null; fi
  aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
fi
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
tar -czf "$TMP/app.tgz" -C "$HERE" --exclude=node_modules --exclude=server/data index.html js server deploy
aws s3 cp --only-show-errors "$TMP/app.tgz" "s3://$BUCKET/code/app.tgz"

if [ -n "$NOW" ]; then
  echo "Updating the server. Matches being played end now..."
  remote "cd /root/dune && aws s3 cp --only-show-errors s3://$BUCKET/code/app.tgz app.tgz && rm -rf src && mkdir src && tar -xzf app.tgz -C src && bash src/deploy/setup.sh $DOMAIN $BUCKET"
else
  # The hosted zone is the longest one that the domain ends with.
  ZONE="" NAME=$DOMAIN
  while [[ $NAME == *.* ]]; do
    ZONE=$(aws route53 list-hosted-zones-by-name --dns-name "$NAME." --query "HostedZones[?Name=='$NAME.' && Config.PrivateZone==\`false\`].Id | [0]" --output text)
    if [ "$ZONE" = None ]; then ZONE=""; fi
    if [ -n "$ZONE" ]; then break; fi
    NAME=${NAME#*.}
  done
  ZONE=${ZONE#/hostedzone/}
  if [ -n "$ZONE" ]; then
    TAKEN=$(aws route53 list-resource-record-sets --hosted-zone-id "$ZONE" --query "ResourceRecordSets[?Name=='$DOMAIN.' && (Type=='A' || Type=='AAAA' || Type=='CNAME')].Type" --output text)
    [ -z "$TAKEN" ] || fail "$DOMAIN already points somewhere ($TAKEN record in Route 53). Choose another name or delete that record first."
  fi
  [ "$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'length(Vpcs)' --output text)" = 1 ] || fail "This region has no default network. Create it with: aws ec2 create-default-vpc"
  echo "Creating the server (about three minutes)..."
  aws cloudformation deploy --stack-name "$STACK" --template-file "$HERE/deploy/stack.yaml" --capabilities CAPABILITY_IAM --parameter-overrides "Domain=$DOMAIN" "Bucket=$BUCKET" "ZoneId=$ZONE"
  if [ -z "$ZONE" ]; then
    echo; echo "$DOMAIN is not in Route 53. Where the domain is managed, add this record:"; echo "    type A, name $DOMAIN, value $(output Address)"; echo "The site opens by itself once the record is live. Certificates are automatic."; exit
  fi
fi
echo "Waiting for https://$DOMAIN ..."
for _ in $(seq 90); do if curl -fsS -m 5 "https://$DOMAIN/health" 2>/dev/null; then echo; echo "Ready: https://$DOMAIN"; exit; fi; sleep 5; done
fail "It does not answer yet. New DNS records can take a while; look again in some minutes, or see: $0 $DOMAIN logs"
