export const LEGAL_SYNONYMS = {
  pvt: 'private',
  ltd: 'limited',
  co: 'company',
  corp: 'corporation',
  inc: 'incorporated',
};

export const LOW_WEIGHT_TOKENS = new Set([
  'private',
  'limited',
  'llp',
  'opc',
  'company',
  'corporation',
  'incorporated',
  'india',
]);

/**
 * Normalize a company number (CIN) by uppercasing and stripping non-alphanumerics.
 * @param {string} value
 * @returns {string}
 */
export function normalizeCompanyNumber(value) {
  if (typeof value !== 'string') return '';
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Tokenize and canonicalize a company name or search query.
 * - Lowercases, replaces punctuation/parentheses with spaces
 * - Maps abbreviations like Pvt -> private, Ltd -> limited
 * @param {string} value
 * @returns {string[]}
 */
export function tokenize(value) {
  if (typeof value !== 'string') return [];
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!cleaned) return [];
  return cleaned.split(/\s+/).map((tok) => LEGAL_SYNONYMS[tok] || tok);
}

/**
 * Build normalized representations for a name string.
 * @param {string} value
 */
export function normalizeNameFields(value) {
  const fullTokens = tokenize(value);
  const coreTokens = [];
  const lowTokens = [];

  for (const tok of fullTokens) {
    if (LOW_WEIGHT_TOKENS.has(tok)) {
      lowTokens.push(tok);
    } else {
      coreTokens.push(tok);
    }
  }

  return {
    fullTokens,
    fullNorm: fullTokens.join(' '),
    coreTokens,
    coreNorm: coreTokens.join(' '),
    lowTokens,
  };
}

/**
 * Precompute normalized fields for a single company row.
 * @param {Record<string, unknown>} raw
 */
export function prepareCompany(raw) {
  const oldNameStr = typeof raw.old_name === 'string' ? raw.old_name.trim() : '';
  return {
    raw,
    numberNorm: normalizeCompanyNumber(String(raw.company_number || '')),
    name: normalizeNameFields(String(raw.name || '')),
    oldName: oldNameStr ? normalizeNameFields(oldNameStr) : null,
  };
}

/**
 * Build a searchable index from an array of company records.
 * @param {Array<Record<string, unknown>>} rows
 */
export function buildIndex(rows) {
  return rows.map(prepareCompany);
}
