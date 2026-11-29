// Run with:  node --test tests/
// Uses only Node's built-in test runner — no npm install needed.
const test = require("node:test");
const assert = require("node:assert/strict");
const { analyze, PATTERNS } = require("../js/engine.js");
const { SAMPLES } = require("../js/samples.js");

test("empty and whitespace input does not crash", () => {
  for (const input of ["", "   \n\n ", undefined, null]) {
    const r = analyze(input);
    assert.equal(r.score.total, 0);
    assert.equal(r.hits.length, 0);
  }
});

test("every pattern regex has the global flag (required by matchAll)", () => {
  for (const p of PATTERNS) assert.ok(p.regex.global, `${p.id} is missing the g flag`);
});

test("pattern ids are unique", () => {
  const ids = PATTERNS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("hit offsets point at the matched text in the original input", () => {
  for (const { text } of Object.values(SAMPLES)) {
    const r = analyze(text);
    for (const h of r.hits) {
      // Original may contain curly quotes where the normalised text has straight ones.
      const slice = text.slice(h.start, h.end).replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
      assert.equal(slice, h.text, `offset mismatch for ${h.patternId}`);
    }
  }
});

test("curly apostrophes match the same rules as straight ones", () => {
  const straight = analyze("Here's what I'll do. I've verified that it works.");
  const curly = analyze("Here’s what I’ll do. I’ve verified that it works.");
  assert.deepEqual(curly.hits.map((h) => h.patternId), straight.hits.map((h) => h.patternId));
});

test("'as an AI' is detected with high weight", () => {
  const r = analyze("As an AI language model, I cannot browse the internet.");
  const hit = r.hits.find((h) => h.patternId === "as-an-ai");
  assert.ok(hit);
  assert.ok(hit.weight >= 5);
});

test("AI-style samples score clearly higher than the human sample", () => {
  const human = analyze(SAMPLES.human.text).score.total;
  for (const key of ["essay", "agent", "code"]) {
    const ai = analyze(SAMPLES[key].text).score.total;
    assert.ok(ai > human + 20, `${key} scored ${ai}, human scored ${human}`);
  }
  assert.ok(human < 20, `human sample scored ${human}`);
});

test("code is recognised and code rules fire", () => {
  const r = analyze(SAMPLES.code.text);
  assert.equal(r.input.mode, "code");
  const ids = new Set(r.hits.map((h) => h.patternId));
  for (const id of ["step-comments", "example-usage", "placeholder-secret", "emoji-logs", "generic-error-print", "demo-caveat"]) {
    assert.ok(ids.has(id), `expected ${id}`);
  }
});

test("fenced code blocks make the text 'mixed' and keep prose rules out of code", () => {
  const r = analyze("Let's dive into it.\n\n```js\n// let's dive into the loop\nconst x = 1;\n```\n");
  assert.equal(r.input.mode, "mixed");
  assert.equal(r.hits.filter((h) => h.patternId === "lets-dive").length, 1);
});

test("hidden characters are found and tag text is decoded", () => {
  const r = analyze(SAMPLES.hidden.text);
  assert.ok(r.unicode.hiddenCount > 0);
  assert.ok(r.unicode.bidiCount >= 2);
  assert.ok(r.unicode.findings.some((f) => f.short === "NNBSP"));
  assert.equal(r.unicode.decoded[0].text, "this text was tracked");
});

test("normal emoji sequences are not flagged as hidden characters", () => {
  const r = analyze("Family: 👨‍👩‍👧 and a heart ❤️.");
  assert.equal(r.unicode.hiddenCount, 0);
});

test("variation-selector smuggling is decoded", () => {
  const bytes = [...new TextEncoder().encode("secret")];
  const smuggled = "😀" + bytes.map((b) => String.fromCodePoint(b < 16 ? 0xfe00 + b : 0xe0100 + b - 16)).join("");
  const r = analyze("Look at this " + smuggled + " emoji.");
  assert.equal(r.unicode.decoded[0]?.text, "secret");
});

test("model lean stays 'none' when there are few model-specific phrases", () => {
  assert.equal(analyze(SAMPLES.human.text).lean.lean, "none");
});

test("score breakdown adds up to the total (before the 100 cap)", () => {
  for (const { text } of Object.values(SAMPLES)) {
    const r = analyze(text);
    const total = Math.min(100, Math.round(r.score.breakdown.reduce((a, b) => a + b.points, 0)));
    assert.equal(r.score.total, total);
  }
});

test("a 20,000-word document is analysed quickly", () => {
  const big = Array(60).fill(SAMPLES.essay.text).join("\n\n");
  const t0 = Date.now();
  analyze(big);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0}ms`);
});

test("British spellings are detected", () => {
  const r = analyze("We favoured the colour scheme, normalised the data, travelled to the centre and analysed the defence whilst cancelling the programme.");
  const ids = new Set(r.hits.map((h) => h.patternId));
  for (const id of ["british-our", "british-ise", "british-re", "british-ence-ogue", "british-double-l", "british-other"]) {
    assert.ok(ids.has(id), `expected ${id}`);
  }
});

test("words spelled the same in British and American English are not flagged", () => {
  const shared = "Please advise on the exercise. What a surprise: the analysis and analyses took an hour, four tours, your concise expertise, a promise and a raise. The enterprise will revise, supervise and compromise. Our rigorous, humorous, glamorous neighbors.";
  const r = analyze(shared);
  const british = r.hits.filter((h) => h.patternId.startsWith("british-"));
  assert.deepEqual(british.map((h) => h.text), []);
});

const mixPoints = (text) => analyze(text).score.breakdown.find((b) => b.id === "mixed-spelling").points;

test("mixed British + American spelling scores, single dialects do not", () => {
  assert.ok(mixPoints("We analyzed the color data and favoured the centre option.") >= 4);
  assert.equal(mixPoints("We analysed the colour data and favoured the centre option."), 0);
  assert.equal(mixPoints("We analyzed the color data and favored the center option."), 0);
});

test("mixed spelling grows with both sides and caps at 8", () => {
  const one = mixPoints("We analyzed it and favoured it.");
  const many = mixPoints("We analyzed, organized, prioritized the color and flavor, and favoured, normalised, travelled to the centre.");
  assert.ok(many > one);
  assert.ok(many <= 8);
});

test("American spellings are only highlighted when mixed with British", () => {
  const mixedIds = analyze("We analyzed the colour.").hits.map((h) => h.patternId);
  assert.ok(mixedIds.includes("mixed-spelling"));
  const usIds = analyze("We analyzed the color.").hits.map((h) => h.patternId);
  assert.ok(!usIds.includes("mixed-spelling"));
});

test("shared words are not counted as American spellings", () => {
  const r = analyze("The colour of the analysis: humorous, rigorous, honorary, licensed, among, while, program.");
  assert.equal(r.hits.filter((h) => h.patternId === "mixed-spelling").length, 0);
});

test("hidden characters are weighted heavily and appear as their own category", () => {
  const r = analyze(SAMPLES.hidden.text);
  const points = (id) => r.score.breakdown.find((b) => b.id === id).points;
  assert.ok(points("invisible-chars") >= 20);
  assert.equal(points("hidden-text"), 15);
  assert.ok(r.score.total >= 35, `hidden sample scored ${r.score.total}`);
  // The 21 tag characters form one run, so one hit, not 21
  assert.equal(r.hits.filter((h) => h.patternId === "invisible-char").length, 2);
  assert.equal(r.categories.hidden.count, r.unicode.runs.length);
});

test("a single stray zero-width space still scores", () => {
  const r = analyze("Plain sentence with one​hidden character.");
  assert.ok(r.score.breakdown.find((b) => b.id === "invisible-chars").points >= 12);
});
