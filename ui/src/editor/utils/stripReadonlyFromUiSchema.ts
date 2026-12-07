import { UiSchema } from '@rjsf/utils';

const isObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const stripReadonlyFromUiSchema = (uiSchema: UiSchema): UiSchema =>
  Object.fromEntries(
    Object.entries(uiSchema).flatMap(([key, value]) => {
      if (key === 'ui:readonly') {
        return [];
      }
      if (key === 'ui:options' && isObject(value)) {
        const { readonly: _readonly, ...options } = value;
        return [[key, options]];
      }
      if (isObject(value) && !key.startsWith('ui:')) {
        return [[key, stripReadonlyFromUiSchema(value)]];
      }
      return [[key, value]];
    })
  );

export default stripReadonlyFromUiSchema;
