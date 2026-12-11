import MockAdapter from 'axios-mock-adapter';
import { fromJS } from 'immutable';

import http from '../../../common/http';
import { httpClient as backofficeHttpClient } from '../../backoffice';
import { BACKOFFICE_API } from '../../../common/routes';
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
} from '../../actionTypes';
import { getStore, getState } from '../../../fixtures/store';
import {
  fetchWorkflow,
  fetchWorkflowSchema,
  saveWorkflow,
} from '../../editor/workflow';
import {
  notifyEditionError,
  notifyEditionInProgress,
  notifyEditionSuccess,
} from '../../../editor/notifications';

const mockHttp = new MockAdapter(http.httpClient);
const mockBackofficeHttp = new MockAdapter(backofficeHttpClient);

vi.mock('../../../editor/notifications', () => ({
  notifyEditionInProgress: vi.fn(),
  notifyEditionSuccess: vi.fn(),
  notifyEditionError: vi.fn(),
}));

const workflowUrl = (id) => `${BACKOFFICE_API}/workflows/authors/${id}/`;
const validateUrl = `${BACKOFFICE_API}/workflows/authors/validate/`;
const schemaUrl = 'https://inspirehep.net/schemas/records/authors.json';

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  mockHttp.reset();
  mockBackofficeHttp.reset();
});

describe('workflow - async actions creator', () => {
  describe('fetchWorkflowSchema', () => {
    it('creates EDITOR_WORKFLOW_SCHEMA_SUCCESS', async () => {
      const schema = { type: 'object' };
      mockHttp.onGet(schemaUrl).replyOnce(200, schema);

      const store = getStore();
      await store.dispatch(fetchWorkflowSchema(schemaUrl));

      expect(store.getActions()).toEqual([
        { type: EDITOR_WORKFLOW_SCHEMA_REQUEST },
        {
          type: EDITOR_WORKFLOW_SCHEMA_SUCCESS,
          payload: { data: schema },
        },
      ]);
    });

    it('creates EDITOR_WORKFLOW_SCHEMA_ERROR', async () => {
      mockHttp.onGet(schemaUrl).replyOnce(500, { message: 'Error' });

      const store = getStore();
      await store.dispatch(fetchWorkflowSchema(schemaUrl));

      expect(store.getActions()).toEqual([
        { type: EDITOR_WORKFLOW_SCHEMA_REQUEST },
        {
          type: EDITOR_WORKFLOW_SCHEMA_ERROR,
          payload: { error: { status: 500, message: 'Error' } },
        },
      ]);
    });
  });

  describe('fetchWorkflow', () => {
    it('creates EDITOR_WORKFLOW_SUCCESS then fetches the schema', async () => {
      const workflow = { id: 'abc', data: { $schema: schemaUrl } };
      const schema = { type: 'object' };
      mockBackofficeHttp.onGet(workflowUrl('abc')).replyOnce(200, workflow);
      mockHttp.onGet(schemaUrl).replyOnce(200, schema);

      const store = getStore();
      await store.dispatch(fetchWorkflow('authors', 'abc'));

      expect(store.getActions()).toEqual([
        { type: EDITOR_WORKFLOW_REQUEST },
        { type: EDITOR_WORKFLOW_SUCCESS, payload: { data: workflow } },
        { type: EDITOR_WORKFLOW_SCHEMA_REQUEST },
        {
          type: EDITOR_WORKFLOW_SCHEMA_SUCCESS,
          payload: { data: schema },
        },
      ]);
    });

    it('fetches a literature workflow from the literature endpoint', async () => {
      const url = `${BACKOFFICE_API}/workflows/literature/abc/?validate=true`;
      const workflow = { id: 'abc', data: { $schema: schemaUrl } };
      mockBackofficeHttp.onGet(url).replyOnce(200, workflow);
      mockHttp.onGet(schemaUrl).replyOnce(200, { type: 'object' });

      const store = getStore();
      await store.dispatch(fetchWorkflow('literature', 'abc'));

      expect(store.getActions()[1]).toEqual({
        type: EDITOR_WORKFLOW_SUCCESS,
        payload: { data: workflow },
      });
    });

    it('creates EDITOR_WORKFLOW_ERROR and skips the schema', async () => {
      mockBackofficeHttp
        .onGet(workflowUrl('abc'))
        .replyOnce(404, { message: 'Not found' });

      const store = getStore();
      await store.dispatch(fetchWorkflow('authors', 'abc'));

      expect(store.getActions()).toEqual([
        { type: EDITOR_WORKFLOW_REQUEST },
        {
          type: EDITOR_WORKFLOW_ERROR,
          payload: { error: { status: 404, message: 'Not found' } },
        },
      ]);
      expect(mockHttp.history.get).toHaveLength(0);
    });
  });

  describe('saveWorkflow', () => {
    const workflow = { name: { value: 'Test' } };

    it('validates then puts merged data and creates EDITOR_WORKFLOW_SAVE_SUCCESS', async () => {
      const currentAuthor = { id: 'abc', status: 'approval', data: { old: 1 } };
      const saved = { ...currentAuthor, data: workflow };
      mockBackofficeHttp.onPost(validateUrl).replyOnce(200);
      mockBackofficeHttp.onPut(workflowUrl('abc')).replyOnce(200, saved);

      const state = getState();
      const store = getStore({
        editor: state.editor.setIn(
          ['workflowData', 'workflow'],
          fromJS(currentAuthor)
        ),
      });
      await store.dispatch(saveWorkflow('authors', 'abc', workflow));

      expect(store.getActions()).toEqual([
        { type: EDITOR_WORKFLOW_SAVE_REQUEST },
        { type: EDITOR_WORKFLOW_SAVE_SUCCESS, payload: { data: saved } },
      ]);
      expect(JSON.parse(mockBackofficeHttp.history.post[0].data)).toEqual(
        workflow
      );
      expect(JSON.parse(mockBackofficeHttp.history.put[0].data)).toEqual(saved);
      expect(notifyEditionInProgress).toHaveBeenCalledWith('abc', 'authors');
      expect(notifyEditionSuccess).toHaveBeenCalledWith('abc', 'authors');
      expect(notifyEditionError).not.toHaveBeenCalled();
    });

    it('creates EDITOR_WORKFLOW_SAVE_ERROR and skips put when validation fails', async () => {
      mockBackofficeHttp
        .onPost(validateUrl)
        .replyOnce(400, { message: 'Invalid' });

      const store = getStore();
      await store.dispatch(saveWorkflow('authors', 'abc', workflow));

      expect(store.getActions()).toEqual([
        { type: EDITOR_WORKFLOW_SAVE_REQUEST },
        {
          type: EDITOR_WORKFLOW_SAVE_ERROR,
          payload: { error: { status: 400, message: 'Invalid' } },
        },
      ]);
      expect(mockBackofficeHttp.history.put).toHaveLength(0);
      expect(notifyEditionError).toHaveBeenCalledWith('Invalid', 'authors');
      expect(notifyEditionSuccess).not.toHaveBeenCalled();
    });

    it('creates EDITOR_WORKFLOW_SAVE_ERROR when put fails', async () => {
      mockBackofficeHttp.onPost(validateUrl).replyOnce(200);
      mockBackofficeHttp.onPut(workflowUrl('abc')).replyOnce(500, {});

      const store = getStore();
      await store.dispatch(saveWorkflow('authors', 'abc', workflow));

      expect(store.getActions()).toEqual([
        { type: EDITOR_WORKFLOW_SAVE_REQUEST },
        {
          type: EDITOR_WORKFLOW_SAVE_ERROR,
          payload: { error: { status: 500 } },
        },
      ]);
      expect(notifyEditionError).toHaveBeenCalledWith(
        'An error occurred',
        'authors'
      );
    });

    describe('literature', () => {
      const litUrl = (suffix) =>
        `${BACKOFFICE_API}/workflows/literature/${suffix}`;
      const callbackUrl = 'http://backoffice/api/hep/abc/restart/';
      const record = {
        titles: [{ title: 'T' }],
        references: [{ raw_refs: 1 }],
      };
      const originalLocation = window.location;
      beforeEach(() => {
        delete window.location;
        window.location = { origin: 'http://localhost', href: '' };
      });
      afterEach(() => {
        window.location = originalLocation;
      });
      const litStore = (current) =>
        getStore({
          editor: getState().editor.setIn(
            ['workflowData', 'workflow'],
            fromJS(current)
          ),
        });

      it('links references before validating and saving', async () => {
        const linked = [{ record: { $ref: 'x' } }];
        const current = { id: 'abc', status: 'running', data: {} };
        mockHttp
          .onPost('/matcher/linked_references')
          .replyOnce(200, { references: linked });
        mockBackofficeHttp.onPost(litUrl('validate/')).replyOnce(200);
        mockBackofficeHttp.onPut(litUrl('abc/')).replyOnce(200, current);

        const store = litStore(current);
        const result = await store.dispatch(
          saveWorkflow('literature', 'abc', record)
        );

        expect(result).toBe(true);
        expect(JSON.parse(mockBackofficeHttp.history.put[0].data).data).toEqual(
          {
            ...record,
            references: linked,
          }
        );
        expect(mockBackofficeHttp.history.post).toHaveLength(1);
      });

      it('still saves the original references when the matcher fails', async () => {
        const current = { id: 'abc', status: 'running', data: {} };
        mockHttp.onPost('/matcher/linked_references').networkErrorOnce();
        mockBackofficeHttp.onPost(litUrl('validate/')).replyOnce(200);
        mockBackofficeHttp.onPut(litUrl('abc/')).replyOnce(200, current);

        const result = await litStore(current).dispatch(
          saveWorkflow('literature', 'abc', record)
        );

        expect(result).toBe(true);
        expect(JSON.parse(mockBackofficeHttp.history.put[0].data).data).toEqual(
          record
        );
      });

      it.each([
        ['error_validation', { restart_current_task: true }],
        ['missing_subject_fields', { action: 'missing_subject_fields' }],
        ['approval_merge', { action: 'merge_approve' }],
      ])(
        'posts the %s callback after saving and redirects to the backoffice page',
        async (status, payload) => {
          const current = { id: 'abc', status, callback_url: callbackUrl };
          mockHttp
            .onPost('/matcher/linked_references')
            .reply(200, { references: [] });
          mockBackofficeHttp.onPost(litUrl('validate/')).reply(200);
          mockBackofficeHttp.onPut(litUrl('abc/')).reply(200, current);
          mockBackofficeHttp.onPost(callbackUrl).reply(200);

          const store = litStore(current);
          await store.dispatch(saveWorkflow('literature', 'abc', record));

          expect(
            JSON.parse(
              mockBackofficeHttp.history.post.find((r) => r.url === callbackUrl)
                .data
            )
          ).toEqual(payload);
          expect(window.location.href).toBe(
            'http://localhost/backoffice/literature/abc'
          );
        }
      );

      it('resolves the callback for non-literature workflows too', async () => {
        const current = {
          id: 'abc',
          status: 'error_validation',
          callback_url: callbackUrl,
        };
        mockBackofficeHttp.onPost(validateUrl).reply(200);
        mockBackofficeHttp.onPut(workflowUrl('abc')).reply(200, current);
        mockBackofficeHttp.onPost(callbackUrl).reply(200);

        await litStore(current).dispatch(saveWorkflow('authors', 'abc', {}));

        expect(window.location.href).toBe(
          'http://localhost/backoffice/authors/abc'
        );
      });

      it('uses manual_merge_approve for a HEP_MANUAL_MERGE workflow', async () => {
        const current = {
          id: 'abc',
          status: 'approval_merge',
          workflow_type: 'HEP_MANUAL_MERGE',
          callback_url: callbackUrl,
        };
        mockBackofficeHttp.onPost(litUrl('validate/')).reply(200);
        mockBackofficeHttp.onPut(litUrl('abc/')).reply(200, current);
        mockBackofficeHttp.onPost(callbackUrl).reply(200);

        await litStore(current).dispatch(saveWorkflow('literature', 'abc', {}));

        expect(
          JSON.parse(
            mockBackofficeHttp.history.post.find((r) => r.url === callbackUrl)
              .data
          )
        ).toEqual({ action: 'manual_merge_approve' });
      });

      it('does not resolve the callback while merge conflicts remain', async () => {
        const current = {
          id: 'abc',
          status: 'approval_merge',
          callback_url: callbackUrl,
          merge_details: { conflicts: [{ op: 'replace' }] },
        };
        mockBackofficeHttp.onPost(litUrl('validate/')).reply(200);
        mockBackofficeHttp.onPut(litUrl('abc/')).reply(200, current);

        const result = await litStore(current).dispatch(
          saveWorkflow('literature', 'abc', {})
        );

        expect(result).toBe(true);
        expect(
          mockBackofficeHttp.history.post.some((r) => r.url === callbackUrl)
        ).toBe(false);
      });

      it('replaces the workflow when the callback returns a validation error', async () => {
        const current = {
          id: 'abc',
          status: 'error_validation',
          callback_url: callbackUrl,
        };
        const returned = { id: 'abc', validation_errors: [{ message: 'x' }] };
        mockBackofficeHttp.onPost(litUrl('validate/')).reply(200);
        mockBackofficeHttp.onPut(litUrl('abc/')).reply(200, current);
        mockBackofficeHttp.onPost(callbackUrl).reply(400, {
          error_code: 'VALIDATION_ERROR',
          workflow: returned,
        });

        const store = litStore(current);
        const result = await store.dispatch(
          saveWorkflow('literature', 'abc', {})
        );

        expect(result).toBe(false);
        expect(store.getActions()).toContainEqual({
          type: EDITOR_WORKFLOW_SAVE_SUCCESS,
          payload: { data: returned },
        });
        expect(notifyEditionError).toHaveBeenCalled();
      });
    });
  });
});
