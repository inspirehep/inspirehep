import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import Header, { HeaderProps } from '../components/Header';
import { renderWithProviders } from '../../fixtures/render';

const baseWithRevisions = {
  revisions: [],
  revisionError: null,
  resetToLastUpdate: vi.fn(),
  isViewingRevision: false,
};

const renderHeaderWithProps = (overrides: Partial<HeaderProps> = {}) => {
  renderWithProviders(
    <Header
      controlNumber="123"
      type="authors"
      withRevisions={baseWithRevisions}
      onSave={vi.fn()}
      onUndo={vi.fn()}
      canUndo={false}
      isAdminMode={false}
      onAdminModeChange={vi.fn()}
      dispatch={vi.fn()}
      {...overrides}
    />
  );
};

const lastRevision = {
  updated: '2026-07-20T10:30:00',
  userEmail: 'jane.doe@cern.ch',
  revisionId: 100,
  recUuid: '53dad093-b1e2-4d5c-a109-8800005dc9f1',
  transactionId: 200,
};

const otherRevision1 = {
  updated: '2026-07-17T10:30:00',
  userEmail: 'john.doe@cern.ch',
  revisionId: 99,
  recUuid: '5d457a9a-a18a-4c47-86c7-3538e8fb1b80',
  transactionId: 130,
};

const otherRevision2 = {
  updated: '2026-07-15T10:30:00',
  userEmail: 'jane.doe@cern.ch',
  revisionId: 98,
  recUuid: 'feb56603-6cb9-428a-8452-a54f90588e49',
  transactionId: 110,
};

describe('Header', () => {
  it('should show the merge button only when withMerge is set on a literature record', () => {
    const { unmount } = renderWithProviders(
      <Header
        controlNumber="123"
        type="literature"
        withMerge
        withRevisions={baseWithRevisions}
        onSave={vi.fn()}
        onUndo={vi.fn()}
        canUndo={false}
        isAdminMode={false}
        onAdminModeChange={vi.fn()}
        dispatch={vi.fn()}
      />
    );
    expect(screen.getByRole('img', { name: 'merge' })).toBeInTheDocument();
    unmount();

    renderHeaderWithProps({ type: 'literature' });
    expect(
      screen.queryByRole('img', { name: 'merge' })
    ).not.toBeInTheDocument();
  });

  it('should toggle admin mode with the checkbox', async () => {
    const user = userEvent.setup();
    const onAdminModeChange = vi.fn();

    renderHeaderWithProps({ onAdminModeChange });
    await user.click(
      screen.getByRole('checkbox', { name: 'Enable Admin Mode' })
    );

    expect(onAdminModeChange).toHaveBeenCalledWith(true);
  });

  it('should display last edition information and other revisions dropdown', async () => {
    const user = userEvent.setup();

    renderHeaderWithProps({
      withRevisions: {
        ...baseWithRevisions,
        revisions: [lastRevision, otherRevision1, otherRevision2],
      },
    });

    const lastRevisionButton = screen.getByRole('button', {
      name: `Last edit on Jul 20, 2026, 10:30:00 AM by ${lastRevision.userEmail}`,
    });
    await user.hover(lastRevisionButton);

    const revision1Label = await screen.findByText(
      `On Jul 17, 2026, 10:30:00 AM by ${otherRevision1.userEmail}`
    );
    const revision2Label = screen.getByText(
      `On Jul 15, 2026, 10:30:00 AM by ${otherRevision2.userEmail}`
    );
    expect(revision1Label).toBeInTheDocument();
    expect(revision2Label).toBeInTheDocument();
  });

  it('should not display revisions when withRevision is false', () => {
    renderHeaderWithProps({ withRevisions: false });
    expect(screen.queryByText(/Last edit on/)).not.toBeInTheDocument();
  });

  it('should call onUndo when the undo button is clicked', async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn();
    renderHeaderWithProps({ canUndo: true, onUndo });

    await user.click(screen.getByRole('button', { name: /undo/i }));

    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('should disable the undo button when there is nothing to undo', () => {
    renderHeaderWithProps({ canUndo: false });

    expect(screen.getByRole('button', { name: /undo/i })).toBeDisabled();
  });

  it('should disable save and undo when a revision is selected', async () => {
    const user = userEvent.setup();

    renderHeaderWithProps({
      withRevisions: {
        ...baseWithRevisions,
        revisions: [lastRevision, otherRevision1],
      },
    });

    const lastRevisionButton = screen.getByRole('button', {
      name: `Last edit on Jul 20, 2026, 10:30:00 AM by ${lastRevision.userEmail}`,
    });
    await user.hover(lastRevisionButton);

    const revision1 = await screen.findByRole('button', {
      name: `On Jul 17, 2026, 10:30:00 AM by ${otherRevision1.userEmail}`,
    });
    await user.click(revision1);

    expect(screen.getByRole('button', { name: 'Revert to' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'or go back to current' })
    ).toBeVisible();
    expect(
      screen.getByText(
        `Jul 17, 2026, 10:30:00 AM by ${otherRevision1.userEmail}`
      )
    ).toBeVisible();

    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /undo/i })).toBeDisabled();
  });

  it('should display revision error', () => {
    const errorMessage = 'Some big error';
    renderHeaderWithProps({
      withRevisions: {
        ...baseWithRevisions,
        revisions: [lastRevision],
        revisionError: errorMessage,
      },
    });

    expect(
      screen.queryByText(
        `Last edit on Jul 20, 2026, 10:30:00 AM by ${lastRevision.userEmail}`
      )
    ).not.toBeInTheDocument();
    expect(screen.getByText(errorMessage)).toBeVisible();
  });

  it('should display help modal on button click', async () => {
    const user = userEvent.setup();
    renderHeaderWithProps();

    await user.click(screen.getByRole('button', { name: 'question-circle' }));

    expect(
      screen.getByRole('link', { name: 'inspire-schemas docs' })
    ).toHaveAttribute(
      'href',
      'https://inspire-schemas.readthedocs.io/en/latest/schemas/index.html'
    );
  });

  it('should not display the toggle when there is no document viewer', () => {
    renderHeaderWithProps();
    expect(
      screen.queryByRole('button', { name: /eye-invisible/i })
    ).not.toBeInTheDocument();
  });

  it('should toggle the document viewer', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    renderHeaderWithProps({ documentViewer: { isOpen: true, onToggle } });

    await user.click(screen.getByRole('button', { name: /eye-invisible/i }));

    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
