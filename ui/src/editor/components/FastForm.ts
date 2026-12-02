import { forwardRef, createElement } from 'react';
import Form from '@rjsf/core';
import { generateTheme } from '@rjsf/antd';

type FormData = Record<string, any>;
type ChangePath = (string | number)[];

function isChangeOnRecordRoot(path: ChangePath | undefined, rootId: string) {
  return (
    !path || path.length === 0 || (path.length === 1 && path[0] === rootId)
  );
}

function isListAlreadyComputed(
  listName: string,
  previousFormData: FormData | undefined,
  newFormData: FormData
) {
  return previousFormData?.[listName] === newFormData[listName];
}

function isChangeReplacingList(listName: string, path: ChangePath) {
  return path[0] === listName && path.length === 1;
}

function omitKeys(record: FormData, keys: string[]) {
  const copy = { ...record };
  keys.forEach((key) => delete copy[key]);
  return copy;
}

function restoreLists(
  computedFormData: FormData | undefined,
  originalFormData: FormData,
  listNames: string[]
) {
  const restored: FormData = {};
  Object.keys(originalFormData).forEach((key) => {
    restored[key] = listNames.includes(key)
      ? originalFormData[key]
      : computedFormData?.[key];
  });
  Object.keys(computedFormData ?? {}).forEach((key) => {
    if (!(key in restored)) {
      restored[key] = computedFormData![key];
    }
  });
  return restored;
}

const LONG_LISTS = ['references', 'authors'];

/**
 * RJSF recomputes the defaults of the WHOLE record on every change, which costs
 * O(size of the record). LONG_LISTS can be long enough to make typing laggy, so
 * `FastForm` leaves them out of that computation whenever they cannot have
 * changed in a way that needs new defaults.
 */
class FastForm extends (Form as any) {
  // Relies on rjsf 6.11.0 internals: `pendingChanges` (removed in 6.11.1) and
  // the arguments of `getStateFromProps`. FastForm.test.tsx fails on a bump.
  getStateFromProps(props: any, formData: any, ...otherArguments: any[]) {
    const listsToSkip = this.findListsWithoutNewDefaults(formData);
    if (listsToSkip.length === 0) {
      return super.getStateFromProps(props, formData, ...otherArguments);
    }

    const state = super.getStateFromProps(
      props,
      omitKeys(formData, listsToSkip),
      ...otherArguments
    );
    return {
      ...state,
      formData: restoreLists(state.formData, formData, listsToSkip),
    };
  }

  private findListsWithoutNewDefaults(formData: FormData | undefined) {
    if (!formData) {
      return [];
    }
    const changePath: ChangePath | undefined = this.pendingChanges?.[0]?.path;
    const rootId = this.state?.fieldPathId?.path?.[0] || '';
    const isRootChange = isChangeOnRecordRoot(changePath, rootId);

    return LONG_LISTS.filter((listName) => {
      if (!Array.isArray(formData[listName])) {
        return false;
      }
      if (isListAlreadyComputed(listName, this.state?.formData, formData)) {
        return true;
      }
      if (isRootChange) {
        return false;
      }
      return !isChangeReplacingList(listName, changePath!);
    });
  }
}

const theme: any = generateTheme();

/**
 * Same as `Form` from `@rjsf/antd` (core `withTheme(antdTheme)`), but built on
 * `FastForm`, which `withTheme` cannot do since it hardcodes the core `Form`.
 */
export const AntdFastForm: any = forwardRef(
  (
    {
      fields: propFields,
      widgets: propWidgets,
      templates: propTemplates,
      ...directProps
    }: any,
    ref: any
  ) =>
    createElement(FastForm as any, {
      ...theme,
      ...directProps,
      fields: { ...theme.fields, ...propFields },
      widgets: { ...theme.widgets, ...propWidgets },
      templates: {
        ...theme.templates,
        ...propTemplates,
        ButtonTemplates: {
          ...theme.templates?.ButtonTemplates,
          ...propTemplates?.ButtonTemplates,
        },
      },
      ref,
    })
);

AntdFastForm.displayName = 'AntdFastForm';
