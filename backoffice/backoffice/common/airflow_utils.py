import logging
from os import environ

import requests
import json
from django.core.serializers.json import DjangoJSONEncoder

from backoffice.common.constants import WORKFLOW_DAGS

AIRFLOW_BASE_URL = environ.get("AIRFLOW_BASE_URL")
AIRFLOW_REQUEST_TIMEOUT = (
    int(environ.get("AIRFLOW_CONNECT_TIMEOUT", 3)),
    int(environ.get("AIRFLOW_READ_TIMEOUT", 40)),
)

AIRFLOW_HEADERS = (
    {"Authorization": f"Bearer {environ.get('AIRFLOW_TOKEN')}"}
    if environ.get("AIRFLOW_TOKEN")
    else {}
)

logger = logging.getLogger(__name__)


def trigger_airflow_dag(dag_id, workflow_id, **kwargs):
    """Triggers an airflow dag.

    :param dag_id: name of the dag to run
    :param workflow_id: id of the workflow being triggered
    :returns: request response content
    """

    data = {
        "dag_run_id": str(workflow_id),
        "logical_date": None,
        "conf": {"workflow_id": str(workflow_id)},
    }

    for key, value in kwargs.items():
        data["conf"][key] = value

    url = f"{AIRFLOW_BASE_URL}/api/v2/dags/{dag_id}/dagRuns"

    logger.info("Triggering DAG %s with id %s", dag_id, str(workflow_id))
    response = requests.post(
        url,
        data=json.dumps(data, cls=DjangoJSONEncoder),
        headers=AIRFLOW_HEADERS | {"Content-Type": "application/json"},
        timeout=AIRFLOW_REQUEST_TIMEOUT,
    )
    response.raise_for_status()
    return response.content, response.status_code


def clear_airflow_dag_tasks(dag_id, workflow_id, tasks=None):
    """Triggers an airflow dag.

    :param dag_id: name of the dag to run
    :param workflow_id: id of the workflow being triggered
    :returns: request response content
    """

    data = {
        "dag_run_id": str(workflow_id),
        "dry_run": False,
        "only_failed": False,
        "reset_dag_runs": True,
        "include_downstream": True,
        "run_on_latest_version": True,
    }

    if tasks:
        data["task_ids"] = tasks

    url = f"{AIRFLOW_BASE_URL}/api/v2/dags/{dag_id}/clearTaskInstances"

    logger.info(
        "Clearing DAG %s with run id: %s",
        dag_id,
        str(workflow_id),
    )
    response = requests.post(
        url,
        json=data,
        headers=AIRFLOW_HEADERS,
        timeout=AIRFLOW_REQUEST_TIMEOUT,
    )
    response.raise_for_status()
    return response.content, response.status_code


def mark_airflow_dag_run_as_success(workflow, note=""):
    """Marks an airflow dag run as success.

    :param workflow: workflow object
    :returns: request response content
    """

    data = {
        "state": "success",
        "note": note,
    }

    dag_id = WORKFLOW_DAGS[workflow.workflow_type]

    url = f"{AIRFLOW_BASE_URL}/api/v2/dags/{dag_id}/dagRuns/{str(workflow.id)}"
    logger.info(
        "Discarding DAG %s with run id: %s",
        dag_id,
        str(workflow.id),
    )
    response = requests.patch(
        url,
        json=data,
        headers=AIRFLOW_HEADERS,
        timeout=AIRFLOW_REQUEST_TIMEOUT,
    )
    response.raise_for_status()
    return response.content, response.status_code


def clear_airflow_dag_run(dag_id, workflow_id, only_failed=False):
    """Triggers an airflow dag.

    :param dag_id: name of the dag to run
    :param workflow_id: id of the workflow being triggered
    :returns: request response content
    """

    data = {
        "dry_run": False,
        "only_failed": only_failed,
        "run_on_latest_version": True,
    }

    url = f"{AIRFLOW_BASE_URL}/api/v2/dags/{dag_id}/dagRuns/{workflow_id}/clear"

    logger.info(
        "Clearing DAG %s with run id: %s",
        dag_id,
        str(workflow_id),
    )
    response = requests.post(
        url,
        json=data,
        headers=AIRFLOW_HEADERS,
        timeout=AIRFLOW_REQUEST_TIMEOUT,
    )
    response.raise_for_status()
    return response.content, response.status_code


def delete_workflow_dag(dag_id, workflow_id):
    """Delete dag run.

    A missing dag run is not an error: a warning is logged and nothing is raised.

    :param dag_id: dag to be removed
    :param workflow_id: id of workflow whose dag execution should be deleted
    :returns: request response content
    """

    url = f"{AIRFLOW_BASE_URL}/api/v2/dags/{dag_id}/dagRuns/{str(workflow_id)}"
    logger.info("Deleting DAG %s with id %s", dag_id, str(workflow_id))
    response = requests.delete(
        url,
        headers=AIRFLOW_HEADERS,
        timeout=AIRFLOW_REQUEST_TIMEOUT,
    )
    if response.status_code == requests.codes.not_found:
        logger.warning(
            "DAG run not found, nothing to delete: DAG %s with id %s",
            dag_id,
            str(workflow_id),
        )
        return response.content, response.status_code
    response.raise_for_status()
    return response.content, response.status_code
