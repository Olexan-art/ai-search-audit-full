Read this before you audit 2 to 50 pages of a site.

# Procedure: a site

1. **Read (script).** `node "$SKILL/dist/read.mjs" --urls urls.txt --out-dir readings` (1 URL per line, `#` comments), or `node "$SKILL/dist/read.mjs" --sitemap https://example.com/sitemap.xml --out-dir readings` (same host; at most 5 child sitemaps).
   - `--max N` lowers the cap (at most 50). `--delay ms` lengthens the pause between page starts (default 500, the least allowed). `--parallel 1` reads 1 page at a time (default at most 3 on a host; 1 where robots.txt sets a `Crawl-delay`).
   - Result: `readings/<page>.passages.md` for each page (read these), `readings/judgement.draft.json` (fill it in), `readings/<page>.json` and `readings/site.json` (for the script; never open them). It prints `evaluated N of M` and what was left out, and why.
2. **Judge (judgement).** Read every `readings/<page>.passages.md` in full. Fill in `readings/judgement.draft.json` and save it as `judgement.json`: `brand` and `reviews` once; `questions` and `style` under `pages.<page>` (`<page>` = the reading's file name without `.json`). A page you delete from `pages` is audited without those 2 judgements. The rules are in SKILL.md, *Judgement file*.
3. **Find earlier reports**, as in one-page step 3.
4. **Write the report (script).** `node "$SKILL/dist/audit.mjs" --site readings/site.json --judgement judgement.json --out-dir report`
   - It checks `judgement.json` before it writes anything. On `REFUSED judgement.json › <section> [<page>]: <reason>`, edit only that part and run it again.
   - Add `--history-from`, `--history <dir>` or `--no-history`, and `--keyword`, as in one-page step 4. `--compare old-site.json` takes an older `site.json`; pages match by URL.
   - Result: `report/index.html` (the site report), `report/site.md`, `report/site.json`, and `report/pages/<page>.html|md|json`.
5. **Show the site report**, `report/index.html`.

Older runs: `--questions-dir questions --style-dir style --brand brand.json --reviews reviews.json` instead of `--judgement` still works. Never give both.

## A refused site

- `refused_ru_domain`, `refused_ru_hosting` or `refused_ru_audience` after the list refuses the whole site (run stopped, earlier readings deleted, the rest `site_refused`): run `node "$SKILL/dist/audit.mjs" --site readings/site.json --out-dir report` with no judgement, show it, say why, and stop.
- `refused_language_ru` refuses only that page; continue.
