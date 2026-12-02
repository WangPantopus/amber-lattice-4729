#!/usr/bin/env bash
# Runs on the EC2 host after each release and rollback (scripts/deploy/remote.sh).
# Sends to Grafana Cloud, with Grafana Alloy, once the founder has put the Grafana
# Cloud key on the host (docs/grafana-cloud.md):
#   - the API, worker and proxy logs on this host;
#   - the host's CPU, memory, disk, network and pressure numbers;
#   - each Pantopus container's CPU, memory, health and restarts;
#   - the database's numbers from Supabase's metrics endpoint;
#   - the API's and worker's own numbers (port 9464 on their bridge address);
#   - the API's and worker's traces, received on Docker's bridge address only.
# Without the key file it removes any shipper and changes nothing else.
# Releases never wait on it: remote.sh ignores a failure.
set -Eeuo pipefail

target=${1:?Usage: log-shipper.sh staging|production}
case "$target" in
  production) suffix=prod ;;
  staging) suffix=staging ;;
  *) echo 'Invalid environment' >&2; exit 2 ;;
esac

base=${PANTOPUS_LOG_SHIPPER_HOME:-$HOME/pantopus}
key_file=$base/grafana-cloud.env
backend_env=$base/.env.$suffix
dir=$base/log-shipper
database_dir=$dir/database
name=pantopus-log-shipper
socket=/var/run/docker.sock
# The API and worker send traces here (OTEL_EXPORTER_OTLP_ENDPOINT in backend.sh):
# Docker's default bridge address, which only the host and its containers reach.
traces_address=172.17.0.1:4318
# Pinned like the release image: Grafana Alloy v1.22.0 (amd64 and arm64).
image=grafana/alloy:v1.22.0@sha256:9acc2529bc1edb7f5b2bd801dd8334ebc80c158e3a9e5526ecd7c9a273d43189

exec 9>"$base/log-shipper.lock"
flock -w 120 9 || { echo 'Another log-shipper update holds the lock' >&2; exit 1; }

if [[ ! -f "$key_file" ]]; then
  rm -rf "$database_dir"
  if docker container inspect "$name" >/dev/null 2>&1; then
    docker rm -f "$name" >/dev/null
    echo "Log shipping stopped: $key_file is gone."
  else
    echo "Log shipping is off: no $key_file on this host."
  fi
  exit 0
fi

# The founder writes this file; check it without printing any value.
[[ "$(stat -c %a "$key_file")" == 600 ]] || { echo "$key_file must be mode 600" >&2; exit 2; }
for key in GRAFANA_CLOUD_LOGS_URL GRAFANA_CLOUD_LOGS_USER GRAFANA_CLOUD_METRICS_URL GRAFANA_CLOUD_METRICS_USER GRAFANA_CLOUD_TOKEN; do
  grep -Eq "^$key=.+" "$key_file" || { echo "$key_file has no $key" >&2; exit 2; }
done
grep -Eq '^GRAFANA_CLOUD_LOGS_URL=https://[A-Za-z0-9.-]+/loki/api/v1/push$' "$key_file" || {
  echo 'GRAFANA_CLOUD_LOGS_URL must be the https Loki push URL from Grafana Cloud' >&2; exit 2;
}
grep -Eq '^GRAFANA_CLOUD_METRICS_URL=https://[A-Za-z0-9.-]+/api/prom/push$' "$key_file" || {
  echo 'GRAFANA_CLOUD_METRICS_URL must be the https Prometheus remote write URL from Grafana Cloud' >&2; exit 2;
}

mkdir -p "$dir/data"

# The database's numbers need only the Supabase URL and service-role key from the
# backend's env file. They go into files only this user can read, never into the
# shipper's environment or this script's output.
env_value() { grep -E "^$1=" "$backend_env" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\r'; }
supabase_url=$(env_value SUPABASE_URL) || supabase_url=
database=false
if [[ "$supabase_url" =~ ^https://([A-Za-z0-9.-]+)/?$ ]] && grep -Eq '^SUPABASE_SERVICE_ROLE_KEY=.+' "$backend_env"; then
  database=true
  (
    umask 077
    mkdir -p "$database_dir"
    chmod 700 "$database_dir"
    printf 'SUPABASE_METRICS_HOST=%s\n' "${BASH_REMATCH[1]}" > "$database_dir/env.new"
    env_value SUPABASE_SERVICE_ROLE_KEY | tr -d '\n' > "$database_dir/service-role-key.new"
    mv "$database_dir/env.new" "$database_dir/env"
    mv "$database_dir/service-role-key.new" "$database_dir/service-role-key"
  )
else
  rm -rf "$database_dir"
  echo "Database numbers are off: $backend_env has no https SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
fi

# Traces are received only on Docker's bridge address, the one backend.sh gives the API.
traces=false
if [[ "$(docker network inspect bridge --format '{{range .IPAM.Config}}{{.Gateway}}{{end}}' 2>/dev/null)" == "${traces_address%:*}" ]]; then
  traces=true
else
  echo "Traces are off: Docker's bridge address is not ${traces_address%:*}."
fi

cat > "$dir/config.alloy.new" <<'ALLOY'
// Written by scripts/deploy/log-shipper.sh on each release.
// Ships the Pantopus API, worker and proxy logs on this host; the host's, its
// Pantopus containers', the database's and the API's and worker's own numbers; and
// the API's and worker's traces, to Grafana Cloud. The shipper shares the host's
// network, so the host's interfaces are its own.

discovery.docker "pantopus" {
  host             = "unix:///var/run/docker.sock"
  refresh_interval = "15s"

  filter {
    name   = "name"
    values = ["pantopus-"]
  }
}

discovery.relabel "pantopus" {
  targets = discovery.docker.pantopus.targets

  rule {
    source_labels = ["__meta_docker_container_name"]
    regex         = "/(.*)"
    target_label  = "container"
  }

  // The API (and the release candidate started beside it), worker and proxy
  // of each environment. Anything else on the host is left alone.
  rule {
    source_labels = ["container"]
    regex         = "pantopus-backend(-staging)?(-next|-previous)?"
    target_label  = "service"
    replacement   = "api"
  }

  rule {
    source_labels = ["container"]
    regex         = "pantopus-worker(-staging)?(-previous)?"
    target_label  = "service"
    replacement   = "worker"
  }

  rule {
    source_labels = ["container"]
    regex         = "pantopus-backend(-staging)?-proxy"
    target_label  = "service"
    replacement   = "proxy"
  }

  rule {
    source_labels = ["service"]
    regex         = ".+"
    action        = "keep"
  }

  rule {
    source_labels = ["container"]
    regex         = ".*-staging.*"
    target_label  = "environment"
    replacement   = "staging"
  }

  rule {
    source_labels = ["container", "environment"]
    regex         = "[^;]*;"
    target_label  = "environment"
    replacement   = "production"
  }
}

loki.source.docker "pantopus" {
  host       = "unix:///var/run/docker.sock"
  targets    = discovery.relabel.pantopus.output
  forward_to = [loki.process.pantopus.receiver]
}

loki.process "pantopus" {
  forward_to = [loki.write.grafana_cloud.receiver]

  // Docker's own health check calls /health every five seconds.
  stage.drop {
    expression          = "\"message\":\"(GET|HEAD) /health\""
    drop_counter_reason = "health_check"
  }

  // A first start would otherwise send all the history Docker keeps.
  stage.drop {
    older_than          = "24h"
    drop_counter_reason = "too_old"
  }

  // Personal details stay on the host: email addresses, phone numbers and
  // birth dates, sign-in tokens, and the last part of each IP address.
  stage.replace {
    expression = "([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,})"
    replace    = "[email]"
  }

  stage.replace {
    expression = "\"(?i:phone|phone_?number|date_?of_?birth|dob)\":\"([^\"]*)\""
    replace    = "[redacted]"
  }

  stage.replace {
    expression = "(eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+)"
    replace    = "[jwt]"
  }

  stage.replace {
    expression = "(?i)bearer\\s+([A-Za-z0-9._~+/=-]+)"
    replace    = "[redacted]"
  }

  stage.replace {
    expression = "\\b\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.(\\d{1,3})\\b"
    replace    = "0"
  }

  stage.replace {
    expression = "\"ip\":\"(?:[0-9A-Fa-f]{1,4}:){3}([0-9A-Fa-f:]*)\""
    replace    = ":"
  }
}

loki.write "grafana_cloud" {
  endpoint {
    url = sys.env("GRAFANA_CLOUD_LOGS_URL")

    basic_auth {
      username = sys.env("GRAFANA_CLOUD_LOGS_USER")
      password = sys.env("GRAFANA_CLOUD_TOKEN")
    }
  }
}

// The host's numbers, read from its /proc, /sys and file systems (mounted
// read-only). Only what the alerts and dashboards use, to stay far below the
// free tier's 10,000 series.
prometheus.exporter.unix "host" {
  procfs_path    = "/host/proc"
  sysfs_path     = "/host/sys"
  rootfs_path    = "/host/root"
  set_collectors = ["cpu", "diskstats", "filesystem", "loadavg", "meminfo", "netdev", "netstat", "pressure", "tcpstat", "uname", "vmstat"]

  filesystem {
    mount_points_exclude = "^/(dev|proc|run|sys|var/lib/docker/.+)($|/)"
    fs_types_exclude     = "^(autofs|binfmt_misc|cgroup2?|configfs|debugfs|devpts|devtmpfs|fusectl|hugetlbfs|mqueue|nsfs|overlay|proc|pstore|securityfs|squashfs|sysfs|tmpfs|tracefs)$"
  }

  disk {
    device_exclude = "^(loop|ram)\\d+$"
  }

  // The EC2 network card only: Docker's bridge and each container's veth pair
  // would add series on every release.
  netdev {
    device_include = "^(ens|eth|enp)[0-9a-z]+$"
  }
}

prometheus.scrape "host" {
  targets         = prometheus.exporter.unix.host.targets
  job_name        = "pantopus-host"
  scrape_interval = "60s"
  forward_to      = [prometheus.remote_write.grafana_cloud.receiver]
}

// Each container's CPU, memory, Docker health check and start time (a change
// means Docker restarted it). Out-of-memory kills come from the host's
// node_vmstat_oom_kill: the kernel log cAdvisor would read is closed to the shipper.
prometheus.exporter.cadvisor "containers" {
  docker_host               = "unix:///var/run/docker.sock"
  docker_only               = true
  store_container_labels    = false
  enabled_metrics           = ["cpu", "memory"]
  disable_root_cgroup_stats = true
}

prometheus.scrape "containers" {
  targets         = prometheus.exporter.cadvisor.containers.targets
  job_name        = "pantopus-containers"
  scrape_interval = "60s"
  forward_to      = [prometheus.relabel.containers.receiver]
}

prometheus.relabel "containers" {
  forward_to = [prometheus.remote_write.grafana_cloud.receiver]

  rule {
    source_labels = ["name"]
    regex         = "pantopus-.+"
    action        = "keep"
  }

  rule {
    source_labels = ["__name__"]
    regex         = "container_(cpu_(usage|user|system)_seconds_total|cpu_cfs_(throttled_)?periods_total|memory_(working_set_bytes|rss|cache|usage_bytes)|spec_memory_limit_bytes|start_time_seconds|health_state)"
    action        = "keep"
  }

  // cAdvisor keeps the name a container had when it started: the release
  // candidate pantopus-backend-next goes on as the live API after its rename.
  rule {
    source_labels = ["name"]
    regex         = "(.+?)(-next)?"
    target_label  = "container"
  }

  rule {
    source_labels = ["container"]
    regex         = "pantopus-backend(-staging)?"
    target_label  = "service"
    replacement   = "api"
  }

  rule {
    source_labels = ["container"]
    regex         = "pantopus-worker(-staging)?"
    target_label  = "service"
    replacement   = "worker"
  }

  rule {
    source_labels = ["container"]
    regex         = "pantopus-backend(-staging)?-proxy"
    target_label  = "service"
    replacement   = "proxy"
  }

  rule {
    source_labels = ["container"]
    regex         = "pantopus-log-shipper"
    target_label  = "service"
    replacement   = "shipper"
  }

  // Tells two containers of one name apart (a release overlaps the old API).
  rule {
    source_labels = ["id"]
    regex         = ".*docker[-/]([0-9a-f]{12})[0-9a-f]*(\\.scope)?"
    target_label  = "container_id"
  }

  rule {
    regex  = "id|name|image"
    action = "labeldrop"
  }
}

// The API's and worker's own numbers (request times, database pool, job
// queue, Node.js), served on port 9464 of each container's bridge address and
// never published on the host. Only the live containers, by their fixed names.
discovery.relabel "app" {
  targets = discovery.docker.pantopus.targets

  rule {
    source_labels = ["__meta_docker_container_name"]
    regex         = "/(pantopus-(backend|worker)(-staging)?)"
    action        = "keep"
  }

  rule {
    source_labels = ["__meta_docker_container_name"]
    regex         = "/(.*)"
    target_label  = "container"
  }

  rule {
    source_labels = ["container"]
    target_label  = "instance"
  }

  rule {
    source_labels = ["container"]
    regex         = "pantopus-backend.*"
    target_label  = "service"
    replacement   = "api"
  }

  rule {
    source_labels = ["container"]
    regex         = "pantopus-worker.*"
    target_label  = "service"
    replacement   = "worker"
  }

  rule {
    source_labels = ["__meta_docker_network_ip"]
    regex         = "(.+)"
    target_label  = "__address__"
    replacement   = "$1:9464"
  }
}

prometheus.scrape "app" {
  targets         = discovery.relabel.app.output
  job_name        = "pantopus-app"
  scrape_interval = "60s"
  scrape_timeout  = "10s"
  forward_to      = [prometheus.remote_write.grafana_cloud.receiver]
}

prometheus.remote_write "grafana_cloud" {
  external_labels = {
    environment = sys.env("PANTOPUS_ENVIRONMENT"),
  }

  endpoint {
    url = sys.env("GRAFANA_CLOUD_METRICS_URL")

    basic_auth {
      username = sys.env("GRAFANA_CLOUD_METRICS_USER")
      password = sys.env("GRAFANA_CLOUD_TOKEN")
    }
  }
}
ALLOY

if [[ "$database" == true ]]; then
  cat >> "$dir/config.alloy.new" <<'ALLOY'

// The database's numbers from Supabase's metrics endpoint (Postgres, its
// connection poolers, PostgREST, Auth and the database VM). Families that would
// cost thousands of series (histogram buckets, Go runtime internals) stay behind.
prometheus.scrape "database" {
  targets = [{
    __address__      = sys.env("SUPABASE_METRICS_HOST"),
    __scheme__       = "https",
    __metrics_path__ = "/customer/v1/privileged/metrics",
    instance         = "supabase",
  }]
  job_name        = "supabase"
  scrape_interval = "60s"
  scrape_timeout  = "30s"

  basic_auth {
    username      = "service_role"
    password_file = "/etc/alloy/database/service-role-key"
  }

  forward_to = [prometheus.relabel.database.receiver]
}

prometheus.relabel "database" {
  forward_to = [prometheus.remote_write.grafana_cloud.receiver]

  rule {
    source_labels = ["__name__"]
    regex         = ".+_bucket|go_.+|process_runtime_go_.+|promhttp_.+|otel_scope_info|target_info|http_server_(request|response)_body_size_bytes_.+|(node|pg)_scrape_collector_.+|node_time_clocksource_.+|node_memory_(Cma|DirectMap|HugePages_|Hugepagesize|NFS|Percpu|ShmemHugePages|ShmemPmdMapped|Vmalloc|WritebackTmp|Bounce|HardwareCorrupted|Mlocked|Unevictable|KernelStack|PageTables).*"
    action        = "drop"
  }
}
ALLOY
fi

if [[ "$traces" == true ]]; then
  cat >> "$dir/config.alloy.new" <<'ALLOY'

// Traces from the API and worker (OTEL_EXPORTER_OTLP_ENDPOINT, set by backend.sh),
// received on Docker's bridge address only, cleaned of personal details like the
// logs, and sent to Grafana Cloud Tempo.
otelcol.receiver.otlp "app" {
  http {
    endpoint = "172.17.0.1:4318"
  }

  output {
    traces = [otelcol.processor.memory_limiter.app.input]
  }
}

otelcol.processor.memory_limiter "app" {
  check_interval = "1s"
  limit          = "180MiB"
  spike_limit    = "40MiB"

  output {
    traces = [otelcol.processor.filter.app.input]
  }
}

// Docker's health check calls /health every five seconds.
otelcol.processor.filter "app" {
  error_mode = "ignore"

  traces {
    span = [
      `attributes["http.route"] == "/health"`,
      `attributes["url.path"] == "/health"`,
      `attributes["http.target"] == "/health"`,
    ]
  }

  output {
    traces = [otelcol.processor.transform.app.input]
  }
}

// No query strings, client addresses, sign-in headers, email addresses or
// tokens leave the host.
otelcol.processor.transform "app" {
  error_mode = "ignore"

  trace_statements {
    context    = "span"
    statements = [
      `replace_pattern(attributes["url.full"], "[?#].*$", "")`,
      `replace_pattern(attributes["http.url"], "[?#].*$", "")`,
      `replace_pattern(attributes["http.target"], "[?#].*$", "")`,
      `delete_key(attributes, "url.query")`,
      `delete_matching_keys(attributes, "^(client\\.address|client\\.port|http\\.client_ip|net\\.peer\\.ip|net\\.sock\\.peer\\.addr|network\\.peer\\.address|source\\.address|enduser\\..+)$")`,
      `delete_matching_keys(attributes, "^http\\.(request|response)\\.header\\..*(authorization|cookie|api[-_]?key|token).*$")`,
      `replace_all_patterns(attributes, "value", "[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}", "[email]")`,
      `replace_all_patterns(attributes, "value", "eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+", "[jwt]")`,
      `replace_all_patterns(attributes, "value", "(?i)bearer\\s+[A-Za-z0-9._~+/=-]+", "Bearer [redacted]")`,
      `replace_pattern(name, "[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}", "[email]")`,
    ]
  }

  trace_statements {
    context    = "spanevent"
    statements = [
      `replace_all_patterns(attributes, "value", "[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}", "[email]")`,
      `replace_all_patterns(attributes, "value", "eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+", "[jwt]")`,
      `replace_all_patterns(attributes, "value", "(?i)bearer\\s+[A-Za-z0-9._~+/=-]+", "Bearer [redacted]")`,
    ]
  }

  output {
    traces = [otelcol.processor.batch.app.input]
  }
}

otelcol.processor.batch "app" {
  output {
    traces = [otelcol.exporter.otlp.grafana_cloud.input]
  }
}

// The stack's Tempo (grafana.com → fondlake475 → Tempo → Details); the key
// file may name another.
otelcol.auth.basic "grafana_cloud" {
  username = coalesce(sys.env("GRAFANA_CLOUD_TRACES_USER"), "1899677")
  password = sys.env("GRAFANA_CLOUD_TOKEN")
}

otelcol.exporter.otlp "grafana_cloud" {
  client {
    endpoint = coalesce(sys.env("GRAFANA_CLOUD_TRACES_URL"), "tempo-prod-40-prod-us-west-0.grafana.net:443")
    auth     = otelcol.auth.basic.grafana_cloud.handler
  }
}
ALLOY
fi
chmod 644 "$dir/config.alloy.new" && mv "$dir/config.alloy.new" "$dir/config.alloy"

# The shipper runs as this user in the Docker socket's group, so it can read
# container logs and write its own position files, and nothing else on the host.
# It shares the host's network (to see the host's interfaces, reach the containers'
# bridge addresses and receive traces on the bridge address) and cgroup tree.
user="$(id -u):$(stat -c %g "$socket")"
run_options=(
  --restart unless-stopped --user "$user"
  --log-driver local --log-opt max-size=10m --log-opt max-file=3
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges
  --memory 256m --cpus 0.5 --env-file "$key_file" -e "PANTOPUS_ENVIRONMENT=$target"
  --network host --cgroupns host --hostname "$(hostname -s)"
  -v "$socket:$socket"
  -v /proc:/host/proc:ro -v /sys:/host/sys:ro -v /:/host/root:ro
  -v "$dir/config.alloy:/etc/alloy/config.alloy:ro"
  -v "$dir/data:/alloy-data"
)
# cAdvisor finds each container's layer through these small world-readable files;
# the rest of Docker's directory stays closed to the shipper.
if [[ "$(docker info --format '{{.Driver}}')" == overlay2 ]]; then
  layers="$(docker info --format '{{.DockerRootDir}}')/image/overlay2/layerdb/mounts"
  run_options+=(-v "$layers:$layers:ro")
fi
if [[ "$database" == true ]]; then
  run_options+=(--env-file "$database_dir/env" -v "$database_dir:/etc/alloy/database:ro")
fi
# The image's own /var/lib/alloy admits only its alloy user, so the data lives elsewhere.
# Its web page stays on the host's loopback.
alloy_args=(run /etc/alloy/config.alloy --storage.path=/alloy-data
  --server.http.listen-addr=127.0.0.1:12345 --disable-reporting)
# Restart only when something changed, so the shipper keeps its place in the logs.
fingerprint=$(cat "$dir/config.alloy" "$key_file" <(printf '%s\n' "$image" "${run_options[@]}" "${alloy_args[@]}") \
  $([[ "$database" == true ]] && echo "$database_dir/env" "$database_dir/service-role-key") |
  sha256sum | cut -c1-64)
current=$(docker inspect --format '{{.State.Running}} {{index .Config.Labels "pantopus.fingerprint"}}' "$name" 2>/dev/null) || current=
if [[ "$current" == "true $fingerprint" ]]; then
  echo 'Log shipping unchanged.'
  exit 0
fi

docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
docker rm -f "$name" >/dev/null 2>&1 || true
# Docker can create the container and then fail to start it; leave nothing behind.
if ! docker run -d --name "$name" --label "pantopus.fingerprint=$fingerprint" "${run_options[@]}" \
  "$image" "${alloy_args[@]}" >/dev/null; then
  docker rm -f "$name" >/dev/null 2>&1 || true
  exit 1
fi

# A bad key or config makes Alloy exit; report it rather than leave a restart loop.
sleep 10
state=$(docker inspect --format '{{.State.Status}} {{.RestartCount}}' "$name")
if [[ "$state" != 'running 0' ]]; then
  echo "Log shipper is not running ($state). Its last lines:" >&2
  docker logs --tail 20 "$name" 2>&1 | sed 's/^/  /' >&2
  docker rm -f "$name" >/dev/null
  exit 1
fi
echo 'Log shipping updated.'
