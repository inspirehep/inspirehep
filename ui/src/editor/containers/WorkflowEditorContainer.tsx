import { legacy_connect as connect } from 'react-redux';

import {
  fetchQueues,
  fetchTickets,
  fetchUsers,
} from '../../actions/editor/tickets';
import { PidType, RootState } from '../../types';
import withRouteActionsDispatcher from '../../common/withRouteActionsDispatcher';
import '../components/customTemplates/Templates.less';

import { resetEditor } from '../../actions/editor/common';
import CommonEditor from '../components/CommonEditor';
import { fetchWorkflow, saveWorkflow } from '../../actions/editor/workflow';
import prepareSchema from '../utils/prepareSchema';
import { getUiSchema } from '../utils/getUiSchema';

const getUiSchemaFromFormData = (formData?: any) =>
  getUiSchema(formData?.$schema, formData?.document_type?.[0]);

const stateToProps = (state: RootState) => ({
  data: state.editor.getIn(['workflowData', 'workflow']).get('data'),
  schema: state.editor.getIn(['workflowData', 'schema'])
    ? prepareSchema(state.editor.getIn(['workflowData', 'schema']).toJS())
    : null,
  error:
    state.editor.getIn(['workflowData', 'fetchWorkflowError']) ??
    state.editor.getIn(['workflowData', 'fetchSchemaError']),
  validationErrors: state.editor
    .getIn(['workflowData', 'workflow'])
    .get('validation_errors'),
  saveErrorMessage:
    state.editor.getIn(['workflowData', 'saveError', 'errors']) ??
    state.editor.getIn(['workflowData', 'saveError', 'message']),
  save: saveWorkflow,
  getUiSchema: getUiSchemaFromFormData,
  withRevisions: false as const,
});

const WorkflowEditorContainer = connect(stateToProps)(CommonEditor);

export default withRouteActionsDispatcher(WorkflowEditorContainer, {
  routeParamSelector: ({ id, type }) => `${type}/${id}`,
  routeActions: (param) => {
    const [type, id] = param.split('/');
    return [
      resetEditor(),
      fetchWorkflow(type as PidType, id),
      fetchQueues(),
      fetchUsers(),
      fetchTickets(id),
    ];
  },
  loadingStateSelector: (state: RootState) => {
    const fetchingWorkflow =
      !state.editor.hasIn(['workflowData', 'workflow', 'data']) &&
      !state.editor.getIn(['workflowData', 'fetchWorkflowError']);
    const fetchingWorkflowFailed = !!state.editor.getIn([
      'workflowData',
      'fetchWorkflowError',
    ]);
    const fetchingSchema =
      !state.editor.getIn(['workflowData', 'schema']) &&
      !state.editor.getIn(['workflowData', 'fetchSchemaError']);
    return fetchingWorkflow || (!fetchingWorkflowFailed && fetchingSchema);
  },
});
