# Grafana Cloud: backend logs and CloudWatch dashboards

Added December 1, 2026. CloudWatch keeps every alarm and the alarm emails. Grafana Cloud adds two
things CloudWatch does badly or not at all:

1. **The backend's own logs, searchable.** The API, worker and proxy on each EC2 host log to
   Docker's local files (five 20 MB files per container), which roll over and need SSH to read.
   A small shipper, Grafana Alloy, sends them to Grafana Cloud Logs.
2. **Dashboards over CloudWatch.** Grafana reads the existing CloudWatch metrics, alarms and
   Pantopus Lambda logs through a read-only AWS role. Nothing moves out of CloudWatch.

Grafana Cloud's free tier covers this: 50 GB of logs a month and 10,000 metric series, kept 14 days.
Grafana reading CloudWatch is billed by AWS as API calls (`GetMetricData` per metric requested, Logs
Insights per GB scanned); with dashboards refreshing once a minute or less often that is cents a month.

## What leaves the host

[`scripts/deploy/log-shipper.sh`](../scripts/deploy/log-shipper.sh) runs after every release and
rollback (from `scripts/deploy/remote.sh`). It does nothing until the key file below exists, and a
failure there never holds back or undoes a release.

- Shipped: containers named `pantopus-backend`, `pantopus-worker` and `pantopus-backend-proxy`
  (and their `-staging`, `-next` and `-previous` forms), labeled `environment` (production or
  staging), `service` (api, worker or proxy) and `container`. Nothing else on the host.
- Dropped: Docker's own `/health` checks every five seconds, and on a first start anything older
  than a day.
- Stripped before sending: email addresses, `phone`/`phoneNumber`/`dateOfBirth` values, JWTs and
  bearer tokens become `[email]`, `[redacted]` or `[jwt]`; IPv4 addresses lose their last number
  (`203.0.113.0`), and an IPv6 address in a log line's `ip` field keeps only its first three groups.
- Kept: user and request IDs, paths (bearer links are already cut by the backend's logger), user
  agents, error messages.

The shipper runs as the host user in Docker's group, with a read-only file system, no Linux
capabilities, no published ports, 256 MB of memory and half a CPU at most. It can read every
container's logs through Docker's socket, which is why it is pinned to one image digest like the
release image.

## Your steps

Staging first, then production. Each step says where to click.

1. **Create the Grafana Cloud stack.** Sign up at grafana.com (free), and create a stack in a US
   region. One stack serves both environments.
2. **Make a key that can only send logs.** In the Grafana Cloud portal (grafana.com → My Account →
   your stack), open **Loki → Details**. Copy the **URL** (it ends in `/loki/api/v1/push`) and the
   **User** number. Under **Security → Access Policies**, create a policy with the single scope
   `logs:write`, then a token for it, and copy the token.
3. **Put the key on the staging host.** SSH in and run:

   ```bash
   umask 077 && nano ~/pantopus/grafana-cloud.env
   ```

   Paste these three lines with your values, save, and check that `ls -l` shows `-rw-------`:

   ```text
   GRAFANA_CLOUD_LOGS_URL=https://logs-prod-XXX.grafana.net/loki/api/v1/push
   GRAFANA_CLOUD_LOGS_USER=123456
   GRAFANA_CLOUD_LOGS_TOKEN=glc_...
   ```

4. **Start the shipper.** The next staging release starts it. To start it now, run **Rollback
   Backend** for staging with the running digest (the same image, so nothing else changes), or from
   a checkout: `ssh <staging host> 'bash -s' < scripts/deploy/log-shipper.sh`. It prints
   `Log shipping updated.`; a bad key or URL prints Alloy's last lines and removes the shipper.
5. **Check it.** In Grafana: **Explore → Logs** data source, query `{environment="staging"}`.
   Lines from `api` and `worker` should appear within a minute. Then repeat steps 3–5 on the
   production host.
6. **Connect CloudWatch.** In Grafana: **Connections → Add new connection → CloudWatch**. Set
   **Authentication Provider** to **Grafana Assume Role** and the default region to `us-west-2`.
   The page shows Grafana's AWS account ID and your external ID; copy both.
7. **Create the read-only role.** Add both values to the production line in
   `pantopus-seeder/deploy/samconfig.toml` (`GrafanaAccountId=<12 digits>
   GrafanaExternalId=<value>`) in a pull request into `dev` (an agent can open it from the two
   values), so later deploys keep the role. Then deploy the production seeder
   stack as usual (`sam build && sam deploy --config-env prod`). The change set should add only
   `GrafanaCloudWatchReadRole`. Neither value is a secret: only Grafana's AWS account can use the
   role, and only with that external ID. Leave the staging stack's values empty; one role reads
   both environments.
8. **Finish the data source.** Copy the stack output `GrafanaCloudWatchRoleArn` into **Assume Role
   ARN**, then **Save & test**. The data source's **Dashboards** tab imports ready-made EC2 and
   Lambda dashboards.

The role can read CloudWatch metrics and alarms in the account, list log groups, and query only the
`/aws/lambda/pantopus-*` log groups. It cannot change anything.

## Turning it off

- Logs: delete `~/pantopus/grafana-cloud.env` on the host; the next release or rollback removes
  the shipper (or run the script as in step 4).
- CloudWatch access: remove the two values from `samconfig.toml` and deploy the stack; the role is
  deleted.
- Then delete the stack in Grafana Cloud.
