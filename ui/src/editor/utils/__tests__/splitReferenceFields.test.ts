import { splitReferenceAtField } from '../splitReferenceFields';

const miscId = 'root_references_0_reference_misc_0';

const splitReference = (reference: object, fieldId = miscId) =>
  splitReferenceAtField({ references: [{ reference }] }, fieldId).references[0]
    .reference;

describe('splitReferenceAtField', () => {
  it('leaves a value without shortcut untouched', () => {
    const formData = { references: [{ reference: { misc: ['Phys.Rev.'] } }] };

    expect(splitReferenceAtField(formData, miscId)).toBe(formData);
  });

  it('ignores unknown shortcut keys', () => {
    const formData = { references: [{ reference: { misc: ['a$$zb'] } }] };

    expect(splitReferenceAtField(formData, miscId)).toBe(formData);
  });

  it('sets scalar fields and keeps the remainder', () => {
    expect(
      splitReference(
        { publication_info: { journal_title: 'Phys.Rev.$$v12$$y1999' } },
        'root_references_0_reference_publication_info_journal_title'
      )
    ).toEqual({
      publication_info: {
        journal_title: 'Phys.Rev.',
        journal_volume: '12',
        year: 1999,
      },
    });
  });

  it('appends to arrays and creates them when missing', () => {
    expect(
      splitReference({ misc: ['text$$d10.1/a$$d10.2/b$$aDoe, J.'] })
    ).toEqual({
      misc: ['text'],
      dois: ['10.1/a', '10.2/b'],
      authors: [{ full_name: 'Doe, J.' }],
    });
  });

  it('appends to an existing array', () => {
    expect(splitReference({ dois: ['10.1/a'], misc: ['$$d10.2/b'] })).toEqual({
      dois: ['10.1/a', '10.2/b'],
    });
  });

  it('removes the field and its empty parents', () => {
    expect(splitReference({ misc: ['$$o3'] })).toEqual({ label: '3' });
  });

  it('keeps the other array elements', () => {
    expect(
      splitReference(
        { misc: ['keep', '$$o3'] },
        'root_references_0_reference_misc_1'
      )
    ).toEqual({ misc: ['keep'], label: '3' });
  });

  it('keeps the field when a shortcut targets it', () => {
    expect(
      splitReference(
        { title: { title: '$$tMy title' }, label: '1' },
        'root_references_0_reference_title_title'
      )
    ).toEqual({ title: { title: 'My title' }, label: '1' });
  });

  it('removes an emptied author entry', () => {
    expect(
      splitReference(
        {
          authors: [{ full_name: '$$xhep-th/9901001' }, { full_name: 'Doe' }],
        },
        'root_references_0_reference_authors_0_full_name'
      )
    ).toEqual({
      authors: [{ full_name: 'Doe' }],
      arxiv_eprint: 'hep-th/9901001',
    });
  });

  const build = () => ({
    references: [
      { reference: { misc: ['$$d1'] } },
      { reference: { misc: ['x$$d2'], label: 'a$$o1' } },
    ],
  });

  it('splits only the reference owning the changed field', () => {
    const formData = build();

    const result = splitReferenceAtField(
      formData,
      'root_references_1_reference_misc_0'
    );

    expect(result.references[0]).toBe(formData.references[0]);
    expect(result.references[1]).toEqual({
      reference: { misc: ['x'], dois: ['2'], label: 'a$$o1' },
    });
  });

  it('does not mutate the form data', () => {
    const formData = build();

    splitReferenceAtField(formData, 'root_references_1_reference_misc_0');

    expect(formData).toEqual(build());
  });

  it.each([
    undefined,
    'root_references_1_reference_label',
    'root_references_1_reference_urls_0_value',
    'root_titles_0_title',
  ])('ignores changes of other fields (%s)', (fieldId) => {
    const formData = build();

    expect(splitReferenceAtField(formData, fieldId)).toBe(formData);
  });

  it('returns the form data when it has no references', () => {
    const formData = { titles: [] };

    expect(splitReferenceAtField(formData, miscId)).toBe(formData);
  });
});
