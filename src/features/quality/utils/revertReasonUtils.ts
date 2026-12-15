/**
 * Utilities for sanitizing and validating QC/QM revert reasons so placeholder
 * characters like "-" never enter or display as raw active revert reasons.
 */

const PLACEHOLDER_TOKENS = new Set([
  '-',
  '--',
  '---',
  '–',
  '—',
  '_',
  '.',
  '..',
  '...',
  'n/a',
  'na',
  'null',
  'undefined',
  'none',
  'nil',
  'kosong',
  'tidak ada',
]);

/**
 * Returns undefined if the reason is empty or merely a placeholder such as "-".
 */
export function sanitizeRevertReason(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  const lower = trimmed.toLowerCase();
  if (PLACEHOLDER_TOKENS.has(lower)) return undefined;

  // Purely dashes, punctuation, or whitespace (e.g. "- - -", "---", "...")
  if (/^[\s\-–—_.*•~!@#$%^&()+=[\]{};:'",<>/?\\|`]+$/.test(trimmed)) {
    return undefined;
  }

  return trimmed;
}

/**
 * Strict validation for user-entered revert reasons in QC/QM modals and services.
 * Rejects "-", symbols-only strings, placeholders, and meaningless short inputs.
 */
export function validateRevertReason(
  value?: string | null,
  fieldLabel = 'Alasan pengembalian'
): { valid: boolean; cleaned: string; error?: string } {
  const trimmed = typeof value === 'string' ? value.trim() : '';

  if (!trimmed) {
    return {
      valid: false,
      cleaned: '',
      error: `${fieldLabel} wajib diisi dengan jelas.`,
    };
  }

  const lower = trimmed.toLowerCase();
  if (
    PLACEHOLDER_TOKENS.has(lower) ||
    /^[\s\-–—_.*•~!@#$%^&()+=[\]{};:'",<>/?\\|`]+$/.test(trimmed)
  ) {
    return {
      valid: false,
      cleaned: trimmed,
      error: `${fieldLabel} tidak boleh diisi tanda strip ("-") atau placeholder. Mohon jelaskan alasan perbaikan secara spesifik.`,
    };
  }

  const alnumChars = trimmed.replace(/[^a-zA-Z0-9]/g, '');
  if (trimmed.length < 5 || alnumChars.length < 5) {
    return {
      valid: false,
      cleaned: trimmed,
      error: `${fieldLabel} wajib diisi dengan jelas minimal 5 karakter huruf/angka.`,
    };
  }

  if (new Set(alnumChars.toLowerCase()).size < 2) {
    return {
      valid: false,
      cleaned: trimmed,
      error: `${fieldLabel} tidak valid. Mohon tuliskan keterangan yang informatif.`,
    };
  }

  return {
    valid: true,
    cleaned: trimmed,
  };
}
