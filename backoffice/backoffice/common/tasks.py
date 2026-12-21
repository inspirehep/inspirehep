import logging

from django.db import transaction
from requests.exceptions import RequestException

from backoffice.common.airflow_utils import trigger_airflow_dag
from backoffice.common.constants import WORKFLOW_DAGS

from backoffice.common import airflow_utils
from config import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(
    autoretry_for=(RequestException,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def trigger_workflow_initialization(workflow_id, workflow_type, workflow_data=None):
    dag_id = WORKFLOW_DAGS[workflow_type]
    logger.info("Triggering workflow DAG %s for workflow %s", dag_id, workflow_id)
    if workflow_data is None:
        return trigger_airflow_dag(dag_id, workflow_id)
    return trigger_airflow_dag(dag_id, workflow_id, workflow=workflow_data)


def schedule_workflow_initialization(workflow_id, workflow_type, workflow_data=None):
    workflow_id = str(workflow_id)

    def initialize():
        try:
            trigger_workflow_initialization.delay(
                workflow_id, workflow_type, workflow_data
            )
        except Exception:
            logger.exception(
                "Failed to schedule DAG Run through Celery, triggering DAG Run inline for workflow %s",
                workflow_id,
            )
            trigger_workflow_initialization(workflow_id, workflow_type, workflow_data)

    transaction.on_commit(initialize)


def delete_workflow_dag_run(dag_id, workflow_id):
    logger.info(
        "Deleting Airflow dag run of DAG %s asynchronously for workflow %s",
        dag_id,
        workflow_id,
    )
    return airflow_utils.delete_workflow_dag(dag_id, workflow_id)
