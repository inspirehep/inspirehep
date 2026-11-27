import { MergeOutlined } from '@ant-design/icons';
import { Button, Input, Modal } from 'antd';
import { useState } from 'react';
import { ThunkDispatch } from 'redux-thunk';
import { Action } from 'redux';
import { RootState } from '../../types';
import { HttpClientWrapper } from '../../common/http';
import { mergeRecords } from '../../actions/editor/record';

type MergeRecordProps = {
  controlNumber: string;
  dispatch: ThunkDispatch<RootState, HttpClientWrapper, Action>;
  onSave: (options: { redirect: boolean }) => Promise<boolean>;
  disabled: boolean;
};

const MergeRecord = ({
  controlNumber,
  dispatch,
  onSave,
  disabled,
}: MergeRecordProps) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [recordToMerge, setRecordToMerge] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isMerging, setIsMerging] = useState(false);

  const isRecordToMergeFilled = recordToMerge.trim() !== '';

  const closeModal = () => {
    setError(null);
    setIsModalOpen(false);
  };

  const handleMerge = async () => {
    setIsMerging(true);
    try {
      const isSaved = await onSave({ redirect: false });
      if (!isSaved) {
        setError('Cannot save record, check if there are validation errors');
        return;
      }
      await dispatch(mergeRecords('literature', recordToMerge, controlNumber));
    } finally {
      setIsMerging(false);
    }
  };

  return (
    <>
      <Button
        type="text"
        onClick={() => setIsModalOpen(true)}
        disabled={disabled}
        icon={
          <MergeOutlined
            style={{
              fontSize: '20px',
              color: 'white',
              opacity: disabled ? 0.3 : 1,
            }}
          />
        }
      />
      <Modal
        title="Merge records"
        open={isModalOpen}
        onCancel={closeModal}
        onOk={handleMerge}
        okText="Merge"
        confirmLoading={isMerging}
        okButtonProps={{
          icon: <MergeOutlined />,
          disabled: recordToMerge.trim() === '',
        }}
      >
        <p className="b">
          Fill in the record id that should be merged into the current record
        </p>
        <Input
          value={recordToMerge}
          onChange={(event) => setRecordToMerge(event.target.value)}
          placeholder="record id"
        />
        {isRecordToMergeFilled && (
          <a
            key="link"
            href={`/literature/${recordToMerge}`}
            target="_blank"
            rel="noreferrer"
          >
            Check literature /{recordToMerge} on inspire{' '}
          </a>
        )}
        <br />
        <br />
        <p className="b">The record above will be deleted</p>
        {error && <p className="red">{error}</p>}
      </Modal>
    </>
  );
};

export default MergeRecord;
