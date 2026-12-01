import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import MergeRecord from '../components/MergeRecord';
import { renderWithProviders } from '../../fixtures/render';
import { mergeRecords } from '../../actions/editor/record';

vi.mock('../../actions/editor/record', () => ({
  mergeRecords: vi.fn(() => ({ type: 'MERGE_RECORDS_MOCK' })),
}));

const renderMergeRecord = (
  overrides: Partial<React.ComponentProps<typeof MergeRecord>> = {}
) => {
  const dispatch = vi.fn();
  const onSave = vi.fn().mockResolvedValue(true);
  renderWithProviders(
    <MergeRecord
      controlNumber="123"
      dispatch={dispatch}
      onSave={onSave}
      disabled={false}
      {...overrides}
    />
  );
  return { dispatch, onSave };
};

const getModalMergeButton = () =>
  within(screen.getByRole('dialog')).getByRole('button', { name: /merge/i });

const openModal = async () => {
  await userEvent.click(screen.getByRole('button'));
};

describe('MergeRecord', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens the modal, enables Merge once filled, then saves and dispatches mergeRecords', async () => {
    const { dispatch, onSave } = renderMergeRecord();

    expect(screen.queryByText('Merge records')).not.toBeInTheDocument();
    await openModal();

    expect(screen.getByText('Merge records')).toBeInTheDocument();
    expect(
      screen.getByText('The record above will be deleted')
    ).toBeInTheDocument();

    const input = screen.getByPlaceholderText('record id');
    expect(getModalMergeButton()).toBeDisabled();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    await userEvent.type(input, '   ');
    expect(getModalMergeButton()).toBeDisabled();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    await userEvent.clear(input);
    await userEvent.type(input, '456');
    expect(getModalMergeButton()).toBeEnabled();
    const link = screen.getByRole('link', {
      name: /Check literature \/456 on inspire/,
    });
    expect(link).toHaveAttribute('href', '/literature/456');
    expect(link).toHaveAttribute('target', '_blank');

    await userEvent.click(getModalMergeButton());

    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith({ redirect: false });
    expect(mergeRecords).toHaveBeenCalledWith('literature', '456', '123');
    expect(dispatch).toHaveBeenCalledWith({ type: 'MERGE_RECORDS_MOCK' });
  });

  it('shows an error and does not merge when saving fails', async () => {
    const failingSave = vi.fn().mockResolvedValue(false);
    const { dispatch } = renderMergeRecord({ onSave: failingSave });
    await openModal();

    await userEvent.type(screen.getByPlaceholderText('record id'), '456');
    await userEvent.click(getModalMergeButton());

    expect(
      await screen.findByText(
        'Cannot save record, check if there are validation errors'
      )
    ).toBeInTheDocument();
    expect(failingSave).toHaveBeenCalledWith({ redirect: false });
    expect(mergeRecords).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('closes the modal and clears the error on cancel', async () => {
    renderMergeRecord({ onSave: vi.fn().mockResolvedValue(false) });
    await openModal();

    await userEvent.type(screen.getByPlaceholderText('record id'), '456');
    await userEvent.click(getModalMergeButton());
    await screen.findByText(
      'Cannot save record, check if there are validation errors'
    );

    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: /cancel/i,
      })
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );

    await openModal();
    expect(
      screen.queryByText(
        'Cannot save record, check if there are validation errors'
      )
    ).not.toBeInTheDocument();
  });
});
