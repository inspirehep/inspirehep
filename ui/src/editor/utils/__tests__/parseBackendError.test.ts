import { parseBackendValidationErrorMessage } from '../parseBackendError';

describe('parseBackendValidationErrorMessage', () => {
  it('parses a backend validation error message', () => {
    const message = `JSONSchemaValidationError: ValidationError: [{'path': ['authors', '0', 'ids', '0'], 'message': "{'schema': 'ORCID', 'value': '0002-0001-0001-0001'} is not valid under any of the given schemas"}]`;

    expect(parseBackendValidationErrorMessage(message)).toEqual([
      {
        path: ['authors', '0', 'ids', '0'],
        message:
          "{'schema': 'ORCID', 'value': '0002-0001-0001-0001'} is not valid under any of the given schemas",
      },
    ]);
  });

  it('parses several errors with numbers, empty paths and escaped quotes', () => {
    const message =
      "ValidationError: [{'path': [], 'message': 'it\\'s required'}, {'path': ['a', 1], 'message': 'x\\ny'}]";

    expect(parseBackendValidationErrorMessage(message)).toEqual([
      { path: [], message: "it's required" },
      { path: ['a', 1], message: 'x\ny' },
    ]);
  });

  it('parses errors whose message comes before the path', () => {
    const message =
      "ValidationError: [{'message': \"'x' is not valid\", 'path': ['ids', 0]}]";

    expect(parseBackendValidationErrorMessage(message)).toEqual([
      { path: ['ids', 0], message: "'x' is not valid" },
    ]);
  });

  it.each([
    ['not a string', undefined],
    ['not a string', 42],
    ['a message without validation errors', 'Something went wrong'],
    ['a ValidationError without a list', 'ValidationError: boom'],
    ['an unparsable list', "ValidationError: [{'path': ['a'"],
    ['errors without path', "ValidationError: [{'message': 'm'}]"],
    ['errors without message', "ValidationError: [{'path': []}]"],
  ])('returns undefined for %s', (_label, message) => {
    expect(parseBackendValidationErrorMessage(message)).toBeUndefined();
  });
});
