#!/usr/bin/env bash
# Puts Pantopus's three Grafana Cloud tokens where they are used (docs/grafana-cloud.md):
#   1. pantopus-hosts token   -> ~/pantopus/grafana-cloud.env on the staging and production
#                                hosts, then starts each host's shipper
#   2. pantopus-lambdas token -> GRAFANA_METRICS_* keys in pantopus/seeder/{staging,production}
#   3. pantopus-alerts token  -> the GRAFANA_ALERTS_TOKEN GitHub secret
# You paste each token at a hidden prompt. Nothing is printed, logged or kept on this Mac.
# Run it again to rotate the tokens. Needs the hosts' SSH keys at the paths below, AWS
# credentials that can write the seeder secrets, and gh signed in to the repository.
set -Eeuo pipefail

REPO=$(cd "$(dirname "$0")/../.." && pwd)
GITHUB_REPO=WangPantopus/amber-lattice-4729
# Only a host whose key is already in ~/.ssh/known_hosts, whatever ~/.ssh/config says.
SSH_OPTS=(-o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o LogLevel=ERROR)
HOSTS=(
  "staging 52.33.104.201 $HOME/.config/pantopus/credentials/pantopus-staging-ec2-20261102"
  "production 52.40.196.166 $HOME/.ssh/test_1.pem"
)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077

ask() {
  local prompt=$1 prefix=$2 value
  while true; do
    read -r -s -p "$prompt" value; echo >&2
    value=${value//[[:space:]]/}
    [[ "$value" == "$prefix"* && ${#value} -gt 20 ]] && { printf '%s' "$value"; return; }
    echo "  That doesn't look right (it should start with $prefix). Copy it again and paste." >&2
  done
}

echo "Grafana Cloud keys for Pantopus. Paste each token when asked; the screen stays blank."
echo
HOSTS_TOKEN=$(ask "1/3  pantopus-hosts token (glc_...): " glc_)
LAMBDAS_TOKEN=$(ask "2/3  pantopus-lambdas token (glc_...): " glc_)
ALERTS_TOKEN=$(ask "3/3  pantopus-alerts service account token (glsa_...): " glsa_)
echo

echo "== The hosts: key file, then start the shipper"
for entry in "${HOSTS[@]}"; do
  read -r env host key <<< "$entry"
  printf '%s\n' \
    'GRAFANA_CLOUD_LOGS_URL=https://logs-prod-021.grafana.net/loki/api/v1/push' \
    'GRAFANA_CLOUD_LOGS_USER=1905382' \
    'GRAFANA_CLOUD_METRICS_URL=https://prometheus-prod-67-prod-us-west-0.grafana.net/api/prom/push' \
    'GRAFANA_CLOUD_METRICS_USER=3819429' \
    'GRAFANA_CLOUD_TRACES_URL=tempo-prod-40-prod-us-west-0.grafana.net:443' \
    'GRAFANA_CLOUD_TRACES_USER=1899677' \
    "GRAFANA_CLOUD_TOKEN=$HOSTS_TOKEN" |
    ssh -i "$key" "${SSH_OPTS[@]}" "ec2-user@$host" \
      'umask 077 && cat > ~/pantopus/grafana-cloud.env.new && chmod 600 ~/pantopus/grafana-cloud.env.new && mv ~/pantopus/grafana-cloud.env.new ~/pantopus/grafana-cloud.env'
  printf '  %s (%s): key file written; ' "$env" "$host"
  ssh -i "$key" "${SSH_OPTS[@]}" "ec2-user@$host" "bash -s -- $env" < "$REPO/scripts/deploy/log-shipper.sh"
done

echo "== The Lambdas: three keys in each seeder secret"
for env in staging production; do
  aws secretsmanager get-secret-value --secret-id "pantopus/seeder/$env" --query SecretString --output text |
    GRAFANA_TOKEN="$LAMBDAS_TOKEN" python3 -c '
import json, os, sys
secret = json.load(sys.stdin)
secret.update(
    GRAFANA_METRICS_URL="https://prometheus-prod-67-prod-us-west-0.grafana.net",
    GRAFANA_METRICS_USER="3819429",
    GRAFANA_METRICS_TOKEN=os.environ["GRAFANA_TOKEN"],
)
json.dump(secret, sys.stdout)' > "$work/secret.json"
  aws secretsmanager put-secret-value --secret-id "pantopus/seeder/$env" \
    --secret-string "file://$work/secret.json" >/dev/null
  rm -f "$work/secret.json"
  echo "  pantopus/seeder/$env: GRAFANA_METRICS_URL, _USER and _TOKEN set"
done

echo "== GitHub: the alerts token"
printf '%s' "$ALERTS_TOKEN" | gh secret set GRAFANA_ALERTS_TOKEN --repo "$GITHUB_REPO"
echo "  GRAFANA_ALERTS_TOKEN set in $GITHUB_REPO"

unset HOSTS_TOKEN LAMBDAS_TOKEN ALERTS_TOKEN
echo
echo "Done. Check Grafana → Explore that logs, host numbers and job reports still arrive."
