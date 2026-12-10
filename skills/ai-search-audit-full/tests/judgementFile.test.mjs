// 2.115: passages.md (what the agent reads instead of the 150-200 KB reading), judgement.json (the 4
// judgements in 1 file, from a draft read.mjs fills in) and the per-host limit on parallel checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { passagesBrief, briefPathFor } from "../scripts/lib/passagesBrief.mjs";
import { judgementDraft, siteJudgementDraft, splitJudgement } from "../scripts/lib/judgementFile.mjs";
import { validateQuestions } from "../scripts/lib/questions.mjs";
import { validateStyle } from "../scripts/vendor/vectorscope/generatedText.mjs";
import { validateBrand } from "../scripts/lib/brand.mjs";
import { guardedFetch, HOST_CONCURRENCY } from "../scripts/lib/net.mjs";

const EX = (p) => fileURLToPath(new URL(`../../../examples/${p}`, import.meta.url));
const AUDIT = fileURLToPath(new URL("../scripts/audit.mjs", import.meta.url));
const READING = EX("getlooploop-site/readings/getlooploop-com-vectorscope.json");
const reading = JSON.parse(readFileSync(READING, "utf8"));
const ex = (p) => JSON.parse(readFileSync(EX(`judgement/${p}`), "utf8"));

test("passages.md holds every passage in full, at a fraction of the reading's size", () => {
  const md = passagesBrief(reading);
  for (const p of reading.vs.passages) {
    assert.ok(md.includes(`[${p.index}] `), `passage ${p.index} has its header`);
    assert.ok(md.includes(p.text.trim()), `passage ${p.index} has its full text`);
  }
  assert.ok(md.startsWith(`# ${reading.vs.page.title}`));
  assert.match(md, new RegExp(`passages: ${reading.vs.passages.length}/${reading.vs.page.chunkCap}`));
  assert.ok(Buffer.byteLength(md) < JSON.stringify(reading, null, 2).length * 0.2, "under a fifth of the reading");
  assert.equal(passagesBrief({ ok: false }), null, "a refused reading has no brief");
  assert.equal(briefPathFor("out/reading.json"), "out/reading.passages.md");
});

test("the draft has every slot the scripts know, and is refused until the agent fills it in", () => {
  const d = judgementDraft(reading);
  assert.deepEqual(d.style.passages.map((x) => x.passage), reading.vs.passages.map((p) => p.index));
  assert.deepEqual(d.brand.answers.map((a) => a.question), ["what_is", "pricing", "integrations", "weaknesses", "alternatives"]);
  assert.ok(d.reviews.platforms.length >= 12 && !("agent" in d.reviews));
  const parts = splitJudgement(d);
  assert.throws(() => validateQuestions(parts.questions, reading.vs.passages, {}));
  assert.throws(() => validateStyle(parts.style, reading.vs.passages));
  assert.throws(() => validateBrand(parts.brand), "an empty brand is refused");
  assert.throws(() => validateBrand({ ...parts.brand, brand: "X", answers: parts.brand.answers }), "knows: null is refused");
});

test("splitJudgement gives each section the top-level agent and model; a site picks its page by slug", () => {
  const one = splitJudgement({ agent: "Claude Code", model: "M", questions: { topic: "t", questions: [] }, brand: { brand: "B" } });
  assert.deepEqual(one.questions, { topic: "t", questions: [], agent: "Claude Code", model: "M" });
  assert.equal(one.style, null, "a section left out is not judged");
  assert.equal(one.brand.agent, "Claude Code");
  const site = siteJudgementDraft("https://www.getlooploop.com/", [{ slug: "home", reading }]);
  const parts = splitJudgement(site, "home");
  assert.equal(parts.style.passages.length, reading.vs.passages.length);
  assert.ok(parts.reviews.platforms.length >= 12);
  assert.equal(splitJudgement(site, "absent").questions, null);
  assert.throws(() => splitJudgement([]), /JSON object/);
});

test("audit.mjs --judgement gives the same report as the 4 separate files, and refuses both at once", () => {
  const dir = mkdtempSync(join(tmpdir(), "asa-judgement-"));
  const strip = ({ agent, model, ...x }) => x;
  const q = ex("questions/getlooploop-com-vectorscope.json");
  const st = { ...ex("style/getlooploop-com-vectorscope.json"), model: q.model };
  const one = { agent: q.agent, model: q.model, questions: strip(q), style: strip(st), brand: strip(ex("brand.json")), reviews: strip(ex("reviews.json")) };
  writeFileSync(join(dir, "judgement.json"), JSON.stringify(one));
  writeFileSync(join(dir, "style.json"), JSON.stringify(st));
  const run = (...args) => spawnSync(process.execPath, [AUDIT, READING, "--no-history", "--no-update-check", ...args], { cwd: dir, encoding: "utf8" });
  const a = run("--questions", EX("judgement/questions/getlooploop-com-vectorscope.json"), "--style", join(dir, "style.json"), "--brand", EX("judgement/brand.json"), "--reviews", EX("judgement/reviews.json"), "--json", join(dir, "a.json"), "--html", join(dir, "a.html"));
  const b = run("--judgement", join(dir, "judgement.json"), "--json", join(dir, "b.json"), "--html", join(dir, "b.html"));
  assert.equal(a.status, 0, a.stderr);
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stdout, /questions .*judgement\.json › questions ok/);
  const load = (f) => {
    const x = JSON.parse(readFileSync(join(dir, f), "utf8"));
    delete x.createdAt;
    return x;
  };
  assert.deepEqual(load("b.json"), load("a.json"));
  const both = run("--judgement", join(dir, "judgement.json"), "--brand", EX("judgement/brand.json"));
  assert.equal(both.status, 1);
  assert.match(both.stderr, /not both/);
  writeFileSync(join(dir, "bad.json"), JSON.stringify({ ...one, style: { passages: [] } }));
  const bad = run("--judgement", join(dir, "bad.json"), "--check");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /REFUSED .*bad\.json › style:/);
});

test(`parallel checks never send more than ${HOST_CONCURRENCY} requests to one host at a time`, async () => {
  const original = globalThis.fetch;
  const live = new Map();
  const peak = new Map();
  globalThis.fetch = async (url) => {
    const host = new URL(String(url)).host;
    live.set(host, (live.get(host) || 0) + 1);
    peak.set(host, Math.max(peak.get(host) || 0, live.get(host)));
    await new Promise((r) => setTimeout(r, 15));
    live.set(host, live.get(host) - 1);
    return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
  };
  try {
    const urls = [...Array.from({ length: 12 }, (_, i) => `https://a.example/p${i}`), ...Array.from({ length: 3 }, (_, i) => `https://b.example/p${i}`)];
    const results = await Promise.all(urls.map((u) => guardedFetch(u, { noCache: true })));
    assert.ok(results.every((r) => r.ok && r.status === 200));
    assert.equal(peak.get("a.example"), HOST_CONCURRENCY);
    assert.equal(peak.get("b.example"), 3, "another host is not held back by the first");
  } finally {
    globalThis.fetch = original;
  }
});
