import { buildIndex } from './normalize.js';
import { searchCompanies, suggestCompanies } from './search.js';
import {
  STATUS_DISPLAY,
  escapeHtml,
  formatDate,
  formatIndianCapital,
  getPaginationState,
  highlightText,
} from './format.js';

const BATCH_SIZE = 25;
const MAX_SUGGESTIONS = 6;

const searchComboboxWrap = document.getElementById('searchComboboxWrap');
const searchInput = document.getElementById('searchInput');
const suggestionsListbox = document.getElementById('suggestionsListbox');
const stateFilter = document.getElementById('stateFilter');
const statusFilter = document.getElementById('statusFilter');
const resultsCount = document.getElementById('resultsCount');
const queryNotice = document.getElementById('queryNotice');
const stateContainer = document.getElementById('stateContainer');
const resultsList = document.getElementById('resultsList');
const loadMoreWrap = document.getElementById('loadMoreWrap');
const loadMoreBtn = document.getElementById('loadMoreBtn');

let companyIndex = [];
let availableStates = [];
let visibleLimit = BATCH_SIZE;
let urlTimer = null;
let loadState = 'loading'; // 'loading' | 'ready' | 'error'
let currentSuggestions = [];
let activeSuggestionIdx = -1;

const EXAMPLES = [
  { kind: 'Name', value: 'Yashodeep Agro Private Limited', mono: false },
  { kind: 'Old name', value: 'Everline Foods Pvt Ltd', mono: false },
  { kind: 'Company number', value: 'U63241UP2023PTC100000', mono: true },
];

function readUrlParams() {
  const params = new URLSearchParams(window.location.search);
  return {
    q: params.get('q') || '',
    state: params.get('state') || '',
    status: params.get('status') || '',
    simulateError: params.get('simulateError') === '1',
  };
}

function syncUrl(mode = 'push') {
  const params = new URLSearchParams();
  const q = searchInput.value.trim();
  if (q) params.set('q', q);
  if (stateFilter.value) params.set('state', stateFilter.value);
  if (statusFilter.value) params.set('status', statusFilter.value);

  const nextSearch = params.toString();
  const nextUrl = nextSearch ? `${window.location.pathname}?${nextSearch}` : window.location.pathname;
  const currentUrl = `${window.location.pathname}${window.location.search}`;
  if (nextUrl === currentUrl) return;

  if (mode === 'replace') {
    window.history.replaceState(null, '', nextUrl);
  } else {
    window.history.pushState(null, '', nextUrl);
  }
}

function scheduleUrlReplace() {
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => syncUrl('replace'), 250);
}

function setControlsDisabled(disabled) {
  searchInput.disabled = disabled;
  stateFilter.disabled = disabled;
  statusFilter.disabled = disabled;
}

function hideLoadMore() {
  loadMoreWrap.hidden = true;
  loadMoreBtn.textContent = '';
}

function closeSuggestions() {
  currentSuggestions = [];
  activeSuggestionIdx = -1;
  suggestionsListbox.hidden = true;
  suggestionsListbox.innerHTML = '';
  searchInput.setAttribute('aria-expanded', 'false');
  searchInput.setAttribute('aria-activedescendant', '');
}

function updateActiveSuggestion(nextIdx) {
  activeSuggestionIdx = nextIdx;
  const options = suggestionsListbox.querySelectorAll('[role="option"]');
  options.forEach((opt, idx) => {
    const isSelected = idx === activeSuggestionIdx;
    opt.classList.toggle('is-active', isSelected);
    opt.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    if (isSelected) {
      opt.scrollIntoView({ block: 'nearest' });
    }
  });
  searchInput.setAttribute(
    'aria-activedescendant',
    activeSuggestionIdx >= 0 ? `suggestion-opt-${activeSuggestionIdx}` : ''
  );
}

function selectSuggestion(idx) {
  const item = currentSuggestions[idx];
  if (!item) return;
  searchInput.value = item.company.company_number;
  visibleLimit = BATCH_SIZE;
  closeSuggestions();
  syncUrl('push');
  runSearch();
}

function renderSuggestions() {
  if (loadState !== 'ready') {
    closeSuggestions();
    return;
  }

  const rawQuery = searchInput.value.trim();
  if (rawQuery.length < 2) {
    closeSuggestions();
    return;
  }

  const response = searchCompanies(companyIndex, rawQuery, {
    state: stateFilter.value,
    status: statusFilter.value,
    limit: MAX_SUGGESTIONS,
  });

  if (
    response.queryStatus !== 'ok' ||
    response.results.length === 0
  ) {
    closeSuggestions();
    return;
  }

  currentSuggestions = response.results;
  activeSuggestionIdx = -1;

  suggestionsListbox.innerHTML = currentSuggestions
    .map(({ company, matchType }, idx) => {
      const nameHtml =
        matchType === 'current_name'
          ? highlightText(company.name, response.query, 'name')
          : escapeHtml(company.name);

      const oldNameHtml =
        company.old_name && matchType === 'old_name'
          ? `<div class="suggestion-old">Formerly: ${highlightText(company.old_name, response.query, 'name')}</div>`
          : company.old_name
            ? `<div class="suggestion-old">Formerly: ${escapeHtml(company.old_name)}</div>`
            : '';

      const numberHtml =
        matchType === 'number'
          ? highlightText(company.company_number, response.query, 'number')
          : escapeHtml(company.company_number);

      return `
        <li
          id="suggestion-opt-${idx}"
          class="suggestion-option"
          role="option"
          aria-selected="false"
          data-suggestion-idx="${idx}"
        >
          <div class="suggestion-title">${nameHtml}</div>
          ${oldNameHtml}
          <div class="suggestion-meta">
            <span>${escapeHtml(company.state)}</span>
            <span>·</span>
            <span>${escapeHtml(company.status)}</span>
            <span>·</span>
            <span class="suggestion-cin">${numberHtml}</span>
          </div>
        </li>
      `;
    })
    .join('');

  suggestionsListbox.hidden = false;
  searchInput.setAttribute('aria-expanded', 'true');
  searchInput.setAttribute('aria-activedescendant', '');

  for (const opt of suggestionsListbox.querySelectorAll('[data-suggestion-idx]')) {
    opt.addEventListener('click', () => {
      selectSuggestion(Number(opt.getAttribute('data-suggestion-idx')));
    });
  }
}

function populateFilters(rows) {
  availableStates = [...new Set(rows.map((r) => r.state))].sort();
  stateFilter.innerHTML = '<option value="">All states</option>';
  for (const state of availableStates) {
    const opt = document.createElement('option');
    opt.value = state;
    opt.textContent = state;
    stateFilter.appendChild(opt);
  }

  const statuses = ['Active', 'Amalgamated', 'Under Liquidation', 'Strike Off'];
  statusFilter.innerHTML = '<option value="">All statuses</option>';
  for (const status of statuses) {
    const opt = document.createElement('option');
    opt.value = status;
    opt.textContent = status;
    statusFilter.appendChild(opt);
  }
}

function applyUrlToInputs() {
  const { q, state, status } = readUrlParams();
  searchInput.value = q;
  stateFilter.value = availableStates.includes(state) ? state : '';
  statusFilter.value = STATUS_DISPLAY[status] ? status : '';
}

function renderLoadingState() {
  resultsCount.textContent = '';
  queryNotice.hidden = true;
  resultsList.innerHTML = '';
  hideLoadMore();
  closeSuggestions();
  stateContainer.innerHTML = `
    <div class="state-box">
      <p class="state-title">Loading company directory…</p>
      <p class="state-copy">Preparing 600 company records for search.</p>
    </div>
  `;
}

function renderErrorState() {
  resultsCount.textContent = '';
  queryNotice.hidden = true;
  resultsList.innerHTML = '';
  hideLoadMore();
  closeSuggestions();
  stateContainer.innerHTML = `
    <div class="state-box" role="alert">
      <p class="state-title">Could not load company data</p>
      <p class="state-copy">Check your connection and try again.</p>
      <div class="action-list">
        <button id="retryLoadBtn" type="button" class="action-btn">Retry</button>
      </div>
    </div>
  `;
  document.getElementById('retryLoadBtn').addEventListener('click', () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('simulateError');
    window.history.replaceState(null, '', url.pathname + url.search);
    loadDirectory();
  });
}

function renderEmptyPrompt() {
  resultsCount.textContent = `${companyIndex.length} companies indexed`;
  queryNotice.hidden = true;
  resultsList.innerHTML = '';
  hideLoadMore();

  stateContainer.innerHTML = `
    <div class="state-box">
      <p class="state-title">Search by company name, former name, or CIN</p>
      <p class="state-copy">Try an example or filter by state and status above.</p>
      <div class="example-list">
        ${EXAMPLES.map(
          (ex) => `
            <button type="button" class="chip-btn" data-example="${escapeHtml(ex.value)}">
              <span class="chip-kind">${escapeHtml(ex.kind)}</span>
              <span class="${ex.mono ? 'chip-mono' : ''}">${escapeHtml(ex.value)}</span>
            </button>
          `
        ).join('')}
      </div>
    </div>
  `;

  for (const btn of stateContainer.querySelectorAll('[data-example]')) {
    btn.addEventListener('click', () => {
      searchInput.value = btn.getAttribute('data-example');
      visibleLimit = BATCH_SIZE;
      closeSuggestions();
      syncUrl('push');
      runSearch();
    });
  }
}

function renderShortOrSymbolState(response) {
  resultsCount.textContent = '0 companies';
  resultsList.innerHTML = '';
  hideLoadMore();

  const isSymbols = response.queryStatus === 'symbols_only';
  const title = isSymbols
    ? 'Enter letters or digits to search'
    : `Keep typing — "${escapeHtml(response.query)}" is too short`;
  const copy = isSymbols
    ? 'Punctuation and symbols are ignored. Try a company name, former name, or CIN.'
    : 'Type at least 2 characters for a company name, or 4+ characters for a company number.';

  stateContainer.innerHTML = `
    <div class="state-box">
      <p class="state-title">${title}</p>
      <p class="state-copy">${copy}</p>
    </div>
  `;
}

function renderNoResults(rawQuery, state, status) {
  resultsCount.textContent = '0 companies';
  resultsList.innerHTML = '';
  hideLoadMore();

  const previewQuery =
    rawQuery.length > 60 ? `${rawQuery.slice(0, 60)}…` : rawQuery;

  const filterActions = [];
  if (state || status) {
    const withoutAll = searchCompanies(companyIndex, rawQuery, { state: '', status: '', limit: 1 });
    if (withoutAll.total > 0) {
      filterActions.push({
        label: `Clear filters (${withoutAll.total} ${withoutAll.total === 1 ? 'match' : 'matches'})`,
        clearState: true,
        clearStatus: true,
      });
    }
    if (state && status) {
      const withoutState = searchCompanies(companyIndex, rawQuery, { state: '', status, limit: 1 });
      if (withoutState.total > 0) {
        filterActions.push({
          label: `Remove "${state}" (${withoutState.total} ${withoutState.total === 1 ? 'match' : 'matches'})`,
          clearState: true,
          clearStatus: false,
        });
      }
      const withoutStatus = searchCompanies(companyIndex, rawQuery, { state, status: '', limit: 1 });
      if (withoutStatus.total > 0) {
        filterActions.push({
          label: `Remove "${status}" (${withoutStatus.total} ${withoutStatus.total === 1 ? 'match' : 'matches'})`,
          clearState: false,
          clearStatus: true,
        });
      }
    }
  }

  let suggestions = suggestCompanies(companyIndex, rawQuery, { state, status });
  if (suggestions.length === 0 && (state || status)) {
    suggestions = suggestCompanies(companyIndex, rawQuery, { state: '', status: '' });
  }

  const matchedState = availableStates.find(
    (s) => s.toLowerCase() === rawQuery.trim().toLowerCase()
  );
  const isYearQuery = /^(19\d{2}|20\d{2})$/.test(rawQuery.trim());

  stateContainer.innerHTML = `
    <div class="state-box">
      <p class="state-title">No companies matched "${escapeHtml(previewQuery)}"</p>
      <p class="state-copy">
        ${state || status ? `Active filters: ${[state, status].filter(Boolean).map(escapeHtml).join(' · ')}.` : 'No matching current name, former name, or company number.'}
      </p>

      ${
        matchedState || filterActions.length > 0
          ? `<div class="action-list">
              ${
                matchedState
                  ? `<button type="button" class="action-btn" data-apply-state="${escapeHtml(matchedState)}">Filter by State: ${escapeHtml(matchedState)}</button>`
                  : ''
              }
              ${filterActions
                .map(
                  (act, idx) =>
                    `<button type="button" class="action-btn" data-filter-action="${idx}">${escapeHtml(act.label)}</button>`
                )
                .join('')}
            </div>`
          : ''
      }

      ${
        suggestions.length > 0
          ? `<div class="suggestions-block">
              <p class="suggestions-label">Did you mean</p>
              <div class="example-list">
                ${suggestions
                  .map(
                    (name) =>
                      `<button type="button" class="chip-btn" data-suggestion="${escapeHtml(name)}">${escapeHtml(name)}</button>`
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }

      <ul class="next-steps-list">
        ${isYearQuery ? '<li>Incorporation year cannot be searched directly by text—try a company name or CIN.</li>' : ''}
        <li>Try fewer words or drop "Pvt Ltd" / "(India)"</li>
        <li>Search by a former name or company number (full or partial CIN)</li>
      </ul>
    </div>
  `;

  for (const btn of stateContainer.querySelectorAll('[data-apply-state]')) {
    btn.addEventListener('click', () => {
      searchInput.value = '';
      stateFilter.value = btn.getAttribute('data-apply-state');
      visibleLimit = BATCH_SIZE;
      closeSuggestions();
      syncUrl('push');
      runSearch();
    });
  }

  for (const btn of stateContainer.querySelectorAll('[data-filter-action]')) {
    btn.addEventListener('click', () => {
      const act = filterActions[Number(btn.getAttribute('data-filter-action'))];
      if (act.clearState) stateFilter.value = '';
      if (act.clearStatus) statusFilter.value = '';
      visibleLimit = BATCH_SIZE;
      closeSuggestions();
      syncUrl('push');
      runSearch();
    });
  }

  for (const btn of stateContainer.querySelectorAll('[data-suggestion]')) {
    btn.addEventListener('click', () => {
      searchInput.value = btn.getAttribute('data-suggestion');
      visibleLimit = BATCH_SIZE;
      closeSuggestions();
      syncUrl('push');
      runSearch();
    });
  }
}

function renderResults(response) {
  const { results, total, query } = response;
  stateContainer.innerHTML = '';

  const showing = results.length;
  resultsCount.textContent =
    total === showing
      ? `${total} ${total === 1 ? 'company' : 'companies'}`
      : `Showing ${showing} of ${total} companies`;

  resultsList.innerHTML = results
    .map(({ company, matchType, matchReason }) => {
      const statusInfo = STATUS_DISPLAY[company.status] || {
        symbol: '•',
        className: 'status-strike-off',
        label: company.status,
      };

      const nameHtml =
        matchType === 'current_name'
          ? highlightText(company.name, query, 'name')
          : escapeHtml(company.name);

      const oldNameHtml = company.old_name
        ? matchType === 'old_name'
          ? highlightText(company.old_name, query, 'name')
          : escapeHtml(company.old_name)
        : '';

      const numberHtml =
        matchType === 'number'
          ? highlightText(company.company_number, query, 'number')
          : escapeHtml(company.company_number);

      const matchTag =
        query && matchType !== 'filter'
          ? `<span class="match-tag">Matched: ${escapeHtml(matchReason)}</span>`
          : '';

      return `
        <article class="company-card">
          <div class="card-header">
            <h2 class="company-name">${nameHtml}</h2>
            <span class="status-badge ${statusInfo.className}">
              <span aria-hidden="true">${statusInfo.symbol}</span>
              <span>${escapeHtml(statusInfo.label)}</span>
            </span>
          </div>
          ${company.old_name ? `<p class="old-name">Formerly: ${oldNameHtml}</p>` : ''}
          ${matchTag}
          <dl class="meta-grid">
            <div class="meta-item">
              <dt class="meta-label">Company Number</dt>
              <dd class="meta-value meta-mono copy-cin-row">
                <span>${numberHtml}</span>
                <button type="button" class="copy-btn" data-copy-cin="${escapeHtml(company.company_number)}" aria-label="Copy company number ${escapeHtml(company.company_number)}">Copy</button>
              </dd>
            </div>
            <div class="meta-item">
              <dt class="meta-label">State</dt>
              <dd class="meta-value">${escapeHtml(company.state)}</dd>
            </div>
            <div class="meta-item">
              <dt class="meta-label">Incorporated</dt>
              <dd class="meta-value">${escapeHtml(formatDate(company.incorporated))}</dd>
            </div>
            <div class="meta-item">
              <dt class="meta-label">Paid-Up Capital</dt>
              <dd class="meta-value">${escapeHtml(formatIndianCapital(company.paid_up_capital_inr))}</dd>
            </div>
          </dl>
        </article>
      `;
    })
    .join('');

  for (const btn of resultsList.querySelectorAll('[data-copy-cin]')) {
    btn.addEventListener('click', async () => {
      const cin = btn.getAttribute('data-copy-cin');
      let copied = false;
      try {
        await navigator.clipboard.writeText(cin);
        copied = true;
      } catch {
        const ta = document.createElement('textarea');
        ta.value = cin;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          copied = document.execCommand('copy');
        } catch {
          copied = false;
        }
        document.body.removeChild(ta);
      }
      btn.textContent = copied ? 'Copied' : 'Failed';
      setTimeout(() => {
        btn.textContent = 'Copy';
      }, 1500);
    });
  }

  const pagination = getPaginationState(total, showing, BATCH_SIZE);
  if (pagination.showLoadMore) {
    loadMoreBtn.textContent = `Load ${pagination.nextBatch} more (${pagination.remaining} remaining)`;
    loadMoreWrap.hidden = false;
  } else {
    hideLoadMore();
  }
}

function runSearch() {
  if (loadState !== 'ready') return;

  const rawQuery = searchInput.value;
  const state = stateFilter.value;
  const status = statusFilter.value;

  const response = searchCompanies(companyIndex, rawQuery, {
    state,
    status,
    limit: visibleLimit,
  });

  if (response.wasTruncated) {
    queryNotice.textContent = 'Query shortened to 200 characters for search.';
    queryNotice.hidden = false;
  } else {
    queryNotice.hidden = true;
  }

  if (response.queryStatus === 'empty' && !state && !status) {
    renderEmptyPrompt();
    return;
  }

  if (response.queryStatus === 'too_short' || response.queryStatus === 'symbols_only') {
    renderShortOrSymbolState(response);
    return;
  }

  if (response.total === 0) {
    renderNoResults(response.query, state, status);
    return;
  }

  renderResults(response);
}

async function loadDirectory() {
  loadState = 'loading';
  setControlsDisabled(true);
  renderLoadingState();

  try {
    const { simulateError } = readUrlParams();
    if (simulateError) {
      throw new Error('Simulated load failure');
    }
    const res = await fetch('./data/companies.json');
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const rows = await res.json();
    companyIndex = buildIndex(rows);
    populateFilters(rows);
    applyUrlToInputs();
    loadState = 'ready';
    setControlsDisabled(false);
    runSearch();
  } catch {
    loadState = 'error';
    setControlsDisabled(true);
    renderErrorState();
  }
}

searchInput.addEventListener('input', () => {
  visibleLimit = BATCH_SIZE;
  scheduleUrlReplace();
  renderSuggestions();
  runSearch();
});

searchInput.addEventListener('keydown', (e) => {
  const isOpen = !suggestionsListbox.hidden && currentSuggestions.length > 0;

  if (e.key === 'ArrowDown') {
    if (!isOpen) {
      renderSuggestions();
      if (currentSuggestions.length === 0) return;
    }
    e.preventDefault();
    const next = activeSuggestionIdx < currentSuggestions.length - 1 ? activeSuggestionIdx + 1 : 0;
    updateActiveSuggestion(next);
    return;
  }

  if (e.key === 'ArrowUp') {
    if (!isOpen) return;
    e.preventDefault();
    const prev = activeSuggestionIdx > 0 ? activeSuggestionIdx - 1 : currentSuggestions.length - 1;
    updateActiveSuggestion(prev);
    return;
  }

  if (e.key === 'Escape') {
    if (isOpen) {
      e.preventDefault();
      closeSuggestions();
    }
    return;
  }

  if (e.key === 'Enter') {
    if (isOpen && activeSuggestionIdx >= 0) {
      e.preventDefault();
      selectSuggestion(activeSuggestionIdx);
    } else {
      closeSuggestions();
      visibleLimit = BATCH_SIZE;
      syncUrl('push');
      runSearch();
    }
  }
});

document.addEventListener('pointerdown', (e) => {
  if (!searchComboboxWrap.contains(e.target)) {
    closeSuggestions();
  }
});

stateFilter.addEventListener('change', () => {
  visibleLimit = BATCH_SIZE;
  closeSuggestions();
  syncUrl('push');
  runSearch();
});

statusFilter.addEventListener('change', () => {
  visibleLimit = BATCH_SIZE;
  closeSuggestions();
  syncUrl('push');
  runSearch();
});

loadMoreBtn.addEventListener('click', () => {
  visibleLimit += BATCH_SIZE;
  runSearch();
});

window.addEventListener('popstate', () => {
  if (loadState !== 'ready') return;
  visibleLimit = BATCH_SIZE;
  closeSuggestions();
  applyUrlToInputs();
  runSearch();
});

loadDirectory();
