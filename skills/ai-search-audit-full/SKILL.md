---
name: ai-search-audit-full
description: The main AI Search Audit: use it for any SEO or GEO audit, of a whole site (up to 50 pages) or of 1 page in depth. Checks robots.txt for AI crawlers, noindex, snippets, sitemap, links, images, structured data, hreflang, how an AI retriever reads the page, and the agent's reading of questions, brand and reviews. Each problem has its rule source and a fix direction; a history is kept. Use for an SEO audit of my site or page, a GEO audit, AI search readiness, why Google, ChatGPT or Perplexity do not show or quote a site or page, how to fix it, or what changed since the last audit. Also «SEO-аудит сайту», «аудит сторінки», «audyt SEO serwisu». Not for passages only: use vectorscope. Not for a request that says quick or short check of 1 page: use ai-search-audit.
---

Version 2.116.

# AI Search Audit (Full)

## Purpose

The skill audits 1 public page, or at most 50 pages of a site, against the published rules of Google, Bing and AI assistants. 2 scripts read and check the pages; you write 1 judgement file (questions, style, brand, reviews). The result is an HTML report with a history; it does not measure what any assistant answers.

## Requirements

- Node 20.18 or later (`node --version`). If it is missing or older, tell the user and stop.
- Install: none. `dist/read.mjs` and `dist/audit.mjs` (with `dist/chunks/`) run with plain `node`.
- `$SKILL` is the folder of this file: `${CLAUDE_SKILL_DIR}` in Claude Code, the path you read it from on claude.ai.
- Work in a writable directory of your own. Call the scripts by their path.
- Network: the page, bounded site files and links, 1 DNS lookup, 1 RDAP request to `rdap.org` (the site's IP). Nothing is uploaded. Site pages: at most 3 at once and at least 0.5 seconds apart, 1 at a time where robots.txt sets a `Crawl-delay`, slower after a 429, only where robots.txt allows.

## Rules

R1. Answer in the user's language.
R2. Write every JSON file with the file-writing tool, never a shell heredoc (heredocs break on apostrophes).
R3. Never re-create the audit by hand. If the scripts cannot run, tell the user what would make them run, and stop.
R4. Never fetch the page another way or make a saved copy with a browsing or fetch tool. Use only files the user gives.
R5. Never write Russian. The scripts call no model; the only judgement in the report is yours.
R6. Brand and reviews: own knowledge only. Do not browse, search, fetch or read the page for them.
R7. Never guess `agent` or `model`; leave out the one you do not know.
R8. Do not claim any assistant indexes, ranks or will cite the page. Add no score of your own. Never say AI wrote the page, or did not.
R9. Do not volunteer fixes. When asked, point to "Details for specialists"; label any further advice as yours.

## Procedure: one page

For 2 to 50 pages of a site, read `references/site-mode.md` instead.

1. **Read (script).** `node "$SKILL/dist/read.mjs" <url> --out reading.json`
   - Result: `reading.passages.md` (read this), `judgement.draft.json` (fill it in) and `reading.json` (for the script only: never open it, it is 150 to 200 KB).
   - `--render` adds a render in local Chrome or Chromium; an empty app shell is rendered without it.
   - On `REFUSED <code>` (exit 2): see *When the read is refused*. Do not try another URL unless asked.
   - Saved copy (`--html saved.html --final-url <url>`, `--robots`, `--network`, `--saved-at`): see `references/network-and-limits.md`.
2. **Judge (judgement).** Read `reading.passages.md` in full. Fill in `judgement.draft.json` and save it as `judgement.json` (see *Judgement file*). This is 1 file write.
3. **Find earlier reports (judgement)** of this skill, any page or site: `report.html`, `index.html`, `export.json`, `site.json`. Look in attached files, the user's folder (Cowork's folder, the outputs folder) and where reports were saved.
4. **Write the report (script).** `node "$SKILL/dist/audit.mjs" reading.json --judgement judgement.json --html report.html --md report.md --json export.json`
   - It checks `judgement.json` before it writes anything. On `REFUSED judgement.json › <section>: <reason>`, edit only that part (an edit, not a new file) and run it again. A `warning` is advice.
   - Add `--history-from <file or folder>` once per report from step 3.
   - Add `--history <dir>` for another history folder (default `~/.ai-search-audit/history`), or `--no-history` to save nothing. Never both `--no-history` and `--history-from`.
   - Add `--keyword "phrase"` for the user's keyword (default: from the h1), `--compare old-export.json` for an older export.
   - Result: the 3 files, the problems numbered as on the report's map, the export saved in the history.
   - No earlier report and an empty history: tell the user once that the history starts now and the report carries it; keep it and attach it next time.
5. **Drops (optional judgement).** Only for a finding whose code has a verifier rubric (`node "$SKILL/dist/audit.mjs" --explain <code>` prints it). Read the page where the finding points. If exactly 1 dropWhen clause clearly holds, write `drops.json` (`references/judgement-files.md`, *drops.json*) and run step 4 again with `--drops drops.json` added.
   - Cite 1 clause id per drop, word for word. If no clause holds, or you are not sure, do not drop. Nothing else may be removed, hidden or softened.
6. **Show the report** (required). The chat summary goes with it, never instead.

Older runs with 4 files (`--questions`, `--style`, `--brand`, `--reviews`) still work; never give them with `--judgement`.

## When the read is refused

1. Run step 4 with no `--judgement`, show the report, and tell the user the `reason` line that `read.mjs` printed, in their language (all codes: `references/refusals-and-updates.md`).
2. `unreachable`: also follow *If the page cannot be fetched* in `references/network-and-limits.md`.
3. `refused_ru_*` and `refused_language_ru`: 1 line in the chat, the report, and stop. Do not analyse the page another way.

## Judgement file

Read `references/judgement-files.md` before your first `judgement.json`: schemas, examples, the 5 brand questions.

- **Top level:** `agent` (your product) and `model` (your model's name), at most 60 characters each, once for all 4 sections. Questions in the page's language; brand and review answers in English. The script refuses a letter Russian uses and the page's language does not (on a Ukrainian page, the 4 letters only Russian writes); quotes are checked against the page.
- **questions:** `topic`; 8 to 12 questions with `id`, `question`, `axes`, `passage` (the `[index]` in `reading.passages.md`, or `null`), `verdict`, `citable`, `quote`, `miss`.
  - `axes`: 1 to 3 of `urgency`, `device`, `object`, `obstacle`; each used somewhere. `verdict`: `complete`, `partial`, `missing`.
  - `quote`: verbatim from that passage, at most 400 characters, none when `missing`.
  - `miss`: every `partial` and `missing` answer, 1 line, at most 200 characters, what the page lacks (the report's answer map).
  - First-person speech, mostly without the keyword, no wake words, no padded duplicates, at least 1 the page probably does not answer. Judge from the passages only.
- **style:** the draft has 1 row per passage; fill in each: `specific` or `generic` by the swap test (would it fit a competitor's page with only the brand changed?). `evidence` verbatim, at most 200 characters. `why` optional: for `generic`, what is missing (no number, no limit, no name); for `specific`, the fact only this page has. Not an AI detector.
- **brand:** `brand` (the site's own name), `basis: "own_knowledge"`, the 5 questions of the draft, each with `knows` and `answer` (at most 1,500 characters).
  - Known: `"knows": true`. Half-known: `"knows": true`, and say in the answer that you are not sure ("Not sure: …", "…, but I am not certain"). Unknown: `"knows": false`, `"answer": ""`.
  - The script counts an answer as `"knows": false`, without a refusal, when its first 400 characters disclaim knowledge ("I don't have information", "not familiar with", "unable to find"; more in the reference). "Not sure" and "not certain" do not count.
  - Do not soften a guess into a fact or copy the page.
- **reviews:** the draft's platforms, each once, none added or removed; fill in `brand`. Each: `"knows": true` with `rating` on its scale (5; TrustRadius 10; Product Hunt whole upvotes), or `"knows": false`. `reviews` (whole count) optional. Judge each platform separately, from your own knowledge of the brand on that platform.

## Verification

- [ ] `judgement.json` was written with the file-writing tool.
- [ ] The final run printed no `REFUSED` (a refused read excepted).
- [ ] The HTML report exists where the user keeps files.
- [ ] No file holds Russian or a guessed `agent` or `model`.

## Show the report

The HTML is the result; a chat message or a file name alone has not delivered it. Save it where the user keeps files, never only in a scratch folder (the next run's history needs it).

If the user or caller said not to publish or open anything, stop when the HTML file exists and give its absolute path. This overrides the bullets below.

**Present one file: `report.html`** (for a site, `report/index.html`). Keep `report.md` and `export.json` beside it; do not present, attach, open or preview them. Never open or preview `export.json` or `report.md` as the result, and never end the reply on either: the HTML is the report. If the environment shows the last file presented, it must be the HTML.

- **claude.ai or the Claude desktop app:** save it in the folder your environment names for user files, then present **only `report.html`**, not even the JSON after it. For a site, zip `report`, present only the zip, and say `index.html` is the start. Do not retype the report into an artifact.
- **Claude Code:** publish only `report.html` with an HTML or artifact tool, if there is one, and give the link (for a site, open `index.html` locally). Otherwise run `start "" "<absolute path>"` (Windows), `open "<absolute path>"` (macOS) or `xdg-open "<absolute path>"` (Linux), and give the path.
- **Codex, opencode, Hermes Agent or any other agent:** give the absolute path and offer to open it. Name the other files only if asked.

The report works offline. It opens in English and in the light or dark theme the system uses; add `#lang=uk`, `#lang=pl`, `#theme=light` or `#theme=dark` (`report.html#lang=pl&theme=dark`). Give a Ukrainian or Polish user that `#lang`.

## Chat summary

- First: a blocked crawler (`ai_search_blocked`, `search_engine_blocked`, `robots_unreachable`), `snippet_blocked` or `noindex`.
- The verdict line and severity counts. Site: pages evaluated of found, left out, problems on most pages.
- Problems 1 to 5, in the report's order. For each, 1 line: the fact on the page (a number, a line or a selector from the report) → what it does to search or AI answers, in plain words → "Details for specialists" in the report holds the fix direction.
- If you dropped findings (step 5), say how many, and for each the code and the clause id, in 1 line. Never leave a finding out of the summary any other way.
- Changes since the last run; `--compare` counts; the history size the run prints; if it started empty, that the report carries it (this site's runs only, never another site's).
- Every cap printed (links past 30, images past 20, alternates past 10, child sitemaps past 5, pages past 50, merged map sections, a failed render).
- Once: the checks are deterministic, each on a published rule or a named threshold; questions, brand and reviews are your judgement as 1 named model, not ChatGPT, Gemini or Perplexity (the web Brandscope and Reviewscope ask 3).
- 1 line: Pattern score and band, marker words per 1,000 words, passages you judged generic.
- A line that starts with `update`: read `references/refusals-and-updates.md`, *Updates*.

## References

| File | Read when |
|---|---|
| `references/judgement-files.md` | Before your first `judgement.json`, or to write `drops.json`. |
| `references/site-mode.md` | The user asks for 2 to 50 pages, a URL list or a sitemap. |
| `references/refusals-and-updates.md` | A script prints `REFUSED <code>`, or a line that starts with `update`. |
| `references/network-and-limits.md` | A fetch fails, no network, a read-only skill folder, a saved copy, or questions on requests and limits. |
| `references/checks.md` | Questions on a code, a check, a threshold, or why something was flagged. For one code, run `node "$SKILL/dist/audit.mjs" --explain <code>` instead (`--codes` lists them; `--lang uk` or `pl`). |
| `references/outputs-and-history.md` | Questions on a file, the export format, history, drift or `--compare`. |
