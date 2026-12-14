from backoffice.hep.api.serializers import (
    HepChangeStatusSerializer,
    HepDecisionSerializer,
)
from django.db.models import Q
from django.shortcuts import get_object_or_404
import logging

from backoffice.hep.models import HepWorkflow

from backoffice.hep.constants import (
    HepResolutions,
    HepStatusChoices,
    HepWorkflowType,
)
from backoffice.common.constants import WORKFLOW_DAGS
from backoffice.common import airflow_utils
from backoffice.common.utils import add_decision
from inspire_utils.record import get_value

from backoffice.management.utils import get_opensearch_client


from django.conf import settings

opensearch_client = get_opensearch_client()

logger = logging.getLogger(__name__)


def get_restored_hep_workflow_type(workflow):
    """Return the workflow type to restore based on current type and source data."""
    if workflow.workflow_type == HepWorkflowType.HEP_MANUAL_MERGE:
        return HepWorkflowType.HEP_MANUAL_MERGE

    method = get_value(workflow.source_data, "acquisition_source.method", "")

    if method == "submitter":
        return HepWorkflowType.HEP_SUBMISSION

    if workflow.workflow_type in (
        HepWorkflowType.HEP_PUBLISHER_CREATE,
        HepWorkflowType.HEP_PUBLISHER_UPDATE,
    ):
        return HepWorkflowType.HEP_PUBLISHER_CREATE

    return HepWorkflowType.HEP_CREATE


def get_restored_merge_details(workflow):
    """Keep only a manual merge's control numbers; the DAG recomputes the rest."""
    merge_details = workflow.merge_details or {}
    head_control_number = merge_details.get("head_control_number")
    update_control_number = merge_details.get("update_control_number")

    if workflow.workflow_type != HepWorkflowType.HEP_MANUAL_MERGE or not (
        head_control_number and update_control_number
    ):
        return None

    return {
        "head_control_number": head_control_number,
        "update_control_number": update_control_number,
    }


def get_running_manual_merge(workflow):
    """Return a non-completed manual merge for the same pair (in either order)."""

    merge_details = workflow.get("merge_details") or {}
    head_control_number = merge_details.get("head_control_number")
    update_control_number = merge_details.get("update_control_number")

    if not (head_control_number and update_control_number):
        logger.info("No control numbers in merge details, skipping matching.")
        return None

    running_merge = (
        HepWorkflow.objects.filter(workflow_type=HepWorkflowType.HEP_MANUAL_MERGE)
        .filter(
            Q(
                merge_details__head_control_number=head_control_number,
                merge_details__update_control_number=update_control_number,
            )
            | Q(
                merge_details__head_control_number=update_control_number,
                merge_details__update_control_number=head_control_number,
            )
        )
        .exclude(status=HepStatusChoices.COMPLETED)
        .first()
    )
    logger.info(
        "Found active HEP manual merge: %s", running_merge.id if running_merge else None
    )
    return running_merge


def add_hep_decision_batch(workflow_id, user, action, value=None):
    data = {"workflow": workflow_id, "user": user, "action": action}

    if value is not None:
        data["value"] = value

    serializer = HepDecisionSerializer(data=data)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return serializer.data


def resolve_workflow(id, data, user):
    logger.info(
        "Restarting HEP DAG Run %s after choice: %s",
        id,
        data["action"],
    )

    add_decision(
        HepDecisionSerializer,
        id,
        user,
        data["action"],
        data.get("value"),
    )
    workflow = get_object_or_404(HepWorkflow, pk=id)
    task_to_restart = HepResolutions[data["action"]].label
    if task_to_restart:
        _, status = airflow_utils.clear_airflow_dag_tasks(
            WORKFLOW_DAGS[workflow.workflow_type],
            id,
            tasks=[task_to_restart],
        )
    workflow.status = HepStatusChoices.RUNNING
    workflow.save()
    return workflow


def complete_workflow(id, data):
    serializer = HepChangeStatusSerializer(data=data)
    serializer.is_valid(raise_exception=True)

    note = serializer.validated_data.get("note", "")

    workflow = get_object_or_404(HepWorkflow, pk=id)
    airflow_utils.mark_airflow_dag_run_as_success(workflow, note=note)
    return workflow


def is_another_hep_submission_running(workflow):
    """Check whether a matching HEP submission has not completed."""

    index_name = settings.OPENSEARCH_INDEX_NAMES.get(settings.HEP_DOCUMENTS)
    arxiv_eprints_values = [
        value
        for value in get_value(workflow, "data.arxiv_eprints.value", []) or []
        if value
    ]
    dois_values = get_value(workflow, "data.dois.value", [])

    if not arxiv_eprints_values and not dois_values:
        logger.info("No arXiv eprints or DOIs in workflow, skipping matching.")
        return False

    should_clauses = []
    if arxiv_eprints_values:
        should_clauses.append(
            {"terms": {"data.arxiv_eprints.value": arxiv_eprints_values}}
        )
    if dois_values:
        should_clauses.append({"terms": {"data.dois.value": dois_values}})

    query = {
        "query": {
            "bool": {
                "must": [{"term": {"data.acquisition_source.method": "submitter"}}],
                "must_not": [{"match": {"status": HepStatusChoices.COMPLETED}}],
                "should": should_clauses,
                "minimum_should_match": 1,
            }
        }
    }
    try:
        response = opensearch_client.search(index=index_name, body=query)
    except Exception as e:
        logger.error(
            "Ignoring check for active submission running. "
            "OpenSearch failed with error: %s",
            str(e),
        )
        return False
    number_workflows_running = response.get("hits", {}).get("total", {}).get("value", 0)
    logger.info("Found %s matching active HEP submissions", number_workflows_running)
    return number_workflows_running > 0
