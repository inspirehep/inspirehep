import { QuestionCircleFilled } from '@ant-design/icons';
import { Button, Collapse, Modal, Table } from 'antd';
import { useState } from 'react';

import { REFERENCE_SPLITTER_MAP } from '../utils/splitReferenceFields';

function Help() {
  const [isModalOpen, setIsModalOpen] = useState(false);

  const splittingReferencesColumns = [
    {
      title: 'Shortcut',
      dataIndex: 'shortcut',
      key: 'shortcut',
    },
    {
      title: 'Field',
      dataIndex: 'field',
      key: 'field',
    },
  ];

  return (
    <>
      <Button
        type="text"
        icon={
          <QuestionCircleFilled style={{ fontSize: '20px', color: 'white' }} />
        }
        onClick={() => setIsModalOpen(true)}
      />
      <Modal
        open={isModalOpen}
        onCancel={() => setIsModalOpen(false)}
        okButtonProps={{ hidden: true }}
        cancelButtonProps={{ hidden: true }}
        title="Help"
        width={800}
      >
        <div className="pt2">
          All details on the Data Model fields and their mapping to MARC is in{' '}
          <a
            href="https://inspire-schemas.readthedocs.io/en/latest/schemas/index.html"
            target="_blank"
            rel="noreferrer"
          >
            inspire-schemas docs
          </a>
        </div>
        <div className="pt2">
          <Collapse
            items={[
              {
                key: '1',
                label: 'Shortcuts for splitting references',
                children: (
                  <div>
                    <p>
                      Use the operators <b>$$</b> to split a reference field
                      into different fields using the shortcuts below. Eg. You
                      can split the field <b>Bras. Ens. Fís. 29 1 100 150</b>{' '}
                      into several subfields (journal name, volume, page start,
                      page end) if you type{' '}
                      <b>$$jRev. Bras. Ens. Fís. 29 $$v1 $$s100 $$e150</b>
                    </p>
                    <Table
                      columns={splittingReferencesColumns}
                      dataSource={Object.entries(REFERENCE_SPLITTER_MAP).map(
                        ([key, path]) => ({
                          shortcut: key,
                          field: path.join(','),
                        })
                      )}
                      pagination={false}
                      size="small"
                      rowKey={(shortcut) => shortcut.shortcut}
                    />
                  </div>
                ),
              },
            ]}
          />
        </div>
      </Modal>
    </>
  );
}

export default Help;
