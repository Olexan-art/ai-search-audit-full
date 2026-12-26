// History: every audit writes its export as a snapshot, and the report reads the snapshots of the
// same page back to draw a timeline (finding counts per run) and to say what changed since the run
// before (drift). Nothing is uploaded: no server.
//
//   <dir>/<host>/<path-slug>/<ISO>.json
//
// The file is named by the reading's date (colons as hyphens, so Windows can store it). Auditing
// the same reading again rewrites the same file, so a rerun never passes for a new run.
//
// 2.110: the history outlives the session it was made in, and the version that made it.
//   - The folder is the user's own (~/.ai-search-audit/history, or $AI_SEARCH_AUDIT_HISTORY), never
//     the working directory and never inside the skill's folder, which an update replaces.
//   - The old default, ./.ai-search-audit/history in the working directory, is read and copied in,
//     so updating does not lose it.
//   - Every report carries the runs of its own site, compactly, in a JSON block of its own. A sandbox
//     that forgets its disk between chats (claude.ai, Cowork) gets that site's history back from an
//     earlier report passed with --history-from.
//
// 2.116: a report is made to be sent to people, so it holds the history of the site it is about and of
// no other (siteKey below), and it never names the history folder. The runs of every site are only
// listed in the terminal (audit.mjs --list-history). The block is bounded in runs and in bytes.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { EXPORT_SCHEMA } from "./version.mjs";

/** The pre-2.110 default, relative to the working directory: read and copied in, never written. */
export const DEFAULT_HISTORY_DIR = join(".ai-search-audit", "history");
/** Set it to put the history somewhere else, for every run, without passing --history. */
export const HISTORY_ENV = "AI_SEARCH_AUDIT_HISTORY";
/** The JSON block a report carries its history in, and the shape of it. */
export const PACK_ID = "ai-search-audit-history";
export const PACK_SCHEMA = "getlooploop/ai-search-audit-history@1";
/** A report carries at most this many runs of its site; the rest are counted, and the report says so. */
export const PACK_CAP = 300;
/** Runs carried per page: the page the report is about, and every other page of the site. */
export const PACK_RUNS_THIS_PAGE = 60;
export const PACK_RUNS_OTHER_PAGE = 12;
/** The block's size: past it, other pages keep their counts and findings only, then their older runs are left out. */
export const PACK_BYTES = 120_000;
/** The report's list of the site's pages shows this many; the rest are counted. */
export const INDEX_CAP = 30;
/** The timeline shows at most this many runs, newest last; older ones are counted, not drawn. */
export const TIMELINE_CAP = 20;
/** Passages added or lost are listed up to this many each; the counts are complete. */
export const DRIFT_PASSAGE_CAP = 8;
/** Each snapshot keeps this much of every passage, so a changed passage can show where it changed. */
export const PASSAGE_TEXT_KEPT = 2000;

/** Where two passage texts first differ, as a short excerpt of each (or null when one is missing). */
export function changedAt(before, after) {
  if (typeof before !== "string" || typeof after !== "string") return null;
  let i = 0;
  while (i < before.length && i < after.length && before[i] === after[i]) i++;
  const from = Math.max(0, before.lastIndexOf(" ", Math.max(0, i - 40)));
  const cut = (s) => `${from ? "…" : ""}${s.slice(from, from + 110).trim()}${s.length > from + 110 ? "…" : ""}`;
  return { at: i, before: cut(before), after: cut(after) };
}

const fold = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const hash = (s) => createHash("sha256").update(fold(s).toLowerCase()).digest("hex").slice(0, 16);

/**
 * Which site an address belongs to: the host in lower case without a leading "www." or a trailing
 * dot, and the port when it is not the scheme's own. Compared whole, never by its end or its
 * beginning: a subdomain (staging.example.org), another port on the same machine and a look-alike
 * (example.org.evil.test, myexample.org) are other sites. null for anything that is not a web address.
 */
export function siteKey(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || !u.hostname) return null;
    const host = u.hostname.toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");
    return `${host}${u.port ? `:${u.port}` : ""}`;
  } catch {
    return null;
  }
}

/** One page of a site, whatever the scheme, "www." or a trailing slash. */
export function pageKey(url) {
  const site = siteKey(url);
  if (!site) return null;
  const u = new URL(url);
  return `${site}${u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : ""}${u.search}`;
}

/** The folder of one page's snapshots: host, then the path (and query) as a slug. */
export function pageHistoryDir(dir, url) {
  const u = new URL(url);
  const host = pageHistoryHost(url);
  const path = `${u.pathname}${u.search}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return join(dir, host, path || "root");
}

const pageHistoryHost = (url) => new URL(url).hostname.toLowerCase().replace(/[^a-z0-9.-]/g, "-");

/** A snapshot's file name from an ISO date. */
export const snapshotName = (iso) => `${new Date(iso).toISOString().replace(/:/g, "-")}.json`;
const isoOfName = (name) => name.replace(/\.json$/, "").replace(/T(\d{2})-(\d{2})-(\d{2})/, "T$1:$2:$3");

/**
 * What the drift compares, taken from the reading: the head, the h1, the word count, the
 * structured data types, robots.txt for each bot, the hreflang set, and every passage as a hash
 * with its heading and first words.
 */
export function pageState(reading) {
  const h = reading.facts.head;
  const types = [...new Set([...reading.facts.structured.jsonLd.flatMap((b) => b.types), ...reading.facts.structured.microdata, ...reading.facts.structured.rdfa])].sort();
  return {
    title: h.title || null,
    description: h.metaDescriptions[0] || null,
    canonical: reading.vs.technical?.canonical?.present ? reading.vs.technical.canonical.resolved || reading.vs.technical.canonical.href : null,
    h1: (reading.vs.page.h1 || []).map(fold).filter(Boolean),
    wordCount: reading.vs.page.wordCount ?? null,
    schemaTypes: types,
    robots: { status: reading.robots.status, bots: Object.fromEntries((reading.robots.bots || []).map((b) => [b.token, b.allowed])) },
    hreflang: h.hreflang.map((x) => `${x.hreflang} ${x.href}`).sort(),
    passages: reading.vs.passages.map((p) => ({ index: p.index, heading: p.heading || null, hash: hash(p.text), head: fold(p.text).slice(0, 90), text: fold(p.text).slice(0, PASSAGE_TEXT_KEPT) })),
    saved: Boolean(reading.fetch.saved),
  };
}

/** Write one export as this page's snapshot; returns the file path. */
export function saveSnapshot(dir, exp) {
  const folder = pageHistoryDir(dir, exp.page.url);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, snapshotName(exp.createdAt));
  // Compact JSON: a snapshot is read by the script, and the indentation was a third of its size.
  writeFileSync(file, JSON.stringify(exp));
  // What this run already read of the site stays read: a 50-page audit would otherwise open it 50 times.
  const site = siteKey(exp.page.url);
  const key = siteCacheKey(dir, site);
  if (siteCache.has(key)) siteCache.set(key, withRun(siteCache.get(key), exp));
  return file;
}

/** Every snapshot of a page, oldest first: [{ file, createdAt, export }]. Unreadable files are listed as such. */
export function loadSnapshots(dir, url) {
  const folder = pageHistoryDir(dir, url);
  if (!existsSync(folder)) return { folder, runs: [], unreadable: [] };
  // A folder name drops the port and the punctuation, so two addresses can share one: only this page's runs count.
  const page = pageKey(url);
  const runs = [];
  const unreadable = [];
  for (const name of readdirSync(folder).filter((n) => n.endsWith(".json")).sort()) {
    try {
      const x = JSON.parse(readFileSync(join(folder, name), "utf8"));
      if (x.page?.url && pageKey(x.page.url) !== page) continue;
      if (x.schema !== EXPORT_SCHEMA || x.refused) {
        if (x.refused) runs.push({ file: name, createdAt: x.createdAt || isoOfName(name), export: x });
        else unreadable.push(name);
        continue;
      }
      runs.push({ file: name, createdAt: x.createdAt || isoOfName(name), export: x });
    } catch {
      unreadable.push(name);
    }
  }
  runs.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  return { folder, runs, unreadable };
}

/** The timeline row of one run. */
function row(run, current) {
  const x = run.export;
  if (x.refused) return { createdAt: run.createdAt, refused: x.reasonCode, current };
  return { createdAt: run.createdAt, total: x.counts?.total ?? 0, blocking: x.counts?.blocking ?? 0, high: x.counts?.high ?? 0, medium: x.counts?.medium ?? 0, low: x.counts?.low ?? 0, saved: Boolean(x.page?.saved), edition: x.edition || null, current };
}

/**
 * The page's history as of the current export: the runs (capped, oldest dropped first), the
 * previous run, and the drift since it. The current run is always in the timeline, whether or not
 * it was saved.
 */
export function history(dir, current) {
  const page = pageKey(current.page.url);
  const runs = loadSiteSnapshots(dir, siteKey(current.page.url)).filter((r) => pageKey(r.url) === page);
  const others = runs.filter((r) => r.createdAt !== current.createdAt);
  const all = [...others, { createdAt: current.createdAt, export: current }].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const shown = all.slice(-TIMELINE_CAP);
  // The newest run that still has its findings; runs an earlier report carried as counts only come after.
  const before = [...others].reverse().filter((r) => r.createdAt < current.createdAt && !r.export.refused);
  const prev = before.find((r) => Array.isArray(r.export.findings)) || before[0] || null;
  // The folder stays out: this object goes into the report and the export.
  return {
    runs: shown.map((r) => row(r, r.export === current)),
    older: all.length - shown.length,
    total: all.length,
    previous: prev ? { createdAt: prev.createdAt } : null,
    drift: prev ? drift(prev.export, current) : null,
    later: all.some((r) => r.createdAt > current.createdAt),
  };
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * What changed between two exports of the same page: each field as before / after, the bots whose
 * verdict changed, the hreflang lines added and removed, the passages new and lost (by the hash of
 * their text), and the findings fixed, new and unchanged. An export without a state (an older
 * edition) says which fields could not be compared.
 */
export function drift(before, after) {
  const a = before.state;
  const b = after.state;
  const out = { since: before.createdAt, comparable: Boolean(a && b), fields: [], bots: [], hreflang: { added: [], removed: [] }, passages: null, findings: Array.isArray(before.findings) ? compareFindings(before, after) : { fixed: [], new: [], unchanged: [], counts: null }, notCompared: [] };
  if (!a || !b) {
    out.notCompared = ["title", "description", "canonical", "h1", "wordCount", "schemaTypes", "robots", "hreflang", "passages"];
    if (!out.findings.counts) out.notCompared.push("findings");
    return out;
  }
  for (const k of ["title", "description", "canonical", "h1", "wordCount", "schemaTypes"]) if (!same(a[k], b[k])) out.fields.push({ field: k, before: a[k], after: b[k] });
  if (a.robots.status !== b.robots.status) out.fields.push({ field: "robotsStatus", before: a.robots.status, after: b.robots.status });
  for (const token of new Set([...Object.keys(a.robots.bots || {}), ...Object.keys(b.robots.bots || {})])) {
    const x = a.robots.bots?.[token];
    const y = b.robots.bots?.[token];
    if (x !== y) out.bots.push({ token, before: x ?? null, after: y ?? null });
  }
  out.hreflang.added = b.hreflang.filter((l) => !a.hreflang.includes(l));
  out.hreflang.removed = a.hreflang.filter((l) => !b.hreflang.includes(l));
  const had = new Set(a.passages.map((p) => p.hash));
  const has = new Set(b.passages.map((p) => p.hash));
  const added = b.passages.filter((p) => !had.has(p.hash));
  const lost = a.passages.filter((p) => !has.has(p.hash));
  // A passage new at an index where one was lost is a changed passage: show where its text changed.
  const slim = ({ text, ...p }) => p;
  const changed = added.map((p) => ({ p, q: lost.find((x) => x.index === p.index) })).filter((x) => x.q).map(({ p, q }) => ({ index: p.index, heading: p.heading, ...changedAt(q.text, p.text) })).filter((x) => x.before !== undefined);
  out.passages = { before: a.passages.length, after: b.passages.length, added: added.length, lost: lost.length, unchanged: b.passages.length - added.length, addedItems: added.slice(0, DRIFT_PASSAGE_CAP).map(slim), lostItems: lost.slice(0, DRIFT_PASSAGE_CAP).map(slim), changedItems: changed.slice(0, DRIFT_PASSAGE_CAP), listCap: DRIFT_PASSAGE_CAP };
  if (a.saved !== b.saved) out.fields.push({ field: "source", before: a.saved ? "saved copy" : "live", after: b.saved ? "saved copy" : "live" });
  out.changed = out.fields.length + out.bots.length + out.hreflang.added.length + out.hreflang.removed.length + out.passages.added + out.passages.lost;
  return out;
}

/** Findings of two exports of one page matched by id: fixed (only before), new (only now), unchanged (both). */
export function compareFindings(before, after) {
  const key = (f) => f.id || f.code;
  const old = new Map((before.findings || []).map((f) => [key(f), f]));
  const now = new Map((after.findings || []).map((f) => [key(f), f]));
  const brief = (f) => ({ id: key(f), code: f.code, severity: f.severity, label: f.label || null, where: f.where ?? null });
  const fixed = [...old.values()].filter((f) => !now.has(key(f))).map(brief);
  const added = [...now.values()].filter((f) => !old.has(key(f))).map(brief);
  const unchanged = [...now.values()].filter((f) => old.has(key(f))).map((f) => ({ ...brief(f), severityBefore: old.get(key(f)).severity }));
  return { fixed, new: added, unchanged, counts: { fixed: fixed.length, new: added.length, unchanged: unchanged.length } };
}

// ── 2.110: where the history lives, and how it travels ───────────────────────

/** The user's history folder: $AI_SEARCH_AUDIT_HISTORY, else ~/.ai-search-audit/history. */
export function historyHome(env = process.env) {
  return env[HISTORY_ENV] ? resolve(env[HISTORY_ENV]) : join(homedir(), ".ai-search-audit", "history");
}

const inside = (parent, child) => {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/**
 * The folder this run keeps its history in. --history wins, unless it points inside the skill's
 * own folder: an update replaces that folder, and the history with it, so it goes to the user's
 * folder instead and the run says why (`moved`).
 */
export function resolveHistoryDir(arg, { skillDir = null, cwd = process.cwd(), env = process.env } = {}) {
  const home = historyHome(env);
  if (!arg) return { dir: home, moved: null };
  const dir = resolve(cwd, arg);
  if (skillDir && inside(skillDir, dir)) return { dir: home, moved: "inside_skill" };
  return { dir, moved: null };
}

/** Grouping key for a page: scheme and host in lower case, no fragment, no trailing slash past the root. */
export function urlKey(url) {
  try {
    const u = new URL(url);
    u.hash = "";
    const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : u.pathname;
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return String(url ?? "");
  }
}

/** Every snapshot in one host's folder that `keep` accepts by its address. */
function snapshotsIn(dir, hostName, keep) {
  const runs = [];
  let unreadable = 0;
  for (const page of readdirSync(join(dir, hostName), { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const folder = join(dir, hostName, page.name);
    for (const name of readdirSync(folder).filter((n) => n.endsWith(".json"))) {
      try {
        const x = JSON.parse(readFileSync(join(folder, name), "utf8"));
        if (x.schema !== EXPORT_SCHEMA || !x.page?.url) {
          unreadable += 1;
          continue;
        }
        if (keep(x.page.url)) runs.push({ url: x.page.url, createdAt: x.createdAt || isoOfName(name), export: compactRun(x, { full: true }) });
      } catch {
        unreadable += 1;
      }
    }
  }
  return { runs, unreadable };
}
const byDate = (a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);

/** Every snapshot under a history folder, any page and any site: for this machine's terminal only, never for a report. */
export function loadAllSnapshots(dir) {
  const out = { runs: [], unreadable: 0 };
  if (!dir || !existsSync(dir)) return out;
  for (const host of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const got = snapshotsIn(dir, host.name, () => true);
    out.runs.push(...got.runs);
    out.unreadable += got.unreadable;
  }
  out.runs.sort(byDate);
  return out;
}

const siteCache = new Map();
const siteCacheKey = (dir, site) => JSON.stringify([resolve(dir), site]);
/** A list of runs with one export put in its place, instead of an earlier copy of the same run. */
function withRun(runs, exp) {
  const k = pageKey(exp.page.url);
  return [...runs.filter((r) => !(r.createdAt === exp.createdAt && pageKey(r.url) === k)), { url: exp.page.url, createdAt: exp.createdAt, export: compactRun(exp, { full: true }) }].sort(byDate);
}
/** The snapshots of one site, oldest first. Only that host's folders are opened, once until a run is saved. */
export function loadSiteSnapshots(dir, site) {
  if (!dir || !site || !existsSync(dir)) return [];
  const key = siteCacheKey(dir, site);
  if (siteCache.has(key)) return siteCache.get(key);
  // Folder names carry no port; the address inside each snapshot decides.
  const host = pageHistoryHost(`http://${site}/`);
  const runs = [];
  for (const name of [host, `www.${host}`, `${host}.`, `www.${host}.`]) {
    if (existsSync(join(dir, name))) runs.push(...snapshotsIn(dir, name, (url) => siteKey(url) === site).runs);
  }
  // Windows drops a trailing dot from a folder name, so the same folder can be opened twice.
  const seen = new Set();
  const unique = runs.filter((r) => {
    const k = `${r.createdAt} ${r.url}`;
    return seen.has(k) ? false : seen.add(k);
  }).sort(byDate);
  siteCache.set(key, unique);
  return unique;
}

/**
 * One run as a report carries it: enough for the timeline, the list of every page, and (for the
 * newest run of each page, `full`) the drift the next run computes against it. Not the whole export.
 */
export function compactRun(x, { full = false } = {}) {
  const base = {
    schema: EXPORT_SCHEMA,
    compact: true,
    edition: x.edition || null,
    skillVersion: x.skillVersion || null,
    createdAt: x.createdAt,
    page: { url: x.page?.url, title: x.page?.title ?? null, saved: Boolean(x.page?.saved) },
  };
  if (x.refused) return { ...base, refused: true, reasonCode: x.reasonCode || null };
  const counts = x.counts ? { total: x.counts.total ?? 0, blocking: x.counts.blocking ?? 0, high: x.counts.high ?? 0, medium: x.counts.medium ?? 0, low: x.counts.low ?? 0 } : null;
  // A run an earlier report carried as counts only has no findings, which is not the same as none found.
  const findings = !x.findings ? null : x.findings.map((f) => (full ? { id: f.id || f.code, code: f.code, severity: f.severity, label: f.label ?? null, where: f.where ?? null } : { id: f.id || f.code, code: f.code, severity: f.severity }));
  let state = null;
  if (x.state) {
    const { passages, ...rest } = x.state;
    state = full ? x.state : { ...rest, passages: (passages || []).map(({ text, ...p }) => p) };
  }
  return { ...base, counts, ...(findings ? { findings } : {}), state };
}

/** A run whose counts are all the timeline needs. */
const countsOnly = ({ findings, state, ...x }) => x;

/** The runs of a page's site, the current one included. */
function siteRuns(dir, current, site) {
  const runs = loadSiteSnapshots(dir, site);
  return current && siteKey(current.page?.url) === site ? withRun(runs, current) : runs;
}
const newestFirst = (a, b) => -byDate(a, b);

/**
 * The history a report carries: the runs of the site it is about, and of no other. `current` is the
 * page's export; a site report gives `sites` instead (the siteKey of each page it holds). Neither:
 * an empty pack. The page itself comes first: its newest run in full (the next run's drift needs
 * it), older ones as counts. Then the other pages: the newest run of each with its findings and,
 * while the block stays under PACK_BYTES, what the drift compares; older ones as counts. When even
 * the findings do not fit, a page keeps its counts.
 * `dropped` counts the runs that did not fit.
 */
export function historyPack(dir, current = null, { sites = null, bytes = PACK_BYTES } = {}) {
  const wanted = [...new Set(sites || [siteKey(current?.page?.url)])].filter(Boolean);
  const all = wanted.flatMap((site) => siteRuns(dir, current, site));
  const currentKey = current ? pageKey(current.page?.url) : null;
  const pages = new Map();
  for (const r of [...all].sort(newestFirst)) {
    const k = pageKey(r.url);
    if (!pages.has(k)) pages.set(k, []);
    pages.get(k).push(r);
  }
  const runs = [];
  let size = 0;
  const add = (x, always = false) => {
    const n = Buffer.byteLength(JSON.stringify(x));
    if (runs.length >= PACK_CAP || (!always && size + n > bytes)) return false;
    runs.push(x);
    size += n;
    return true;
  };
  const own = pages.get(currentKey) || [];
  const others = [...pages].filter(([k]) => k !== currentKey).map(([, list]) => list);
  // Every other page gets its counts for certain, so the room for them is kept from the start.
  const sizeOf = (x) => Buffer.byteLength(JSON.stringify(x));
  let reserve = others.reduce((n, list) => n + sizeOf(countsOnly(list[0].export)), 0);
  if (own.length) add(own[0].export, true);
  for (const r of own.slice(1, PACK_RUNS_THIS_PAGE)) if (size + reserve < bytes) add(countsOnly(r.export));
  for (const list of others) {
    const { state, ...rest } = list[0].export;
    const least = countsOnly(list[0].export);
    reserve -= sizeOf(least);
    const best = [compactRun(list[0].export), { ...rest, state: null }].find((x) => size + sizeOf(x) + reserve <= bytes);
    add(best || least, true);
  }
  for (const list of others) for (const r of list.slice(1, PACK_RUNS_OTHER_PAGE)) add(countsOnly(r.export));
  return { schema: PACK_SCHEMA, runs, dropped: all.length - runs.length };
}

/** The JSON block for a report; `<` is escaped so no page text can close the script element. */
export function packScript(pack) {
  return `<script type="application/json" id="${PACK_ID}">${JSON.stringify(pack).replace(/</g, "\\u003c")}</script>`;
}

/** The pack inside a report's HTML, or null. */
export function packFromHtml(html) {
  const m = new RegExp(`<script type="application/json" id="${PACK_ID}">([\\s\\S]*?)</script>`).exec(html);
  if (!m) return null;
  try {
    const pack = JSON.parse(m[1]);
    return pack?.schema === PACK_SCHEMA && Array.isArray(pack.runs) ? pack : null;
  } catch {
    return null;
  }
}

/** Runs found in one file: a report (.html), an export, a site export or a pack (.json). */
function runsInFile(path) {
  const text = readFileSync(path, "utf8");
  if (/\.html?$/i.test(path)) {
    const pack = packFromHtml(text);
    return pack ? pack.runs : null;
  }
  const x = JSON.parse(text);
  if (x?.schema === PACK_SCHEMA) return x.runs;
  if (x?.schema === EXPORT_SCHEMA && x.page?.url) return [x];
  if (Array.isArray(x?.pages)) return x.pages.filter((p) => p?.schema === EXPORT_SCHEMA && p.page?.url);
  return null;
}

/**
 * Copies the runs in earlier reports, exports or history folders into this history folder. A run
 * the folder already has is left alone (a full snapshot is never replaced by a compact one).
 * Returns { imported, already, files, unreadable } so the run can say what it took and what not.
 */
export function importHistory(dir, paths) {
  const out = { imported: 0, already: 0, files: 0, unreadable: [] };
  const files = [];
  const walk = (p) => {
    if (!existsSync(p)) {
      out.unreadable.push(p);
      return;
    }
    if (statSync(p).isDirectory()) {
      for (const e of readdirSync(p, { withFileTypes: true })) {
        if (e.name === "node_modules" || e.name.startsWith(".git")) continue;
        const q = join(p, e.name);
        if (e.isDirectory()) walk(q);
        else if (/\.(html?|json)$/i.test(e.name)) files.push(q);
      }
    } else files.push(p);
  };
  for (const p of paths) walk(p);
  for (const f of files) {
    let runs = null;
    try {
      runs = runsInFile(f);
    } catch {
      runs = null;
    }
    if (!runs) {
      // Inside a folder, other files are expected; a file named on its own must be readable.
      if (paths.includes(f)) out.unreadable.push(f);
      continue;
    }
    out.files += 1;
    for (const x of runs) {
      if (!x?.page?.url || !x.createdAt) continue;
      const file = join(pageHistoryDir(dir, x.page.url), snapshotName(x.createdAt));
      if (existsSync(file)) {
        out.already += 1;
        continue;
      }
      saveSnapshot(dir, x);
      out.imported += 1;
    }
  }
  return out;
}

/**
 * The pages of one site in the history, grouped by URL: how many runs, the first and the last, the
 * last run's counts, and the totals in order for a small trend. The current page first, then by last
 * run; at most INDEX_CAP rows, `more` counts the rest. `runs` lists every site for the terminal only.
 */
export function historyIndex(dir, current = null, { pack = null, all = false, cap = INDEX_CAP } = {}) {
  const runs = all ? loadAllSnapshots(dir).runs : siteRuns(dir, current, siteKey(current?.page?.url));
  const groups = new Map();
  for (const r of runs) {
    const k = pageKey(r.url) || urlKey(r.url);
    const g = groups.get(k) ?? { key: k, url: r.url, runs: [] };
    g.runs.push(r);
    groups.set(k, g);
  }
  const currentKey = current ? pageKey(current.page.url) : null;
  const list = [...groups.values()].map((g) => {
    g.runs.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    const last = g.runs[g.runs.length - 1];
    return {
      url: last.url,
      host: (() => {
        try {
          return new URL(last.url).host.toLowerCase();
        } catch {
          return "";
        }
      })(),
      current: g.key === currentKey,
      runs: g.runs.length,
      first: g.runs[0].createdAt,
      last: last.createdAt,
      lastCounts: last.export.refused ? null : last.export.counts ?? null,
      refused: Boolean(last.export.refused),
      trend: g.runs.slice(-12).map((r) => (r.export.refused ? null : r.export.counts?.total ?? null)),
    };
  });
  list.sort((a, b) => (a.current !== b.current ? (a.current ? -1 : 1) : a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
  return { pages: list.slice(0, cap), total: list.length, more: Math.max(0, list.length - cap), sites: new Set(list.map((p) => siteKey(p.url) || p.host)).size, runs: runs.length, dropped: pack?.dropped ?? 0 };
}
