import { fromJS } from 'immutable';
import { screen, within } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';

import { getStore, mockActionCreator } from '../../fixtures/store';
import { renderWithProviders } from '../../fixtures/render';
import { fetchWorkflow, saveWorkflow } from '../../actions/editor/workflow';
import WorkflowEditorContainer from '../containers/WorkflowEditorContainer';
import { authorWorkflow, authorSchema } from './workflowFixtures';

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useParams: vi.fn().mockReturnValue({ id: 123, type: 'authors' }),
  };
});

vi.mock('../../actions/editor/workflow', async () => {
  const actual = await vi.importActual('../../actions/editor/workflow');
  return {
    ...actual,
    fetchWorkflow: vi.fn(),
    saveWorkflow: vi.fn(),
  };
});

mockActionCreator(fetchWorkflow);
mockActionCreator(saveWorkflow);

const baseEditorState = {
  workflowData: {
    workflow: authorWorkflow,
    schema: authorSchema,
    fetchWorkflowError: null,
    fetchSchemaError: null,
  },
  tickets: {
    queues: [],
    queuesError: null,
    users: [],
    usersError: null,
    items: [],
    ticketsError: null,
  },
};

const renderEditor = (editorState = baseEditorState) => {
  const store = getStore({ editor: fromJS(editorState) });
  renderWithProviders(<WorkflowEditorContainer />, { store });
  return store;
};

const getNameValueInput = () =>
  within(screen.getByRole('row', { name: /value caret-down / })).getByRole(
    'textbox'
  );

describe('<WorkflowEditorContainer/>', () => {
  it('should render generic error when fetching author failed', () => {
    const store = getStore({
      editor: fromJS({
        workflowData: {
          workflow: {},
          schema: null,
          fetchWorkflowError: 500,
          fetchSchemaError: null,
        },
      }),
    });

    renderWithProviders(<WorkflowEditorContainer />, { store });

    expect(
      screen.getByText(/Something went wrong while trying to fetch/i)
    ).toBeVisible();
  });

  it('should render generic error when fetching schema failed', () => {
    const store = getStore({
      editor: fromJS({
        workflowData: {
          workflow: authorWorkflow,
          schema: null,
          fetchWorkflowError: null,
          fetchSchemaError: 500,
        },
      }),
    });

    renderWithProviders(<WorkflowEditorContainer />, { store });

    expect(
      screen.getByText(/Something went wrong while trying to fetch/i)
    ).toBeVisible();
  });

  it('should not display revisions', () => {
    renderEditor();
    expect(screen.queryByText(/Last edit/)).not.toBeInTheDocument();
  });

  it('should display validation errors details on click and go to errored field on click', async () => {
    const user = userEvent.setup();

    renderEditor({
      ...baseEditorState,
      workflowData: {
        ...baseEditorState.workflowData,
        workflow: {
          data: {
            ...authorWorkflow.data,
            name: {
              preferred_name: 'David Lyle Burke',
              value: 'Burke, David Lyle, test, test',
            },
          },
          validation_errors: [
            {
              message:
                "'Burke, David Lyle, test, test' does not match '^[^,]+(,[^,]+)?(,?[^,]+)?$'",
              path: ['name', 'value'],
            },
          ],
        },
      },
    });

    const detailsButton = screen.getByRole('button', { name: /Details/ });
    await user.click(detailsButton);
    const errorProperty = /.name.value/;
    const linkToError = screen.getByRole('button', { name: errorProperty });
    await user.click(linkToError);
    expect(getNameValueInput()).toHaveFocus();

    await user.click(detailsButton);
    expect(screen.queryByText(errorProperty)).not.toBeInTheDocument();
  });

  describe('save', () => {
    it('should submit valid modifications on Save click', async () => {
      const user = userEvent.setup();

      renderEditor();

      await user.click(screen.getByText(/name variants/));
      await user.click(screen.getByRole('button', { name: 'Add new' }));

      const nameVariantInput = within(
        screen.getByRole('row', { name: /name variants/ })
      ).getByRole('textbox');
      await user.type(nameVariantInput, 'test');

      await user.click(screen.getByRole('button', { name: /save/ }));

      expect(saveWorkflow).toHaveBeenCalledWith(
        'authors',
        123,
        {
          ...authorWorkflow.data,
          name: {
            ...authorWorkflow.data.name,
            name_variants: ['test'],
          },
        },
        { redirect: true }
      );
    });
    it('should display validation error on invalid modifications on Save click', async () => {
      const user = userEvent.setup();

      renderEditor();

      const nameValueInput = getNameValueInput();
      await user.clear(nameValueInput);

      await user.click(screen.getByRole('button', { name: /save/ }));

      expect(screen.getByText('1 error')).toBeVisible();
      expect(
        screen.getByText("must have required property 'value'")
      ).toBeVisible();
      expect(saveWorkflow).not.toHaveBeenCalled();
    });
    it('should display details on click and go to errored field on click and hide details on click', async () => {
      const user = userEvent.setup();

      renderEditor();

      const nameValueInput = getNameValueInput();
      await user.clear(nameValueInput);
      await user.click(screen.getByRole('button', { name: /save/ }));

      const detailsButton = screen.getByRole('button', { name: /Details/ });
      await user.click(detailsButton);
      const errorProperty = /.name.value/;
      const linkToError = screen.getByRole('button', { name: errorProperty });
      await user.click(linkToError);
      expect(nameValueInput).toHaveFocus();

      await user.click(detailsButton);
      expect(screen.queryByText(errorProperty)).not.toBeInTheDocument();
    });
  });
});
