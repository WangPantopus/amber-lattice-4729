#!/usr/bin/env bash
# Runs on the EC2 host after each release and rollback (scripts/deploy/remote.sh).
# Sends the API, worker and proxy logs on this host, and the host's CPU, memory,
# disk and disk-wait numbers, to Grafana Cloud with Grafana Alloy, once the
# founder has put the Grafana Cloud key on the host (docs/grafana-cloud.md).
# Without the key file it removes any shipper and changes nothing else.
# Releases never wait on it: remote.sh ignores a failure.
set -Eeuo pipefail

target=${1:?Usage: log-shipper.sh staging|production}
[[ "$target" == production || "$target" == staging ]] || { echo 'Invalid environment' >&2; exit 2; }

base=${PANTOPUS_LOG_SHIPPER_HOME:-$HOME/pantopus}
key_file=$base/grafana-cloud.env
dir=$base/log-shipper
name=pantopus-log-shipper
socket=/var/run/docker.sock
# Pinned like the release image: Grafana Alloy v1.22.0 (amd64 and arm64).
image=grafana/alloy:v1.22.0@sha256:9acc2529bc1edb7f5b2bd801dd8334ebc80c158e3a9e5526ecd7c9a273d43189

exec 9>"$base/log-shipper.lock"
flock -w 120 9 || { echo 'Another log-shipper update holds the lock' >&2; exit 1; }

if [[ ! -f "$key_file" ]]; then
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
cat > "$dir/config.alloy.new" <<'ALLOY'
// Written by scripts/deploy/log-shipper.sh on each release.
// Ships the Pantopus API, worker and proxy logs on this host, and the host's
// own CPU, memory, disk and pressure numbers, to Grafana Cloud.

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
  set_collectors = ["cpu", "diskstats", "filesystem", "loadavg", "meminfo", "pressure", "uname", "vmstat"]

  filesystem {
    mount_points_exclude = "^/(dev|proc|run|sys|var/lib/docker/.+)($|/)"
    fs_types_exclude     = "^(autofs|binfmt_misc|cgroup2?|configfs|debugfs|devpts|devtmpfs|fusectl|hugetlbfs|mqueue|nsfs|overlay|proc|pstore|securityfs|squashfs|sysfs|tmpfs|tracefs)$"
  }

  disk {
    device_exclude = "^(loop|ram)\\d+$"
  }
}

prometheus.scrape "host" {
  targets         = prometheus.exporter.unix.host.targets
  job_name        = "pantopus-host"
  scrape_interval = "60s"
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
chmod 644 "$dir/config.alloy.new" && mv "$dir/config.alloy.new" "$dir/config.alloy"

# The shipper runs as this user in the Docker socket's group, so it can read
# container logs and write its own position files, and nothing else on the host.
user="$(id -u):$(stat -c %g "$socket")"
run_options=(
  --restart unless-stopped --user "$user"
  --log-driver local --log-opt max-size=10m --log-opt max-file=3
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges
  --memory 256m --cpus 0.5 --env-file "$key_file" -e "PANTOPUS_ENVIRONMENT=$target"
  --hostname "$(hostname -s)"
  -v "$socket:$socket"
  -v /proc:/host/proc:ro -v /sys:/host/sys:ro -v /:/host/root:ro
  -v "$dir/config.alloy:/etc/alloy/config.alloy:ro"
  -v "$dir/data:/alloy-data"
)
# The image's own /var/lib/alloy admits only its alloy user, so the data lives elsewhere.
alloy_args=(run /etc/alloy/config.alloy --storage.path=/alloy-data
  --server.http.listen-addr=127.0.0.1:12345 --disable-reporting)
# Restart only when something changed, so the shipper keeps its place in the logs.
fingerprint=$(cat "$dir/config.alloy" "$key_file" <(printf '%s\n' "$image" "${run_options[@]}" "${alloy_args[@]}") |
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
