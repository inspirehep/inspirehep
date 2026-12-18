import { fromJS } from 'immutable';
import { DownloadOutlined, FileOutlined } from '@ant-design/icons';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import UrlsAction from '../UrlsAction';
import { renderWithRouter } from '../../../fixtures/render';

describe('UrlsAction', () => {
  it('renders multiple, with and without description and target blank', async () => {
    const links = fromJS([
      {
        description: 'Whatever',
        value: 'https://www.whatever.com/pdfs/fulltext.pdf',
      },
      { value: 'www.descriptionless.com/fulltext.pdf' },
    ]);
    render(
      <UrlsAction
        urls={links}
        icon={<DownloadOutlined />}
        text="download"
        trackerEventId="PdfDownload"
        page="Home"
      />
    );

    await userEvent.hover(screen.getByText('download'));
    await waitFor(() => {
      expect(screen.getByText('Whatever')).toBeInTheDocument();
      expect(
        screen.getByText('descriptionless.com/fulltext.pdf')
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Whatever' })).toHaveAttribute(
        'href',
        'https://www.whatever.com/pdfs/fulltext.pdf'
      );
      expect(screen.getByRole('link', { name: 'Whatever' })).toHaveAttribute(
        'target',
        '_blank'
      );
      expect(
        screen.getByRole('link', { name: 'descriptionless.com/fulltext.pdf' })
      ).toHaveAttribute('href', 'www.descriptionless.com/fulltext.pdf');
      expect(
        screen.getByRole('link', { name: 'descriptionless.com/fulltext.pdf' })
      ).toHaveAttribute('target', '_blank');
    });
  });

  it('renders multiple, with and without description without target blank', async () => {
    const links = fromJS([
      {
        description: '1234',
        value: '/literature/1234',
      },
      {
        description: '5678',
        value: '/literature/5678',
      },
    ]);
    renderWithRouter(
      <UrlsAction
        urls={links}
        icon={<FileOutlined />}
        text="literature"
        trackerEventId="Literature links"
        page="Literature detail"
        isTargetBlank={false}
      />
    );

    await userEvent.hover(screen.getByText('literature'));
    await waitFor(() => {
      expect(screen.getByText('1234')).toBeInTheDocument();
      expect(screen.getByText('5678')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '1234' })).toHaveAttribute(
        'href',
        '/literature/1234'
      );
      expect(screen.getByRole('link', { name: '1234' })).not.toHaveAttribute(
        'target',
        '_blank'
      );
      expect(screen.getByRole('link', { name: '5678' })).toHaveAttribute(
        'href',
        '/literature/5678'
      );
      expect(screen.getByRole('link', { name: '5678' })).not.toHaveAttribute(
        'target',
        '_blank'
      );
    });
  });

  it('renders single with target blank', () => {
    const links = fromJS([
      {
        description: 'Whatever',
        value: 'https://www.whatever.com/pdfs/fulltext.pdf',
      },
    ]);
    render(
      <UrlsAction
        urls={links}
        text="pdf"
        icon={<DownloadOutlined />}
        trackerEventId="PdfDownload"
        page="Home"
      />
    );
    expect(screen.getByText('pdf')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'https://www.whatever.com/pdfs/fulltext.pdf'
    );
    expect(screen.getByRole('link')).toHaveAttribute('target', '_blank');
  });

  it('renders single without target blank', () => {
    const links = fromJS([
      {
        description: 'literature',
        value: '/literature/1234',
      },
    ]);
    renderWithRouter(
      <UrlsAction
        urls={links}
        icon={<FileOutlined />}
        text="literature"
        trackerEventId="Literature links"
        page="Literature detail"
        isTargetBlank={false}
      />
    );
    expect(screen.getByText('literature')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      '/literature/1234'
    );
    expect(screen.getByRole('link')).not.toHaveAttribute('target', '_blank');
  });

  it('renders single dataset link to data record', () => {
    const links = fromJS([
      { description: 2727274, value: 'https://inspirehep.net/data/2727274' },
    ]);
    renderWithRouter(
      <UrlsAction
        urls={links}
        text="datasets"
        icon={<FileOutlined />}
        trackerEventId="Dataset links"
        page="Literature detail"
        isTargetBlank={false}
      />
    );
    expect(screen.getByText('datasets')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'https://inspirehep.net/data/2727274'
    );
  });

  it('renders multiple dataset links to data records', async () => {
    const links = fromJS([
      { description: 2727274, value: 'https://inspirehep.net/data/2727274' },
      { description: 2727275, value: 'https://inspirehep.net/data/2727275' },
    ]);
    renderWithRouter(
      <UrlsAction
        urls={links}
        icon={<FileOutlined />}
        text="datasets"
        trackerEventId="Dataset links"
        page="Literature detail"
        isTargetBlank={false}
      />
    );

    await userEvent.hover(screen.getByText('datasets'));
    await waitFor(() => {
      expect(screen.getByRole('link', { name: '2727274' })).toHaveAttribute(
        'href',
        'https://inspirehep.net/data/2727274'
      );
      expect(screen.getByRole('link', { name: '2727275' })).toHaveAttribute(
        'href',
        'https://inspirehep.net/data/2727275'
      );
    });
  });
});
