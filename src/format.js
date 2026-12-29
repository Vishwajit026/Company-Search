import { LEGAL_SYNONYMS } from './normalize.js';

export const STATUS_DISPLAY = {
  Active: { symbol: '●', className: 'status-active', label: 'Active' },
  Amalgamated: { symbol: '◆', className: 'status-amalgamated', label: 'Amalgamated' },
  'Under Liquidation': { symbol: '▲', className: 'status-liquidation', label: 'Under Liquidation' },
  'Strike Off': { symbol: '✕', className: 'status-strike-off', label: 'Strike Off' },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Format paid-up capital in Indian units (crore / lakh).
 * Example: 14200000 -> "₹1.42 crore", 600000 -> "₹6.00 lakh".
 * @param {number} amount
 * @returns {string}
 */
export function formatIndianCapital(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '—';
  if (num >= 10000000) {
    return `₹${(num / 10000000).toFixed(2)} crore`;
  }
  if (num >= 100000) {
    return `₹${(num / 100000).toFixed(2)} lakh`;
  }
  return `₹${num.toLocaleString('en-IN')}`;
}

/**
 * Format ISO date string YYYY-MM-DD as "22 Jul 2023".
 * @param {string} iso
 * @returns {string}
 */
export function formatDate(iso) {
  if (!iso || typeof iso !== 'string') return '—';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const year = parts[0];
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(day)) return iso;
  return `${String(day).padStart(2, '0')} ${MONTHS[monthIdx]} ${year}`;
}

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Compute pagination state for the "Load more" control.
 * Ensures the button is never shown when total === 0.
 * @param {number} total
 * @param {number} shown
 * @param {number} batchSize
 */
export function getPaginationState(total, shown, batchSize = 25) {
  if (!total || total <= 0) {
    return { showLoadMore: false, remaining: 0, nextBatch: 0 };
  }
  const remaining = Math.max(0, total - shown);
  return {
    showLoadMore: remaining > 0,
    remaining,
    nextBatch: Math.min(batchSize, remaining),
  };
}

/**
 * Highlight matched query tokens or CIN substrings safely with <mark>.
 * @param {string} text
 * @param {string} query
 * @param {'name' | 'number'} mode
 * @returns {string}
 */
export function highlightText(text, query, mode = 'name') {
  if (!text) return '';
  const q = (query || '').trim();
  if (!q) return escapeHtml(text);

  if (mode === 'number') {
    const cleanQ = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const upperText = text.toUpperCase();
    if (cleanQ.length >= 4) {
      const idx = upperText.indexOf(cleanQ);
      if (idx !== -1) {
        return `${escapeHtml(text.slice(0, idx))}<mark>${escapeHtml(text.slice(idx, idx + cleanQ.length))}</mark>${escapeHtml(text.slice(idx + cleanQ.length))}`;
      }
      if (cleanQ.length === text.length) {
        // Highlight matching characters for 1-char typo CIN
        let out = '';
        for (let i = 0; i < text.length; i++) {
          const ch = escapeHtml(text[i]);
          out += upperText[i] === cleanQ[i] ? `<mark>${ch}</mark>` : ch;
        }
        return out;
      }
    }
    return escapeHtml(text);
  }

  // Name mode: expand query tokens (including Pvt <-> Private, Ltd <-> Limited)
  const rawTokens = q
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  if (rawTokens.length === 0) return escapeHtml(text);

  const searchTerms = new Set(rawTokens);
  for (const t of rawTokens) {
    if (LEGAL_SYNONYMS[t]) searchTerms.add(LEGAL_SYNONYMS[t]);
    for (const [abbr, full] of Object.entries(LEGAL_SYNONYMS)) {
      if (full === t) searchTerms.add(abbr);
    }
  }

  // Split text preserving word/non-word tokens
  const parts = text.split(/([A-Za-z0-9]+)/);
  return parts
    .map((part) => {
      if (!/^[A-Za-z0-9]+$/.test(part)) return escapeHtml(part);
      const lower = part.toLowerCase();
      for (const term of searchTerms) {
        if (lower === term || lower.startsWith(term)) {
          return `<mark>${escapeHtml(part.slice(0, term.length))}</mark>${escapeHtml(part.slice(term.length))}`;
        }
        // Highlight close fuzzy match (same first letter + similar length)
        if (term.length >= 4 && lower.length >= 4 && lower[0] === term[0] && Math.abs(lower.length - term.length) <= 2) {
          let shared = 0;
          for (const ch of term) {
            if (lower.includes(ch)) shared++;
          }
          if (shared >= term.length - 1) {
            return `<mark>${escapeHtml(part)}</mark>`;
          }
        }
      }
      return escapeHtml(part);
    })
    .join('');
}
