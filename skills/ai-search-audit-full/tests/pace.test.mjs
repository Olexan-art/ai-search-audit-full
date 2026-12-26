// 2.116: the audit slows down when a host asks: Retry-After is waited for, a 429 turns the host to one
// request at a time, a long break ends the requests to it, and what was left is never called broken.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { guardedFetch, HOST_CONCURRENCY, hostState, LIMIT_STRIKES, pool, resetHosts, retryAfterMs } from "../scripts/lib/net.mjs";
import { checkLinks } from "../scripts/lib/collect.mjs";
import { readSite } from "../scripts/lib/site.mjs";
import { hostingDeps, page, section } from "./helpers.mjs";

beforeEach(resetHosts);
async function served(answer, fn) {
  const original = globalThis.fetch;
  const log = [];
  let busy = 0;
  globalThis.fetch = async (url, init = {}) => {
    const e = { url: String(url), method: init.method || "GET", at: Date.now(), busy: ++busy };
    log.push(e);
    await new Promise((r) => setTimeout(r, 5));
    busy--;
    const { status = 200, headers = {}, body = "" } = answer(e, log);
    return new Response(init.method === "HEAD" ? null : body, { status, headers: { "content-type": "text/html", ...headers } });
  };
  try {
    return await fn(log);
  } finally {
    globalThis.fetch = original;
  }
}

test("Retry-After: seconds, an HTTP date, or nothing", () => {
  assert.equal(retryAfterMs("2"), 2000);
  assert.equal(retryAfterMs("Sat, 17 Oct 2026 09:00:05 GMT", Date.parse("2026-10-17T09:00:00Z")), 5000);
  assert.equal(retryAfterMs("Sat, 17 Oct 2026 08:00:00 GMT", Date.parse("2026-10-17T09:00:00Z")), 0);
  assert.equal(retryAfterMs(null), null);
  assert.equal(retryAfterMs("soon"), null);
});

test("a 429 with Retry-After is waited for and asked again, one request at a time from then on", async () => {
  let first = true;
  await served(() => (first ? ((first = false), { status: 429, headers: { "retry-after": "1" } }) : {}), async (log) => {
    const r = await guardedFetch("https://slow.example/a");
    assert.equal(r.status, 200);
    assert.ok(log[1].at - log[0].at >= 990, `${log[1].at - log[0].at} ms`);
    await pool(Array.from({ length: 12 }, (_, i) => `https://slow.example/p${i}`), 12, (u) => guardedFetch(u));
    assert.equal(Math.max(...log.map((e) => e.busy)), 1);
    assert.deepEqual(hostState("https://slow.example/"), { limited: true, closed: false, refusals: 1 });
  });
});

test("another host keeps its own pace", async () => {
  await served((e) => (e.url.includes("slow.") ? { status: 429 } : {}), async (log) => {
    await guardedFetch("https://slow.example/a");
    await pool(Array.from({ length: 12 }, (_, i) => `https://fast.example/p${i}`), 12, (u) => guardedFetch(u));
    assert.equal(Math.max(...log.map((e) => e.busy)), HOST_CONCURRENCY);
  });
});

test("a long Retry-After ends the requests to that host; its links are not verified, never broken", async () => {
  await served(() => ({ status: 503, headers: { "retry-after": "600" } }), async (log) => {
    const links = Array.from({ length: 10 }, (_, i) => ({ url: `https://busy.example/p${i}`, internal: false, zone: null, path: "", text: "" }));
    const r = await checkLinks([{ ...links[0] }]);
    const n = log.length;
    const all = await checkLinks(links.slice(1));
    assert.equal(log.length, n, "nothing more was sent");
    assert.equal(r.checked, 1);
    assert.ok(all.results.every((x) => x.verdict === "unverified"));
  });
});

test("a host that keeps refusing is left alone after a few answers", async () => {
  await served(() => ({ status: 429, headers: { "retry-after": "0" } }), async (log) => {
    for (let i = 0; i < 10; i++) await guardedFetch(`https://no.example/p${i}`);
    assert.equal(log.length, LIMIT_STRIKES);
    assert.equal(hostState("https://no.example/").closed, true);
  });
});

test("a site audit: a refused page is read again after the wait; a site that asks for ten minutes gets no more pages", async () => {
  const urls = Array.from({ length: 5 }, (_, i) => `https://example.org/p${i}`);
  const opts = { list: urls, source: { kind: "urls", input: null }, delayMs: 0, fetchRobotsFor: async () => ({ status: "none" }), deps: hostingDeps() };
  const ok = { body: page({ body: section("One") }) };
  const isPage = (e) => urls.includes(e.url) && e.method === "GET";
  let refusedOnce = false;
  const m = await served((e) => (e.url === urls[2] && isPage(e) && !refusedOnce ? ((refusedOnce = true), { status: 429, headers: { "retry-after": "1" } }) : isPage(e) ? ok : { status: 404 }), () => readSite(opts));
  assert.equal(m.pages.filter((p) => p.ok).length, 5);
  assert.deepEqual(m.politeness.rateLimited, [{ origin: "https://example.org", refusals: 1, closed: false }]);
  const n = await served((e) => (e.url === urls[0] && isPage(e) ? ok : urls.includes(e.url) ? { status: 429, headers: { "retry-after": "600" } } : { status: 404 }), () => readSite({ ...opts, parallel: 1 }));
  assert.equal(n.evaluated, 2, "the first page, and the one that was told to come back later");
  assert.equal(n.pages[1].reasonCode, "blocked");
  assert.deepEqual(n.leftOut.byReason, { rate_limited: 3 });
  assert.equal(n.evaluated + n.leftOut.count, n.total);
});
