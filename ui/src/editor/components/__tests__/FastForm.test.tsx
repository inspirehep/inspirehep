import { createRef } from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Form from '@rjsf/core';
import { readFileSync } from 'fs';
import { join } from 'path';
import validator from '@rjsf/validator-ajv8';

import { AntdFastForm } from '../FastForm';

const schema: any = {
  type: 'object',
  properties: {
    title: { type: 'string', title: 'Title' },
    references: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', title: 'Label', default: 'default' },
        },
      },
    },
  },
};

const rjsfVersion = JSON.parse(
  readFileSync(
    join(process.cwd(), 'node_modules/@rjsf/core/package.json'),
    'utf8'
  )
).version;

// FastForm relies on rjsf internals (`pendingChanges`, the arguments of
// `getStateFromProps`). These tests fail loudly when an rjsf upgrade breaks
// them, instead of the optimization silently stopping to work.
describe('FastForm', () => {
  let getStateFromProps: ReturnType<typeof vi.spyOn>;
  let latestFormData: any;
  const formRef = createRef<any>();

  const renderForm = () => {
    const references = Array.from({ length: 3 }, () => ({}));
    const view = render(
      <AntdFastForm
        ref={formRef}
        schema={schema}
        validator={validator}
        formData={{ title: 'title', references }}
        onChange={({ formData }: any) => {
          latestFormData = formData;
        }}
      />
    );
    getStateFromProps.mockClear();
    return view;
  };

  const formDataKeysGivenToRjsf = () =>
    getStateFromProps.mock.calls.map(([, formData]: any[]) =>
      Object.keys(formData ?? {})
    );

  beforeEach(() => {
    latestFormData = undefined;
    getStateFromProps = vi.spyOn(Form.prototype as any, 'getStateFromProps');
  });

  afterEach(() => {
    getStateFromProps.mockRestore();
  });

  it('is only compatible with the rjsf version it was written for', () => {
    renderForm();

    // FastForm reads `pendingChanges`, removed in rjsf 6.11.1. Bumping rjsf
    // requires adapting FastForm (and this test) before this can pass again.
    expect(rjsfVersion).toBe('6.11.0');
    expect(Array.isArray(formRef.current.pendingChanges)).toBe(true);
  });

  it('keeps the references defaults computed at the first render', async () => {
    renderForm();

    await userEvent.type(screen.getByLabelText('Title'), '!');

    expect(latestFormData.references).toEqual([
      { label: 'default' },
      { label: 'default' },
      { label: 'default' },
    ]);
  });

  it('leaves the references out of the defaults when another field changes', async () => {
    renderForm();

    await userEvent.type(screen.getByLabelText('Title'), '!');

    expect(latestFormData.title).toBe('title!');
    expect(latestFormData.references).toHaveLength(3);
    const calls = formDataKeysGivenToRjsf();
    expect(calls.length).toBeGreaterThan(0);
    calls.forEach((keys: string[]) => expect(keys).not.toContain('references'));
  });

  it('leaves the references out of the defaults when a reference changes', async () => {
    renderForm();

    await userEvent.type(screen.getAllByLabelText('Label')[0], '!');

    expect(latestFormData.references[0].label).toBe('default!');
    expect(latestFormData.references[1].label).toBe('default');
    const calls = formDataKeysGivenToRjsf();
    expect(calls.length).toBeGreaterThan(0);
    calls.forEach((keys: string[]) => expect(keys).not.toContain('references'));
  });

  it('computes the defaults when the whole references list is replaced', () => {
    renderForm();

    act(() => {
      formRef.current.setFieldValue('references', [{}, {}]);
    });

    expect(latestFormData.references).toEqual([
      { label: 'default' },
      { label: 'default' },
    ]);
    // only the new items get their defaults, not the whole list through rjsf
    formDataKeysGivenToRjsf().forEach((keys: string[]) =>
      expect(keys).not.toContain('references')
    );
  });

  it('computes the defaults of the new items only when the list is replaced', () => {
    renderForm();
    act(() => {
      formRef.current.setFieldValue('references', [{}, {}]);
    });
    const afterReplace = latestFormData.references;
    act(() => {
      formRef.current.setFieldValue('references', [
        afterReplace[1],
        afterReplace[0],
        {},
      ]);
    });

    expect(latestFormData.references).toEqual([
      { label: 'default' },
      { label: 'default' },
      { label: 'default' },
    ]);
    expect(latestFormData.references[0]).toBe(afterReplace[1]);
    expect(latestFormData.references[1]).toBe(afterReplace[0]);
  });

  describe('applying a change', () => {
    it('keeps the identity of everything off the changed path', async () => {
      const references = Array.from({ length: 3 }, () => ({ label: 'x' }));
      render(
        <AntdFastForm
          schema={schema}
          validator={validator}
          formData={{ title: 'title', references }}
          onChange={({ formData }: any) => {
            latestFormData = formData;
          }}
        />
      );

      await userEvent.type(screen.getAllByLabelText('Label')[0], '!');
      const afterFirstChange = latestFormData;
      await userEvent.type(screen.getAllByLabelText('Label')[0], '?');

      expect(latestFormData.references[0].label).toBe('x!?');
      expect(latestFormData.references[1]).toBe(afterFirstChange.references[1]);
      expect(latestFormData.references[2]).toBe(afterFirstChange.references[2]);
    });

    it('does not mutate the previous form data', async () => {
      const formData = { title: 'title', references: [{ label: 'x' }] };
      render(
        <AntdFastForm
          schema={schema}
          validator={validator}
          formData={formData}
          onChange={({ formData: next }: any) => {
            latestFormData = next;
          }}
        />
      );

      await userEvent.type(screen.getByLabelText('Title'), '!');
      await userEvent.type(screen.getAllByLabelText('Label')[0], '!');

      expect(formData).toEqual({
        title: 'title',
        references: [{ label: 'x' }],
      });
    });

    it('restores the global structuredClone afterwards', async () => {
      const original = globalThis.structuredClone;
      renderForm();

      await userEvent.type(screen.getByLabelText('Title'), '!');

      expect(globalThis.structuredClone).toBe(original);
    });
  });
});
