import { normalizeCompanyNumber, normalizeNameFields } from './normalize.js';

const MAX_QUERY_LENGTH = 200;

const STATUS_TIE_BONUS = {
  Active: 3,
  Amalgamated: 2,
  'Under Liquidation': 1,
  'Strike Off': 0,
};

/**
 * Optimal String Alignment (restricted Damerau-Levenshtein) distance.
 * Treats adjacent transpositions as a single edit.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function damerauLevenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

function maxEditsForToken(len) {
  if (len <= 2) return 0;
  if (len <= 5) return 1;
  return 2;
}

/**
 * Score how well a single query token matches a target token in [0, 1].
 */
function scoreToken(qTok, tTok) {
  if (qTok === tTok) return 1.0;
  if (qTok.length >= 2 && tTok.startsWith(qTok)) {
    const coverage = qTok.length / tTok.length;
    return 0.78 + 0.14 * coverage;
  }
  const maxLen = Math.max(qTok.length, tTok.length);
  const minLen = Math.min(qTok.length, tTok.length);
  if (minLen < 3) return 0;

  // Fuzzy prefix match (e.g. "yadho" -> "yasho" in "yashodeep")
  if (qTok.length >= 4 && tTok.length > qTok.length) {
    const prefixSlice = tTok.slice(0, qTok.length);
    const prefixDist = damerauLevenshtein(qTok, prefixSlice);
    const prefixAllowed = qTok.length >= 6 ? 2 : 1;
    if (prefixDist <= prefixAllowed) {
      return prefixDist === 1 ? 0.66 : 0.58;
    }
  }

  const allowed = maxEditsForToken(maxLen);
  if (allowed === 0 || Math.abs(qTok.length - tTok.length) > allowed) return 0;

  const dist = damerauLevenshtein(qTok, tTok);
  if (dist > allowed || dist >= minLen) return 0;
  return dist === 1 ? 0.74 : 0.58;
}

/**
 * Match query against company_number (exact, prefix, or 1 wrong character).
 */
function matchCompanyNumber(qNum, rec) {
  if (qNum.length < 4 || !/\d/.test(qNum)) return null;

  if (rec.numberNorm === qNum) {
    return {
      score: 1000,
      matchType: 'number',
      matchReason: 'Exact company number',
    };
  }

  if (rec.numberNorm.startsWith(qNum)) {
    return {
      score: 680 + (qNum.length / rec.numberNorm.length) * 40,
      matchType: 'number',
      matchReason: 'Company number prefix',
    };
  }

  const isMixedOrLongPartial =
    qNum.length >= 6 || (/[A-Z]/.test(qNum) && /\d/.test(qNum));

  if (isMixedOrLongPartial && rec.numberNorm.includes(qNum)) {
    return {
      score: 620 + (qNum.length / rec.numberNorm.length) * 30,
      matchType: 'number',
      matchReason: 'Partial company number',
    };
  }

  // Allow 1 wrong character when user enters a full or near-full CIN
  if (qNum.length >= 15) {
    if (qNum.length === rec.numberNorm.length) {
      let diffs = 0;
      for (let i = 0; i < qNum.length; i++) {
        if (qNum[i] !== rec.numberNorm[i]) {
          diffs++;
          if (diffs > 1) break;
        }
      }
      if (diffs === 1) {
        return {
          score: 520,
          matchType: 'number',
          matchReason: 'Company number (1 character difference)',
        };
      }
    } else if (Math.abs(qNum.length - rec.numberNorm.length) === 1) {
      if (damerauLevenshtein(qNum, rec.numberNorm) === 1) {
        return {
          score: 510,
          matchType: 'number',
          matchReason: 'Company number (1 character difference)',
        };
      }
    }
  }

  return null;
}

/**
 * Match query against a normalized name field (current name or old name).
 */
function matchNameField(qInfo, fieldInfo, matchType) {
  if (!fieldInfo || !fieldInfo.fullNorm) return null;

  const isOld = matchType === 'old_name';
  const label = isOld ? 'old name' : 'current name';

  // Tier 2 / Tier 3: Exact matches (after normalization & Pvt/Private, Ltd/Limited)
  if (qInfo.fullNorm === fieldInfo.fullNorm) {
    return {
      score: isOld ? 800 : 900,
      matchType,
      matchReason: `Exact ${label}`,
    };
  }

  const useCore = qInfo.coreTokens.length > 0 && fieldInfo.coreTokens.length > 0;

  if (useCore && qInfo.coreNorm === fieldInfo.coreNorm) {
    // Same core company name; only low-weight tokens ("India", suffixes) differed
    const lowOverlap = qInfo.lowTokens.filter((t) => fieldInfo.lowTokens.includes(t)).length;
    return {
      score: (isOld ? 775 : 875) + lowOverlap * 2,
      matchType,
      matchReason: `Exact ${label}`,
    };
  }

  // Tier 4: Prefix matches
  if (
    qInfo.fullNorm.length >= 3 &&
    fieldInfo.fullNorm.startsWith(qInfo.fullNorm)
  ) {
    const coreDenom = Math.max(fieldInfo.coreNorm.length, qInfo.coreNorm.length, 1);
    const ratio = (qInfo.coreNorm.length || qInfo.fullNorm.length) / coreDenom;
    return {
      score: (isOld ? 590 : 640) + Math.min(1, ratio) * 30,
      matchType,
      matchReason: `Prefix of ${label}`,
    };
  }

  if (
    useCore &&
    qInfo.coreNorm.length >= 3 &&
    fieldInfo.coreNorm.startsWith(qInfo.coreNorm)
  ) {
    const ratio = qInfo.coreNorm.length / fieldInfo.coreNorm.length;
    return {
      score: (isOld ? 580 : 630) + ratio * 30,
      matchType,
      matchReason: `Prefix of ${label}`,
    };
  }

  // Tier 5: Fuzzy, missing words, word order, partial typing
  const qTokens = useCore ? qInfo.coreTokens : qInfo.fullTokens;
  const fTokens = useCore ? fieldInfo.coreTokens : fieldInfo.fullTokens;
  if (qTokens.length === 0 || fTokens.length === 0) return null;

  const usedTargetIdx = new Set();
  let totalTokenScore = 0;
  let matchedCount = 0;
  let exactTokenCount = 0;

  for (const qTok of qTokens) {
    let bestScore = 0;
    let bestIdx = -1;
    for (let j = 0; j < fTokens.length; j++) {
      if (usedTargetIdx.has(j)) continue;
      const s = scoreToken(qTok, fTokens[j]);
      if (s > bestScore) {
        bestScore = s;
        bestIdx = j;
      }
    }
    if (bestIdx !== -1 && bestScore > 0) {
      usedTargetIdx.add(bestIdx);
      totalTokenScore += bestScore;
      matchedCount++;
      if (bestScore === 1.0) exactTokenCount++;
    }
  }

  // Strict gates so weak matches don't pad the list
  if (qTokens.length <= 2) {
    if (matchedCount < qTokens.length) return null;
  } else {
    if (matchedCount < qTokens.length - 1) return null;
  }

  const avgScore = totalTokenScore / qTokens.length;
  if (avgScore < 0.58) return null;

  // Low-weight token bonus (suffixes & "India" have minimal impact)
  const lowMatches = qInfo.lowTokens.filter((t) => fieldInfo.lowTokens.includes(t)).length;
  const extraTargetTokens = Math.max(0, fTokens.length - matchedCount);

  const base = isOld ? 220 : 300;
  const score =
    base +
    avgScore * 160 +
    (exactTokenCount === qTokens.length ? 20 : 0) +
    lowMatches * 2 -
    extraTargetTokens * 4;

  const reason =
    exactTokenCount === qTokens.length
      ? `Word/partial match on ${label}`
      : `Fuzzy match on ${label}`;

  return {
    score,
    matchType,
    matchReason: reason,
  };
}

/**
 * Pure search function over the prebuilt company index.
 *
 * @param {ReturnType<import('./normalize.js').buildIndex>} index
 * @param {string} rawQuery
 * @param {{ state?: string, status?: string, limit?: number }} [options]
 */
export function searchCompanies(index, rawQuery = '', options = {}) {
  const { state = '', status = '', limit = 100 } = options;

  const rawTrimmed = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  const wasTruncated = rawTrimmed.length > MAX_QUERY_LENGTH;
  const boundedQuery = rawTrimmed.slice(0, MAX_QUERY_LENGTH).trim();

  const filtered = index.filter((rec) => {
    if (state && rec.raw.state !== state) return false;
    if (status && rec.raw.status !== status) return false;
    return true;
  });

  if (!boundedQuery) {
    return {
      query: '',
      wasTruncated: false,
      queryStatus: 'empty',
      total: filtered.length,
      results: filtered.slice(0, limit).map((rec) => ({
        company: rec.raw,
        score: 0,
        matchType: 'filter',
        matchReason: state || status ? 'Matched active filters' : 'All companies',
      })),
    };
  }

  const qNum = normalizeCompanyNumber(boundedQuery);
  const qInfo = normalizeNameFields(boundedQuery);

  if (qInfo.fullTokens.length === 0) {
    return {
      query: boundedQuery,
      wasTruncated,
      queryStatus: 'symbols_only',
      total: 0,
      results: [],
    };
  }

  if (boundedQuery.length < 2 && qNum.length < 2) {
    return {
      query: boundedQuery,
      wasTruncated,
      queryStatus: 'too_short',
      total: 0,
      results: [],
    };
  }

  const hits = [];

  for (const rec of filtered) {
    const candidates = [];

    const numHit = matchCompanyNumber(qNum, rec);
    if (numHit) candidates.push(numHit);

    const curHit = matchNameField(qInfo, rec.name, 'current_name');
    if (curHit) candidates.push(curHit);

    if (rec.oldName) {
      const oldHit = matchNameField(qInfo, rec.oldName, 'old_name');
      if (oldHit) candidates.push(oldHit);
    }

    if (candidates.length === 0) continue;

    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    const tieBonus = STATUS_TIE_BONUS[rec.raw.status] ?? 0;

    hits.push({
      company: rec.raw,
      score: Number((best.score + tieBonus * 0.1).toFixed(2)),
      matchType: best.matchType,
      matchReason: best.matchReason,
    });
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.company.name.localeCompare(b.company.name);
  });

  return {
    query: boundedQuery,
    wasTruncated,
    queryStatus: 'ok',
    total: hits.length,
    results: hits.slice(0, limit),
  };
}

/**
 * Suggest closest company names when a search returns 0 results.
 * @param {ReturnType<import('./normalize.js').buildIndex>} index
 * @param {string} rawQuery
 * @param {{ state?: string, status?: string, maxSuggestions?: number }} [options]
 * @returns {string[]}
 */
export function suggestCompanies(index, rawQuery = '', options = {}) {
  const { state = '', status = '', maxSuggestions = 3 } = options;
  const qInfo = normalizeNameFields(String(rawQuery || '').slice(0, 80));
  const qCore = qInfo.coreNorm || qInfo.fullNorm;
  if (qCore.length < 3) return [];

  const qFirst = qInfo.coreTokens[0] || qInfo.fullTokens[0] || '';
  const maxDist = Math.max(3, Math.floor(qCore.length * 0.42));

  const seen = new Set();
  const candidates = [];

  for (const rec of index) {
    if (state && rec.raw.state !== state) continue;
    if (status && rec.raw.status !== status) continue;

    const fieldsToCheck = [{ text: rec.raw.name, info: rec.name }];
    if (rec.oldName && rec.raw.old_name) {
      fieldsToCheck.push({ text: rec.raw.old_name, info: rec.oldName });
    }

    for (const { text: targetName, info } of fieldsToCheck) {
      if (seen.has(targetName)) continue;

      const tCore = info.coreNorm || info.fullNorm;
      if (!tCore) continue;

      const dFull = damerauLevenshtein(qCore, tCore);
      const tFirst = info.coreTokens[0] || info.fullTokens[0] || '';
      const dFirst = qFirst && tFirst ? damerauLevenshtein(qFirst, tFirst) : 99;
      const dPrefix =
        qFirst.length >= 4 && tFirst.length >= qFirst.length
          ? damerauLevenshtein(qFirst, tFirst.slice(0, qFirst.length))
          : 99;
      const bestFirst = Math.min(dFirst, dPrefix);

      if (dFull <= maxDist || (qFirst.length >= 4 && bestFirst <= 2)) {
        seen.add(targetName);
        candidates.push({
          name: targetName,
          score: dFull + bestFirst * 0.5,
        });
      }
    }
  }

  candidates.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  return candidates.slice(0, maxSuggestions).map((c) => c.name);
}
