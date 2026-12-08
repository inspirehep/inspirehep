import type { BackendValidationError } from '../types';

const PYTHON_STRING = String.raw`'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"`;
const PYTHON_PATH = String.raw`\[(?:${PYTHON_STRING}|[^\]'"])*\]`;
const PATH_ENTRY = `'path': (${PYTHON_PATH})`;
const MESSAGE_ENTRY = `'message': (${PYTHON_STRING})`;
const VALIDATION_ERROR_REGEX = new RegExp(
  `\\{(?:${PATH_ENTRY}, ${MESSAGE_ENTRY}|${MESSAGE_ENTRY}, ${PATH_ENTRY})\\}`,
  'g'
);
const PATH_ITEM_REGEX = new RegExp(`(${PYTHON_STRING})|(\\d+)`, 'g');

const ESCAPES: Record<string, string> = { n: '\n', t: '\t' };

const unquotePythonString = (quoted: string) =>
  quoted.slice(1, -1).replace(/\\(.)/g, (_, char) => ESCAPES[char] ?? char);

const parsePath = (path: string): (string | number)[] =>
  Array.from(path.matchAll(PATH_ITEM_REGEX), ([, quoted, number]) =>
    quoted ? unquotePythonString(quoted) : Number(number)
  );

export const parseBackendValidationErrorMessage = (
  message: unknown
): BackendValidationError[] | undefined => {
  if (typeof message !== 'string' || !message.includes('ValidationError')) {
    return undefined;
  }
  const errors = Array.from(
    message.matchAll(VALIDATION_ERROR_REGEX),
    ([, path1, message1, message2, path2]) => ({
      path: parsePath(path1 ?? path2),
      message: unquotePythonString(message1 ?? message2),
    })
  );
  return errors.length > 0 ? errors : undefined;
};
