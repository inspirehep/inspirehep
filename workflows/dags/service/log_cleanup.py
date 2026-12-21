import datetime
import logging
import os
import shutil

from airflow.sdk import Param, Variable, dag, task
from include.utils.alerts import FailedDagNotifier

logger = logging.getLogger(__name__)


def get_retention_days(context, param, variable, default):
    retention_days = context["params"].get(param)
    if retention_days is None:
        retention_days = int(Variable.get(variable, default=default))
    return retention_days


@dag(
    schedule="0 */12 * * *",
    catchup=False,
    tags=["service", "log_cleanup"],
    params={
        "retention_days": Param(
            None,
            type=["null", "integer"],
            description="Log retention period in days. "
            "Defaults to LOG_RETENTION_DAYS variable, or 14 if unset.",
        ),
        "db_log_retention_days": Param(
            None,
            type=["null", "integer"],
            description="DB event log retention period in days. "
            "Defaults to DB_LOG_RETENTION_DAYS variable, or 80 if unset.",
        ),
    },
    on_failure_callback=FailedDagNotifier(),
)
def cleanup_logs():
    @task
    def find_and_cleanup_logs(**context):
        airflow_home = os.getenv("AIRFLOW_HOME", "/opt/airflow")
        logs_dir = os.path.join(airflow_home, "logs")
        retention_days = get_retention_days(
            context, "retention_days", "LOG_RETENTION_DAYS", 14
        )
        logger.info(f"Cleaning up logs older than {retention_days} days in {logs_dir}")
        cutoff_time = datetime.datetime.now(datetime.UTC) - datetime.timedelta(
            days=retention_days
        )

        if not os.path.exists(logs_dir):
            logger.warning(f"Logs directory {logs_dir} does not exist.")
            return

        for dag_id in os.listdir(logs_dir):
            dag_path = os.path.join(logs_dir, dag_id)
            if os.path.isdir(dag_path):
                for run in os.listdir(dag_path):
                    run_path = os.path.join(dag_path, run)
                    if os.path.isdir(run_path) and not os.path.islink(run_path):
                        file_mod_time = datetime.datetime.fromtimestamp(
                            os.path.getmtime(run_path), datetime.UTC
                        )
                        if file_mod_time < cutoff_time:
                            logger.info(f"Deleting log file: {run_path}")
                            try:
                                shutil.rmtree(run_path)
                            except Exception as e:
                                logger.error(f"Failed to delete {run_path}: {e}")

    @task.bash
    def cleanup_db_logs(**context):
        """Delete Airflow event logs (the `log` table) past retention.

        These rows are not removed when dag runs are deleted, so they need
        to be cleaned up separately. Archiving is skipped so the rows are
        actually removed instead of being copied to archive tables.
        """
        retention_days = get_retention_days(
            context, "db_log_retention_days", "DB_LOG_RETENTION_DAYS", 80
        )
        cutoff_time = datetime.datetime.now(datetime.UTC) - datetime.timedelta(
            days=retention_days
        )
        logger.info(f"Cleaning up DB event logs older than {cutoff_time}")
        return (
            "airflow db clean --tables log "
            f"--clean-before-timestamp '{cutoff_time.isoformat()}' "
            "--skip-archive --yes"
        )

    find_and_cleanup_logs()
    cleanup_db_logs()


cleanup_logs()
