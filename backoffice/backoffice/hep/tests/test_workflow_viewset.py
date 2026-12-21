import uuid
import pytest
from copy import deepcopy
from unittest.mock import Mock, patch
from requests.exceptions import ReadTimeout, RequestException
from django.db import transaction
from django.urls import reverse
from backoffice.common.constants import WORKFLOW_DAGS
from backoffice.common import airflow_utils
from backoffice.common.tests.base import BaseTransactionTestCase
from backoffice.hep.api.serializers import (
    HepWorkflowSerializer,
)
from backoffice.hep.models import HepWorkflowTicket
from backoffice.hep.constants import (
    HepWorkflowType,
    HepStatusChoices,
    HepResolutions,
)
from django.apps import apps

HepWorkflow = apps.get_model(app_label="hep", model_name="HepWorkflow")
HepDecision = apps.get_model(app_label="hep", model_name="HepDecision")

BASE = {
    "_collections": ["Literature"],
    "titles": [
        {
            "source": "submitter",
            "title": "The MAGIS-100 Experiment and a Future, Kilometer-scale Atom Interferometer",
        }
    ],
    "document_type": ["article"],
    "$schema": "https://inspirehep.net/schemas/records/hep.json",
}


def hep_data_valid():
    data = deepcopy(BASE)
    data["authors"] = [{"full_name": "Doe, John"}]
    return data


def hep_data_invalid():
    data = deepcopy(BASE)
    data["authors"] = [{"full_name": "Gooding, James, James Andrew, Jamie."}]
    return data


class TestWorkflowViewSet(BaseTransactionTestCase):
    endpoint = reverse("api:hep-list")
    reset_sequences = True
    fixtures = ["backoffice/fixtures/groups.json"]

    def setUp(self):
        super().setUp()
        self.workflow = HepWorkflow.objects.create(
            data={},
            status=HepStatusChoices.APPROVAL,
            workflow_type=HepWorkflowType.HEP_CREATE,
            id=uuid.UUID(int=2),
        )

    def test_list_not_allowed_curator(self):
        self.api_client.force_authenticate(user=self.curator)
        response = self.api_client.get(self.endpoint, format="json")

        self.assertEqual(response.status_code, 405)

    def test_list_not_allowed_admin(self):
        self.api_client.force_authenticate(user=self.admin)
        response = self.api_client.get(self.endpoint, format="json")

        self.assertEqual(response.status_code, 405)

    def test_list_anonymous(self):
        self.api_client.force_authenticate(user=self.user)
        response = self.api_client.get(self.endpoint, format="json")

        self.assertEqual(response.status_code, 403)

    def test_tickets(self):
        HepWorkflowTicket.objects.create(
            workflow=self.workflow, ticket_id="123", ticket_type="hep_create_curation"
        )
        workflow_data = HepWorkflowSerializer(self.workflow).data

        assert "tickets" in workflow_data
        assert "ticket_id" in workflow_data["tickets"][0]
        assert "ticket_type" in workflow_data["tickets"][0]

    def test_decisions(self):
        HepDecision.objects.create(
            workflow=self.workflow, user=self.user, action=HepResolutions.exact_match
        )
        workflow_data = HepWorkflowSerializer(self.workflow).data
        assert "decisions" in workflow_data
        assert "action" in workflow_data["decisions"][0]
        assert "user" in workflow_data["decisions"][0]

    @pytest.mark.vcr
    def test_create_hep(self):
        self.api_client.force_authenticate(user=self.curator)

        data = {
            "workflow_type": HepWorkflowType.HEP_CREATE,
            "status": HepStatusChoices.RUNNING,
            "data": hep_data_valid(),
        }

        url = reverse("api:hep-list")
        response = self.api_client.post(url, format="json", data=data)
        json_response = response.json()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(json_response["data"], {**data["data"]})
        self.assertEqual(json_response["workflow_type"], data["workflow_type"])
        self.assertIn("id", json_response)

    @patch("backoffice.common.airflow_utils.requests.post", side_effect=ReadTimeout)
    def test_create_hep_persists_workflow_if_airflow_times_out(self, mock_post):
        self.api_client.force_authenticate(user=self.curator)
        hep_data = hep_data_valid()
        data = {
            "workflow_type": HepWorkflowType.HEP_CREATE,
            "status": HepStatusChoices.RUNNING,
            "data": hep_data,
        }

        response = self.api_client.post(self.endpoint, format="json", data=data)

        self.assertEqual(response.status_code, 201)
        mock_post.assert_called()
        workflow_id = response.json()["id"]
        self.assertEqual(HepWorkflow.objects.get(pk=workflow_id).data, hep_data)

    @patch(
        "backoffice.hep.api.views.is_another_hep_submission_running",
        return_value=True,
    )
    def test_create_hep_returns_409_if_matching_submission_exists(
        self, mock_is_running
    ):
        self.api_client.force_authenticate(user=self.curator)
        data = {
            "workflow_type": HepWorkflowType.HEP_SUBMISSION,
            "status": HepStatusChoices.RUNNING,
            "data": {
                **hep_data_valid(),
                "arxiv_eprints": [{"value": "2502.05665"}],
            },
        }

        response = self.api_client.post(self.endpoint, format="json", data=data)

        self.assertEqual(response.status_code, 409)
        mock_is_running.assert_called_once_with(data)
        self.assertEqual(HepWorkflow.objects.count(), 1)

    @patch(
        "backoffice.hep.api.views.is_another_hep_submission_running",
        return_value=True,
    )
    @patch("backoffice.common.tasks.trigger_workflow_initialization.delay")
    def test_create_non_submission_skips_matching_submission_check(
        self, mock_trigger_workflow, mock_is_running
    ):
        self.api_client.force_authenticate(user=self.curator)
        data = {
            "workflow_type": HepWorkflowType.HEP_CREATE,
            "status": HepStatusChoices.RUNNING,
            "data": hep_data_valid(),
        }

        response = self.api_client.post(self.endpoint, format="json", data=data)

        self.assertEqual(response.status_code, 201)
        mock_is_running.assert_not_called()
        mock_trigger_workflow.assert_called_once()

    @patch("backoffice.common.tasks.trigger_workflow_initialization")
    def test_create_hep_initializes_synchronously_if_broker_is_unavailable(
        self, mock_trigger_workflow
    ):
        self.api_client.force_authenticate(user=self.curator)
        mock_trigger_workflow.delay.side_effect = RuntimeError("broker unavailable")
        data = {
            "workflow_type": HepWorkflowType.HEP_CREATE,
            "status": HepStatusChoices.RUNNING,
            "data": hep_data_valid(),
        }

        response = self.api_client.post(self.endpoint, format="json", data=data)

        self.assertEqual(response.status_code, 201)
        workflow_id = response.json()["id"]
        mock_trigger_workflow.delay.assert_called_once_with(
            workflow_id, data["workflow_type"], None
        )
        mock_trigger_workflow.assert_called_once_with(
            workflow_id, data["workflow_type"], None
        )

    @patch("backoffice.common.tasks.trigger_workflow_initialization.delay")
    def test_create_hep_initializes_only_after_transaction_commits(
        self, mock_trigger_workflow
    ):
        self.api_client.force_authenticate(user=self.curator)
        data = {
            "workflow_type": HepWorkflowType.HEP_CREATE,
            "status": HepStatusChoices.RUNNING,
            "data": hep_data_valid(),
        }

        with transaction.atomic():
            response = self.api_client.post(self.endpoint, format="json", data=data)
            self.assertEqual(response.status_code, 201)
            mock_trigger_workflow.assert_not_called()

        mock_trigger_workflow.assert_called_once_with(
            response.json()["id"], data["workflow_type"], None
        )

    @patch("backoffice.common.tasks.trigger_workflow_initialization.delay")
    def test_create_hep_removes_null_characters(self, mock_trigger_workflow):
        self.api_client.force_authenticate(user=self.curator)
        hep_data = hep_data_valid()
        hep_data["titles"] = [
            {"source": "submitter", "title": "Atom\x00 interferometry"}
        ]
        data = {
            "workflow_type": HepWorkflowType.HEP_CREATE,
            "status": HepStatusChoices.RUNNING,
            "data": hep_data,
            "form_data": {"references": "[1] First\x00 line\n[2] Second line"},
        }

        response = self.api_client.post(self.endpoint, format="json", data=data)

        self.assertEqual(response.status_code, 201)
        workflow = HepWorkflow.objects.get(id=response.json()["id"])
        expected_titles = [{"source": "submitter", "title": "Atom interferometry"}]
        self.assertEqual(workflow.data["titles"], expected_titles)
        self.assertEqual(workflow.source_data["titles"], expected_titles)
        self.assertEqual(
            workflow.form_data["references"], "[1] First line\n[2] Second line"
        )

    @patch("backoffice.common.signals.update_registry_after_commit")
    def test_create_hep_calls_on_commit_signal_processor(
        self, mock_update_registry_after_commit
    ):
        self.api_client.force_authenticate(user=self.curator)

        data = {
            "workflow_type": HepWorkflowType.HEP_CREATE,
            "status": HepStatusChoices.RUNNING,
            "data": hep_data_valid(),
        }

        response = self.api_client.post(self.endpoint, format="json", data=data)

        self.assertEqual(response.status_code, 201)
        created_workflow = HepWorkflow.objects.get(id=response.json()["id"])
        mock_update_registry_after_commit.assert_called_once_with(
            instance=created_workflow
        )

    @patch("backoffice.common.tasks.trigger_workflow_initialization.delay")
    def test_create_hep_publisher_workflow(self, mock_trigger_workflow_initialization):
        self.api_client.force_authenticate(user=self.curator)

        data = {
            "workflow_type": HepWorkflowType.HEP_PUBLISHER_CREATE,
            "status": HepStatusChoices.RUNNING,
            "data": hep_data_valid(),
        }

        url = reverse("api:hep-list")
        response = self.api_client.post(url, format="json", data=data)
        json_response = response.json()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(json_response["data"], {**data["data"]})
        self.assertEqual(json_response["workflow_type"], data["workflow_type"])
        self.assertIn("id", json_response)
        mock_trigger_workflow_initialization.assert_called_once_with(
            json_response["id"], data["workflow_type"], None
        )

    @patch("backoffice.common.views.airflow_utils.delete_workflow_dag")
    @patch("backoffice.common.signals.delete_from_registry_after_commit")
    def test_delete_hep_calls_on_commit_signal_processor(
        self, mock_delete_from_registry_after_commit, mock_delete_workflow_dag
    ):
        self.api_client.force_authenticate(user=self.curator)
        workflow_id = self.workflow.id
        workflow_type = self.workflow.workflow_type

        url = reverse("api:hep-detail", kwargs={"pk": self.workflow.id})
        response = self.api_client.delete(url)

        self.assertEqual(response.status_code, 204)
        self.assertFalse(HepWorkflow.objects.filter(id=workflow_id).exists())
        mock_delete_from_registry_after_commit.assert_called_once()
        deleted_instance = mock_delete_from_registry_after_commit.call_args.kwargs[
            "instance"
        ]
        self.assertIsInstance(deleted_instance, HepWorkflow)
        self.assertEqual(deleted_instance.pk, workflow_id)
        self.assertEqual(deleted_instance.workflow_type, workflow_type)
        mock_delete_workflow_dag.assert_called_once_with(
            WORKFLOW_DAGS[workflow_type], workflow_id
        )

    @patch(
        "backoffice.common.views.airflow_utils.delete_workflow_dag",
        side_effect=RequestException("airflow down"),
    )
    def test_delete_hep_keeps_workflow_when_airflow_fails(
        self, mock_delete_workflow_dag
    ):
        self.api_client.force_authenticate(user=self.curator)
        url = reverse("api:hep-detail", kwargs={"pk": self.workflow.id})
        response = self.api_client.delete(url)

        self.assertEqual(response.status_code, 502)
        self.assertTrue(HepWorkflow.objects.filter(id=self.workflow.id).exists())

    @patch("backoffice.common.tasks.trigger_workflow_initialization.delay")
    def test_create_hep_publisher_update_workflow(
        self, mock_trigger_workflow_initialization
    ):
        self.api_client.force_authenticate(user=self.curator)

        data = {
            "workflow_type": HepWorkflowType.HEP_PUBLISHER_UPDATE,
            "status": HepStatusChoices.RUNNING,
            "data": hep_data_valid(),
        }

        url = reverse("api:hep-list")
        response = self.api_client.post(url, format="json", data=data)
        json_response = response.json()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(json_response["data"], {**data["data"]})
        self.assertEqual(json_response["workflow_type"], data["workflow_type"])
        self.assertIn("id", json_response)
        mock_trigger_workflow_initialization.assert_called_once_with(
            json_response["id"], data["workflow_type"], None
        )

    @pytest.mark.vcr
    def test_create_hep_with_invalid_data_still_creates_workflow(self):
        self.api_client.force_authenticate(user=self.curator)

        data = {
            "workflow_type": HepWorkflowType.HEP_CREATE,
            "status": HepStatusChoices.RUNNING,
            "data": hep_data_invalid(),
        }

        url = reverse("api:hep-list")
        response = self.api_client.post(url, format="json", data=data)
        json_response = response.json()

        self.assertEqual(response.status_code, 201)
        self.assertEqual(json_response["data"], {**data["data"]})
        self.assertEqual(json_response["workflow_type"], data["workflow_type"])
        self.assertIn("id", json_response)

        validate_url = reverse("api:hep-validate")
        validate_response = self.api_client.post(
            validate_url, format="json", data=hep_data_invalid()
        )

        expected_response = [
            {
                "message": "'Gooding, James, James Andrew, Jamie.' does not match '^[^,]+(,[^,]+)?(,?[^,]+)?$'",
                "path": ["authors", 0, "full_name"],
            }
        ]

        self.assertEqual(validate_response.status_code, 400)
        self.assertEqual(validate_response.json(), expected_response)

    def test_get_non_existent_workflow(self):
        self.api_client.force_authenticate(user=self.curator)
        detail_url = reverse("api:hep-detail", kwargs={"pk": "THISISFORSURENOTANID"})
        detail_response = self.api_client.get(detail_url)
        self.assertEqual(detail_response.status_code, 404)
        self.assertEqual(detail_response.json()["detail"], "Not found.")

    def test_get_hep_with_errors(self):
        self.api_client.force_authenticate(user=self.curator)
        data_invalid = hep_data_invalid()
        random_id = uuid.uuid4()
        HepWorkflow.objects.create(
            data=data_invalid,
            status=HepStatusChoices.APPROVAL,
            workflow_type=HepWorkflowType.HEP_CREATE,
            id=random_id,
        )

        detail_url = reverse("api:hep-detail", kwargs={"pk": random_id})
        response = self.api_client.get(detail_url)
        json_response = response.json()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(json_response["data"], {**data_invalid})
        self.assertEqual(json_response["validation_errors"], [])

        response = self.api_client.get(detail_url, {"validate": "true"})
        json_response = response.json()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            json_response["validation_errors"],
            [
                {
                    "message": "'Gooding, James, James Andrew, Jamie.' does not match '^[^,]+(,[^,]+)?(,?[^,]+)?$'",
                    "path": ["authors", 0, "full_name"],
                }
            ],
        )

    def test_get_hep_with_callback_url(self):
        self.api_client.force_authenticate(user=self.curator)

        cases = [
            (
                HepStatusChoices.APPROVAL_MERGE,
                "api:hep-resolve",
            ),
            (
                HepStatusChoices.ERROR_VALIDATION,
                "api:hep-restart",
            ),
            (
                HepStatusChoices.APPROVAL,
                None,
            ),
        ]

        for status, expected_route in cases:
            random_id = uuid.uuid4()
            HepWorkflow.objects.create(
                data=BASE,
                status=status,
                workflow_type=HepWorkflowType.HEP_CREATE,
                id=random_id,
            )

            detail_url = reverse("api:hep-detail", kwargs={"pk": random_id})
            response = self.api_client.get(detail_url)
            json_response = response.json()

            self.assertEqual(response.status_code, 200)
            self.assertIn("callback_url", json_response)

            if expected_route is None:
                self.assertIsNone(json_response["callback_url"])
            else:
                expected_path = reverse(expected_route, kwargs={"pk": random_id})
                self.assertIn(expected_path, json_response["callback_url"])

    def test_validate_valid_record(self):
        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-validate",
        )
        response = self.api_client.post(url, format="json", data=hep_data_valid())
        self.assertContains(response, "Record is valid.", status_code=200)

    def test_validate_not_valid_record(self):
        self.api_client.force_authenticate(user=self.curator)

        url = reverse(
            "api:hep-validate",
        )
        response = self.api_client.post(url, format="json", data=hep_data_invalid())
        expected_response = [
            {
                "message": "'Gooding, James, James Andrew, Jamie.' does not match '^[^,]+(,[^,]+)?(,?[^,]+)?$'",
                "path": ["authors", 0, "full_name"],
            }
        ]
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), expected_response)

    def test_validate_no_schema_record(self):
        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-validate",
        )
        response = self.api_client.post(url, format="json", data={})
        self.assertContains(
            response,
            'Unable to find \\"$schema\\" key in',
            status_code=400,
        )

    def test_validate_invalid_schema_record(self):
        self.api_client.force_authenticate(user=self.curator)
        data = {
            "$schema": "https://inspirehep.net/schemas/records/notajsonschema.json",
        }
        url = reverse(
            "api:hep-validate",
        )
        response = self.api_client.post(url, format="json", data=data)
        self.assertContains(
            response,
            text='Unable to find schema \\"https://inspirehep.net/schemas/records/notajsonschema.json\\"',
            status_code=400,
        )

    @patch("backoffice.common.airflow_utils.requests.post")
    def test_resolve(self, mock_post):
        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-resolve",
            kwargs={"pk": self.workflow.id},
        )
        data = {
            "action": HepResolutions.hep_accept,
        }
        response = self.api_client.post(url, format="json", data=data)
        self.assertEqual(response.status_code, 200)
        self.workflow.refresh_from_db()
        self.assertEqual(
            self.workflow.decisions.first().action, HepResolutions.hep_accept
        )
        self.assertEqual(self.workflow.status, HepStatusChoices.RUNNING)

    @patch("backoffice.common.airflow_utils.requests.post")
    def test_resolve_is_idempotent(self, mock_post):
        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-resolve",
            kwargs={"pk": self.workflow.id},
        )
        data = {
            "action": HepResolutions.hep_accept,
        }
        response1 = self.api_client.post(url, format="json", data=data)
        self.assertEqual(response1.status_code, 200)

        response2 = self.api_client.post(url, format="json", data=data)
        self.assertEqual(response2.status_code, 200)

        self.assertEqual(
            self.workflow.decisions.filter(action=HepResolutions.hep_accept).count(),
            1,
        )

    @patch(
        "backoffice.common.airflow_utils.requests.post",
        side_effect=RequestException("Airflow clear failed"),
    )
    def test_resolve_exception(self, mock_post):
        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-resolve",
            kwargs={"pk": self.workflow.id},
        )
        data = {
            "action": HepResolutions.hep_accept,
        }
        response = self.api_client.post(url, format="json", data=data)
        self.assertEqual(response.status_code, 502)
        self.workflow.refresh_from_db()
        self.assertTrue(self.workflow.decisions.exists())

    @patch("backoffice.common.airflow_utils.requests.post")
    def test_batch_resolve(self, mock_post):
        mock_post.return_value = Mock(
            status_code=200,
            content=b"",
            raise_for_status=Mock(),
        )
        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-batch-resolve-list",
        )

        wfs_ids = []
        for _ in range(3):
            wf_id = HepWorkflow.objects.create(
                data={},
                status=HepStatusChoices.APPROVAL,
                workflow_type=HepWorkflowType.HEP_CREATE,
            )
            wfs_ids.append(wf_id.id)

        data = {
            "ids": wfs_ids,
            "action": HepResolutions.hep_accept,
        }
        response = self.api_client.post(url, format="json", data=data)
        self.assertEqual(response.status_code, 202)
        for id in wfs_ids:
            workflow = HepWorkflow.objects.get(id=id)
            self.assertEqual(
                workflow.decisions.first().action, HepResolutions.hep_accept
            )

            self.assertEqual(workflow.status, HepStatusChoices.RUNNING)
        self.assertEqual(mock_post.call_count, len(wfs_ids))

    @patch("backoffice.common.airflow_utils.requests.post")
    def test_batch_resolve_skips_workflow_with_exclusive_decision(self, mock_post):
        workflow = HepWorkflow.objects.create(
            data={},
            status=HepStatusChoices.APPROVAL,
            workflow_type=HepWorkflowType.HEP_CREATE,
        )
        HepDecision.objects.create(
            workflow=workflow,
            user=self.curator,
            action=HepResolutions.hep_accept_core,
        )
        self.api_client.force_authenticate(user=self.curator)

        response = self.api_client.post(
            reverse("api:hep-batch-resolve-list"),
            format="json",
            data={
                "ids": [workflow.id],
                "action": HepResolutions.hep_accept,
            },
        )

        self.assertEqual(response.status_code, 202, response.data)
        self.assertEqual(response.data["ids"], [])
        mock_post.assert_not_called()
        workflow.refresh_from_db()
        self.assertEqual(workflow.status, HepStatusChoices.APPROVAL)
        self.assertEqual(workflow.decisions.count(), 1)

    @patch("backoffice.common.airflow_utils.requests.post")
    def test_batch_resolve_exception_partial_success(self, mock_post):
        response_ok = Mock(
            status_code=200,
            content=b"",
            raise_for_status=Mock(),
        )
        mock_post.side_effect = [
            response_ok,
            RequestException("Airflow clear failed"),
            response_ok,
        ]
        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-batch-resolve-list",
        )

        wf_resolve_success = [True, False, True]

        wfs_ids = []
        for _ in range(len(wf_resolve_success)):
            wf_id = HepWorkflow.objects.create(
                data={},
                status=HepStatusChoices.APPROVAL,
                workflow_type=HepWorkflowType.HEP_CREATE,
            )
            wfs_ids.append(wf_id.id)

        data = {
            "ids": wfs_ids,
            "action": HepResolutions.hep_accept,
        }
        response = self.api_client.post(url, format="json", data=data)
        self.assertEqual(response.status_code, 202)

        for wf_id, success in zip(wfs_ids, wf_resolve_success):
            workflow = HepWorkflow.objects.get(id=wf_id)
            if success:
                self.assertEqual(workflow.status, HepStatusChoices.RUNNING)
                self.assertEqual(
                    workflow.decisions.first().action, HepResolutions.hep_accept
                )
            else:
                self.assertEqual(workflow.status, HepStatusChoices.ERROR)
                self.assertEqual(
                    workflow.decisions.first().action, HepResolutions.hep_accept
                )

    @pytest.mark.vcr
    def test_discard(self):
        dag_id = WORKFLOW_DAGS[self.workflow.workflow_type]

        self.content, self.status_code = airflow_utils.trigger_airflow_dag(
            dag_id, str(self.workflow.id)
        )

        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-discard",
            kwargs={"pk": self.workflow.id},
        )
        data = {
            "note": "Discarding this workflow for testing purposes.",
        }
        response = self.api_client.post(url, format="json", data=data)
        self.assertEqual(response.status_code, 200)
        self.workflow.refresh_from_db()
        self.assertEqual(self.workflow.status, HepStatusChoices.COMPLETED)
        self.assertEqual(self.workflow.decisions.first().action, HepResolutions.discard)

        airflow_utils.delete_workflow_dag(dag_id, self.workflow.id)

    @pytest.mark.vcr
    def test_block(self):
        dag_id = WORKFLOW_DAGS[self.workflow.workflow_type]

        self.content, self.status_code = airflow_utils.trigger_airflow_dag(
            dag_id, str(self.workflow.id)
        )

        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-block",
            kwargs={"pk": self.workflow.id},
        )
        data = {
            "note": "Blocking this workflow for testing purposes.",
        }
        response = self.api_client.post(url, format="json", data=data)
        self.assertEqual(response.status_code, 200)
        self.workflow.refresh_from_db()
        self.assertEqual(self.workflow.status, HepStatusChoices.BLOCKED)

        airflow_utils.delete_workflow_dag(dag_id, self.workflow.id)

    @pytest.mark.vcr
    def test_restart(self):
        self.workflow.status = HepStatusChoices.ERROR
        self.workflow.save()

        dag_id = WORKFLOW_DAGS[self.workflow.workflow_type]

        self.content, self.status_code = airflow_utils.trigger_airflow_dag(
            dag_id, str(self.workflow.id)
        )

        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-restart",
            kwargs={"pk": self.workflow.id},
        )
        data = {
            "restart_current_task": True,
        }
        response = self.api_client.post(url, format="json", data=data)
        self.assertEqual(response.status_code, 200)
        self.workflow.refresh_from_db()
        self.assertEqual(self.workflow.status, HepStatusChoices.RUNNING)

        airflow_utils.delete_workflow_dag(dag_id, self.workflow.id)

    @patch("backoffice.hep.api.views.airflow_utils.clear_airflow_dag_run")
    def test_restart_current_task_requires_workflow_in_error_state(
        self, mock_clear_airflow_dag_run
    ):
        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-restart",
            kwargs={"pk": self.workflow.id},
        )

        response = self.api_client.post(
            url,
            format="json",
            data={"restart_current_task": True},
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json()["message"],
            "Can only restart current task for workflows in error state.",
        )
        self.workflow.refresh_from_db()
        self.assertEqual(self.workflow.status, HepStatusChoices.APPROVAL)
        mock_clear_airflow_dag_run.assert_not_called()

    @patch(
        "backoffice.common.views.airflow_utils.clear_airflow_dag_run",
        side_effect=RequestException("Airflow clear failed"),
    )
    def test_restart_airflow_error(self, mock_clear_airflow_dag_run):
        self.workflow.status = HepStatusChoices.ERROR
        self.workflow.save()
        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-restart",
            kwargs={"pk": self.workflow.id},
        )
        response = self.api_client.post(
            url, format="json", data={"restart_current_task": True}
        )
        self.assertEqual(response.status_code, 502)
        self.assertEqual(
            response.json()["error"],
            f"Error restarting Airflow DAGs for workflow {self.workflow.id}",
        )
        self.workflow.refresh_from_db()
        self.assertEqual(self.workflow.status, HepStatusChoices.ERROR)
        mock_clear_airflow_dag_run.assert_called_once()

    @patch("backoffice.common.views.airflow_utils.delete_workflow_dag")
    @patch("backoffice.common.views.delete_workflow_dag_run.delay")
    def test_delete_dag_run(self, mock_delay, mock_delete_workflow_dag):
        self.workflow.status = HepStatusChoices.COMPLETED
        self.workflow.save()
        self.api_client.force_authenticate(user=self.admin)
        url = reverse("api:hep-dag-run", kwargs={"pk": self.workflow.id})

        response = self.api_client.delete(url)

        self.assertEqual(response.status_code, 202)
        mock_delay.assert_called_once_with(
            WORKFLOW_DAGS[self.workflow.workflow_type], str(self.workflow.id)
        )
        mock_delete_workflow_dag.assert_not_called()
        self.assertTrue(HepWorkflow.objects.filter(id=self.workflow.id).exists())

    @patch("backoffice.common.views.airflow_utils.delete_workflow_dag")
    @patch(
        "backoffice.common.views.delete_workflow_dag_run.delay",
        side_effect=Exception("Broker unavailable"),
    )
    def test_delete_dag_run_broker_unavailable_falls_back_inline(
        self, mock_delay, mock_delete_workflow_dag
    ):
        self.workflow.status = HepStatusChoices.COMPLETED
        self.workflow.save()
        self.api_client.force_authenticate(user=self.admin)
        url = reverse("api:hep-dag-run", kwargs={"pk": self.workflow.id})

        response = self.api_client.delete(url)

        self.assertEqual(response.status_code, 204)
        mock_delay.assert_called_once()
        mock_delete_workflow_dag.assert_called_once_with(
            WORKFLOW_DAGS[self.workflow.workflow_type], str(self.workflow.id)
        )
        self.assertTrue(HepWorkflow.objects.filter(id=self.workflow.id).exists())

    @patch("backoffice.common.views.airflow_utils.delete_workflow_dag")
    @patch("backoffice.common.views.delete_workflow_dag_run.delay")
    def test_delete_dag_run_requires_completed_workflow(
        self, mock_delay, mock_delete_workflow_dag
    ):
        self.api_client.force_authenticate(user=self.admin)
        url = reverse("api:hep-dag-run", kwargs={"pk": self.workflow.id})

        response = self.api_client.delete(url)

        self.assertEqual(response.status_code, 400)
        mock_delay.assert_not_called()
        mock_delete_workflow_dag.assert_not_called()

    @patch(
        "backoffice.common.views.airflow_utils.delete_workflow_dag",
        side_effect=RequestException("Airflow delete failed"),
    )
    @patch(
        "backoffice.common.views.delete_workflow_dag_run.delay",
        side_effect=Exception("Broker unavailable"),
    )
    def test_delete_dag_run_airflow_error(self, mock_delay, mock_delete_workflow_dag):
        self.workflow.status = HepStatusChoices.COMPLETED
        self.workflow.save()
        self.api_client.force_authenticate(user=self.admin)
        url = reverse("api:hep-dag-run", kwargs={"pk": self.workflow.id})

        response = self.api_client.delete(url)

        self.assertEqual(response.status_code, 502)
        self.assertEqual(
            response.json()["error"],
            f"Error deleting Airflow dag run for workflow {self.workflow.id}",
        )

    def test_restart_completed_workflow(self):
        completed_workflow = HepWorkflow.objects.create(
            data={},
            status=HepStatusChoices.COMPLETED,
            workflow_type=HepWorkflowType.HEP_CREATE,
            id=uuid.UUID(int=3),
        )
        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-restart",
            kwargs={"pk": completed_workflow.id},
        )
        data = {
            "restart_current_task": True,
        }
        response = self.api_client.post(url, format="json", data=data)
        self.assertEqual(response.status_code, 400)
        completed_workflow.refresh_from_db()
        self.assertEqual(completed_workflow.status, HepStatusChoices.COMPLETED)
        self.assertEqual(
            response.json()["message"], "Cannot restart a completed workflow."
        )

    def test_restore_publisher_workflow(self):
        source_data = hep_data_valid()
        updated_data = deepcopy(source_data)
        updated_data["titles"][0]["title"] = "Changed title"
        self.workflow.data = updated_data
        self.workflow.source_data = source_data
        self.workflow.workflow_type = HepWorkflowType.HEP_PUBLISHER_UPDATE
        self.workflow.save()
        HepDecision.objects.create(
            workflow=self.workflow, user=self.user, action=HepResolutions.hep_accept
        )

        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-restore",
            kwargs={"pk": self.workflow.id},
        )
        response = self.api_client.post(url, format="json")

        self.workflow.refresh_from_db()
        self.assertFalse(self.workflow.decisions.exists())
        self.assertEqual(response.json()["data"], {**source_data})
        self.assertEqual(
            response.json()["workflow_type"], HepWorkflowType.HEP_PUBLISHER_CREATE
        )

    def test_restore_manual_merge_workflow(self):
        merged_data = hep_data_valid()
        self.workflow.data = merged_data
        self.workflow.source_data = hep_data_valid()
        self.workflow.workflow_type = HepWorkflowType.HEP_MANUAL_MERGE
        self.workflow.merge_details = {"conflicts": [{"path": "/titles/0"}]}
        self.workflow.save()
        HepDecision.objects.create(
            workflow=self.workflow,
            user=self.user,
            action=HepResolutions.manual_merge_approve,
        )

        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-restore",
            kwargs={"pk": self.workflow.id},
        )
        response = self.api_client.post(url, format="json")

        self.workflow.refresh_from_db()
        self.assertFalse(self.workflow.decisions.exists())
        self.assertIsNone(self.workflow.merge_details)
        self.assertEqual(
            response.json()["workflow_type"], HepWorkflowType.HEP_MANUAL_MERGE
        )

    def test_restore_manual_merge_workflow_keeps_control_numbers(self):
        self.workflow.source_data = hep_data_valid()
        self.workflow.workflow_type = HepWorkflowType.HEP_MANUAL_MERGE
        self.workflow.merge_details = {
            "head_control_number": 111,
            "update_control_number": 222,
            "head_uuid": "head-uuid",
            "conflicts": [{"path": "/titles/0"}],
        }
        self.workflow.save()

        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-restore",
            kwargs={"pk": self.workflow.id},
        )
        self.api_client.post(url, format="json")

        self.workflow.refresh_from_db()
        self.assertEqual(
            self.workflow.merge_details,
            {"head_control_number": 111, "update_control_number": 222},
        )

    def test_restore_submission_workflow(self):
        source_data = hep_data_valid()
        source_data["acquisition_source"] = {
            "source": "submitter",
            "method": "submitter",
        }
        updated_data = deepcopy(source_data)
        updated_data["titles"][0]["title"] = "Changed title"
        self.workflow.data = updated_data
        self.workflow.source_data = source_data
        self.workflow.workflow_type = HepWorkflowType.HEP_UPDATE
        self.workflow.save()
        HepDecision.objects.create(
            workflow=self.workflow, user=self.user, action=HepResolutions.hep_accept
        )

        self.api_client.force_authenticate(user=self.curator)
        url = reverse(
            "api:hep-restore",
            kwargs={"pk": self.workflow.id},
        )
        response = self.api_client.post(url, format="json")

        self.workflow.refresh_from_db()
        self.assertFalse(self.workflow.decisions.exists())
        self.assertEqual(response.json()["data"], {**source_data})
        self.assertEqual(
            response.json()["workflow_type"], HepWorkflowType.HEP_SUBMISSION
        )
