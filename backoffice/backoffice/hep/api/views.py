import logging
import os

import requests
from django.db import IntegrityError, transaction
from rest_framework import status
from rest_framework.response import Response
from django.shortcuts import get_object_or_404
from backoffice.hep.tasks import batch_resolve_workflows
from backoffice.hep.utils import (
    add_hep_decision_batch,
    resolve_workflow,
    complete_workflow,
    get_restored_hep_workflow_type,
    get_restored_merge_details,
    is_another_hep_submission_running,
    get_running_manual_merge,
)
from backoffice.hep.api.serializers import (
    HepWorkflowSerializer,
    HepWorkflowTicketSerializer,
    HepDecisionSerializer,
    HepResolutionSerializer,
    HepBatchResolutionSerializer,
    ManualMergeWorkflowSerializer,
)
from rest_framework.decorators import action
from backoffice.common.views import (
    BaseDecisionViewSet,
    BaseWorkflowSearchViewSet,
    BaseWorkflowTicketViewSet,
    BaseWorkflowViewSet,
)
from backoffice.hep.models import HepWorkflowTicket, HepDecision, HepWorkflow
from backoffice.hep.documents import HepWorkflowDocument
from drf_spectacular.utils import (
    OpenApiExample,
    OpenApiParameter,
    OpenApiTypes,
    extend_schema,
    extend_schema_view,
)
from requests.exceptions import RequestException
from backoffice.common import airflow_utils
from backoffice.common.utils import (
    add_decision,
    handle_request_exception,
    render_validation_error_response,
)
from inspire_schemas.utils import get_validation_errors
from backoffice.common.serializers import QueryParamsSerializer
from rest_framework.renderers import BrowsableAPIRenderer, JSONRenderer
from backoffice.hep.api.renderers import (
    HepBackofficeUIBrowsableRenderer,
    HepBackofficeUIRenderer,
)
from backoffice.common.tasks import schedule_workflow_initialization
from backoffice.hep.constants import (
    ERROR_STATUSES,
    HepStatusChoices,
    HepWorkflowType,
    HepResolutions,
    FACET_SIZE_MEDIUM,
    FACET_SIZE_LARGE,
)
from backoffice.common.constants import WORKFLOW_DAGS

logger = logging.getLogger(__name__)


class HepWorkflowTicketViewSet(BaseWorkflowTicketViewSet):
    serializer_class = HepWorkflowTicketSerializer
    queryset = HepWorkflowTicket.objects.all()


class HepDecisionViewSet(BaseDecisionViewSet):
    serializer_class = HepDecisionSerializer
    queryset = HepDecision.objects.all()


@extend_schema_view(
    create=extend_schema(
        summary="Create/Update a Hep Workflow",
        description="Creates/Updates a Hep Workflow.",
        request=HepWorkflowSerializer,
    ),
    retrieve=extend_schema(
        summary="Retrieve a Hep Workflow",
        parameters=[
            OpenApiParameter(
                name="validate",
                description="Include schema validation errors in the response.",
                required=False,
                type=OpenApiTypes.BOOL,
                location=OpenApiParameter.QUERY,
            ),
        ],
    ),
    partial_update=extend_schema(
        summary="Partially Updates Hep Workflow",
        description="Updates specific fields of the hep workflow.",
        examples=[
            OpenApiExample(
                "Status Update",
                value={"status": HepStatusChoices.COMPLETED},
            ),
        ],
    ),
    validate=extend_schema(
        summary="Validate record",
        description="Validate record against the hep JSON schema.",
    ),
)
class HepWorkflowViewSet(BaseWorkflowViewSet):
    queryset = HepWorkflow.objects.all()
    serializer_class = HepWorkflowSerializer
    resolution_serializer = HepResolutionSerializer
    status_choices = HepStatusChoices
    error_statuses = ERROR_STATUSES
    schema_name = "hep"

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        params_serializer = QueryParamsSerializer(data=request.query_params)
        params_serializer.is_valid(raise_exception=True)

        if params_serializer.validated_data["validate"]:
            validation_errors = list(
                get_validation_errors(instance.data, schema=self.schema_name)
            )
            instance.validation_errors = render_validation_error_response(
                validation_errors
            )
        else:
            instance.validation_errors = []

        serializer = self.get_serializer(instance)
        return Response(serializer.data)

    def create(self, request):
        serializer = self.serializer_class(data=request.data)
        serializer.is_valid(raise_exception=True)
        logger.info("Data passed schema validation, creating workflow.")

        is_submission = (
            serializer.validated_data["workflow_type"] == HepWorkflowType.HEP_SUBMISSION
        )

        if is_submission and is_another_hep_submission_running(request.data):
            logger.info(
                "Another submission with the same arXiv eprint or DOI is currently being processed."
            )
            return Response(
                {
                    "error": "A workflow with the same arXiv eprint or DOI is currently being processed, please wait for blocking workflows to finish"
                },
                status=status.HTTP_409_CONFLICT,
            )

        workflow = serializer.save()

        schedule_workflow_initialization(
            workflow.id,
            workflow.workflow_type,
        )
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def resolve(self, request, pk=None):
        serializer = self.resolution_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            workflow = resolve_workflow(pk, serializer.validated_data, request.user)
        except RequestException as e:
            return handle_request_exception(
                "Error clearing Airflow DAG",
                e,
            )
        workflow_serializer = self.serializer_class(workflow)
        return Response(workflow_serializer.data)

    @action(
        detail=False,
        methods=["post"],
        url_path="resolve",
        url_name="batch-resolve-list",
    )
    def batch_resolve(self, request):
        serializer = HepBatchResolutionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        data = serializer.validated_data
        data["ids"] = [str(wf_id) for wf_id in data["ids"]]
        accepted_ids = []

        for wf_id in data["ids"]:
            workflow = get_object_or_404(HepWorkflow, pk=wf_id)
            try:
                with transaction.atomic():
                    add_hep_decision_batch(
                        wf_id,
                        request.user,
                        data["action"],
                        data.get("value"),
                    )
            except IntegrityError:
                logger.warning(
                    "Workflow %s already has an accept, core or reject decision.", wf_id
                )
                continue

            workflow.status = HepStatusChoices.RUNNING
            workflow.save()

            accepted_ids.append(wf_id)

        data["ids"] = accepted_ids
        if accepted_ids:
            transaction.on_commit(lambda: batch_resolve_workflows.delay(data))

        return Response(
            {"message": "Batch resolution started.", "ids": data["ids"]},
            status=status.HTTP_202_ACCEPTED,
        )

    @action(detail=True, methods=["post"])
    def discard(self, request, pk=None):
        workflow = complete_workflow(pk, request.data)

        workflow.status = HepStatusChoices.COMPLETED
        add_decision(HepDecisionSerializer, pk, request.user, HepResolutions.discard)
        workflow.save()
        return Response(status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"])
    def block(self, request, pk=None):
        workflow = complete_workflow(pk, request.data)

        workflow.status = HepStatusChoices.BLOCKED
        workflow.save()
        return Response(status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"])
    def restore(self, request, pk=None):
        workflow = get_object_or_404(HepWorkflow, pk=pk)

        if workflow.status == HepStatusChoices.COMPLETED:
            return Response(
                {"message": "Cannot restore a completed workflow."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        workflow.decisions.all().delete()
        workflow.matches = None
        workflow.merge_details = get_restored_merge_details(workflow)
        workflow.classifier_results = None
        workflow.relevance_prediction = None
        workflow.reference_count = None
        workflow.journal_coverage = None
        workflow.data = workflow.source_data
        workflow.workflow_type = get_restored_hep_workflow_type(workflow)

        workflow.save()

        return Response(self.get_serializer(workflow).data)

    @action(detail=False, methods=["post"])
    def manual_merge(self, request):
        logger.info("Resolving data: %s", request.data)
        serializer = ManualMergeWorkflowSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        logger.info("Data passed schema validation, creating workflow.")

        head_control_number = serializer.validated_data["head_control_number"]
        update_control_number = serializer.validated_data["update_control_number"]
        merge_details = {
            "head_control_number": head_control_number,
            "update_control_number": update_control_number,
        }

        running_merge = get_running_manual_merge({"merge_details": merge_details})
        if running_merge:
            logger.info(
                "Manual merge of %s into %s already in progress: %s",
                update_control_number,
                head_control_number,
                running_merge.id,
            )
            return Response(
                {
                    "message": "A merge of this record is already in progress",
                    "workflow_id": str(running_merge.id),
                },
                status=status.HTTP_409_CONFLICT,
            )

        inspirehep_base_url = os.environ.get("INSPIREHEP_BASE_URL", "")
        try:
            response = requests.get(
                f"{inspirehep_base_url}/api/literature/{head_control_number}",
                headers={"Accept": "application/json"},
            )
            response.raise_for_status()
            head_record_data = response.json().get("metadata", {})
        except requests.RequestException as e:
            return handle_request_exception(
                f"Could not fetch head record {head_control_number} from inspirehep",
                e,
            )

        wf_serializer = self.serializer_class(
            data={
                "data": head_record_data,
                "workflow_type": HepWorkflowType.HEP_MANUAL_MERGE,
                "merge_details": merge_details,
            }
        )

        wf_serializer.is_valid(raise_exception=True)
        workflow = wf_serializer.save()
        try:
            logger.info(
                "Triggering DAG %s with id  %s",
                WORKFLOW_DAGS[workflow.workflow_type],
                str(workflow.id),
            )
            airflow_utils.trigger_airflow_dag(
                WORKFLOW_DAGS[workflow.workflow_type],
                str(workflow.id),
                **serializer.data,
            )
        except RequestException as e:
            return handle_request_exception(
                "Error triggering Airflow DAG",
                e,
            )

        return Response(wf_serializer.data)


@extend_schema_view(
    list=extend_schema(
        summary="Search with opensearch",
        description="text",
        responses=OpenApiTypes.OBJECT,
        parameters=[
            OpenApiParameter(
                name="search",
                description="Search by title, arXiv ID, DOI, private notes, or control number.",
                required=False,
                type=OpenApiTypes.STR,
                location=OpenApiParameter.QUERY,
            ),
            OpenApiParameter(
                name="ordering",
                description="Order results by update timestamp or relevance prediction score.",
                required=False,
                type=OpenApiTypes.STR,
                enum=[
                    "-_updated_at",
                    "_updated_at",
                    "-relevance_prediction",
                    "relevance_prediction",
                ],
                location=OpenApiParameter.QUERY,
            ),
            OpenApiParameter(
                name="status",
                description="Filter by workflow status.",
                required=False,
                type=OpenApiTypes.STR,
                enum=HepStatusChoices.values,
                location=OpenApiParameter.QUERY,
            ),
            OpenApiParameter(
                name="workflow_type",
                description="Filter by workflow type.",
                required=False,
                type=OpenApiTypes.STR,
                enum=HepWorkflowType.values,
                location=OpenApiParameter.QUERY,
            ),
            OpenApiParameter(
                name="subject",
                description="Filter by INSPIRE subject category term.",
                required=False,
                type=OpenApiTypes.STR,
                location=OpenApiParameter.QUERY,
            ),
            OpenApiParameter(
                name="journal",
                description="Filter by publication journal title.",
                required=False,
                type=OpenApiTypes.STR,
                location=OpenApiParameter.QUERY,
            ),
            OpenApiParameter(
                name="decision",
                description="Filter by coreness prediction decision.",
                required=False,
                type=OpenApiTypes.STR,
                location=OpenApiParameter.QUERY,
            ),
            OpenApiParameter(
                name="source",
                description="Filter by acquisition source.",
                required=False,
                type=OpenApiTypes.STR,
                location=OpenApiParameter.QUERY,
            ),
        ],
    ),
)
class HepWorkflowDocumentView(BaseWorkflowSearchViewSet):
    renderer_classes = (
        JSONRenderer,
        HepBackofficeUIRenderer,
        BrowsableAPIRenderer,
        HepBackofficeUIBrowsableRenderer,
    )

    document = HepWorkflowDocument
    search_fields = (
        "data.titles.full_title.search",
        "data.titles.full_title.keyword",
        "data.arxiv_eprints.value.raw",
        "data.dois.value.raw",
        "data._private_notes.value",
        "data.control_number",
    )

    filter_fields = {
        "status": "status",
        "workflow_type": "workflow_type",
        "subject": "data.inspire_categories.term",
        "journal": "data.publication_info.journal_title.raw",
        "decision": "relevance_prediction.decision",
        "source": "data.source",
        "data.arxiv_eprints.value": "data.arxiv_eprints.value",
        "data.dois.value": "data.dois.value",
    }

    ordering_fields = {
        "_updated_at": "_updated_at",
        "_score": "_score",
        "relevance_prediction": "relevance_prediction.relevance_score",
    }

    ordering = ("-_score", "-_updated_at")

    faceted_search_fields = {
        "status": {
            "field": "status",
            "options": {
                "size": FACET_SIZE_MEDIUM,
                "order": {
                    "_key": "asc",
                },
            },
        },
        "subject": {
            "field": "data.inspire_categories.term",
            "options": {
                "size": FACET_SIZE_MEDIUM,
                "order": {
                    "_key": "asc",
                },
            },
        },
        "journal": {
            "field": "data.publication_info.journal_title.raw",
            "options": {
                "size": FACET_SIZE_MEDIUM,
                "order": {
                    "_key": "asc",
                },
            },
        },
        "decision": {
            "field": "relevance_prediction.decision",
            "options": {
                "size": FACET_SIZE_MEDIUM,
                "order": {
                    "_key": "asc",
                },
            },
        },
        "source": {
            "field": "data.source",
            "options": {
                "size": FACET_SIZE_LARGE,
                "order": {
                    "_key": "asc",
                },
            },
        },
        "workflow_type": {
            "field": "workflow_type",
            "options": {
                "size": FACET_SIZE_MEDIUM,
                "order": {
                    "_key": "asc",
                },
                "aggs": {"status": {"terms": {"field": "status"}}},
            },
        },
    }
