import logging
from opensearchpy import A, Q, Search
from rest_framework import viewsets, status
from rest_framework.response import Response

from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema
from inspire_schemas.errors import SchemaKeyNotFound, SchemaNotFound
from inspire_schemas.utils import get_validation_errors
from rest_framework.decorators import action
from rest_framework.exceptions import MethodNotAllowed
from rest_framework.settings import api_settings
from requests.exceptions import RequestException

from backoffice.common import airflow_utils
from backoffice.common.tasks import delete_workflow_dag_run

from backoffice.common.utils import (
    add_decision,
    handle_request_exception,
    render_validation_error_response,
)
from backoffice.management.utils import get_opensearch_client
from backoffice.utils.pagination import OSSearchResultsSetPagination

from backoffice.common.constants import WORKFLOW_DAGS


logger = logging.getLogger(__name__)

opensearch_client = get_opensearch_client()


class BaseWorkflowTicketViewSet(viewsets.ModelViewSet):
    """
    Base for any WorkflowTicketViewSet.
    Subclasses must define:
      • queryset
      • serializer_class
    """

    def retrieve(self, request, *args, **kwargs):
        workflow_id = kwargs.get("pk")
        ticket_type = request.query_params.get("ticket_type")

        if not workflow_id or not ticket_type:
            return Response(
                {"error": "Both workflow and ticket_type are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            workflow_ticket = self.get_queryset().get(
                workflow=workflow_id, ticket_type=ticket_type
            )
        except self.get_queryset().model.DoesNotExist:
            return Response(
                {"error": "Workflow ticket not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        serializer = self.get_serializer(workflow_ticket)
        return Response(serializer.data)

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED)


class BaseDecisionViewSet(viewsets.ModelViewSet):
    """
    Base for any DecisionViewSet.
    Subclasses must define:
      • queryset
      • serializer_class
    """

    def create(self, request, *args, **kwargs):
        logger.info("Creating decision with data: %s", request.data)
        data = add_decision(
            self.serializer_class,
            request.data["workflow_id"],
            request.user,
            request.data["action"],
        )
        return Response(data, status=status.HTTP_201_CREATED)


class BaseWorkflowViewSet(viewsets.ModelViewSet):
    """
    Base for any “Workflow” ModelViewSet.
    Subclasses must set:
      • schema_name -> the name of the schema to validate against. Should match the
    schema name in the inspire_schemas package.
    """

    schema_name = None
    status_choices = None
    error_statuses = None

    @extend_schema(exclude=True)
    def list(self, request, *args, **kwargs):
        raise MethodNotAllowed(request.method)

    def partial_update(self, request, pk=None):
        logger.info(
            "Updating workflow %s with data fields: %s", pk, request.data.keys()
        )
        workflow_instance = get_object_or_404(self.queryset, pk=pk)
        serializer = self.get_serializer(
            workflow_instance, data=request.data, partial=True
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        try:
            airflow_utils.delete_workflow_dag(
                WORKFLOW_DAGS[instance.workflow_type], instance.id
            )
        except RequestException as e:
            return handle_request_exception(
                "Error deleting Airflow DAGs for workflow %s",
                e,
                instance.id,
                response_text="Error deleting Airflow DAGs for workflow %s",
            )

        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=["post"])
    def validate(self, request):
        try:
            record_data = request.data
            validation_errors = list(get_validation_errors(record_data))
            if validation_errors:
                validation_errors_msg = render_validation_error_response(
                    validation_errors
                )
                return Response(
                    validation_errors_msg,
                    status=status.HTTP_400_BAD_REQUEST,
                )
        except (SchemaNotFound, SchemaKeyNotFound) as e:
            return Response(
                {"message": str(e)},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except Exception as e:
            return Response(
                {"message": f"An unexpected error occurred: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        return Response(
            {"message": "Record is valid."},
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"])
    def restart(self, request, pk=None):
        workflow = get_object_or_404(self.queryset, pk=pk)

        if workflow.status == self.status_choices.COMPLETED:
            return Response(
                {"message": "Cannot restart a completed workflow."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        only_failed = request.data.get("restart_current_task", False)

        if only_failed and workflow.status not in self.error_statuses:
            return Response(
                {
                    "message": "Can only restart current task for workflows in error state."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        dag_id = WORKFLOW_DAGS[workflow.workflow_type]

        try:
            airflow_utils.clear_airflow_dag_run(
                dag_id, str(workflow.id), only_failed=only_failed
            )
            workflow.status = (
                self.status_choices.RUNNING
                if only_failed
                else self.status_choices.PROCESSING
            )
            workflow.save()
        except RequestException as e:
            return handle_request_exception(
                "Error restarting Airflow DAGs for workflow %s",
                e,
                workflow.id,
                response_text="Error restarting Airflow DAGs for workflow %s",
            )

        return Response(self.get_serializer(workflow).data)

    @action(detail=True, methods=["delete"], url_path="dag-run", url_name="dag-run")
    def delete_dag_run(self, request, pk=None):
        """Delete the Airflow dag run of a completed workflow.

        The workflow itself is kept in the backoffice. The deletion is queued
        as a Celery task; if the broker is unavailable, the dag run is deleted
        inline instead.
        """
        workflow = get_object_or_404(self.queryset, pk=pk)

        if workflow.status != self.status_choices.COMPLETED:
            return Response(
                {"message": "Can only delete the dag run of a completed workflow."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        dag_id = WORKFLOW_DAGS[workflow.workflow_type]

        try:
            delete_workflow_dag_run.delay(dag_id, str(workflow.id))
            return Response(status=status.HTTP_202_ACCEPTED)
        except Exception:
            logger.exception(
                "Broker unavailable, deleting dag run inline for workflow %s",
                workflow.id,
            )

        try:
            airflow_utils.delete_workflow_dag(dag_id, str(workflow.id))
        except RequestException as e:
            return handle_request_exception(
                "Error deleting Airflow dag run for workflow %s",
                e,
                workflow.id,
                response_text="Error deleting Airflow dag run for workflow %s",
            )

        return Response(status=status.HTTP_204_NO_CONTENT)


class BaseWorkflowSearchViewSet(viewsets.GenericViewSet):
    """
    Base for any list-only OpenSearch search ViewSet.
    Returns the raw ``_source`` of each hit.

    Query params:
      • search: ``value`` matches all ``search_fields``,
        ``field:value`` matches only ``field``
      • <filter_fields key>: exact match, repeat it to match any of the values
      • ordering: ``ordering_fields`` keys, ``-`` prefix for descending
      • page / size: see ``OSSearchResultsSetPagination``

    Subclasses must define:
      • document
      • search_fields
      • filter_fields
      • ordering_fields
      • ordering
      • faceted_search_fields
    """

    pagination_class = OSSearchResultsSetPagination
    search_param = api_settings.SEARCH_PARAM
    ordering_param = api_settings.ORDERING_PARAM
    search_field_separator = ":"

    def get_queryset(self):
        search = Search(using=opensearch_client, index=self.document._index._name)
        search = search.extra(track_total_hits=True)
        search = self.apply_search(search)
        search = self.apply_facets(search)
        search = self.apply_filters(search)
        return self.apply_ordering(search)

    def apply_search(self, search):
        queries = []
        for term in self.request.query_params.getlist(self.search_param):
            field, separator, value = term.partition(self.search_field_separator)
            if separator:
                if field not in self.search_fields:
                    continue
                fields = (field,)
            else:
                fields = self.search_fields
                value = term
            # Text searches must also work when a search field is numeric.
            queries.extend(
                Q("match", **{field: {"query": value, "lenient": True}})
                for field in fields
            )
        if queries:
            search = search.query("bool", should=queries)
        return search

    def apply_facets(self, search):
        for name, facet in self.faceted_search_fields.items():
            search.aggs.bucket(
                f"_filter_{name}", "filter", filter=Q("match_all")
            ).bucket(name, A("terms", field=facet["field"], **facet["options"]))
        return search

    def apply_filters(self, search):
        for param, field in self.filter_fields.items():
            values = [
                value.strip()
                for value in self.request.query_params.getlist(param)
                if value.strip()
            ]
            if values:
                search = search.filter({"terms": {field: values}})
        return search

    def apply_ordering(self, search):
        requested = self.request.query_params.getlist(self.ordering_param)
        valid = [
            param for param in requested if param.lstrip("-") in self.ordering_fields
        ]

        sort = []
        for param in valid or self.ordering:
            field = self.ordering_fields[param.lstrip("-")]
            order = "desc" if param.startswith("-") else "asc"
            sort.append({field: {"order": order}})
        return search.sort(*sort)

    def list(self, request, *args, **kwargs):
        hits = self.paginate_queryset(self.get_queryset())
        return self.get_paginated_response([hit.to_dict() for hit in hits])
