# Grafana Cloud: retiring CloudWatch

On December 1, 2026 the founder decided to retire CloudWatch and use Grafana Cloud's free plan
instead: stack `fondlake475` at https://fondlake475.grafana.net (US West, AWS `us-west-2`, Cloud
Free, no card). The founder's choices that day:

1. Lambda logs stay in CloudWatch Logs (Lambda writes them there itself) and are read from Grafana.
2. Grafana also checks `/health` from outside AWS every minute.
3. Alerts arrive by email and as Grafana IRM phone pushes.
4. Grafana's alerts run beside the CloudWatch alarms for a week; then one last pull request removes
   the alarms, the SNS topic and the custom CloudWatch metrics.

## What replaces what

| CloudWatch today | Grafana |
|---|---|
| 8 alarms on the health Lambda's numbers | The health Lambda also sends its numbers to Grafana (`pantopus_backend_*`), and Grafana's uptime checks call `/health` from outside AWS. |
| 5 EC2 alarms (CPU, CPU credits, 3 status checks) | The shipper on each host sends CPU, memory, disk and pressure numbers. "Host silent" replaces the status checks; CPU credits exist only in CloudWatch, so Grafana reads that one number from it. |
| 24 job alarms (errors and missed runs, 12 Lambdas) | Every finished run sends `pantopus_job_failed` and `pantopus_job_last_run_timestamp_seconds`; Grafana alerts on a failed run and on a job that stops finishing runs. |
| Custom metrics (briefings, reminders, mail, jobs, seeder queue) | Sent to Grafana as well, named `pantopus_<namespace>_<metric>` (`Pantopus/Briefing` + `BriefingSent` → `pantopus_briefing_briefing_sent`). |
| SNS alarm emails | Grafana's "Pantopus" contact point: email, plus the IRM phone app. |
| 31 Lambda log groups | Stay; read in Grafana through the `cloudwatch` data source (Explore → cloudwatch → Logs). |

Free-plan use stays well inside its limits: each host sends about 300 series (of 10,000), the
Lambdas about 100, the two uptime checks about 87,000 runs a month (of 100,000), and logs a small
part of 50 GB. Grafana reading CPU credits and Lambda logs from CloudWatch costs cents a month.

## The hosts

[`scripts/deploy/log-shipper.sh`](../scripts/deploy/log-shipper.sh) runs after every release and
rollback (from `scripts/deploy/remote.sh`). It does nothing until the key file below exists, and a
failure there never holds back or undoes a release.

- Logs shipped: containers named `pantopus-backend`, `pantopus-worker` and `pantopus-backend-proxy`
  (and their `-staging`, `-next` and `-previous` forms), labeled `environment`, `service` (api,
  worker or proxy) and `container`. Nothing else on the host.
- Logs dropped: Docker's own `/health` checks every five seconds, and on a first start anything
  older than a day.
- Stripped before sending: email addresses, `phone`/`phoneNumber`/`dateOfBirth` values, JWTs and
  bearer tokens become `[email]`, `[redacted]` or `[jwt]`; IPv4 addresses lose their last number
  (`203.0.113.0`), and an IPv6 address in a log line's `ip` field keeps only its first three groups.
- Host numbers: CPU, memory, disk space and disk activity, load, pressure and swap, from the host's
  `/proc`, `/sys` and file systems mounted read-only, labeled `environment` and `instance` (the
  host name).

The shipper runs as the host user in Docker's group, with a read-only file system, no Linux
capabilities, no published ports, 256 MB of memory and half a CPU at most. Through Docker's socket
it could control the host, which is why it is pinned to one image digest like the release image.

## The Lambdas

[`src/utils/grafana_metrics.py`](../pantopus-seeder/src/utils/grafana_metrics.py) sends a line to
Grafana when a job finishes, when the health Lambda probes, and wherever a job sent a custom
CloudWatch metric. It reads `GRAFANA_METRICS_URL`, `GRAFANA_METRICS_USER` and
`GRAFANA_METRICS_TOKEN` from the seeder's Secrets Manager secret; without them, or if Grafana can't
be reached, it sends nothing and the job runs as before. A crash counts as a failed run and is
still raised; a timeout sends nothing, which the missed-run alert catches.

## The alerts

[`scripts/grafana/apply-alerts.mjs`](../scripts/grafana/apply-alerts.mjs) holds all 41 rules, in
the Grafana folder "Pantopus": backend health (8), hosts (6), jobs (24: failed and stopped running,
for each of the 12 Lambdas) and uptime (3: each API from outside AWS, and certificates expiring within 14 days). Each matches a CloudWatch alarm in
`pantopus-seeder/deploy/template.yaml` where one exists. The **Grafana Alerts** workflow applies
them after every change merged to `dev`, and on demand; it replaces the folder's rule groups as a
whole, so change the script, not the rules in Grafana. Alerts are grouped by rule and environment
and repeat every four hours while firing.

## Your steps

Done December 1: the stack, on the free plan; the `cloudwatch` data source (Connections → Data
sources → cloudwatch: Grafana Assume Role, `us-west-2`; Grafana's account `008923505280`, external
ID `1947609`, both already in `pantopus-seeder/deploy/samconfig.toml`); and the two uptime checks
(Testing & synthetics → Synthetics: `pantopus-api-production` on `https://api.pantopus.com/health`
and `pantopus-api-staging` on `https://staging-api.pantopus.com/health`, once a minute from Ohio,
with the checks' own alerts off because the rules below cover them).

1. **The read-only role.** Deploy the production seeder stack as usual
   (`sam build && sam deploy --config-env prod`); the change set adds `GrafanaCloudWatchReadRole`.
   Copy the stack output `GrafanaCloudWatchRoleArn` into the data source's **Assume Role ARN**,
   then **Save & test**.
2. **The hosts' key.** At grafana.com → your organization → **Access Policies**, create a policy
   `pantopus-hosts` for the `fondlake475` stack with **logs: write** and **metrics: write**, then
   **Add token** and copy it. On the staging host:

   ```bash
   umask 077 && nano ~/pantopus/grafana-cloud.env
   ```

   ```text
   GRAFANA_CLOUD_LOGS_URL=https://logs-prod-021.grafana.net/loki/api/v1/push
   GRAFANA_CLOUD_LOGS_USER=1905382
   GRAFANA_CLOUD_METRICS_URL=https://prometheus-prod-67-prod-us-west-0.grafana.net/api/prom/push
   GRAFANA_CLOUD_METRICS_USER=3819429
   GRAFANA_CLOUD_TOKEN=<the token>
   ```

   The next release starts the shipper; to start it now, run **Rollback Backend** with the running
   digest. Check Grafana → Explore → Logs: `{environment="staging"}`. Then the production host.
3. **The Lambdas' key.** Another policy, `pantopus-lambdas`, with **metrics: write** only, and a
   token for it. In AWS Secrets Manager, add three keys to `pantopus/seeder/staging` and
   `pantopus/seeder/production`: `GRAFANA_METRICS_URL` =
   `https://prometheus-prod-67-prod-us-west-0.grafana.net`, `GRAFANA_METRICS_USER` = `3819429`,
   `GRAFANA_METRICS_TOKEN` = the token. Then deploy both seeder stacks so the Lambdas run this code.
4. **The alerts' key.** In Grafana: Administration → Users and access → Service accounts → **Add
   service account** `pantopus-alerts`, role **Admin**, then **Add service account token**. In
   GitHub (repository → Settings → Secrets and variables → Actions): secrets `GRAFANA_ALERTS_TOKEN`
   (the token) and `PANTOPUS_ALERT_EMAIL` (where alarm emails go today), and the variable
   `GRAFANA_URL` = `https://fondlake475.grafana.net`. Then Actions → **Grafana Alerts** → Run
   workflow on `dev`. Do this after steps 2 and 3, or the "host silent" rules fire at once.
5. **Phone pushes.** Install the Grafana IRM app and sign in to `fondlake475`. In Grafana: Alerts &
   IRM → IRM → Integrations → **New integration** → Grafana Alerting, connected to the **Pantopus**
   contact point, with an escalation that notifies you.
6. **A week side by side.** Both CloudWatch and Grafana alert during that week. Then one pull
   request removes the CloudWatch alarms, the SNS topics, the RunFailures metric and the custom
   metrics, and their permissions; Lambda log groups and the read-only role stay. The EC2 system
   status alarm also starts EC2's automatic host recovery: t3 hosts recover by default, which that
   pull request confirms before removing it.

## Turning it off

- Host logs and numbers: delete `~/pantopus/grafana-cloud.env` on the host; the next release or
  rollback removes the shipper.
- Lambdas: remove the three `GRAFANA_METRICS_*` keys from the secret.
- Alerts: delete the `GRAFANA_ALERTS_TOKEN` secret and the "Pantopus" folder in Grafana.
- CloudWatch access: remove the two Grafana values from `samconfig.toml` and deploy the stack.
