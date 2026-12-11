import { useEffect } from 'react';

const SELECT_INPUT_SELECTOR = '.editor-form .ant-select input';

// antd Select component uses autocomplete="new-password" by default, which makes password managers (e.g. Bitwarden) try to fill the field.
// a better solution would be to go through the ConfigProvider but that's not possible with the current version of antd (< 6.7.0)
const tagSelectInputs = () => {
  document
    .querySelectorAll<HTMLInputElement>(SELECT_INPUT_SELECTOR)
    .forEach((input) => {
      input.setAttribute('autocomplete', 'off');
    });
};

export default function useIgnorePasswordManagers() {
  useEffect(() => {
    tagSelectInputs();
    const observer = new MutationObserver(tagSelectInputs);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
}
