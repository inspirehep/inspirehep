import uuid
import json
import pytest
import requests
from unittest.mock import patch
from backoffice.common import airflow_utils
from backoffice.authors.constants import AuthorWorkflowType
from backoffice.common.constants import WORKFLOW_DAGS
from django.test import TransactionTestCase
from requests import HTTPError, RequestException


class TestAirflowUtils(TransactionTestCase):
    def setUp(self):
        self.workflow_id = uuid.UUID(int=1)
        self.workflow_type = AuthorWorkflowType.AUTHOR_CREATE
        self.dag_id = WORKFLOW_DAGS[self.workflow_type]
        self.extra_data = {"test": "test"}
        self.workflow_serialized = {"id": "id"}

        self.content, self.status_code = airflow_utils.trigger_airflow_dag(
            self.dag_id,
            str(self.workflow_id),
            data=self.extra_data,
            workflow=self.workflow_serialized,
        )

    def tearDown(self):
        try:
            airflow_utils.delete_workflow_dag(self.dag_id, self.workflow_id)
        except HTTPError:
            pass

    @pytest.mark.vcr
    def test_trigger_airflow_dag(self):
        json_content = json.loads(self.content)
        self.assertEqual(self.status_code, 200)
        self.assertEqual(json_content["conf"]["data"], self.extra_data)
        self.assertEqual(json_content["conf"]["workflow"], self.workflow_serialized)

    @pytest.mark.vcr
    def test_delete_workflow_dag(self):
        _, status_code = airflow_utils.delete_workflow_dag(
            self.dag_id, self.workflow_id
        )
        self.assertEqual(status_code, 204)

    @pytest.mark.vcr
    def test_delete_workflow_dag_not_found(self):
        _, status_code = airflow_utils.delete_workflow_dag(
            "THISISNOTVALID", self.workflow_id
        )
        self.assertEqual(status_code, 404)

    @pytest.mark.vcr
    def test_delete_workflow_dag_error(self):
        response = requests.Response()
        response.status_code = 500
        with (
            patch.object(airflow_utils.requests, "delete", return_value=response),
            self.assertRaises(RequestException) as context,
        ):
            airflow_utils.delete_workflow_dag(self.dag_id, self.workflow_id)
        self.assertEqual(context.exception.response.status_code, 500)
