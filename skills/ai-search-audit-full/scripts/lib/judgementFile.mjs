// judgement.json: the 4 judgements of a run in 1 file (2.115). read.mjs writes judgement.draft.json
// with every slot the scripts can fill (the review platforms, the 5 brand questions, 1 style row per
// passage); the agent fills in the words and saves it as judgement.json. audit.mjs --judgement splits
// it back into the 4 objects the validators already take, so the rules are the same as for 4 files.
//
// One page: {agent, model, questions: {topic, questions}, style: {passages}, brand: {brand, basis, answers}, reviews: {brand, basis, platforms}}
// A site:   {agent, model, brand, reviews, pages: {"<slug>": {questions, style}}}

import { BASIS, QUESTIONS } from "./brand.mjs";
import { reviewsTemplate } from "./reviews.mjs";

export const JUDGEMENT_KEYS = ["questions", "style", "brand", "reviews"];

const brandDraft = () => ({ brand: "", basis: BASIS, answers: QUESTIONS.map((q) => ({ question: q.id, knows: null, answer: "" })) });
const reviewsDraft = (url) => {
  const { agent, model, ...rest } = reviewsTemplate(url);
  return rest;
};
const pageDraft = (reading) => ({
  questions: { topic: "", questions: [] },
  style: { passages: reading.vs.passages.map((p) => ({ passage: p.index, verdict: "", evidence: "", why: "" })) },
});

/** The draft for one page. */
export function judgementDraft(reading) {
  return { agent: "<your agent>", model: "<your model name>", ...pageDraft(reading), brand: brandDraft(), reviews: reviewsDraft(reading.fetch.finalUrl) };
}

/** The draft for a site: brand and reviews once, questions and style per page slug. */
export function siteJudgementDraft(firstUrl, pages) {
  const out = { agent: "<your agent>", model: "<your model name>", brand: brandDraft(), reviews: reviewsDraft(firstUrl), pages: {} };
  for (const { slug, reading } of pages) out.pages[slug] = pageDraft(reading);
  return out;
}

/**
 * The 4 judgement objects of a judgement.json, as the separate files held them, each with the top-level
 * agent and model. `slug` picks a page of a site file. A section left out is null: not judged.
 */
export function splitJudgement(input, slug = null) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("judgement.json must be a JSON object; start from judgement.draft.json.");
  const id = {};
  if (input.agent !== undefined) id.agent = input.agent;
  if (input.model !== undefined) id.model = input.model;
  const page = slug === null ? input : input.pages?.[slug];
  const part = (obj) => (obj && typeof obj === "object" && !Array.isArray(obj) ? { ...obj, ...id } : null);
  return { questions: part(page?.questions), style: part(page?.style), brand: part(input.brand), reviews: part(input.reviews) };
}
