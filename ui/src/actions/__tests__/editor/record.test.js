import MockAdapter from 'axios-mock-adapter';
import { CALL_HISTORY_METHOD } from 'redux-first-history';

import http from '../../../common/http';
import {
  EDITOR_RECORD_ERROR,
  EDITOR_RECORD_REQUEST,
  EDITOR_RECORD_SUCCESS,
  EDITOR_RECORD_REVISIONS_REQUEST,
  EDITOR_RECORD_REVISIONS_ERROR,
  EDITOR_RECORD_REVISIONS_SUCCESS,
  EDITOR_RECORD_REVISION_DATA_REQUEST,
  EDITOR_RECORD_REVISION_DATA_ERROR,
  EDITOR_RECORD_REVISION_DATA_SUCCESS,
  EDITOR_RECORD_SAVE_ERROR,
  EDITOR_RECORD_SAVE_REQUEST,
  EDITOR_RECORD_SAVE_SUCCESS,
  EDITOR_RECORD_REVERT_TO_REVISION_REQUEST,
  EDITOR_RECORD_REVERT_TO_REVISION_SUCCESS,
  EDITOR_RECORD_REVERT_TO_REVISION_ERROR,
  EDITOR_DOCUMENT_UPLOAD_REQUEST,
  EDITOR_DOCUMENT_UPLOAD_SUCCESS,
  EDITOR_DOCUMENT_UPLOAD_ERROR,
} from '../../actionTypes';
import { getStore } from '../../../fixtures/store';
import {
  fetchRecord,
  fetchRecordRevisionData,
  fetchRecordRevisions,
  revertToRevision,
  saveRecord,
  uploadDocument,
  mergeRecords,
} from '../../editor/record';
import { httpClient as backofficeHttpClient } from '../../backoffice';
import { BACKOFFICE_API } from '../../../common/routes';
import {
  notifyDocumentUploadError,
  notifyDocumentUploadInProgress,
  notifyDocumentUploadSuccess,
  notifyEditionError,
  notifyEditionInProgress,
  notifyEditionSuccess,
  notifyParallelEdition,
  notifyRevertToRevisionError,
  notifyMergeInProgress,
  notifyMergeSuccess,
  notifyMergeError,
} from '../../../editor/notifications';

const mockHttp = new MockAdapter(http.httpClient);
const mockBackofficeHttp = new MockAdapter(backofficeHttpClient);

vi.mock('../../../editor/notifications', () => ({
  notifyEditionInProgress: vi.fn(),
  notifyEditionSuccess: vi.fn(),
  notifyEditionError: vi.fn(),
  notifyRevertToRevisionError: vi.fn(),
  notifyParallelEdition: vi.fn(),
  notifyDocumentUploadInProgress: vi.fn(),
  notifyDocumentUploadSuccess: vi.fn(),
  notifyDocumentUploadError: vi.fn(),
  notifyMergeInProgress: vi.fn(),
  notifyMergeSuccess: vi.fn(),
  notifyMergeError: vi.fn(),
}));

afterEach(() => {
  mockHttp.reset();
  mockBackofficeHttp.reset();
});

describe('record - async actions creator', () => {
  describe('fetchRecord', () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('creates EDITOR_RECORD_SUCCESS', async () => {
      const responseData = { metadata: { control_number: 123 } };
      mockHttp.onGet('/editor/authors/123').replyOnce(200, responseData);

      const expectedActions = [
        { type: EDITOR_RECORD_REQUEST },
        { type: EDITOR_RECORD_SUCCESS, payload: { data: responseData } },
      ];

      const store = getStore();
      await store.dispatch(fetchRecord('authors', '123'));
      expect(store.getActions()).toEqual(expectedActions);
      expect(notifyParallelEdition).not.toHaveBeenCalled();
    });

    it('notifies parallel edition when response has user_locks', async () => {
      const userLocks = 'Someone else is editing this record';
      const responseData = {
        metadata: { control_number: 123 },
        user_locks: userLocks,
      };
      mockHttp.onGet('/editor/authors/123').replyOnce(200, responseData);

      const expectedActions = [
        { type: EDITOR_RECORD_REQUEST },
        { type: EDITOR_RECORD_SUCCESS, payload: { data: responseData } },
      ];

      const store = getStore();
      await store.dispatch(fetchRecord('authors', '123'));
      expect(store.getActions()).toEqual(expectedActions);
      expect(notifyParallelEdition).toHaveBeenCalledWith(userLocks);
    });

    it('creates EDITOR_RECORD_ERROR', async () => {
      mockHttp
        .onGet('/editor/authors/123')
        .replyOnce(500, { message: 'Error' });

      const expectedActions = [
        { type: EDITOR_RECORD_REQUEST },
        {
          type: EDITOR_RECORD_ERROR,
          payload: {
            error: { status: 500, message: 'Error' },
          },
        },
      ];

      const store = getStore();
      await store.dispatch(fetchRecord('authors', '123'));
      expect(store.getActions()).toEqual(expectedActions);
    });
  });

  describe('fetchRecordRevisions', () => {
    it('creates EDITOR_RECORD_REVISIONS_SUCCESS', async () => {
      const responseData = [{ rev_id: 1 }, { rev_id: 2 }];
      mockHttp
        .onGet('/editor/authors/123/revisions')
        .replyOnce(200, responseData);

      const expectedActions = [
        { type: EDITOR_RECORD_REVISIONS_REQUEST },
        {
          type: EDITOR_RECORD_REVISIONS_SUCCESS,
          payload: { data: responseData },
        },
      ];

      const store = getStore();
      await store.dispatch(fetchRecordRevisions('authors', '123'));
      expect(store.getActions()).toEqual(expectedActions);
    });

    it('creates EDITOR_RECORD_REVISIONS_ERROR', async () => {
      mockHttp
        .onGet('/editor/authors/123/revisions')
        .replyOnce(500, { message: 'Error' });

      const expectedActions = [
        { type: EDITOR_RECORD_REVISIONS_REQUEST },
        {
          type: EDITOR_RECORD_REVISIONS_ERROR,
          payload: {
            error: { status: 500, message: 'Error' },
          },
        },
      ];

      const store = getStore();
      await store.dispatch(fetchRecordRevisions('authors', '123'));
      expect(store.getActions()).toEqual(expectedActions);
    });
  });

  describe('fetchRecordRevisionData', () => {
    it('creates EDITOR_RECORD_REVISION_DATA_SUCCESS', async () => {
      const responseData = { control_number: '100' };
      mockHttp.onGet('/editor/revisions/123/456').replyOnce(200, responseData);

      const expectedActions = [
        { type: EDITOR_RECORD_REVISION_DATA_REQUEST },
        {
          type: EDITOR_RECORD_REVISION_DATA_SUCCESS,
          payload: { data: responseData },
        },
      ];

      const store = getStore();
      await store.dispatch(fetchRecordRevisionData('123', 456));
      expect(store.getActions()).toEqual(expectedActions);
    });

    it('creates EDITOR_RECORD_REVISION_DATA_ERROR', async () => {
      mockHttp
        .onGet('/editor/revisions/123/456')
        .replyOnce(500, { message: 'Error' });

      const expectedActions = [
        { type: EDITOR_RECORD_REVISION_DATA_REQUEST },
        {
          type: EDITOR_RECORD_REVISION_DATA_ERROR,
          payload: {
            error: { status: 500, message: 'Error' },
          },
        },
      ];

      const store = getStore();
      await store.dispatch(fetchRecordRevisionData('123', 456));
      expect(store.getActions()).toEqual(expectedActions);
    });
  });

  describe('saveRecord', () => {
    it('creates EDITOR_RECORD_SAVE_SUCCESS', async () => {
      mockHttp.onPut('/authors/123').replyOnce(200);

      const expectedActions = [
        { type: EDITOR_RECORD_SAVE_REQUEST },
        { type: EDITOR_RECORD_SAVE_SUCCESS },
        {
          type: CALL_HISTORY_METHOD,
          payload: {
            args: ['/authors/123'],
            method: 'push',
          },
        },
      ];

      const store = getStore();
      await store.dispatch(
        saveRecord('authors', '123', {
          control_number: '123',
          name: { value: 'Test' },
        })
      );
      expect(store.getActions()).toEqual(expectedActions);
      expect(notifyEditionInProgress).toHaveBeenCalledWith('123', 'authors');
      expect(notifyEditionSuccess).toHaveBeenCalledWith('123', 'authors');
    });

    it('does not redirect when redirect is false', async () => {
      mockHttp.onPut('/authors/123').replyOnce(200);

      const expectedActions = [
        { type: EDITOR_RECORD_SAVE_REQUEST },
        { type: EDITOR_RECORD_SAVE_SUCCESS },
      ];

      const store = getStore();
      const result = await store.dispatch(
        saveRecord(
          'authors',
          '123',
          { control_number: '123', name: { value: 'Test' } },
          { redirect: false }
        )
      );
      expect(result).toBe(true);
      expect(store.getActions()).toEqual(expectedActions);
      expect(notifyEditionSuccess).toHaveBeenCalledWith('123', 'authors');
    });

    it('creates EDITOR_RECORD_SAVE_ERROR', async () => {
      mockHttp.onPut('/authors/123').replyOnce(500, { message: 'Error' });

      const expectedActions = [
        { type: EDITOR_RECORD_SAVE_REQUEST },
        {
          type: EDITOR_RECORD_SAVE_ERROR,
          payload: {
            error: { status: 500, message: 'Error' },
          },
        },
      ];

      const store = getStore();
      const result = await store.dispatch(
        saveRecord('authors', '123', {
          control_number: '123',
          name: { value: 'Test' },
        })
      );
      expect(result).toBe(false);
      expect(store.getActions()).toEqual(expectedActions);
      expect(notifyEditionInProgress).toHaveBeenCalledWith('123', 'authors');
      expect(notifyEditionError).toHaveBeenCalledWith('Error', 'authors');
    });
  });

  describe('revertToRevision', () => {
    it('creates EDITOR_RECORD_REVERT_TO_REVISION_SUCCESS', async () => {
      mockHttp.onPut('editor/authors/123/revisions/revert').replyOnce(200);

      const expectedActions = [
        { type: EDITOR_RECORD_REVERT_TO_REVISION_REQUEST },
        { type: EDITOR_RECORD_REVERT_TO_REVISION_SUCCESS },
        { type: EDITOR_RECORD_REQUEST },
        { type: EDITOR_RECORD_REVISIONS_REQUEST },
      ];

      const store = getStore();
      await store.dispatch(revertToRevision('authors', '123', 100));
      expect(store.getActions()).toEqual(expectedActions);
    });

    it('creates EDITOR_RECORD_REVERT_TO_REVISION_ERROR', async () => {
      mockHttp
        .onPut('editor/authors/123/revisions/revert')
        .replyOnce(500, { message: 'Error' });

      const expectedActions = [
        { type: EDITOR_RECORD_REVERT_TO_REVISION_REQUEST },
        {
          type: EDITOR_RECORD_REVERT_TO_REVISION_ERROR,
          payload: {
            error: { status: 500, message: 'Error' },
          },
        },
        { type: EDITOR_RECORD_REQUEST },
        { type: EDITOR_RECORD_REVISIONS_REQUEST },
      ];

      const store = getStore();
      await store.dispatch(revertToRevision('authors', '123', 100));
      expect(store.getActions()).toEqual(expectedActions);
      expect(notifyRevertToRevisionError).toHaveBeenCalledWith('Error');
    });
  });

  describe('uploadDocument', () => {
    const file = new File(['x'], 'paper.pdf', { type: 'application/pdf' });

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('creates EDITOR_DOCUMENT_UPLOAD_SUCCESS and returns the path', async () => {
      mockHttp
        .onPost('/editor/literature/123/upload')
        .replyOnce(200, { path: 'https://s3/paper.pdf' });

      const store = getStore();
      const path = await store.dispatch(
        uploadDocument('literature', '123', file)
      );

      expect(path).toEqual('https://s3/paper.pdf');
      expect(store.getActions()).toEqual([
        { type: EDITOR_DOCUMENT_UPLOAD_REQUEST },
        { type: EDITOR_DOCUMENT_UPLOAD_SUCCESS },
      ]);
      expect(notifyDocumentUploadInProgress).toHaveBeenCalledWith('paper.pdf');
      expect(notifyDocumentUploadSuccess).toHaveBeenCalledWith('paper.pdf');
    });

    it('creates EDITOR_DOCUMENT_UPLOAD_ERROR and returns undefined', async () => {
      mockHttp
        .onPost('/editor/literature/123/upload')
        .replyOnce(400, { message: 'File extension is not supported.' });

      const store = getStore();
      const path = await store.dispatch(
        uploadDocument('literature', '123', file)
      );

      expect(path).toBeUndefined();
      expect(store.getActions()).toEqual([
        { type: EDITOR_DOCUMENT_UPLOAD_REQUEST },
        {
          type: EDITOR_DOCUMENT_UPLOAD_ERROR,
          payload: {
            error: { status: 400, message: 'File extension is not supported.' },
          },
        },
      ]);
      expect(notifyDocumentUploadError).toHaveBeenCalledWith(
        'File extension is not supported.'
      );
    });
  });

  describe('mergeRecords', () => {
    const url = `${BACKOFFICE_API}/workflows/literature/manual_merge/`;

    it('posts both control numbers, notifies and redirects on success', async () => {
      mockBackofficeHttp.onPost(url).replyOnce(200, { id: '123' });

      const store = getStore();
      await store.dispatch(mergeRecords('literature', '111', '222'));

      expect(JSON.parse(mockBackofficeHttp.history.post[0].data)).toEqual({
        head_control_number: '222',
        update_control_number: '111',
      });
      expect(notifyMergeInProgress).toHaveBeenCalledWith('111', '222');
      expect(notifyMergeSuccess).toHaveBeenCalledWith('111', '222');
      expect(notifyMergeError).not.toHaveBeenCalled();
      expect(store.getActions()).toEqual([
        expect.objectContaining({
          type: CALL_HISTORY_METHOD,
          payload: { method: 'push', args: ['/backoffice/literature/123'] },
        }),
      ]);
    });

    it('notifies the error message and does not redirect on failure', async () => {
      mockBackofficeHttp
        .onPost(url)
        .replyOnce(400, { message: 'Cannot merge these records.' });

      const store = getStore();
      await store.dispatch(mergeRecords('literature', '111', '222'));

      expect(notifyMergeInProgress).toHaveBeenCalledWith('111', '222');
      expect(notifyMergeSuccess).not.toHaveBeenCalled();
      expect(notifyMergeError).toHaveBeenCalledWith(
        'Cannot merge these records.'
      );
      expect(store.getActions()).toEqual([]);
    });

    it('redirects to the existing merge when one is already in progress', async () => {
      mockBackofficeHttp.onPost(url).replyOnce(409, {
        message: 'A merge of this record is already in progress',
        workflow_id: 'existing-id',
      });

      const store = getStore();
      await store.dispatch(mergeRecords('literature', '111', '222'));

      expect(notifyMergeError).toHaveBeenCalledWith(
        'A merge of this record is already in progress'
      );
      expect(store.getActions()).toEqual([
        expect.objectContaining({
          type: CALL_HISTORY_METHOD,
          payload: {
            method: 'push',
            args: ['/backoffice/literature/existing-id'],
          },
        }),
      ]);
    });

    it('falls back to a generic message when the error has none', async () => {
      mockBackofficeHttp.onPost(url).networkErrorOnce();

      const store = getStore();
      await store.dispatch(mergeRecords('literature', '111', '222'));

      expect(notifyMergeError).toHaveBeenCalledTimes(1);
      expect(notifyMergeSuccess).not.toHaveBeenCalled();
      expect(store.getActions()).toEqual([]);
    });
  });
});
