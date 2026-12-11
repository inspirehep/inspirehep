import logging

from requests.exceptions import RequestException

from backoffice.common import airflow_utils
from config import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(
    autoretry_for=(RequestException,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def delete_workflow_dag_run(dag_id, workflow_id):
    logger.info(
        "Deleting Airflow dag run of DAG %s asynchronously for workflow %s",
        dag_id,
        workflow_id,
    )
    return airflow_utils.delete_workflow_dag(dag_id, workflow_id)
