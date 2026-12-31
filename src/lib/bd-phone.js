// Bangladesh phone normalization, validation, and safe WhatsApp/tel helpers.

/**
 * Strip non-digits and normalize +8801XXXXXXXXX / 8801XXXXXXXXX -> 01XXXXXXXXX.
 */
export function normaliseBdPhone(input) {
  if (input == null) return '';
  let digits = String(input).replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.length === 13 && digits.startsWith('880')) {
    digits = '0' + digits.slice(3);
  }
  return digits;
}

/**
 * Valid Bangladesh mobile number: 11 digits starting with 01[3-9].
 * Also accepts general 10-15 digit international numbers when `strictBd` is false.
 */
export function isValidBdPhone(input, { strictBd = true } = {}) {
  const norm = normaliseBdPhone(input);
  if (!norm) return false;
  if (strictBd) return /^01[3-9]\d{8}$/.test(norm);
  return norm.length >= 10 && norm.length <= 15;
}

/**
 * Format a normalized BD phone for wa.me links (8801XXXXXXXXX).
 */
export function toBdInternational(input) {
  const norm = normaliseBdPhone(input);
  if (!norm) return '';
  if (norm.startsWith('01') && norm.length === 11) return '88' + norm;
  if (norm.startsWith('880') && norm.length === 13) return norm;
  return norm;
}

export function maskPhone(input) {
  const clean = String(input || '').trim();
  if (clean.length <= 4) return '****';
  if (clean.length <= 7) return clean.slice(0, 2) + '****' + clean.slice(-2);
  return clean.slice(0, 3) + '*'.repeat(clean.length - 7) + clean.slice(-4);
}
