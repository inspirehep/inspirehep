import stripReadonlyFromUiSchema from '../stripReadonlyFromUiSchema';

describe('stripReadonlyFromUiSchema', () => {
  it('removes readonly from ui:options at any depth and keeps other options', () => {
    const uiSchema = {
      'ui:options': { readonly: true, label: false },
      self: { 'ui:options': { readonly: true }, 'ui:title': 'self' },
      items: {
        items: { nested: { 'ui:readonly': true, 'ui:widget': 'text' } },
      },
    };

    expect(stripReadonlyFromUiSchema(uiSchema)).toEqual({
      'ui:options': { label: false },
      self: { 'ui:options': {}, 'ui:title': 'self' },
      items: { items: { nested: { 'ui:widget': 'text' } } },
    });
  });

  it('does not mutate the original uiSchema', () => {
    const uiSchema = { self: { 'ui:options': { readonly: true } } };

    stripReadonlyFromUiSchema(uiSchema);

    expect(uiSchema.self['ui:options'].readonly).toBe(true);
  });
});
