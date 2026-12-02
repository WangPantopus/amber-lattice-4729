"""Send a few numbers to Grafana Cloud's metrics store (docs/grafana-cloud.md).

Grafana Cloud accepts InfluxDB line protocol and keeps each field as a
Prometheus metric named ``<measurement>_<field>``, with the tags as labels.
The URL, user and token come from the Lambdas' Secrets Manager secret
(``GRAFANA_METRICS_URL``, ``GRAFANA_METRICS_USER``, ``GRAFANA_METRICS_TOKEN``).

Sending is best effort: without those keys, outside Lambda, or when Grafana
can't be reached, nothing is sent and the job carries on exactly as before.
Never log the exception: a failed request can carry the credentials.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time

import httpx

log = logging.getLogger(__name__)

_KEYS = ("GRAFANA_METRICS_URL", "GRAFANA_METRICS_USER", "GRAFANA_METRICS_TOKEN")
# A container that found no key looks again after this long, so keys added (or
# rotated) while it stays warm are picked up without a redeploy.
_RECHECK_SECONDS = 300
_config: tuple[str, str, str] | None = None
_checked_at: float | None = None


def _load_config() -> tuple[str, str, str] | None:
    """The three keys, read once per container; None when any is missing."""
    global _config, _checked_at
    if _config is not None:
        return _config
    now = time.monotonic()
    if _checked_at is not None and now - _checked_at < _RECHECK_SECONDS:
        return None
    _checked_at = now
    secret_name = os.environ.get("SECRET_NAME")
    try:
        if secret_name:
            import boto3

            client = boto3.client("secretsmanager", region_name=os.environ.get("AWS_REGION_NAME", "us-west-2"))
            raw = json.loads(client.get_secret_value(SecretId=secret_name)["SecretString"])
        else:
            raw = os.environ
        url, user, token = (str(raw.get(key) or "").strip() for key in _KEYS)
    except Exception:  # noqa: BLE001 - metrics must never fail a job
        log.warning("Grafana metrics are off: the secret could not be read")
        return None
    if url.startswith("https://") and user and token:
        _config = (url.rstrip("/") + "/api/v1/push/influx/write", user, token)
    return _config


def _tag(value: str) -> str:
    return re.sub(r"([,= ])", r"\\\1", value)


def environment() -> str:
    return os.environ.get("ENVIRONMENT", "dev")


def function_label() -> str:
    """pantopus-seeder-fetcher-production -> seeder-fetcher."""
    name = os.environ.get("AWS_LAMBDA_FUNCTION_NAME", "")
    name = name.removeprefix("pantopus-")
    return name.removesuffix(f"-{environment()}")


def snake_case(name: str) -> str:
    """ApiLatencyMs -> api_latency_ms."""
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", name).lower()


def send(measurement: str, fields: dict[str, float], **tags: str) -> None:
    """Send one line, timestamped now. Only inside Lambda, only when configured."""
    global _config, _checked_at
    if not os.environ.get("AWS_LAMBDA_FUNCTION_NAME") or not fields:
        return
    config = _load_config()
    if config is None:
        return
    url, user, token = config
    tags = {"environment": environment(), **tags}
    tag_text = ",".join(f"{key}={_tag(value)}" for key, value in sorted(tags.items()) if value)
    field_text = ",".join(f"{key}={float(value)}" for key, value in fields.items())
    line = f"{measurement},{tag_text} {field_text} {time.time_ns()}"
    try:
        response = httpx.post(url, content=line, auth=(user, token), timeout=3.0)
        if response.status_code in (401, 403):
            # A rotated or revoked token: read the secret again on the next send.
            _config, _checked_at = None, None
        if response.status_code >= 300:
            log.warning("Grafana metrics push returned HTTP %s", response.status_code)
    except Exception:  # noqa: BLE001 - metrics must never fail a job
        log.warning("Grafana metrics push failed")


def put_metric_data(cloudwatch, *, Namespace: str, MetricData: list[dict]) -> None:  # noqa: N803 - boto3's names
    """Send CloudWatch custom metrics to Grafana too, then to CloudWatch as before.

    ``Pantopus/Briefing/production`` + ``BriefingSent`` becomes
    ``pantopus_briefing_briefing_sent`` in Grafana; dimensions become labels.
    """
    measurement = "pantopus_" + snake_case(Namespace.split("/")[1])
    lines: dict[tuple, dict[str, float]] = {}
    for item in MetricData:
        tags = tuple(sorted((snake_case(d["Name"]), str(d["Value"])) for d in item.get("Dimensions", [])))
        lines.setdefault(tags, {})[snake_case(item["MetricName"])] = item["Value"]
    for tags, fields in lines.items():
        send(measurement, fields, **dict(tags))
    cloudwatch.put_metric_data(Namespace=Namespace, MetricData=MetricData)
