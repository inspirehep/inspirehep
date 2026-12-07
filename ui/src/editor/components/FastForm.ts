import { forwardRef, createElement } from 'react';
import Form from '@rjsf/core';
import { deepEquals } from '@rjsf/utils';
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

/**
 * Same result as `structuredClone` for what rjsf does next with the copy
 * (`setByPath`/`unsetByPath` along `path`), but only the nodes on `path` are
 * copied: everything else keeps its identity.
 */
function cloneAlongPath(root: any, path: ChangePath): any {
  const shallowCopy = (value: any) =>
    Array.isArray(value) ? [...value] : { ...value };
  const copy = shallowCopy(root);
  path.slice(0, -1).reduce((node: any, segment) => {
    const child = node?.[segment];
    if (child === null || typeof child !== 'object') {
      return undefined;
    }
    node[segment] = shallowCopy(child);
    return node[segment];
  }, copy);
  return copy;
}

const LONG_LISTS = ['references', 'authors'];

/**
 * RJSF recomputes the defaults of the WHOLE record on every change, which costs
 * O(size of the record). LONG_LISTS can be long enough to make typing laggy, so
 * `FastForm` leaves them out of that computation whenever they cannot have
 * changed in a way that needs new defaults.
 */
class FastForm extends (Form as any) {
  // Relies on rjsf 6.11.0 internals: `pendingChanges` (removed in 6.11.1), the
  // arguments of `getStateFromProps` and the `structuredClone` call in
  // `processPendingChange`. FastForm.test.tsx fails on a bump.
  getStateFromProps(props: any, formData: any, ...otherArguments: any[]) {
    const listsToSkip = this.findListsWithoutNewDefaults(formData);
    const listsWithNewItems = this.findListsWithNewItems(formData, listsToSkip);
    const listsLeftOut = [...listsToSkip, ...listsWithNewItems];
    if (listsLeftOut.length === 0) {
      return super.getStateFromProps(props, formData, ...otherArguments);
    }

    const state = super.getStateFromProps(
      props,
      omitKeys(formData, listsLeftOut),
      ...otherArguments
    );
    const restoredFormData = restoreLists(
      state.formData,
      formData,
      listsLeftOut
    );
    listsWithNewItems.forEach((listName) => {
      restoredFormData[listName] = this.withDefaultsOfNewItems(
        state,
        listName,
        formData[listName]
      );
    });
    return { ...state, formData: restoredFormData };
  }

  // rjsf does `structuredClone(this.state.formData)` before applying a change,
  // which is O(size of the record) and gives every author/reference a new
  // identity, so the deep comparisons that follow (`getSnapshotBeforeUpdate`,
  // `shouldRender`) cannot short-circuit on `===` either. The clone is swapped
  // for a copy of the changed path only, for the duration of the call.
  processPendingChange() {
    const change = this.pendingChanges?.[0];
    const formData = this.state?.formData;
    const rootId = this.state?.fieldPathId?.path?.[0] || '';
    if (
      !change ||
      isChangeOnRecordRoot(change.path, rootId) ||
      formData === null ||
      typeof formData !== 'object'
    ) {
      super.processPendingChange();
      return;
    }

    const originalStructuredClone = globalThis.structuredClone;
    globalThis.structuredClone = ((value: any, ...rest: any[]) =>
      value === formData
        ? cloneAlongPath(formData, change.path)
        : (originalStructuredClone as any)(value, ...rest)) as any;
    try {
      super.processPendingChange();
    } finally {
      globalThis.structuredClone = originalStructuredClone;
    }
  }

  // A list replaced by an add/delete/move, or given back by an undo
  private findListsWithNewItems(
    formData: FormData | undefined,
    listsToSkip: string[]
  ) {
    const previousFormData = this.state?.formData;
    if (!formData || !previousFormData) {
      return [];
    }
    return LONG_LISTS.filter(
      (listName) =>
        !listsToSkip.includes(listName) &&
        Array.isArray(formData[listName]) &&
        Array.isArray(previousFormData[listName]) &&
        this.state.schema?.properties?.[listName]?.items !== undefined
    );
  }

  // Defaults are only computed for the items the form does not hold yet
  private withDefaultsOfNewItems(state: any, listName: string, list: any[]) {
    const knownItems = new Set(this.state.formData[listName]);
    const itemsSchema = state.schema.properties[listName].items;
    return list.map((item) => {
      if (knownItems.has(item)) {
        return item;
      }
      const itemWithDefaults = state.schemaUtils.getDefaultFormState(
        itemsSchema,
        item,
        false,
        this.state.initialDefaultsGenerated
      );
      // rjsf's ArrayField hands back the items it holds until the list's
      // content changes, so an item that already had its defaults keeps its
      // identity
      return deepEquals(itemWithDefaults, item) ? item : itemWithDefaults;
    });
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
