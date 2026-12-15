/**
 * ISBN helpers. Books are stored with their ISBN-13 (digits only), which is
 * also the EAN-13 printed as the barcode, so scanners and QR codes match.
 */

function isbn13CheckDigit(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10;
}

function validIsbn10(isbn: string): boolean {
  if (!/^\d{9}[\dX]$/.test(isbn)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    const value = isbn[i] === 'X' ? 10 : Number(isbn[i]);
    sum += value * (10 - i);
  }
  return sum % 11 === 0;
}

/**
 * Accepts ISBN-10 or ISBN-13 with or without hyphens/spaces (Bangla digits
 * too) and returns the ISBN-13 digits, or null when the number or its check
 * digit is wrong.
 */
export function normalizeIsbn(input: unknown): string | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const text = String(input)
    .replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6))
    .replace(/^ISBN(?:-1[03])?:?/i, '')
    .replace(/[\s-]/g, '')
    .toUpperCase();

  if (/^97[89]\d{10}$/.test(text)) {
    return isbn13CheckDigit(text) === Number(text[12]) ? text : null;
  }
  if (validIsbn10(text)) {
    const first12 = `978${text.slice(0, 9)}`;
    return `${first12}${isbn13CheckDigit(first12)}`;
  }
  return null;
}

/** 9789849000000 → 978-984-900000-0 style grouping is country-specific; keep a readable 3-1-… split. */
export function formatIsbn(isbn13: string | null | undefined): string | null {
  if (!isbn13 || isbn13.length !== 13) return isbn13 ?? null;
  return `${isbn13.slice(0, 3)}-${isbn13.slice(3, 12)}-${isbn13.slice(12)}`;
}
