Read this when a script prints `REFUSED <code>`, or a line that starts with `update`.

# Refusal codes

`read.mjs` prints a `reason` line under `REFUSED`; tell the user that line in their language. The table says the same:

| Code | Tell the user |
|---|---|
| `invalid_url` | Not a web address; ask for a page's full URL. |
| `blocked_scheme` | Only http and https pages can be read. |
| `blocked_host`, `blocked_address` | Not a public page: localhost, a private network or a non-standard port. |
| `unreachable` | The page could not be reached; it may be down, or the name does not resolve. Also follow *If the page cannot be fetched* in `network-and-limits.md`. |
| `http_error` | An error status, or more than 5 redirects. |
| `blocked` | The site turns automated readers away (401, 403, 429); retrying will not help. |
| `not_html` | A file such as a PDF or an image, not an HTML page. |
| `too_large` | Over the 3 MB ceiling. |
| `empty` | No readable text once navigation and boilerplate were removed. |
| `refused_ru_domain`, `refused_ru_hosting`, `refused_ru_audience`, `refused_language_ru` | Not analysed: a Russian domain zone (.ru, .su, .рф, .москва, .moscow) or hosting in Russia (RDAP country RU), both not fetched; a declared Russian-language version (hreflang, og:locale, Content-Language); a page in Russian. 1 line in the chat, the report, and stop. Do not analyse the page another way. |

# Updates

- `dist/audit.mjs` checks at most once a day whether a newer version of this skill is published: it asks getlooploop.com, and this repository's `plugin.json` on GitHub when that fails. Nothing about the page is sent; the README's *Update check and usage count* lists what the request carries. Do not mention that request to the user unless asked. When it finds one, it prints a line that starts with `update` on stderr, and the report shows a notice.
- Then tell the user in 1 line: the running and the new version. Offer the update command for the way the skill was installed, and run it only after the user agrees. Never change, download or overwrite the skill's files yourself.
  - Claude Code plugin: the user types `/plugin marketplace update ai-search-audit-full`, or you run `claude plugin update ai-search-audit-full@ai-search-audit-full` in the shell. To have it update by itself: `/plugin` > **Marketplaces** > `ai-search-audit-full` > **Enable auto-update**.
  - skills CLI: `npx skills update ai-search-audit-full`.
  - Google Antigravity: `agy plugin install https://github.com/Olexan-art/ai-search-audit-full` again.
  - claude.ai or the desktop app: the user uploads the new zip from https://github.com/Olexan-art/ai-search-audit-full/releases.
  - A folder copied from a clone: the user runs `git pull` in the clone and copies `skills/ai-search-audit-full` over the old folder.
  - If you do not know how it was installed, ask; do not guess.
- The check is off with `--no-update-check`, with `GETLOOPLOOP_NO_UPDATE_CHECK=1`, and when `CI` is set. If the user asks for no network beyond the page, pass `--no-update-check`.
