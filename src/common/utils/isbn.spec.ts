import { formatIsbn, normalizeIsbn } from './isbn';

describe('normalizeIsbn', () => {
  it.each([
    ['978-984-90000-1-3', '9789849000013'],
    ['9789849000013', '9789849000013'],
    ['ISBN 978 984 90000 1 3', '9789849000013'],
    ['ISBN-13: 978-0-306-40615-7', '9780306406157'],
    ['৯৭৮৯৮৪৯০০০০১৩', '9789849000013'],
    // ISBN-10 becomes the matching ISBN-13
    ['0-306-40615-2', '9780306406157'],
    ['080442957X', '9780804429573'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeIsbn(input)).toBe(expected);
  });

  it.each([
    '9789849000014', // wrong check digit
    '0-306-40615-3', // wrong ISBN-10 check digit
    '1234567890123', // not 978/979
    '12345',
    '',
    'abc',
    null,
  ])('rejects %p', (input) => {
    expect(normalizeIsbn(input)).toBeNull();
  });

  it('formats for display', () => {
    expect(formatIsbn('9789849000013')).toBe('978-984900001-3');
    expect(formatIsbn(null)).toBeNull();
  });
});
