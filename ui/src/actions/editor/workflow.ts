import { Action, ActionCreator } from 'redux';
import { ThunkDispatch } from 'redux-thunk';

import {
  EDITOR_WORKFLOW_ERROR,
  EDITOR_WORKFLOW_REQUEST,
  EDITOR_WORKFLOW_SAVE_ERROR,
  EDITOR_WORKFLOW_SAVE_REQUEST,
  EDITOR_WORKFLOW_SAVE_SUCCESS,
  EDITOR_WORKFLOW_SCHEMA_ERROR,
  EDITOR_WORKFLOW_SCHEMA_REQUEST,
  EDITOR_WORKFLOW_SCHEMA_SUCCESS,
  EDITOR_WORKFLOW_SUCCESS,
} from '../actionTypes';
import { PidType, RootState } from '../../types';
import { HttpClientWrapper } from '../../common/http';
import {
  notifyEditionError,
  notifyEditionInProgress,
  notifyEditionSuccess,
} from '../../editor/notifications';
import { httpErrorToActionPayload } from '../../common/utils';
import { LITERATURE_PID_TYPE } from '../../common/constants';
import { BACKOFFICE_API } from '../../common/routes';
import { httpClient as backofficeHttpClient } from '../backoffice';

type Dispatch = ThunkDispatch<RootState, HttpClientWrapper, Action>;

function fetchingWorkflowSchema() {
  return {
    type: EDITOR_WORKFLOW_SCHEMA_REQUEST,
  };
}

function fetchWorkflowSchemaSuccess(data: any) {
  return {
    type: EDITOR_WORKFLOW_SCHEMA_SUCCESS,
    payload: { data },
  };
}

function fetchWorkflowSchemaError(errorPayload: { error: Error }) {
  return {
    type: EDITOR_WORKFLOW_SCHEMA_ERROR,
    payload: { ...errorPayload },
  };
}

export function fetchWorkflowSchema(
  url: string
): (
  dispatch: ActionCreator<Action>,
  getState: () => RootState,
  http: HttpClientWrapper
) => Promise<void> {
  return async (dispatch, _getState, http) => {
    dispatch(fetchingWorkflowSchema());

    try {
      const response = await http.get(url);
      dispatch(fetchWorkflowSchemaSuccess(response?.data));
    } catch (err) {
      const error = httpErrorToActionPayload(err);
      dispatch(fetchWorkflowSchemaError(error));
    }
  };
}

function fetchingWorkflow() {
  return {
    type: EDITOR_WORKFLOW_REQUEST,
  };
}

function fetchWorkflowSuccess(data: any) {
  return {
    type: EDITOR_WORKFLOW_SUCCESS,
    payload: { data },
  };
}

function fetchWorkflowError(errorPayload: { error: Error }) {
  return {
    type: EDITOR_WORKFLOW_ERROR,
    payload: { ...errorPayload },
  };
}

export function fetchWorkflow(
  type: PidType,
  id: string
): (
  dispatch: Dispatch,
  getState: () => RootState,
  http: HttpClientWrapper
) => Promise<void> {
  return async (dispatch) => {
    dispatch(fetchingWorkflow());
    const query = type === LITERATURE_PID_TYPE ? '?validate=true' : '';
    const resolveQuery = `${BACKOFFICE_API}/workflows/${type}/${id}/${query}`;

    try {
      const response = await backofficeHttpClient.get(resolveQuery);
      dispatch(fetchWorkflowSuccess(response?.data));
      await dispatch(fetchWorkflowSchema(response?.data.data.$schema));
    } catch (err) {
      const error = httpErrorToActionPayload(err);
      dispatch(fetchWorkflowError(error));
    }
  };
}

function savingWorkflow() {
  return {
    type: EDITOR_WORKFLOW_SAVE_REQUEST,
  };
}

function saveWorkflowSuccess(data: any) {
  return {
    type: EDITOR_WORKFLOW_SAVE_SUCCESS,
    payload: { data },
  };
}

function saveWorkflowError(errorPayload: { error: Error }) {
  return {
    type: EDITOR_WORKFLOW_SAVE_ERROR,
    payload: { ...errorPayload },
  };
}

async function getLinkedReferences(
  http: HttpClientWrapper,
  references: object[] | undefined
): Promise<object[] | undefined> {
  if (!references) {
    return undefined;
  }
  try {
    const response = await http.post('/matcher/linked_references', {
      references,
    });
    return response.data.references;
  } catch {
    return undefined;
  }
}

function getCallbackPayload(
  workflow: any
): Record<string, string | boolean> | undefined {
  switch (workflow.status) {
    case 'missing_subject_fields':
      return { action: 'missing_subject_fields' };
    case 'error_validation':
      return { restart_current_task: true };
    case 'approval_merge':
      return {
        action:
          workflow.workflow_type === 'HEP_MANUAL_MERGE'
            ? 'manual_merge_approve'
            : 'merge_approve',
      };
    default:
      return undefined;
  }
}

function hasUnresolvedConflicts(workflow: any) {
  return (
    workflow.status === 'approval_merge' &&
    workflow.merge_details?.conflicts?.length > 0
  );
}

export function saveWorkflow(
  type: PidType,
  id: string,
  workflow: any
): (
  dispatch: Dispatch,
  getState: () => RootState,
  http: HttpClientWrapper
) => Promise<boolean> {
  return async (dispatch, getState, http) => {
    dispatch(savingWorkflow());
    notifyEditionInProgress(id, type);
    try {
      const currentWorkflow =
        getState().editor.getIn(['workflowData', 'workflow'])?.toJS() || {};

      let data = workflow;
      if (type === LITERATURE_PID_TYPE) {
        const linkedReferences = await getLinkedReferences(
          http,
          workflow.references
        );
        if (linkedReferences) {
          data = { ...workflow, references: linkedReferences };
        }
      }

      await backofficeHttpClient.post(
        `${BACKOFFICE_API}/workflows/${type}/validate/`,
        data
      );
      const response = await backofficeHttpClient.put(
        `${BACKOFFICE_API}/workflows/${type}/${id}/`,
        { ...currentWorkflow, data }
      );
      dispatch(saveWorkflowSuccess(response?.data));
      notifyEditionSuccess(id, type);

      const callbackUrl = currentWorkflow.callback_url;
      const callbackPayload = getCallbackPayload(currentWorkflow);
      if (
        callbackUrl &&
        callbackPayload &&
        !hasUnresolvedConflicts(currentWorkflow)
      ) {
        try {
          await backofficeHttpClient.post(callbackUrl, callbackPayload);
          window.location.href = `${window.location.origin}/backoffice/${type}/${id}`;
        } catch (callbackErr) {
          const callbackResponse = (callbackErr as any)?.response;
          if (
            callbackResponse?.status === 400 &&
            callbackResponse.data?.error_code === 'VALIDATION_ERROR' &&
            callbackResponse.data?.workflow
          ) {
            dispatch(saveWorkflowSuccess(callbackResponse.data.workflow));
          }
          throw callbackErr;
        }
      }
      return true;
    } catch (err) {
      const responseData = (err as any)?.response?.data;
      const error = Array.isArray(responseData)
        ? {
            error: {
              status: (err as any).response.status,
              errors: responseData,
            },
          }
        : httpErrorToActionPayload(err);
      notifyEditionError(
        (Array.isArray(responseData)
          ? 'Schema validation error'
          : typeof error?.error === 'string'
            ? error?.error
            : error?.error?.message) || 'An error occurred',
        type
      );
      dispatch(saveWorkflowError(error));
      return false;
    }
  };
}
