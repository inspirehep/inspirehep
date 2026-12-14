from unittest.mock import Mock, patch
from types import SimpleNamespace
import pytest
import uuid
from django.apps import apps
from django.contrib.auth import get_user_model
from django.test import TransactionTestCase
from rest_framework.exceptions import ValidationError
from backoffice.hep.utils import (
    resolve_workflow,
    complete_workflow,
    get_restored_hep_workflow_type,
    get_restored_merge_details,
    is_another_hep_submission_running,
    get_running_manual_merge,
)

from backoffice.hep.constants import HepStatusChoices, HepResolutions, HepWorkflowType
from backoffice.hep.models import HepDecision
from backoffice.hep.api.serializers import HepDecisionSerializer
from backoffice.common.utils import add_decision

User = get_user_model()
HepWorkflow = apps.get_model(app_label="hep", model_name="HepWorkflow")


class TestUtils(TransactionTestCase):
    reset_sequences = True
    fixtures = ["backoffice/fixtures/groups.json"]

    def setUp(self):
        super().setUp()
        self.workflow = HepWorkflow.objects.create(
            data={}, status=HepStatusChoices.APPROVAL
        )
        self.user = User.objects.create_user(
            email="testuser@test.com", password="12345"
        )

    def test_add_decision(self):
        decision_data = add_decision(
            HepDecisionSerializer,
            self.workflow.id,
            self.user,
            HepResolutions.hep_accept,
        )
        self.assertIsNotNone(decision_data)

    def test_add_decision_is_idempotent(self):
        first = add_decision(
            HepDecisionSerializer,
            self.workflow.id,
            self.user,
            HepResolutions.auto_reject,
        )
        second = add_decision(
            HepDecisionSerializer,
            self.workflow.id,
            self.user,
            HepResolutions.auto_reject,
        )
        self.assertEqual(
            HepDecision.objects.filter(
                workflow=self.workflow, action=HepResolutions.auto_reject
            ).count(),
            1,
        )
        self.assertIsNotNone(second)
        self.assertEqual(first["action"], second["action"])

    def test_add_decision_validation_errors(self):
        with pytest.raises(ValidationError):
            add_decision(
                HepDecisionSerializer,
                self.workflow.id,
                self.user,
                "wrong",
            )

        with pytest.raises(ValidationError):
            add_decision(
                HepDecisionSerializer,
                uuid.UUID(int=0),
                self.user,
                HepResolutions.hep_accept,
            )

    def test_resolve_workflow(self):
        decision_data = {
            "action": HepResolutions.auto_reject,
            "value": "",
        }
        workflow = resolve_workflow(self.workflow.id, decision_data, self.user)
        self.assertEqual(workflow.status, HepStatusChoices.RUNNING)
        self.assertEqual(workflow.decisions.first().action, HepResolutions.auto_reject)

        resolve_workflow(self.workflow.id, decision_data, self.user)
        self.assertEqual(
            HepDecision.objects.filter(
                workflow=self.workflow, action=HepResolutions.auto_reject
            ).count(),
            1,
        )

    @patch("requests.patch")
    def test_complete_workflow(self, mock_patch):
        mock_response = Mock()
        mock_response.status_code = 200
        mock_patch.return_value = mock_response

        request_data = {
            "note": "completing workflow",
        }

        complete_workflow(self.workflow.id, request_data)

    def test_get_restored_hep_workflow_type_for_publisher(self):
        workflow = SimpleNamespace(
            workflow_type=HepWorkflowType.HEP_PUBLISHER_UPDATE,
            source_data={},
        )

        restored_type = get_restored_hep_workflow_type(workflow)

        self.assertEqual(restored_type, HepWorkflowType.HEP_PUBLISHER_CREATE)

    def test_get_restored_hep_workflow_type_for_manual_merge(self):
        workflow = SimpleNamespace(
            workflow_type=HepWorkflowType.HEP_MANUAL_MERGE,
            source_data={"acquisition_source": {"method": "submitter"}},
        )

        restored_type = get_restored_hep_workflow_type(workflow)

        self.assertEqual(restored_type, HepWorkflowType.HEP_MANUAL_MERGE)

    def test_get_restored_hep_workflow_type_for_submission(self):
        workflow = SimpleNamespace(
            workflow_type=HepWorkflowType.HEP_UPDATE,
            source_data={"acquisition_source": {"method": "submitter"}},
        )

        restored_type = get_restored_hep_workflow_type(workflow)

        self.assertEqual(restored_type, HepWorkflowType.HEP_SUBMISSION)

    def test_get_restored_hep_workflow_type_for_arxiv(self):
        workflow = SimpleNamespace(
            workflow_type=HepWorkflowType.HEP_UPDATE,
            source_data={},
        )

        restored_type = get_restored_hep_workflow_type(workflow)

        self.assertEqual(restored_type, HepWorkflowType.HEP_CREATE)

    @patch("backoffice.hep.utils.opensearch_client.search")
    def test_is_another_hep_submission_running_matches_identifiers(self, mock_search):
        mock_search.return_value = {"hits": {"total": {"value": 1}}}
        result = is_another_hep_submission_running(
            {
                "data": {
                    "arxiv_eprints": [
                        {"value": "2502.05665"},
                        {"value": "2504.01123"},
                    ],
                    "dois": [{"value": "10.1103/fc8j-tb8k"}],
                }
            }
        )

        self.assertTrue(result)
        mock_search.assert_called_once_with(
            index="backoffice-backend-test-hep-workflows",
            body={
                "query": {
                    "bool": {
                        "must": [
                            {"term": {"data.acquisition_source.method": "submitter"}}
                        ],
                        "must_not": [
                            {"match": {"status": HepStatusChoices.COMPLETED}},
                        ],
                        "should": [
                            {
                                "terms": {
                                    "data.arxiv_eprints.value": [
                                        "2502.05665",
                                        "2504.01123",
                                    ]
                                }
                            },
                            {"terms": {"data.dois.value": ["10.1103/fc8j-tb8k"]}},
                        ],
                        "minimum_should_match": 1,
                    }
                }
            },
        )

    @patch("backoffice.hep.utils.opensearch_client.search")
    def test_is_another_hep_submission_running_ignores_opensearch_error(
        self, mock_search
    ):
        mock_search.side_effect = Exception("OpenSearch unavailable")

        with self.assertLogs("backoffice.hep.utils", level="ERROR") as logs:
            result = is_another_hep_submission_running(
                {
                    "data": {
                        "arxiv_eprints": [{"value": "2502.05665"}],
                    }
                }
            )

        self.assertFalse(result)
        mock_search.assert_called_once()
        self.assertIn("OpenSearch unavailable", logs.output[0])

    @patch("backoffice.hep.utils.opensearch_client.search")
    def test_is_another_hep_submission_running_skips_without_identifiers(
        self, mock_search
    ):
        result = is_another_hep_submission_running({"data": {}})

        self.assertFalse(result)
        mock_search.assert_not_called()

    @patch("backoffice.hep.utils.opensearch_client.search")
    def test_is_another_hep_submission_running_skips_null_arxiv_value(
        self, mock_search
    ):
        result = is_another_hep_submission_running(
            {"data": {"arxiv_eprints": [{"value": None}]}}
        )

        self.assertFalse(result)
        mock_search.assert_not_called()

    def test_get_restored_merge_details_keeps_control_numbers(self):
        workflow = SimpleNamespace(
            workflow_type=HepWorkflowType.HEP_MANUAL_MERGE,
            merge_details={
                "head_control_number": 111,
                "update_control_number": 222,
                "conflicts": [{"path": "/titles/0"}],
            },
        )

        self.assertEqual(
            get_restored_merge_details(workflow),
            {"head_control_number": 111, "update_control_number": 222},
        )

    def test_get_restored_merge_details_for_other_workflow_types(self):
        workflow = SimpleNamespace(
            workflow_type=HepWorkflowType.HEP_UPDATE,
            merge_details={"head_control_number": 111, "update_control_number": 222},
        )

        self.assertIsNone(get_restored_merge_details(workflow))

    def _create_manual_merge(self, head, update, status=HepStatusChoices.ERROR):
        return HepWorkflow.objects.create(
            data={},
            workflow_type=HepWorkflowType.HEP_MANUAL_MERGE,
            status=status,
            merge_details={
                "head_control_number": head,
                "update_control_number": update,
            },
        )

    def test_get_running_manual_merge_matches_pair_in_either_order(self):
        existing = self._create_manual_merge(111, 222)

        for head, update in [(111, 222), (222, 111)]:
            with self.subTest(head=head, update=update):
                result = get_running_manual_merge(
                    {
                        "merge_details": {
                            "head_control_number": head,
                            "update_control_number": update,
                        }
                    }
                )

                self.assertEqual(result, existing)

    def test_get_running_manual_merge_ignores_partial_matches(self):
        self._create_manual_merge(111, 222)

        for head, update in [(111, 333), (333, 222), (222, 333)]:
            with self.subTest(head=head, update=update):
                self.assertIsNone(
                    get_running_manual_merge(
                        {
                            "merge_details": {
                                "head_control_number": head,
                                "update_control_number": update,
                            }
                        }
                    )
                )
