# Grafana Cloud: monitoring and alerts (CloudWatch retired)

On December 1, 2026 the founder decided to retire CloudWatch and use Grafana Cloud's free plan
instead: stack `fondlake475` at https://fondlake475.grafana.net (US West, AWS `us-west-2`, Cloud
Free, no card). The founder's choices that day:

1. Lambda logs stay in CloudWatch Logs (Lambda writes them there itself) and are read from Grafana.
2. Grafana also checks `/health` from outside AWS every minute.
3. Alerts arrive by email and as Grafana IRM phone pushes.
4. Grafana's alerts were to run beside the CloudWatch alarms for a week. On December 2 the founder
   asked to remove the alarms as soon as everything was set up, so they went that day, once every
   check below had passed.

CloudWatch now holds only the Lambda log groups (and the EC2 numbers AWS records anyway, of which
Grafana reads CPU credits). It has no alarms, no SNS topics and no custom metrics.

## What replaced what

| CloudWatch (until December 2) | Grafana |
|---|---|
| 8 alarms on the health Lambda's numbers | The health Lambda sends its numbers to Grafana (`pantopus_backend_*`), and Grafana's uptime checks call `/health` from outside AWS. |
| 5 EC2 alarms (CPU, CPU credits, 3 status checks) | The shipper on each host sends CPU, memory, disk and pressure numbers. "Host silent" replaces the status checks; CPU credits exist only in CloudWatch, so Grafana reads that one number from it. |
| 24 job alarms (errors and missed runs, 12 Lambdas) | Every finished run sends `pantopus_job_failed` and `pantopus_job_last_run_timestamp_seconds`; Grafana alerts on a failed run and on a job that stops finishing runs. |
| Custom metrics (briefings, reminders, mail, alerts, no-bid nudges, jobs, seeder queue) | Sent to Grafana instead, named `pantopus_<namespace>_<metric>` (`Pantopus/Briefing` + `BriefingSent` → `pantopus_briefing_briefing_sent`). |
| SNS alarm emails | Grafana's "Pantopus" contact point: email, plus the IRM phone app. |
| 31 Lambda log groups | Stay; read in Grafana through the `cloudwatch` data source (Explore → cloudwatch → Logs). |

Free-plan use stays well inside its limits: each host sends about 1,150 series (of 10,000: about
275 for the host, 40 for its containers, 400 for its environment's database and 430 for the API's
and worker's own numbers), the Lambdas about 100, the two uptime checks about 87,000 runs a month
(of 100,000), and logs and traces a small part of 50 GB each (the app traces a quarter of
requests). On December 2 the stack had about 2,550 active series, with production's app numbers
still to come at the next promotion. Grafana reading CPU credits, EBS and network numbers and
Lambda logs from CloudWatch costs cents a month.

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
- Host numbers (`job="integrations/unix"`): CPU, memory, disk space and disk activity, load,
  pressure, swap and out-of-memory kills (`node_vmstat_oom_kill`), and the EC2 network card's
  traffic, TCP and UDP counters and TCP connection states, from the host's `/proc`, `/sys` and file
  systems mounted read-only, labeled `environment` and `instance` (the host name).
- Container numbers (`job="integrations/cadvisor"`, from cAdvisor inside the shipper): each
  `pantopus-*` container's CPU, memory, Docker health check (`container_health_state`: 1 healthy,
  0 unhealthy or starting, -1 none) and start time (a change means Docker restarted it), labeled
  `container`, `service` (api, worker, proxy or shipper) and `container_id`. cAdvisor keeps the name
  a container started with, so the live API, started as `pantopus-backend-next`, is labeled
  `pantopus-backend`. The kernel log cAdvisor reads out-of-memory kills from is closed to the
  shipper; the host's `node_vmstat_oom_kill` counts them instead (the API and worker have no memory
  limit of their own, so a kill is the host running out).
- Database numbers (`job="supabase"`): each host reads its own environment's Supabase metrics
  endpoint (`<SUPABASE_URL>/customer/v1/privileged/metrics`) once a minute: Postgres (connections,
  `max_connections_connection_count`, transactions, cache hits, deadlocks, database size,
  replication), the PgBouncer and Supavisor poolers, PostgREST's pool, Auth's request counts and the
  database VM's CPU, memory, disk and network. Histogram buckets, Go runtime internals and request
  body sizes stay behind (about 1,100 series a scrape, 400 kept). The shipper copies only
  `SUPABASE_URL` (as its host name) and `SUPABASE_SERVICE_ROLE_KEY` from the host's backend env file
  into `~/pantopus/log-shipper/database/` (folder 700, files 600) on every run; the key is read from
  that file at each scrape, never put in the shipper's environment or printed. Without both values
  the database numbers are off.
- The API's and worker's own numbers (`job="pantopus-app"`): the shipper reads
  `http://<container's bridge address>:9464/metrics` of the live `pantopus-backend` and
  `pantopus-worker` containers (and their `-staging` forms) once a minute: request time by Express
  route pattern and status class, database calls, Socket.IO connections, the pg-boss queue, cron runs
  and Node.js. The port is never published on the host. Labels: `service` (api or worker),
  `container`, and `instance` set to the container name, so a release keeps the same series.
- Traces: `scripts/deploy/backend.sh` starts the API and worker with
  `OTEL_EXPORTER_OTLP_ENDPOINT=http://172.17.0.1:4318`, Docker's bridge address, where the shipper
  receives OTLP over HTTP (it listens on no other address). Before Tempo it drops `/health` spans
  and strips personal details as it does for logs: query strings, client addresses, `enduser.*`,
  sign-in and cookie headers, and email addresses, JWTs and bearer tokens in any attribute, event or
  span name. It sends them to the stack's Tempo (`tempo-prod-40-prod-us-west-0.grafana.net:443`, user
  `1899677`; `GRAFANA_CLOUD_TRACES_URL` and `_USER` in the key file override them) with the same
  token, whose `pantopus-hosts` policy has had `traces:write` since December 2. The app samples a
  quarter of requests; the free plan allows 50 GB of traces a month.

The shipper runs as the host user in Docker's group, with a read-only file system, no Linux
capabilities, no published ports, 256 MB of memory and half a CPU at most. It shares the host's
network (so the network numbers are the host's and it reaches the containers' bridge addresses; its
web page listens on the host's `127.0.0.1:12345` and its trace receiver on `172.17.0.1:4318` only)
and the host's cgroup tree (for the container numbers), and reads Docker's small,
world-readable `image/overlay2/layerdb/mounts` files, which cAdvisor needs to recognize a container;
the rest of Docker's directory stays closed to it. Through Docker's socket it could control the
host, which is why it is pinned to one image digest like the release image.

## The Lambdas

[`src/utils/grafana_metrics.py`](../pantopus-seeder/src/utils/grafana_metrics.py) sends a line to
Grafana when a job finishes, when the health Lambda probes, and wherever a job sent a custom
CloudWatch metric. It reads `GRAFANA_METRICS_URL`, `GRAFANA_METRICS_USER` and
`GRAFANA_METRICS_TOKEN` from the seeder's Secrets Manager secret; without them, or if Grafana can't
be reached, it sends nothing and the job runs as before. A crash counts as a failed run and is
still raised; a timeout sends nothing, which the missed-run alert catches.

## The alerts

[`scripts/grafana/apply-grafana.mjs`](../scripts/grafana/apply-grafana.mjs) holds all 49 rules, in
the Grafana folder "Pantopus": backend health (8), hosts (6), jobs (24: failed and stopped running,
for each of the 12 Lambdas), uptime (3: each API from outside AWS, and certificates expiring within
14 days), database (2), containers (3) and app (3). Each CloudWatch alarm that
`pantopus-seeder/deploy/template.yaml` had until December 2 has its rule here. The **Grafana
Alerts** workflow applies them after every change merged to `dev`, and on demand; it replaces the
folder's rule groups as a whole, so change the script, not the rules in Grafana. Alerts are grouped
by rule and environment and repeat every four hours while firing.

The database, container and app rules (added December 2) read what the shipper sends:

| Rule | Fires when | No data |
|---|---|---|
| Database connections near the limit | open Postgres connections over 80% of `max_connections` for 10 minutes | OK: the next rule covers it |
| Database numbers missing | no successful read of Supabase's metrics endpoint for 15 minutes | OK: a silent host has its own alert |
| Container restarted | Docker restarted a `pantopus-*` container (same container ID, new start time) in the last 10 minutes; releases start new containers and do not count | OK |
| Container unhealthy | the API's or worker's Docker health check has not passed for 5 minutes | OK |
| Out-of-memory kill | the host's kernel killed a process for memory in the last 10 minutes | OK |
| API server errors | over 5% of API requests answered 5xx in the last 10 minutes, with at least 30 requests, for 5 minutes | OK: no requests or no errors |
| API route slow | one route's p95 request time over 2 seconds in the last 15 minutes, with at least 20 requests, for 15 minutes (one alert per route) | OK |
| Business listings missing | the API has had no business listings file open for two hours | OK: a server that sends no numbers has its own alert |
| Business listings out of date | the file in use was built over 40 days ago (a new one comes each month) | OK |
| No room for the next business listings | under 21 GB free on the listings' volume for two days | OK |
| App numbers missing | the shipper read the API's or worker's numbers within the last day but not for 15 minutes, while the host reports | OK: an environment whose app never served them stays quiet |

Restart and out-of-memory alerts clear by themselves ten minutes later. The request thresholds
suit today's traffic: production served about 6,600 API requests on December 1 (about 45 every ten
minutes), and its logs showed at most four requests a day over 2 seconds on any one route. The API
counts Docker's own `/health` checks (every five seconds) as requests; the app alerts and the
dashboards' request panels leave that route out, since "API down" and the uptime checks cover it.

## The dashboards

Five dashboards in the "Pantopus" folder, each with an Environment picker (production or staging)
and links to the others. They are the JSON files in
[`scripts/grafana/dashboards/`](../scripts/grafana/dashboards), which the same workflow uploads
(replacing the dashboard of the same UID) after every change to them merged to `dev`:

| Dashboard | What it answers |
|---|---|
| Pantopus · Overview (`pantopus-overview`) | Is it up (uptime check, 7-day uptime), the golden signals (requests, 5xx share, p95 request time, saturation), failed jobs, restarts, out-of-memory kills, the alerts firing, and error log lines. |
| Pantopus · API (`pantopus-api`) | Requests, errors and p95 by Express route, a table of every route over the time range, database calls by kind, Socket.IO connections, the Node.js processes (event loop, CPU, memory, GC), failed or slow request traces, and API error logs. |
| Pantopus · Database (`pantopus-database`) | Connections against `max_connections` and by role, the poolers and PostgREST's pool, transactions, rows, cache hit ratio, long transactions, deadlocks, size, WAL and wraparound, the database VM, and Supabase Auth. |
| Pantopus · Hosts and containers (`pantopus-hosts`) | The EC2 host (CPU, memory, disk, pressure, network, TCP), each container's CPU, memory, health and restarts, the shipper's own throttling and memory, and CPU credits, CPU, EBS burst balance, disk traffic and network from CloudWatch (both hosts in each panel). |
| Pantopus · Jobs (`pantopus-jobs`) | Each scheduled Lambda's last run and failures, briefings, reminders, mail notices and alerts sent, the worker's pg-boss queue and cron runs, failed job traces and worker error logs. |

To change a dashboard, edit it in Grafana, then Share → Export → Save to file (keep "Export for
sharing externally" off, so the data source UIDs stay as they are), and replace its JSON file here.
The panels use the data sources by UID: `grafanacloud-prom`, `grafanacloud-logs`,
`grafanacloud-traces` and the `cloudwatch` source (`fg60nyq70gyrka`). The CloudWatch panels name
both hosts' instance IDs (production `i-0e2c5c6441718bc4c`, staging `i-098be25e875daf170`); a
replaced host needs its new ID there and in the CPU-credit alert.

## What is set up (December 1–2, 2026)

- **Grafana Cloud:** stack `fondlake475` on the free plan. The `cloudwatch` data source (Connections →
  Data sources) uses Grafana Assume Role in `us-west-2` with the production seeder stack's
  `GrafanaCloudWatchReadRole`; Grafana's account `008923505280` and external ID `1947609` are in
  `pantopus-seeder/deploy/samconfig.toml`. The uptime checks `pantopus-api-production` and
  `pantopus-api-staging` (Testing & synthetics → Synthetics) run once a minute from Ohio, with their
  own alerts off because the rules above cover them.
- **Keys:** access policies `pantopus-hosts` (logs, metrics and traces write) and `pantopus-lambdas` (metrics
  write), and the service account `pantopus-alerts` (Admin). Their tokens are in
  `~/pantopus/grafana-cloud.env` on both hosts, in the `GRAFANA_METRICS_*` keys of
  `pantopus/seeder/staging` and `pantopus/seeder/production`, and in the `GRAFANA_ALERTS_TOKEN`
  GitHub secret (with the `PANTOPUS_ALERT_EMAIL` secret and the `GRAFANA_URL` variable).
  `PANTOPUS_ALERT_EMAIL` is the founder's Grafana login: Grafana Cloud emails only members of the
  organization, so the Gmail address the AWS alarms use was refused. To email another address,
  invite it to the organization first.
- **Alerts:** applied December 2 at 05:07 UTC; all 41 evaluated with none firing. The "Pantopus"
  contact point sends email and the Grafana IRM integration "Pantopus", whose default route
  triggers the "Pantopus" escalation chain (notify the founder by their default method).
- **Production seeder stack:** deployed from `dev` on December 2, which also shipped the seeder
  changes on `master` since November 3 (curator posting off, as decided November 14). The staging
  seeder stack still runs its October 7 template with every schedule off, so staging jobs send
  nothing; deploying it with `samconfig.toml`'s staging line would switch seven job groups on.
- **CloudWatch alarms retired** December 2, the same day, at the founder's word ("let's do remove it
  now actually if everything is set up, only move if everything is set up"). Checked first: all 41
  rules evaluating with none firing; a test notification delivered by email and through IRM (the
  escalation chain emailed the founder); the only CloudWatch alarms in ALARM were three with
  actions off for switched-off jobs; both hosts have EC2's default automatic recovery, which the
  system-status alarm's recover action duplicated. Production jobs that are switched on count as
  having run at 05:00 UTC December 2 in the missed-run rules, so the two daily jobs that had not yet
  reported were covered from the start.

## Rotating a key

Create a new token for the policy (or service account) in Grafana, then run
`scripts/grafana/install-keys.sh` on a Mac with the hosts' SSH keys, AWS credentials and `gh`. It asks
for all three tokens at hidden prompts and puts each where it belongs; the shippers restart with the
new key, and a Lambda that Grafana turns away reads the secret again on its next run. Delete the old
token in Grafana afterwards.

## Phone pushes

Install the Grafana IRM app and sign in to `fondlake475`. The "Pantopus" contact point sends email and
the Grafana IRM integration; IRM's escalation chain notifies you by your default method (push once the
app is connected).

## Turning it off

- Host logs and numbers: delete `~/pantopus/grafana-cloud.env` on the host; the next release or
  rollback removes the shipper.
- Lambdas: remove the three `GRAFANA_METRICS_*` keys from the secret.
- Alerts: delete the `GRAFANA_ALERTS_TOKEN` secret and the "Pantopus" folder in Grafana.
- CloudWatch access: remove the two Grafana values from `samconfig.toml` and deploy the stack.
