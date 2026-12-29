# FileSure Company Search

Static company search page built for CAs, lawyers, and business owners to locate Indian companies by current name, former name (`old_name`), or 21-character company number (CIN)—even with typos, missing words, `Pvt Ltd` vs `Private Limited`, or `(India)` variations.

## What the site does

- **Forgiving search:** Handles case/punctuation differences, `Pvt`/`Private` and `Ltd`/`Limited` equivalence, `(India)` vs `India`, transposed letters, spelling typos, swapped word order, partial typing, and exact/prefix/substring/1-char-typo company numbers.
- **Disambiguation:** Displays `name`, `Formerly: <old_name>` (when applicable), `company_number` (with tap-to-copy), `state`, formatted `incorporated` date, non-colour-dependent `status` badge, and Indian-formatted `paid_up_capital_inr` (`₹1.42 crore`, `₹6.00 lakh`), plus `<mark>` highlighting on what matched.
- **Filters & URL state:** Filter by `State` and `Status` with shareable `?q=&state=&status=` URLs and working Browser Back/Forward navigation.
- **Edge states:** Empty-search examples, zero-result `"Did you mean"` suggestions (including `old_name`), filter-removal counts, short/symbol-only/long-query handling, batch loading (`25` per batch), and loading/error+retry states.

## How search ranks results

`searchCompanies()` in `src/search.js` scores each candidate into strict tiers (higher tier always wins):

1. **Exact company number** (`1000`)
2. **Exact current name** (`900` full normalized match, `875+` core match where only low-weight tokens like `Private`, `Limited`, or `India` differ)
3. **Exact old name** (`800` full normalized match, `775+` core match) — always ranked below current-name matches so renamed entities don't bury active companies holding that name today
4. **Prefix / partial company number** (`680–720` CIN prefix, `630–670` current-name prefix, `620–650` middle/end CIN substring, `580–620` old-name prefix)
5. **Fuzzy & 1-char CIN typo** (`510–520` 1-char CIN typo, `300–490` fuzzy/reordered/partial current name via Damerau-Levenshtein, `220–390` fuzzy/partial old name)

Tie-breakers lightly favor `Active` over `Amalgamated`, `Under Liquidation`, and `Strike Off`.

## Why there's no backend

The entire directory is **600 companies** (`~118 KB` JSON, `~25 KB` gzipped). Loading it once into memory lets the browser normalize, fuzzy-match, rank, and filter every keystroke in **~1.4 ms** with zero network round-trips, zero server maintenance, and free static hosting on Vercel.

## What would change at 2 million companies

Client-side JSON + linear Damerau-Levenshtein would fail at 2M rows (~400 MB JSON download, out-of-memory on phones, multi-second keystrokes). At 2M companies you would move to a backend search architecture:

- **Pre-indexed search engine** (PostgreSQL `pg_trgm` + GIN indexes, Typesense, Meilisearch, or OpenSearch) serving paginated results over an API (`GET /api/search?q=...&state=...&status=...`).
- **Two-stage indexing:** Separate exact/prefix `company_number` lookup (B-tree) from normalized `name` / `old_name` trigram & token indexes, keeping legal suffixes (`private`, `limited`, `india`) as low-weight/stop tokens.
- **Debounced requests + `AbortController`** on the frontend (`150–250 ms` debounce) with server-side cursor/offset pagination and cached facet counts for `state` and `status`.

## Known limits

- **Static dataset:** Searches only the 600 companies in `data/companies.json`; does not fetch live MCA filings.
- **No phonetic rules:** Handles Damerau-Levenshtein edits (1–2 edits per token, including transpositions), not arbitrary Indian phonetic substitutions (e.g. `s`/`sh`, `v`/`w`).
- **Low-weight-only queries:** Searching only `"Private Limited"` or `"India"` returns all matching rows (`506` / `211`) rather than blocking the query.
- **Year / state text queries:** Typing a year (`1985`) or state (`Maharashtra`) in the search box is not matched as a text field (though typing a state name offers a 1-click button to apply the `State` filter).
- **Clipboard API:** The `Copy` button on CINs requires HTTPS (or `localhost`) for `navigator.clipboard.writeText`.

## How to run the tests

Requires Node.js (tested on Node v24):

```bash
node --test tests/search.test.mjs
```
