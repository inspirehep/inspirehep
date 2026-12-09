import { within, screen } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import { act, render } from '@testing-library/react';
import { fromJS, Map } from 'immutable';
import { useParams } from 'react-router-dom';
import { authorWithSchema } from './authorWithSchemaFixture';
import CommonEditor from '../components/CommonEditor';
import prepareSchema from '../utils/prepareSchema';
import { renderWithProviders } from '../../fixtures/render';
import authorUiSchema from '../uiSchema/authorUiSchema';
import TabsObjectFieldTemplate from '../components/customTemplates/objectFieldTemplates/TabsObjectFieldTemplate';
import referencesUiSchema from '../uiSchema/literature/referencesUiSchema';

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useParams: vi.fn().mockReturnValue({ id: 123, type: 'authors' }),
  };
});

vi.setConfig({ testTimeout: 20000 });

const baseCommonEditorProps = {
  data: fromJS(authorWithSchema.record) as Map<string, any>,
  schema: prepareSchema(authorWithSchema.schema),
  error: null,
  dispatch: vi.fn(),
  save: vi.fn(),
  withRevisions: false as const,
};

const renderEditor = (props = baseCommonEditorProps) => {
  renderWithProviders(<CommonEditor {...props} uiSchema={authorUiSchema} />);
};

const getNameValueInput = () =>
  within(screen.getByRole('row', { name: /^value/ })).getByRole('textbox');

describe('<CommonEditor />', () => {
  it('should render specific error when not loggedIn', () => {
    const props = {
      ...baseCommonEditorProps,
      data: fromJS({}) as Map<string, any>,
      schema: null,
      error: 401,
    };

    render(<CommonEditor {...props} uiSchema={authorUiSchema} />);

    expect(
      screen.getByText(
        /You need to first login to InspireHep to edit the record/i
      )
    ).toBeVisible();
  });
  describe('save', () => {
    it('should trim leading and trailing whitespace of values on save', async () => {
      const user = userEvent.setup();
      const save = vi.fn();
      renderEditor({
        ...baseCommonEditorProps,
        data: fromJS(authorWithSchema.record.metadata) as Map<string, any>,
        save,
      });
      const input = getNameValueInput();
      const initialValue = (input as HTMLInputElement).value;

      await user.clear(input);
      await user.type(input, `  ${initialValue}  `);
      await user.click(screen.getByRole('button', { name: /save/i }));

      expect(save).toHaveBeenCalledTimes(1);
      const savedRecord = save.mock.calls[0][2];
      expect(savedRecord.name.value).toBe(initialValue);
    });

    it('should display the backend validation error from a failed save in the error list', () => {
      renderEditor({
        ...baseCommonEditorProps,
        data: fromJS(authorWithSchema.record.metadata) as Map<string, any>,
        saveErrorMessage: `JSONSchemaValidationError: ValidationError: [{'path': ['ids', '0', 'value'], 'message': "'0002-0001-0001-0001' is not valid"}]`,
      } as typeof baseCommonEditorProps);

      expect(screen.getByText('1 error')).toBeVisible();
    });
  });

  describe('admin mode', () => {
    const renderEditorWithReadonlyField = () =>
      renderWithProviders(
        <CommonEditor
          {...baseCommonEditorProps}
          data={fromJS({ legacy_version: '1.0' }) as Map<string, any>}
          schema={{
            type: 'object',
            properties: { legacy_version: { type: 'string' } },
          }}
          uiSchema={{
            legacy_version: {
              'ui:title': 'legacy version',
              'ui:options': { readonly: true },
            },
          }}
        />
      );

    it('should enable update of readonly field on admin mode', async () => {
      const user = userEvent.setup();
      renderEditorWithReadonlyField();
      const input = screen.getByRole('textbox');
      expect(input).toBeDisabled();

      await user.click(
        screen.getByRole('checkbox', { name: 'Enable Admin Mode' })
      );
      expect(input).toBeEnabled();

      await user.type(input, '1');
      expect(input).toHaveValue('1.01');

      await user.click(
        screen.getByRole('checkbox', { name: 'Enable Admin Mode' })
      );
      expect(input).toBeDisabled();
    });
  });

  describe('undo', () => {
    it('should undo all keystrokes in the same field at once on click undo', async () => {
      const user = userEvent.setup();
      renderEditor();
      const input = getNameValueInput();
      const initialValue = (input as HTMLInputElement).value;

      await user.type(input, 'abc');
      expect(input).toHaveValue(`${initialValue}abc`);

      await user.click(screen.getByRole('button', { name: /undo/i }));

      expect(input).toHaveValue(initialValue);
      expect(screen.getByRole('button', { name: /undo/i })).toBeDisabled();
    });

    it('should undo one step per field once the field loses focus on click undo', async () => {
      const user = userEvent.setup();
      renderEditor();
      const input = getNameValueInput();
      const initialValue = (input as HTMLInputElement).value;

      await user.type(input, 'abc');
      await user.tab();
      await user.type(input, 'def');
      expect(input).toHaveValue(`${initialValue}abcdef`);

      await user.click(screen.getByRole('button', { name: /undo/i }));
      expect(input).toHaveValue(`${initialValue}abc`);

      await user.click(screen.getByRole('button', { name: /undo/i }));
      expect(input).toHaveValue(initialValue);
    });

    it('should focus last updated field on undo', async () => {
      const user = userEvent.setup();
      renderEditor();
      const input = getNameValueInput();
      const initialValue = (input as HTMLInputElement).value;

      await user.type(input, 'abc');
      await user.tab();

      expect(input).not.toHaveFocus();
      expect(input).toHaveValue(`${initialValue}abc`);

      await user.click(screen.getByRole('button', { name: /undo/i }));
      expect(input).toHaveFocus();
      expect(input).toHaveValue(initialValue);
    });
  });

  describe('references requests', () => {
    const referencesSchema = {
      type: 'object',
      properties: {
        references: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              reference: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  misc: { type: 'array', items: { type: 'string' } },
                  dois: { type: 'array', items: { type: 'string' } },
                },
              },
            },
          },
        },
      },
    } as any;

    it('should make the form read-only while linking references and restore it afterwards', async () => {
      const user = userEvent.setup();
      let resolveRequest: (value: unknown) => void = () => {};
      const dispatch = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveRequest = resolve;
          })
      );
      renderWithProviders(
        <CommonEditor
          {...baseCommonEditorProps}
          data={
            fromJS({ references: [{ reference: { label: '1' } }] }) as Map<
              string,
              any
            >
          }
          schema={referencesSchema}
          uiSchema={{
            'ui:ObjectFieldTemplate': TabsObjectFieldTemplate,
            'ui:options': {
              tabs: [{ name: 'References', properties: ['references'] }],
            },
            references: referencesUiSchema,
          }}
          dispatch={dispatch as any}
        />
      );
      await user.click(screen.getByRole('tab', { name: /References/ }));
      const item = screen.getByTestId('list-item');
      await user.click(within(item).getByRole('button', { expanded: false }));
      const getLabel = () => within(item).getByRole('textbox');
      expect(getLabel()).toBeEnabled();

      await user.click(screen.getByRole('button', { name: /Refresh to link/ }));
      expect(getLabel()).toBeDisabled();
      expect(dispatch).toHaveBeenCalledTimes(1);

      await act(async () => resolveRequest(undefined));
      expect(getLabel()).toBeEnabled();
    });

    it('should split the reference shortcuts only when the field is blurred or Enter is pressed', async () => {
      const user = userEvent.setup();
      renderWithProviders(
        <CommonEditor
          {...baseCommonEditorProps}
          data={
            fromJS({
              references: [{ reference: { misc: ['text'] } }],
            }) as Map<string, any>
          }
          schema={referencesSchema}
          uiSchema={{
            'ui:ObjectFieldTemplate': TabsObjectFieldTemplate,
            'ui:options': {
              tabs: [{ name: 'References', properties: ['references'] }],
            },
            references: referencesUiSchema,
          }}
        />
      );
      await user.click(screen.getByRole('tab', { name: /References/ }));
      const item = screen.getByTestId('list-item');
      await user.click(within(item).getByRole('button', { expanded: false }));
      const getField = (rowName: RegExp) =>
        within(item).getByRole('row', { name: rowName });
      const getMisc = () => within(getField(/^misc/)).getByRole('textbox');
      const getDoi = () => within(getField(/^dois/)).queryByRole('textbox');
      const getLabel = () => within(getField(/^label/)).getByRole('textbox');

      await user.click(getMisc());
      await user.paste('$$d10.1/a');
      expect(getMisc()).toHaveValue('text$$d10.1/a');
      expect(getDoi()).not.toBeInTheDocument();

      await user.tab();
      expect(getMisc()).toHaveValue('text');
      expect(getDoi()).toHaveValue('10.1/a');

      await user.click(getMisc());
      await user.paste('$$o3');
      await user.keyboard('{Enter}');
      expect(getMisc()).toHaveValue('text');
      expect(getLabel()).toHaveValue('3');
    });
    describe('document viewer', () => {
      afterEach(() => {
        vi.mocked(useParams).mockReturnValue({ id: '123', type: 'authors' });
      });

      it('should not offer a document viewer for non-literature records', () => {
        renderEditor();
        expect(
          screen.queryByRole('button', { name: /eye-invisible/i })
        ).not.toBeInTheDocument();
      });

      it('should show the document viewer for literature and hide it via the header button', async () => {
        const user = userEvent.setup();
        vi.mocked(useParams).mockReturnValue({ id: '123', type: 'literature' });
        renderEditor({
          ...baseCommonEditorProps,
          data: fromJS({ arxiv_eprints: [{ value: '2101.00001' }] }) as Map<
            string,
            any
          >,
          schema: { type: 'object', properties: {} } as any,
        });

        expect(screen.getByLabelText('Document viewer')).toBeVisible();

        await user.click(
          screen.getByRole('button', { name: /eye-invisible/i })
        );
        expect(
          screen.queryByLabelText('Document viewer')
        ).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /eye/i }));
        expect(screen.getByLabelText('Document viewer')).toBeVisible();
      });
    });
  });
});
