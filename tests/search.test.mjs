import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex } from '../src/normalize.js';
import { searchCompanies, suggestCompanies } from '../src/search.js';
import { getPaginationState } from '../src/format.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const companies = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../data/companies.json'), 'utf8')
);
const index = buildIndex(companies);

function logSample(label, query, res, max = 6) {
  console.log(`\n[${label}] query="${query}" -> total=${res.total}`);
  for (const r of res.results.slice(0, max)) {
    console.log(
      `  score=${r.score} | ${r.matchType} (${r.matchReason}) | ${r.company.company_number} | ${r.company.name}` +
        (r.company.old_name ? ` [old: ${r.company.old_name}]` : '') +
        ` | ${r.company.state} | ${r.company.status}`
    );
  }
}

test('1. Udayan Healthcare Limited: exact current name ranks above exact old name', () => {
  const res = searchCompanies(index, 'Udayan Healthcare Limited');
  logSample('Udayan Healthcare Limited', 'Udayan Healthcare Limited', res);

  assert.ok(res.total >= 3);
  const top2 = res.results.slice(0, 2);
  assert.ok(top2.every((r) => r.matchType === 'current_name'));
  assert.ok(top2.every((r) => r.company.name === 'Udayan Healthcare Limited'));

  const oldHit = res.results.find(
    (r) => r.company.company_number === 'U86586MH2014PLC102740'
  );
  assert.ok(oldHit, 'Expected Vasundhra Packaging Limited via old_name');
  assert.equal(oldHit.matchType, 'old_name');
  assert.ok(top2[1].score > oldHit.score, 'Current name must outrank old name');
});

test('2. Exact company number, prefix, and 1-wrong-character', () => {
  const exact = searchCompanies(index, 'U63241UP2023PTC100000');
  logSample('CIN exact', 'U63241UP2023PTC100000', exact);
  assert.equal(exact.total, 1);
  assert.equal(exact.results[0].matchType, 'number');
  assert.equal(exact.results[0].company.name, 'Chandika Textiles Private Limited');

  const prefix = searchCompanies(index, 'U63241UP2023');
  logSample('CIN prefix', 'U63241UP2023', prefix);
  assert.ok(prefix.total >= 1);
  assert.equal(prefix.results[0].matchType, 'number');
  assert.equal(prefix.results[0].company.company_number, 'U63241UP2023PTC100000');

  const oneWrong = searchCompanies(index, 'U63241UP2023PTC10000X');
  logSample('CIN 1-char typo', 'U63241UP2023PTC10000X', oneWrong);
  assert.equal(oneWrong.total, 1);
  assert.equal(oneWrong.results[0].matchType, 'number');
  assert.equal(oneWrong.results[0].company.company_number, 'U63241UP2023PTC100000');
});

test('3. Normalization: case, punctuation, Pvt/Private, Ltd/Limited, (India)', () => {
  const pvt = searchCompanies(index, '  chandika   textiles,  pvt. ltd. ');
  logSample('Pvt Ltd normalization', '  chandika   textiles,  pvt. ltd. ', pvt);
  assert.ok(pvt.total >= 3);
  assert.equal(pvt.results[0].matchType, 'current_name');
  assert.equal(pvt.results[0].company.name, 'Chandika Textiles Private Limited');

  const indiaParens = searchCompanies(index, 'tarangini chemicals india');
  logSample('(India) variant', 'tarangini chemicals india', indiaParens);
  const names = indiaParens.results.map((r) => r.company.name);
  assert.ok(names.includes('Tarangini Chemicals (India) Private Limited'));
  assert.ok(names.includes('Tarangini Chemicals Limited'));
});

test('4. Typos, transposed letters, word order, missing words, partial typing', () => {
  const transposed = searchCompanies(index, 'Chnadika Textiels');
  logSample('Transposed letters', 'Chnadika Textiels', transposed);
  assert.ok(transposed.total > 0);
  assert.ok(
    transposed.results[0].company.name.startsWith('Chandika Textiles')
  );

  const reordered = searchCompanies(index, 'Textiles Chandika');
  logSample('Word order swapped', 'Textiles Chandika', reordered);
  assert.ok(reordered.total > 0);
  assert.ok(
    reordered.results.some((r) => r.company.name === 'Chandika Textiles Private Limited')
  );

  const partial = searchCompanies(index, 'Zephyr');
  logSample('Partial typing', 'Zephyr', partial);
  assert.ok(partial.total > 0);
  assert.ok(partial.results.every((r) =>
    r.company.name.toLowerCase().includes('zephyr') ||
    (r.company.old_name || '').toLowerCase().includes('zephyr')
  ));

  const missingWord = searchCompanies(index, 'Everline Foods Pvt Ltd');
  logSample('Old name with Pvt Ltd', 'Everline Foods Pvt Ltd', missingWord);
  assert.ok(
    missingWord.results.some(
      (r) =>
        r.company.company_number === 'U91543WB1991PTC100411' &&
        r.matchType === 'old_name'
    )
  );
});

test('5. Ranking hierarchy: exact number > exact current > exact old > prefix > fuzzy', () => {
  const numRes = searchCompanies(index, 'U42279DL2015PLC104384');
  const curAndOld = searchCompanies(index, 'Udayan Healthcare Limited');
  const prefixRes = searchCompanies(index, 'Udayan Health');
  const fuzzyRes = searchCompanies(index, 'Udayn Helthcare');

  assert.ok(numRes.results[0].score > curAndOld.results[0].score);
  const exactCurrent = curAndOld.results.find((r) => r.matchType === 'current_name');
  const exactOld = curAndOld.results.find((r) => r.matchType === 'old_name');
  assert.ok(exactCurrent.score > exactOld.score);
  assert.ok(exactOld.score > prefixRes.results[0].score);
  assert.ok(prefixRes.results[0].score > fuzzyRes.results[0].score);
});

test('6. Queries that should return nothing (no weak-match padding) & very long input', () => {
  for (const bad of [
    'Reliance Industries Limited',
    'asdfghjkl',
    'U99999XX9999PTC999999',
    'Tata Consultancy Services',
    '!!!???',
    'a'.repeat(500),
  ]) {
    const res = searchCompanies(index, bad);
    console.log(`[Zero-match check] query="${bad.slice(0, 30)}" -> total=${res.total}`);
    assert.equal(res.total, 0, `Expected 0 results for "${bad}"`);
  }
});

test('7. State and status filters work with and without query', () => {
  const activeMh = searchCompanies(index, 'Chandika', {
    state: 'Maharashtra',
    status: 'Active',
  });
  assert.ok(activeMh.total > 0);
  assert.ok(
    activeMh.results.every(
      (r) => r.company.state === 'Maharashtra' && r.company.status === 'Active'
    )
  );

  const filterOnly = searchCompanies(index, '', {
    state: 'Telangana',
    status: 'Strike Off',
  });
  assert.ok(filterOnly.total > 0);
  assert.ok(
    filterOnly.results.every(
      (r) => r.company.state === 'Telangana' && r.company.status === 'Strike Off'
    )
  );
});

test('8. Phase 3 edge statuses: too_short, symbols_only, truncated, and did-you-mean suggestions', () => {
  const shortRes = searchCompanies(index, 'a');
  assert.equal(shortRes.queryStatus, 'too_short');
  assert.equal(shortRes.total, 0);

  const symRes = searchCompanies(index, '---!!!');
  assert.equal(symRes.queryStatus, 'symbols_only');
  assert.equal(symRes.total, 0);

  const longRes = searchCompanies(index, 'x'.repeat(250));
  assert.equal(longRes.wasTruncated, true);
  assert.equal(longRes.query.length, 200);

  const suggestions = suggestCompanies(index, 'Chandka Textil');
  assert.ok(suggestions.length > 0);
  assert.ok(suggestions.some((s) => s.includes('Chandika Textiles')));

  const partialEnd = searchCompanies(index, '100000');
  assert.ok(partialEnd.total >= 1);
  assert.equal(partialEnd.results[0].matchType, 'number');

  const partialMid = searchCompanies(index, 'UP2023');
  assert.ok(partialMid.total >= 1);
  assert.equal(partialMid.results[0].matchType, 'number');

  const oldSuggest = suggestCompanies(index, 'Everlne Foods');
  assert.ok(oldSuggest.some((s) => s.includes('Everline Foods')));
});

test('9. Pagination helper hides Load More on 0 results & suggestions cap at 6', () => {
  assert.deepEqual(getPaginationState(0, 0, 25), {
    showLoadMore: false,
    remaining: 0,
    nextBatch: 0,
  });
  assert.deepEqual(getPaginationState(32, 25, 25), {
    showLoadMore: true,
    remaining: 7,
    nextBatch: 7,
  });
  assert.deepEqual(getPaginationState(32, 32, 25), {
    showLoadMore: false,
    remaining: 0,
    nextBatch: 0,
  });

  const top6 = searchCompanies(index, 'Chandika', { limit: 6 });
  assert.equal(top6.results.length, 6);
  assert.ok(top6.total > 6);

  // Misspelled partial name: "yadho" -> "Yashodeep ..."
  const yadho = searchCompanies(index, 'yadho');
  assert.ok(yadho.total > 0);
  assert.ok(yadho.results[0].company.name.startsWith('Yashodeep'));
  assert.ok(
    yadho.results.every(
      (r) =>
        r.company.name.startsWith('Yashodeep') ||
        (r.company.old_name || '').startsWith('Yashodeep')
    )
  );
});
