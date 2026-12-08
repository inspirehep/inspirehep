import { DownOutlined, UpOutlined } from '@ant-design/icons';
import { ErrorListProps } from '@rjsf/utils';
import { Alert, Button } from 'antd';
import type { AlertRef } from 'antd/es/alert/Alert';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { getTabNameForErrorPath, useEditorTab } from '../../EditorTabContext';

const ID_PREFIX = 'root';
const ID_SEPARATOR = '_';

function ErrorListTemplate({ errors, uiSchema }: ErrorListProps) {
  const { setActiveTab } = useEditorTab();
  const [isExtended, setIsExtended] = useState(false);
  const alertRef = useRef<AlertRef>(null);

  useEffect(() => {
    const element = alertRef.current?.nativeElement;
    const root = document.documentElement;
    if (!element || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const updateErrorListHeightProperty = () =>
      root.style.setProperty(
        '--editor-error-list-height',
        `${element.offsetHeight}px`
      );
    updateErrorListHeightProperty();
    const observer = new ResizeObserver(updateErrorListHeightProperty);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--editor-error-list-height');
    };
  }, []);

  const errorsToBeDisplayed = errors.filter((error) => error.name !== 'if');
  const numberOfErrors = errorsToBeDisplayed.length;

  const convertErrorPropertyToField = (property: string) => {
    const path = property.split(/[.[\]]/).filter(Boolean);
    const id = [ID_PREFIX, ...path].join(ID_SEPARATOR);
    const field =
      document.getElementById(id) ??
      document.getElementById([id, '0'].join(ID_SEPARATOR));
    return field;
  };

  function focusField(property: string) {
    flushSync(() =>
      setActiveTab(
        getTabNameForErrorPath(uiSchema?.['ui:options']?.tabs, property)
      )
    );
    const field = convertErrorPropertyToField(property);
    if (field) {
      field.scrollIntoView({ behavior: 'smooth', block: 'center' });
      field.focus({ preventScroll: true });
    }
  }

  return (
    <Alert
      ref={alertRef}
      className="editor-error-list"
      type="error"
      showIcon
      title={`${numberOfErrors} error${numberOfErrors > 1 ? 's' : ''}`}
      action={
        <Button
          icon={isExtended ? <UpOutlined /> : <DownOutlined />}
          type="link"
          onClick={() => setIsExtended(!isExtended)}
        >
          Details
        </Button>
      }
      description={
        isExtended ? (
          <ul>
            {errorsToBeDisplayed.map((error, index) => (
              // eslint-disable-next-line react/no-array-index-key -- no change in the list
              <li key={index}>
                <Button type="link" onClick={() => focusField(error.property!)}>
                  <p className="message">
                    {error.property}: {error.message}
                  </p>
                </Button>
              </li>
            ))}
          </ul>
        ) : null
      }
    />
  );
}

export default ErrorListTemplate;
