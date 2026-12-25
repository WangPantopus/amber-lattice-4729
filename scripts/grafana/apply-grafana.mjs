#!/usr/bin/env node
// Puts Pantopus's alert rules and dashboards into Grafana Cloud (docs/grafana-cloud.md).
// The rules replaced the CloudWatch alarms on December 2, 2026 (one rule per alarm, plus
// host, uptime and certificate checks CloudWatch never had); the dashboards are the JSON
// files in scripts/grafana/dashboards/. Both live in the "Pantopus" folder and are
// replaced on every run, so these files are the record: change them, not Grafana.
//
//   GRAFANA_URL=https://fondlake475.grafana.net GRAFANA_TOKEN=... \
//   PANTOPUS_ALERT_EMAIL=you@example.com node scripts/grafana/apply-grafana.mjs
//
// GRAFANA_TOKEN is a Grafana service account token (Admin). PANTOPUS_ALERT_EMAIL
// is used only when the "Pantopus" contact point doesn't exist yet, and must be
// the email of a member of the Grafana organization (Grafana Cloud emails only
// members). An existing contact point, with the IRM integration that Grafana IRM
// added to it, is left alone.
// --dry-run prints the rule groups and dashboard titles without calling Grafana.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dashboardDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dashboards');
const dashboards = fs.readdirSync(dashboardDir).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(fs.readFileSync(path.join(dashboardDir, f), 'utf8')));

const dryRun = process.argv.includes('--dry-run');
const grafanaUrl = (process.env.GRAFANA_URL || 'https://fondlake475.grafana.net').replace(/\/$/, '');
const token = process.env.GRAFANA_TOKEN;
const folderUid = 'pantopus';
const contactPoint = 'Pantopus';
// The production EC2 host (Pantopus-backend, 52.40.196.166).
const productionInstanceId = 'i-0e2c5c6441718bc4c';
// Production jobs that are switched on count as having finished a run at this moment
// (the December 2 deploy that made them report), so one that never reports, or stays
// silent past the 7-day window, still alerts.
const productionBaseline = Date.UTC(2026, 11, 2, 5, 0) / 1000;

const minutes = (n) => n * 60;
const hours = (n) => n * 3600;

// Each scheduled Lambda: what it does, how long without a finished run is too long (the
// old CloudWatch missed-run window plus five minutes of grace), and whether its schedule is
// on in production (the prod line of pantopus-seeder/deploy/samconfig.toml). Change the last
// column when a production switch changes, or the rule will say a stopped job is missing.
const jobs = [
  ['briefing-scheduler', 'morning and evening briefings, including the night-before pickup push', minutes(20), true],
  ['home-reminders', 'due-day task reminders', minutes(65), true],
  ['mail-notifications', 'urgent mail and the daily mail summary', minutes(20), true],
  ['alert-checker', 'weather and safety alerts', minutes(35), true],
  ['briefing-cleanup', 'daily briefing housekeeping', hours(48) + minutes(5), true],
  ['job-trigger', 'payment and maintenance jobs', hours(3) + minutes(5), true],
  ['seeder-fetcher', 'local news fetching for Around you', hours(6) + minutes(5), true],
  ['seeder-poster', 'curator posting', hours(3) + minutes(5), false],
  ['seeder-discovery', 'news source discovery', hours(48) + minutes(5), true],
  ['no-bid-nudge', 'no-bid gig nudges', hours(12) + minutes(5), false],
  ['seeder-sports-national-fetcher', 'national sports news fetching', hours(6) + minutes(5), false],
  ['seeder-sports-poster', 'national sports posting', hours(24) + minutes(5), false],
];

const logsHint = 'Logs: Grafana → Explore → cloudwatch → Logs, log group /aws/lambda/pantopus-<name>-<environment>.';

function promRule({ uid, title, expr, op, threshold, noData = 'OK', pendingFor = '0s', summary, description, range = 600 }) {
  return {
    uid,
    title,
    condition: 'C',
    data: [
      { refId: 'A', relativeTimeRange: { from: range, to: 0 }, datasourceUid: '${prometheus}',
        model: { refId: 'A', expr, instant: true, range: false } },
      { refId: 'C', datasourceUid: '__expr__',
        model: { refId: 'C', type: 'threshold', expression: 'A', conditions: [{ evaluator: { type: op, params: [threshold] } }] } },
    ],
    noDataState: noData,
    execErrState: 'Error',
    for: pendingFor,
    labels: { pantopus: 'true' },
    annotations: { summary, description },
  };
}

const backend = (name) => `pantopus_backend_${name}{environment="production"}`;
// API request times from the API process itself (backend/utils/metrics.js), by method, route and status class.
const requests = 'pantopus_http_request_duration_seconds';

const groups = {
  // The health Lambda's numbers (production only, once a minute).
  'backend-health': [
    promRule({ uid: 'pantopus-api-health', title: 'API down', expr: `sum_over_time(${backend('api_healthy')}[3m])`,
      op: 'lt', threshold: 2, noData: 'Alerting', summary: 'Production API /health failed or the monitor stopped',
      description: 'Public API /health failed or monitoring stopped for two of three minutes. Check the database alert to tell an API-host failure from a database failure.' }),
    promRule({ uid: 'pantopus-database-health', title: 'Database down', expr: `sum_over_time(${backend('database_healthy')}[3m])`,
      op: 'lt', threshold: 2, noData: 'Alerting', summary: 'Production database probe failed or the monitor stopped',
      description: 'Direct Supabase database HEAD query failed or monitoring stopped for two of three minutes. Independent of the backend host; no user rows returned.' }),
    promRule({ uid: 'pantopus-property-index-health', title: 'Property index unreadable',
      expr: `count_over_time(${backend('property_index_healthy')}[5m]) - sum_over_time(${backend('property_index_healthy')}[5m])`,
      op: 'gt', threshold: 2, summary: 'The API could not read its property index',
      description: 'The API could not read its property index for three of five minutes, or a live county is missing from its state file. Homes keep their stored copies; new addresses say Looking up.' }),
    promRule({ uid: 'pantopus-database-telemetry', title: 'Database telemetry missing',
      expr: `sum_over_time(${backend('telemetry_healthy')}[3m])`, op: 'lt', threshold: 1, noData: 'Alerting',
      summary: 'Database resource numbers stopped', description: 'Database resource telemetry failed or the monitor stopped for three minutes. Do not read missing samples as healthy.' }),
    promRule({ uid: 'pantopus-database-memory', title: 'Database memory low',
      expr: `quantile_over_time(0.5, ${backend('memory_available_percent')}[5m])`, op: 'lt', threshold: 10,
      summary: 'Database VM memory below 10%', description: 'Available database VM memory below 10 percent in three of five minutes. Review swap, I/O wait and queue load before sizing compute.' }),
    promRule({ uid: 'pantopus-database-io-wait', title: 'Database waiting on disk',
      expr: `quantile_over_time(0.5, ${backend('io_wait_percent')}[5m])`, op: 'gt', threshold: 25,
      summary: 'Database CPU over 25% waiting for I/O', description: 'Database CPU spent over 25 percent waiting for I/O in three of five minutes.' }),
    promRule({ uid: 'pantopus-api-latency', title: 'API slow',
      expr: `quantile_over_time(0.5, ${backend('api_latency_ms')}[5m])`, op: 'gt', threshold: 1000,
      summary: 'API readiness probe over 1 second', description: 'API readiness probe took over 1 second in three of five minutes. Compare the database probe; this is not user-request p95.' }),
    promRule({ uid: 'pantopus-database-latency', title: 'Database slow',
      expr: `quantile_over_time(0.5, ${backend('database_latency_ms')}[5m])`, op: 'gt', threshold: 1000,
      summary: 'Database probe over 1 second', description: 'Direct database HEAD probe took over 1 second in three of five minutes. Review repeated queries, connections, memory and I/O before resizing.' }),
  ],

  // The EC2 hosts, from the shipper on each (scripts/deploy/log-shipper.sh).
  hosts: [
    promRule({ uid: 'pantopus-host-cpu', title: 'Host CPU high',
      expr: '100 * (1 - avg by (environment) (rate(node_cpu_seconds_total{job="integrations/unix",mode="idle"}[5m])))',
      op: 'gt', threshold: 80, pendingFor: '15m', summary: 'Backend host CPU over 80%',
      description: 'Backend host CPU averaged over 80 percent for 15 minutes. Compare API latency and worker activity before changing capacity.' }),
    promRule({ uid: 'pantopus-host-memory', title: 'Host memory low',
      expr: '100 * min by (environment) (node_memory_MemAvailable_bytes{job="integrations/unix"} / node_memory_MemTotal_bytes{job="integrations/unix"})',
      op: 'lt', threshold: 10, pendingFor: '5m', summary: 'Backend host memory below 10%',
      description: 'Less than 10 percent of the backend host memory has been available for five minutes.' }),
    promRule({ uid: 'pantopus-host-disk', title: 'Host disk nearly full',
      expr: '100 * min by (environment) (node_filesystem_avail_bytes{job="integrations/unix",mountpoint="/"} / node_filesystem_size_bytes{job="integrations/unix",mountpoint="/"})',
      op: 'lt', threshold: 10, pendingFor: '10m', summary: 'Backend host disk below 10% free',
      description: 'The backend host root disk has had less than 10 percent free for ten minutes. Releases stop pulling images when the disk is short.' }),
    ...['production', 'staging'].map((environment) => promRule({
      uid: `pantopus-host-silent-${environment}`, title: `Host silent (${environment})`,
      expr: `absent_over_time(node_uname_info{job="integrations/unix",environment="${environment}"}[5m])`,
      op: 'gt', threshold: 0, summary: `The ${environment} backend host stopped reporting`,
      description: 'No numbers from the backend host for five minutes: the host, its network or the shipper is down. Replaces the EC2 status checks; check the API alert and the EC2 console.' })),
    {
      uid: 'pantopus-host-cpu-credits',
      title: 'Host CPU credits low',
      condition: 'C',
      data: [
        { refId: 'A', relativeTimeRange: { from: 1800, to: 0 }, datasourceUid: '${cloudwatch}',
          model: { refId: 'A', region: 'us-west-2', namespace: 'AWS/EC2', metricName: 'CPUCreditBalance',
            dimensions: { InstanceId: [productionInstanceId] }, statistic: 'Minimum', period: '300',
            matchExact: true, metricQueryType: 0, metricEditorMode: 0, queryMode: 'Metrics', id: '', expression: '' } },
        { refId: 'B', datasourceUid: '__expr__', model: { refId: 'B', type: 'reduce', expression: 'A', reducer: 'last' } },
        { refId: 'C', datasourceUid: '__expr__',
          model: { refId: 'C', type: 'threshold', expression: 'B', conditions: [{ evaluator: { type: 'lt', params: [24] } }] } },
      ],
      noDataState: 'OK',
      execErrState: 'Error',
      for: '15m',
      labels: { pantopus: 'true' },
      annotations: { summary: 'Production host has fewer than 24 CPU credits',
        description: 'The burstable production host has had fewer than 24 CPU credits for 15 minutes (read from CloudWatch, the only source). Check credit mode and surplus-credit charges.' },
    },
  ],

  // Every finished run of a scheduled Lambda (src/utils/run_metrics.py).
  jobs: jobs.flatMap(([fn, what, missedAfter, onInProduction]) => [
    promRule({ uid: `failed-${fn}`, title: `${fn} failed`,
      expr: fn === 'alert-checker'
        // Two runs in a row: a failure in each of the last two ten-minute windows.
        ? `(sum by (environment) (sum_over_time(pantopus_job_failed{function="${fn}"}[10m])) > 0) and (sum by (environment) (sum_over_time(pantopus_job_failed{function="${fn}"}[10m] offset 10m)) > 0)`
        : `sum by (environment) (sum_over_time(pantopus_job_failed{function="${fn}"}[15m]))`,
      op: 'gt', threshold: 0, range: 1800, summary: `pantopus-${fn} failed`,
      description: `A run of pantopus-${fn} crashed or reported a caught failure: ${what}. Quiet days are successful runs. ${logsHint}` }),
    promRule({ uid: `missed-${fn}`, title: `${fn} stopped running`,
      expr: `time() - max by (environment) (max_over_time(pantopus_job_last_run_timestamp_seconds{function="${fn}"}[7d])${
        onInProduction ? ` or label_replace(vector(${productionBaseline}), "environment", "production", "", "")` : ''})`,
      op: 'gt', threshold: missedAfter, range: hours(24 * 7), summary: `pantopus-${fn} has not finished a run`,
      description: `No finished run of pantopus-${fn} (${what}) for longer than its schedule allows. Check its schedule, invocation permissions, throttles, timeouts and logs. In staging, and for jobs switched off in production, it stops alerting after seven days. ${logsHint}` }),
  ]),

  // Grafana uptime checks (Testing & synthetics → Synthetics), once a minute from Ohio.
  uptime: [
    ...['production', 'staging'].map((environment) => promRule({
      uid: `pantopus-uptime-${environment}`, title: `API unreachable from outside AWS (${environment})`,
      expr: `max_over_time(probe_success{job="pantopus-api-${environment}"}[150s])`,
      op: 'lt', threshold: 1, noData: 'Alerting', summary: `${environment} /health failed twice in a row from outside AWS`,
      description: 'Grafana\'s uptime check could not get a healthy /health answer twice in a row. If the inside-AWS API alert is quiet, suspect DNS, TLS or the network path.' })),
    promRule({ uid: 'pantopus-tls-expiry', title: 'API certificate expiring',
      expr: '(min by (job) (probe_ssl_earliest_cert_expiry{job=~"pantopus-api-.*"}) - time()) / 86400',
      op: 'lt', threshold: 14, summary: 'An API TLS certificate expires within 14 days',
      description: 'The certificate the uptime check saw expires in under 14 days. Check the certificate renewal for that API host.' }),
  ],

  // The database, from Supabase's metrics endpoint, read by each host's shipper for its own
  // environment. Missing numbers are OK here: "Database numbers missing" says when they stop.
  database: [
    promRule({ uid: 'pantopus-database-connections', title: 'Database connections near the limit',
      expr: '100 * max by (environment) (pg_stat_database_num_backends{job="supabase"}) / max by (environment) (max_connections_connection_count{job="supabase"})',
      op: 'gt', threshold: 80, pendingFor: '10m', summary: 'Postgres has more than 80% of its connections open',
      description: 'More than 80 percent of max_connections have been open for ten minutes; at the limit new connections fail. Check the API and worker database calls, the poolers, PostgREST\'s pool and long transactions on the Pantopus · Database dashboard.' }),
    promRule({ uid: 'pantopus-database-numbers-missing', title: 'Database numbers missing',
      expr: 'max by (environment) (max_over_time(up{job="supabase"}[5m]))', op: 'lt', threshold: 1, pendingFor: '10m',
      summary: 'The host has not read the database\'s numbers for 15 minutes',
      description: 'The shipper could not read Supabase\'s metrics endpoint, so the database connections alert cannot fire. A changed service-role key reaches the shipper with the next release; run scripts/deploy/log-shipper.sh on the host to pick it up sooner. If the whole host is silent, its own alert fires instead.' }),
  ],

  // Containers on the hosts (cAdvisor in the shipper) and the hosts' out-of-memory kills.
  containers: [
    promRule({ uid: 'pantopus-container-restarted', title: 'Container restarted',
      expr: 'sum by (environment, container) (changes(container_start_time_seconds{job="integrations/cadvisor",container=~"pantopus-.+"}[10m]))',
      op: 'gt', threshold: 0, summary: 'Docker restarted a Pantopus container',
      description: 'A container stopped and Docker started it again: a crash, an out-of-memory kill, a host restart, or a failed release restoring the previous container. Releases start new containers and do not count. Check the container\'s logs and the Pantopus · Hosts and containers dashboard. Clears ten minutes later.' }),
    promRule({ uid: 'pantopus-container-unhealthy', title: 'Container unhealthy',
      expr: 'max by (environment, container) (max_over_time(container_health_state{job="integrations/cadvisor",service=~"api|worker"}[5m]))',
      op: 'lt', threshold: 1, summary: 'The API or worker has failed its Docker health check for five minutes',
      description: 'Docker\'s health check (scripts/healthcheck.js or scripts/worker-healthcheck.js) has not passed for five minutes. The worker has no outside check, so this is the alert that notices a stuck worker. Check its logs; Docker does not restart an unhealthy container by itself.' }),
    promRule({ uid: 'pantopus-host-oom-kill', title: 'Out-of-memory kill',
      expr: 'sum by (environment) (increase(node_vmstat_oom_kill{job="integrations/unix"}[10m]))',
      op: 'gt', threshold: 0, summary: 'The host killed a process because it ran out of memory',
      description: 'The kernel killed a process for memory. The API and worker have no memory limit of their own, so it was most likely one of them; "Container restarted" usually follows. Check memory by container on the Pantopus · Hosts and containers dashboard. Clears ten minutes later.' }),
  ],

  // The API's and worker's own numbers (job="pantopus-app", read by each host's shipper). Each rule
  // needs enough requests to mean something: production serves about 45 a ten-minute window.
  // Docker's /health checks (every five seconds) are left out: "API down" covers /health.
  app: [
    promRule({ uid: 'pantopus-api-server-errors', title: 'API server errors',
      expr: `100 * sum by (environment) (rate(${requests}_count{status_class="5xx",route!="/health"}[10m])) / sum by (environment) (rate(${requests}_count{route!="/health"}[10m]))`
        + ` and on (environment) sum by (environment) (increase(${requests}_count{route!="/health"}[10m])) >= 30`,
      op: 'gt', threshold: 5, pendingFor: '5m', summary: 'More than 5% of API requests failed with a server error',
      description: 'Over 5 percent of API requests in the last ten minutes answered 5xx, for five minutes, with at least 30 requests in the window. The Pantopus · API dashboard shows which routes; their traces and error logs say why.' }),
    promRule({ uid: 'pantopus-api-route-slow', title: 'API route slow',
      expr: `histogram_quantile(0.95, sum by (environment, method, route, le) (rate(${requests}_bucket{route!="/health"}[15m])))`
        + ` and on (environment, method, route) sum by (environment, method, route) (increase(${requests}_count{route!="/health"}[15m])) >= 20`,
      op: 'gt', threshold: 2, pendingFor: '15m', summary: 'An API route\'s p95 request time is over 2 seconds',
      description: 'One route\'s 95th-percentile request time has been over 2 seconds for 15 minutes, with at least 20 requests in the window (one alert per route). Buckets end at 1 and 3 seconds, so the value between them is an estimate. Check the route\'s traces and database calls on the Pantopus · API dashboard.' }),
    promRule({ uid: 'pantopus-app-numbers-missing', title: 'App numbers missing',
      expr: 'max by (environment, service) (max_over_time(up{job="pantopus-app"}[1d]))'
        + ' unless on (environment, service) max by (environment, service) (max_over_time(up{job="pantopus-app"}[5m])) == 1'
        + ' and on (environment) max by (environment) (max_over_time(up{job="integrations/unix"}[5m])) == 1',
      op: 'gt', threshold: 0, pendingFor: '10m', range: hours(25), summary: 'The API or worker stopped serving its numbers',
      description: 'The shipper read this process\'s numbers on port 9464 within the last day but not for 15 minutes, while the host itself reports: the process is gone, stuck, or no longer serves /metrics. Request and job alerts cannot fire meanwhile. An environment where the numbers never arrived stays quiet.' }),
    // The national business listings, one large file on the API server's own disk (backend/services/businessCatalog/watcher.js).
    promRule({ uid: 'pantopus-business-catalog-missing', title: 'Business listings missing',
      expr: 'max by (environment) (pantopus_business_catalog_rows{service="api"})', op: 'lt', threshold: 1, pendingFor: '2h',
      summary: 'The API has no business listings file',
      description: 'The API has had no business listings open for two hours, so the business map and its searches ask people to try again. Look for business_catalog.check_failed in the API\'s log: the bucket or its key, the disk, or a damaged file.' }),
    promRule({ uid: 'pantopus-business-catalog-old', title: 'Business listings out of date',
      expr: 'max by (environment) (pantopus_business_catalog_release_age_seconds{service="api"}) / 86400', op: 'gt', threshold: 40, pendingFor: '6h',
      summary: 'The business listings are over 40 days old',
      description: 'A new file is built on the 26th of each month. Look at the last run of the Business Catalog workflow (a refused build says why in its summary), then for business_catalog.check_failed in the API\'s log.' }),
    promRule({ uid: 'pantopus-business-catalog-disk', title: 'No room for the next business listings',
      expr: 'min by (environment) (pantopus_business_catalog_disk_free_bytes{service="api"} and pantopus_business_catalog_rows{service="api"} > 0) / 1e9', op: 'lt', threshold: 21, pendingFor: '48h',
      summary: 'Under 21 GB free for the next business listings',
      description: 'The next month\'s files need about 19 GB beside the ones in use, on the volume at /var/lib/pantopus/business-catalog. The files they replace are deleted a day later, so this has already waited two days.' }),
  ],
};

// Grafana Cloud answers 503 "Your instance is loading" for a while when nobody has used the stack for some time.
const startTries = 20;
const startWaitMs = Number(process.env.GRAFANA_START_WAIT_MS) || 15000;

async function grafana(method, path, body, tries = startTries) {
  const response = await fetch(`${grafanaUrl}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Disable-Provenance': 'true' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (response.status === 503 && /"code":\s*"Loading"/.test(text) && tries > 1) {
    if (tries === startTries) console.log('Grafana is starting; waiting for it.');
    await new Promise((resolve) => { setTimeout(resolve, startWaitMs); });
    return grafana(method, path, body, tries - 1);
  }
  if (!response.ok && response.status !== 404) throw new Error(`${method} ${path}: HTTP ${response.status} ${text.slice(0, 300)}`);
  return { status: response.status, json: text ? JSON.parse(text) : null };
}

function fill(value, uids) {
  return JSON.parse(JSON.stringify(value).replaceAll('${prometheus}', uids.prometheus).replaceAll('${cloudwatch}', uids.cloudwatch));
}

async function main() {
  if (dryRun) {
    console.log(JSON.stringify(groups, null, 2));
    console.log(dashboards.map((d) => `dashboard ${d.uid}: ${d.title} (${d.panels.length} panels)`).join('\n'));
    return;
  }
  if (!token) {
    console.log('::notice::GRAFANA_TOKEN is not set; no alert rules or dashboards were changed.');
    return;
  }
  const { json: sources } = await grafana('GET', '/api/datasources');
  const prometheus = sources.find((s) => s.type === 'prometheus' && /^grafanacloud-.+-prom$/.test(s.name));
  const cloudwatch = sources.find((s) => s.type === 'cloudwatch');
  if (!prometheus || !cloudwatch) throw new Error('Grafana needs its own Prometheus data source and the cloudwatch data source first.');
  const uids = { prometheus: prometheus.uid, cloudwatch: cloudwatch.uid };

  if ((await grafana('GET', `/api/folders/${folderUid}`)).status === 404) {
    await grafana('POST', '/api/folders', { uid: folderUid, title: 'Pantopus' });
  }

  const { json: points } = await grafana('GET', `/api/v1/provisioning/contact-points?name=${encodeURIComponent(contactPoint)}`);
  if (!points.length) {
    const email = process.env.PANTOPUS_ALERT_EMAIL;
    if (!email) throw new Error('Set PANTOPUS_ALERT_EMAIL once, to create the Pantopus contact point.');
    await grafana('POST', '/api/v1/provisioning/contact-points',
      { name: contactPoint, type: 'email', settings: { addresses: email, singleEmail: true } });
  }
  const { json: policy } = await grafana('GET', '/api/v1/provisioning/policies');
  if (policy.receiver !== contactPoint) {
    await grafana('PUT', '/api/v1/provisioning/policies',
      { ...policy, receiver: contactPoint, group_by: ['alertname', 'environment'], repeat_interval: '4h' });
  }

  for (const [group, rules] of Object.entries(groups)) {
    await grafana('PUT', `/api/v1/provisioning/folder/${folderUid}/rule-groups/${group}`, {
      title: group,
      interval: 60,
      rules: fill(rules, uids).map((rule) => ({ ...rule, folderUID: folderUid, ruleGroup: group })),
    });
    console.log(`${group}: ${rules.length} rules`);
  }

  // Dashboards name their data sources by UID (grafanacloud-prom, grafanacloud-logs,
  // grafanacloud-traces and the cloudwatch source), so the JSON imports anywhere in this stack.
  for (const dashboard of dashboards) {
    await grafana('POST', '/api/dashboards/db', {
      dashboard: { ...dashboard, id: null },
      folderUid,
      overwrite: true,
      message: 'scripts/grafana/dashboards',
    });
    console.log(`dashboard ${dashboard.uid}: ${dashboard.title}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
