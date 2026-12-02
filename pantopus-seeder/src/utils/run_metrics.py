"""Report each scheduled job's runs without changing delivery/retry semantics.

CloudWatch gets the RunFailures EMF metric (until its alarms are retired);
Grafana gets ``pantopus_job_failed`` and ``pantopus_job_last_run_timestamp_seconds``
for every finished run, labeled by function and environment, so it can alert on
a failed run and on a job that stopped running (docs/grafana-cloud.md).
"""

import functools
import json
import os
import time

from src.utils import grafana_metrics

_reported = False


def _send_run(failed: bool) -> None:
    global _reported
    _reported = True
    grafana_metrics.send(
        "pantopus_job",
        {"failed": int(failed), "last_run_timestamp_seconds": int(time.time())},
        function=grafana_metrics.function_label(),
    )


def publish_run_outcome(result: dict, *error_counters: str) -> None:
    """Emit one low-cardinality CloudWatch EMF metric through Lambda logs.

    Quiet days are successful runs. Caught/partial failures still need an alarm,
    but raising after publishing content could retry and publish another item.
    Do not include result data, user identifiers or exception text in metrics.
    """
    function_name = os.environ.get("AWS_LAMBDA_FUNCTION_NAME")
    if not function_name:
        return
    failed = bool(result.get("error")) or any(result.get(key, 0) > 0 for key in error_counters)
    print(json.dumps({
        "_aws": {
            "Timestamp": int(time.time() * 1000),
            "CloudWatchMetrics": [{
                "Namespace": f"Pantopus/ScheduledJobs/{os.environ.get('ENVIRONMENT', 'dev')}",
                "Dimensions": [["FunctionName"]],
                "Metrics": [{"Name": "RunFailures", "Unit": "Count"}],
            }],
        },
        "FunctionName": function_name,
        "RunFailures": int(failed),
    }), flush=True)
    _send_run(failed)


def report_run(handler):
    """Wrap a job's Lambda handler so Grafana hears about every finished run.

    A crash counts as a failed run (and is re-raised unchanged); a run that
    returns without calling publish_run_outcome counts as a successful one.
    A timeout reports nothing, which Grafana's missed-run alert catches.
    """

    @functools.wraps(handler)
    def wrapper(event, context):
        global _reported
        _reported = False
        try:
            result = handler(event, context)
        except BaseException:
            if not _reported:
                _send_run(True)
            raise
        if not _reported:
            _send_run(False)
        return result

    return wrapper
