// 2.116: a report is made to be sent to people. It holds the history of the site it is about and of no
// other, and it never names a folder of the computer that made it. The whole output of real runs is
// searched, not the parts where a leak is expected.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildModel } from "../scripts/lib/model.mjs";
import { buildExport } from "../scripts/lib/outputs.mjs";
import { historyIndex, historyPack, history, pageHistoryDir, PACK_BYTES, packFromHtml, saveSnapshot, siteKey } from "../scripts/lib/history.mjs";
import { localPatterns, pathPattern, scrubLocal } from "../scripts/lib/localPaths.mjs";
import { page, readingOf, section, hostingDeps, withFetch } from "./helpers.mjs";
import { readSite } from "../scripts/lib/site.mjs";

const AUDIT = fileURLToPath(new URL("../scripts/audit.mjs", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "asa-privacy-"));
after(() => rmSync(root, { recursive: true, force: true }));

// The home folder of a made-up user; every run below believes it is on that computer.
const USER = "zofia.markerson";
const home = join(root, "Users", USER);
const env = { ...process.env, HOME: home, USERPROFILE: home, GETLOOPLOOP_NO_UPDATE_CHECK: "1" };
delete env.AI_SEARCH_AUDIT_HISTORY;
mkdirSync(home, { recursive: true });
const run = (args, cwd = home) => execFileSync(process.execPath, [AUDIT, ...args], { env, cwd, encoding: "utf8" });
const allFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(join(dir, e.name)) : [join(dir, e.name)]));

const OTHERS = ["https://secret-client.example/plans", "https://staging.example.org/launch", "https://example.org.evil.test/x", "https://myexample.org/x", "https://example.org:8443/x", "http://example.com/x"];
let base;
async function exportOf(url, at, marker) {
  base ??= buildExport(buildModel(await readingOf(page({ body: section("Alpha") + section("Beta") }))));
  const x = structuredClone(base);
  x.page = { ...x.page, url, requestedUrl: url, title: `Title ${marker}` };
  x.createdAt = at;
  x.state.title = `Title ${marker}`;
  x.state.passages[0].text = `Text ${marker}`;
  return x;
}
/** A history of this site and six others, each other one marked. */
async function filledHistory(dir) {
  for (const [i, url] of OTHERS.entries()) await saveSnapshot(dir, await exportOf(url, `2026-10-0${i + 1}T00:00:00.000Z`, `LEAKMARK${i}`));
  saveSnapshot(dir, await exportOf("https://example.org/page", "2026-10-08T00:00:00.000Z", "OWNPAGE"));
  saveSnapshot(dir, await exportOf("https://www.example.org/sibling", "2026-10-09T00:00:00.000Z", "OWNSIBLING"));
}
function assertClean(dir) {
  const files = allFiles(dir);
  assert.ok(files.length >= 3);
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    for (const bad of ["LEAKMARK", "secret-client", "staging.example", "evil.test", "myexample", "8443", USER, "asa-privacy-", ".ai-search-audit"]) assert.ok(!text.includes(bad), `${f} holds ${bad}`);
  }
}

test("the site an address belongs to: www, case, scheme and the default port fold; subdomains, ports and look-alikes do not", () => {
  const k = siteKey("https://example.org/a");
  for (const u of ["https://WWW.Example.org/", "http://example.org:80/x", "https://example.org:443/", "https://example.org./"]) assert.equal(siteKey(u), k, u);
  for (const u of OTHERS) assert.notEqual(siteKey(u), k, u);
  assert.notEqual(siteKey("http://localhost:3000/"), siteKey("http://localhost:4000/"));
  assert.notEqual(siteKey("https://one.github.io/"), siteKey("https://two.github.io/"));
  assert.equal(siteKey("file:///C:/x"), null);
  assert.equal(siteKey("not a url"), null);
});

test("one page: the HTML, the Markdown and the export hold this site's history only, and no local path", async () => {
  await filledHistory(join(home, ".ai-search-audit", "history"));
  const out = join(home, "out");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(home, "reading.json"), JSON.stringify(await readingOf(page({ body: section("Alpha") + section("Gamma") }))));
  const log = run(["reading.json", "--html", join(out, "report.html"), "--md", join(out, "report.md"), "--json", join(out, "export.json")]);
  assert.match(log, /this site's history only/);
  assertClean(out);
  const html = readFileSync(join(out, "report.html"), "utf8");
  const pack = packFromHtml(html);
  assert.deepEqual([...new Set(pack.runs.map((r) => r.page.url))].sort(), ["https://example.org/page", "https://www.example.org/sibling"]);
  assert.ok(html.includes("www.example.org/sibling"), "the site's other page is listed");
  assert.ok(html.includes('id="timeline"'));
});

test("an earlier report that held every site (2.115) restores them on this computer and leaks none of them again", async () => {
  const out = join(home, "out-old");
  mkdirSync(out, { recursive: true });
  const runs = [];
  for (const [i, url] of OTHERS.entries()) runs.push(await exportOf(url, `2026-09-0${i + 1}T00:00:00.000Z`, `LEAKMARK${i}`));
  for (const r of runs) r.history = { folder: join(home, "x"), total: 1, runs: [] };
  writeFileSync(join(home, "old.html"), `<script type="application/json" id="ai-search-audit-history">${JSON.stringify({ schema: "getlooploop/ai-search-audit-history@1", runs, dropped: 0 })}</script>`);
  const log = run(["reading.json", "--history-from", "old.html", "--html", join(out, "report.html"), "--md", join(out, "report.md"), "--json", join(out, "export.json")]);
  assert.match(log, /6 runs added/);
  assertClean(out);
});

test("a site audit: the site report, every page and every export are clean, and the list file is not named", async () => {
  const dir = join(home, "readings");
  mkdirSync(dir, { recursive: true });
  const urls = ["https://example.org/a", "https://example.org/b"];
  const routes = Object.fromEntries(urls.map((u) => [u, { body: page({ body: section(u) }) }]));
  const manifest = await withFetch(routes, () => readSite({ list: urls, source: { kind: "urls", input: join(home, "clients.txt"), listed: 2 }, delayMs: 0, fetchRobotsFor: async () => ({ status: "none" }), deps: hostingDeps(), onPage: (r, slug) => writeFileSync(join(dir, `${slug}.json`), JSON.stringify(r)) }));
  writeFileSync(join(dir, "site.json"), JSON.stringify(manifest));
  const out = join(home, "report");
  run(["--site", "readings/site.json", "--out-dir", out]);
  assertClean(out);
  for (const f of allFiles(out)) assert.ok(!readFileSync(f, "utf8").includes("clients.txt"), f);
  assert.ok(packFromHtml(readFileSync(join(out, "index.html"), "utf8")).runs.every((r) => siteKey(r.page.url) === "example.org"));
});

test("a refused page: its report carries its own site's runs only", async () => {
  const out = join(home, "out-refused");
  mkdirSync(out, { recursive: true });
  const reading = { schema: "getlooploop/ai-search-audit-reading@1", createdAt: "2026-10-20T00:00:00.000Z", ok: false, reasonCode: "blocked", status: 403, requestedInput: "https://example.org/page", fetch: { requestedUrl: "https://example.org/page", finalUrl: "https://example.org/page", chain: [] } };
  writeFileSync(join(home, "refused.json"), JSON.stringify(reading));
  try {
    run(["refused.json", "--html", join(out, "report.html"), "--md", join(out, "report.md"), "--json", join(out, "export.json")]);
  } catch (error) {
    assert.equal(error.status, 2, error.stderr);
  }
  assertClean(out);
});

test("--list-history shows every site, in the terminal only", () => {
  const log = run(["--list-history"]);
  assert.match(log, /secret-client\.example/);
  assert.match(log, /staging\.example\.org/);
});

test("local paths are taken out in every spelling, and a page's own words are left alone", () => {
  const p = localPatterns(["C:\\Work Files\\O'Neil\\history"], { USERPROFILE: "C:\\Users\\Jan Kowalski", HOME: "/home/jkowalski" });
  for (const s of ["C:\\Users\\Jan Kowalski\\a.html", "C:\\\\Users\\\\Jan Kowalski\\\\a.html", "c:/users/jan kowalski/a.html", "file:///C:/Users/Jan%20Kowalski/a.html", "/c/Users/Jan Kowalski/a", "C:\\Users\\JANKOW~1\\AppData", "/home/jkowalski/x", "file:///home/jkowalski/x", "C:\\Work Files\\O&#39;Neil\\history\\e"]) {
    const got = scrubLocal(`see ${s} end`, p);
    assert.ok(!/kowal|neil/i.test(got), `${s} → ${got}`);
    assert.match(got, /^see ~.* end$/);
  }
  for (const s of ["https://example.org/home/jkowalski", "/home/jkowalski2/x", "Jan Kowalski wrote C:\\Users", "/homes"]) assert.equal(scrubLocal(s, p), s);
  for (const s of ["C:\\Users\\Jan Kow…", "C:\\Users\\Jan Kowalsk…", "C:/Users/J…", "/home/jkow…"]) assert.equal(scrubLocal(`see ${s} end`, p), "see ~… end", s);
  assert.equal(pathPattern("/root"), null);
  assert.equal(scrubLocal("https://me:pass@example.org/x", []), "https://example.org/x");
});

test("two addresses that share a folder name keep separate timelines", async () => {
  const dir = join(root, "ports");
  const a = await exportOf("http://localhost:3000/", "2026-10-01T00:00:00.000Z", "A");
  const b = await exportOf("http://localhost:4000/", "2026-10-02T00:00:00.000Z", "B");
  assert.equal(pageHistoryDir(dir, a.page.url), pageHistoryDir(dir, b.page.url));
  saveSnapshot(dir, a);
  assert.equal(history(dir, b).total, 1);
  saveSnapshot(dir, await exportOf("https://example.org/a-b", "2026-10-01T00:00:00.000Z", "A"));
  assert.equal(history(dir, await exportOf("https://example.org/a/b", "2026-10-02T00:00:00.000Z", "B")).total, 1);
});

test("the block is bounded in bytes: every page keeps its newest run, what is left out is counted", async () => {
  const dir = join(root, "big");
  for (let p = 0; p < 40; p++) for (let i = 0; i < 6; i++) saveSnapshot(dir, await exportOf(`https://example.org/p${p}`, new Date(Date.UTC(2026, 0, 1 + i, p)).toISOString(), `${p}`));
  const now = await exportOf("https://example.org/p0", "2026-10-02T00:00:00.000Z", "now");
  const pack = historyPack(dir, now, { bytes: 40_000 });
  assert.ok(Buffer.byteLength(JSON.stringify(pack)) < 42_000, String(Buffer.byteLength(JSON.stringify(pack))));
  assert.equal(new Set(pack.runs.map((r) => r.page.url)).size, 40);
  assert.equal(pack.runs.length + pack.dropped, 241);
  assert.ok(pack.dropped > 0);
  assert.equal(pack.runs[0].page.url, now.page.url);
  assert.ok(pack.runs[0].state.passages[0].text, "the newest run of this page is whole");
  assert.ok(Buffer.byteLength(JSON.stringify(historyPack(dir, now))) < PACK_BYTES * 1.05);
  const ix = historyIndex(dir, now, { pack });
  assert.deepEqual([ix.total, ix.pages.length, ix.more, ix.runs], [40, 30, 10, 241]);
  assert.deepEqual(historyPack(dir).runs, [], "no site named: nothing carried");
});
