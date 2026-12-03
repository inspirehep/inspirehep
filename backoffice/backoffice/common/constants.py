from django.db import models

from backoffice.authors.constants import AuthorWorkflowType
from backoffice.hep.constants import HepWorkflowType


class WorkflowDags(models.TextChoices):
    HEP_CREATE = "hep_create_dag", "HEP create"
    HEP_MANUAL_MERGE = "hep_manual_merge_dag", "HEP manual merge"
    AUTHOR_CREATE = "author_create_initialization_dag", "Author create"
    AUTHOR_UPDATE = "author_update_dag", "Author update"


WORKFLOW_DAGS = {
    HepWorkflowType.HEP_CREATE: WorkflowDags.HEP_CREATE,
    HepWorkflowType.HEP_PUBLISHER_CREATE: WorkflowDags.HEP_CREATE,
    HepWorkflowType.HEP_PUBLISHER_UPDATE: WorkflowDags.HEP_CREATE,
    HepWorkflowType.HEP_SUBMISSION: WorkflowDags.HEP_CREATE,
    HepWorkflowType.HEP_MANUAL_MERGE: WorkflowDags.HEP_MANUAL_MERGE,
    HepWorkflowType.HEP_UPDATE: WorkflowDags.HEP_CREATE,
    AuthorWorkflowType.AUTHOR_CREATE: WorkflowDags.AUTHOR_CREATE,
    AuthorWorkflowType.AUTHOR_UPDATE: WorkflowDags.AUTHOR_UPDATE,
}

APPLICATION_VND_INSPIREHEP_JSON = "application/vnd.inspirehep.backoffice-ui+json"
