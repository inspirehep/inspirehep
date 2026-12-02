import { cloneDeep, get, isEmpty, set } from 'lodash';

import { Reference } from '../types';

type Path = (string | number)[];

const APPEND = '-';
export const REFERENCE_SPLITTER_MAP: Record<string, readonly string[]> = {
  t: ['title', 'title'],
  j: ['publication_info', 'journal_title'],
  d: ['dois', APPEND],
  c: ['collaborations', APPEND],
  i: ['isbn'],
  k: ['texkey'],
  o: ['label'],
  u: ['urls', APPEND, 'value'],
  r: ['report_numbers', APPEND],
  x: ['arxiv_eprint'],
  v: ['publication_info', 'journal_volume'],
  n: ['publication_info', 'journal_issue'],
  y: ['publication_info', 'year'],
  s: ['publication_info', 'page_start'],
  e: ['publication_info', 'page_end'],
  f: ['publication_info', 'artid'],
  b: ['publication_info', 'cnum'],
  p: ['imprint', 'publisher'],
  a: ['authors', APPEND, 'full_name'],
  l: ['authors', APPEND, 'inspire_role'],
};

const SEPARATOR = '$$';
const ANY_INDEX = '*';

const SPLITTABLE_FIELDS: Path[] = [
  ['misc', ANY_INDEX],
  ['arxiv_eprint'],
  ['authors', ANY_INDEX, 'full_name'],
  ['authors', ANY_INDEX, 'inspire_role'],
  ['imprint', 'publisher'],
  ['title', 'title'],
  ['dois', ANY_INDEX],
  ['collaborations', ANY_INDEX],
  ['isbn'],
  ['report_numbers', ANY_INDEX],
  ['publication_info', 'journal_title'],
  ['publication_info', 'journal_volume'],
  ['publication_info', 'journal_issue'],
  ['publication_info', 'page_start'],
  ['publication_info', 'page_end'],
  ['publication_info', 'artid'],
  ['publication_info', 'cnum'],
];

interface ValueSplit {
  targetPath: readonly string[];
  value: string;
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SPLIT_REGEXP = new RegExp(
  `${escapeRegExp(SEPARATOR)}([${Object.keys(REFERENCE_SPLITTER_MAP).join('')}])`
);

function splitValue(value: string): {
  remainder: string;
  splits: ValueSplit[];
} {
  const [remainder, ...keysAndValues] = value.split(SPLIT_REGEXP);
  const splits: ValueSplit[] = [];
  for (let i = 0; i < keysAndValues.length; i += 2) {
    splits.push({
      targetPath: REFERENCE_SPLITTER_MAP[keysAndValues[i]],
      value: keysAndValues[i + 1],
    });
  }
  return { remainder, splits };
}

interface SplittableField {
  referenceIndex: number;
  fieldPath: Path;
}

const SPLITTABLE_FIELD_MATCHERS = SPLITTABLE_FIELDS.map((pattern) => ({
  pattern,
  idRegExp: new RegExp(
    `^root_references_(\\d+)_reference_${pattern
      .map((segment) =>
        segment === ANY_INDEX ? '(\\d+)' : escapeRegExp(`${segment}`)
      )
      .join('_')}$`
  ),
}));

function parseSplittableFieldId(
  fieldId: string | undefined
): SplittableField | undefined {
  if (!fieldId) {
    return undefined;
  }
  const matched = SPLITTABLE_FIELD_MATCHERS.map(({ pattern, idRegExp }) => ({
    pattern,
    match: idRegExp.exec(fieldId),
  })).find(({ match }) => match !== null);
  if (!matched?.match) {
    return undefined;
  }
  const [referenceIndex, ...indexes] = matched.match.slice(1).map(Number);
  return {
    referenceIndex,
    fieldPath: matched.pattern.map((segment) =>
      segment === ANY_INDEX ? (indexes.shift() as number) : segment
    ),
  };
}

const INTEGER_TARGET_PATHS = new Set(['publication_info.year']);

function coerceValue(targetPath: readonly string[], value: string) {
  if (INTEGER_TARGET_PATHS.has(targetPath.join('.'))) {
    const trimmed = value.trim();
    return /^\d+$/.test(trimmed) ? Number(trimmed) : value;
  }
  return value;
}

function appendSplit(
  reference: Reference,
  { targetPath, value: rawValue }: ValueSplit
) {
  const value = coerceValue(targetPath, rawValue);
  const appendIndex = targetPath.indexOf(APPEND);
  if (appendIndex === -1) {
    set(reference, targetPath, value);
    return;
  }
  const arrayPath = targetPath.slice(0, appendIndex);
  const pathInElement = targetPath.slice(appendIndex + 1);
  const element =
    pathInElement.length > 0 ? set({}, pathInElement, value) : value;
  const array = get(reference, arrayPath);
  if (Array.isArray(array)) {
    array.push(element);
  } else {
    set(reference, arrayPath, [element]);
  }
}

function removeValueAndEmptiedParents(reference: Reference, path: Path) {
  for (let depth = path.length; depth > 0; depth -= 1) {
    const parent =
      depth === 1 ? reference : get(reference, path.slice(0, depth - 1));
    const key = path[depth - 1];
    if (Array.isArray(parent)) {
      parent.splice(key as number, 1);
    } else {
      delete parent[key];
    }
    if (!isEmpty(parent)) {
      return;
    }
  }
}

export function splitReferenceAtField<T extends Record<string, any>>(
  formData: T,
  fieldId: string | undefined
): T {
  const field = parseSplittableFieldId(fieldId);
  if (!field) {
    return formData;
  }
  const { referenceIndex, fieldPath } = field;
  const item = formData?.references?.[referenceIndex];
  const value = get(item?.reference, fieldPath);
  if (typeof value !== 'string') {
    return formData;
  }
  const { remainder, splits } = splitValue(value);
  if (splits.length === 0) {
    return formData;
  }

  const reference: Reference = cloneDeep(item.reference);
  if (remainder) {
    set(reference, fieldPath, remainder);
  } else {
    removeValueAndEmptiedParents(reference, fieldPath);
  }
  splits.forEach((split) => appendSplit(reference, split));

  const references = [...formData.references];
  references[referenceIndex] = { ...item, reference };
  return { ...formData, references };
}
