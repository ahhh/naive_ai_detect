# AI Fingerprint

A small, explainable scanner for AI-style writing habits. Paste text or code and
it highlights the phrases, structures and hidden characters it found, then shows
exactly how each point of the score was earned.

- Runs entirely in the browser. It makes no network calls and needs no API keys, build step or dependencies.
- Every rule is plain data in one file, so you can review and edit it.
- The result is **not** a probability of AI authorship. See [Limitations](#limitations).

## Run it

Open `index.html` in a browser. To load a sample on startup, add one of these to the URL:
`#sample=essay`, `#sample=agent`, `#sample=code`, `#sample=hidden` or `#sample=human`.

### Host on GitHub Pages

1. Push this folder to a GitHub repository.
2. In the repository, open **Settings → Pages**. Under **Source**, choose *Deploy from a branch*, pick `main` and `/ (root)`, then save.
3. The site appears at `https://<user>.github.io/<repo>/`.

## Files (suggested reading order)

| File | What it does | Lines |
|---|---|---|
| `js/patterns.js` | **The rule database.** Every phrase and code habit, with a weight and a reason. Start here. | ~200 |
| `js/engine.js` | Analysis: preprocessing, segmentation, Unicode scan, matching, scoring. It has no DOM code, so it also runs in Node. | ~550 |
| `js/ui.js` | Turns the engine's report into HTML. Contains no detection logic. | ~330 |
| `js/samples.js` | Example texts used by the "Try" buttons and the tests. | ~100 |
| `index.html`, `css/style.css` | Page layout and styling. | |
| `tests/engine.test.js` | Engine tests that use Node's built-in test runner. | |

Run the tests (Node 18+, nothing to install):

```sh
node --test tests/engine.test.js
```

## How it works

1. **Preprocess.** Curly quotes become straight quotes, which keeps character positions the same. The engine finds code in ``` fences, or treats the whole input as code if most lines look like code.
2. **Segment.** The text is split into words, sentences (using `Intl.Segmenter`) and paragraphs. Prose and code are analysed separately.
3. **Inspect Unicode.** The engine looks for zero-width characters, text-direction controls, unusual spaces and typographic punctuation. It also **decodes hidden text** stored in Unicode tag characters or in variation-selector "emoji smuggling".
4. **Match rules.** Every regex in `patterns.js` runs in its scope: prose, code, or any.
5. **Find structure.** Lists of four or more items, em dashes, three sentences in a row that start with the same word, and markdown formatting.
6. **Score.** Each signal earns points up to its own maximum, and the total is capped at 100:

| Signal | Max |
|---|---|
| AI-style phrases (weight per 100 words; each rule counts at most 3×) | 40 |
| Even sentence lengths ("burstiness") | 15 |
| Chat-style markdown formatting | 8 |
| Comment density in code | 8 |
| Em dash density | 6 |
| Lists of 4+ | 6 |
| Even paragraph lengths | 5 |
| Repeated sentence openers | 5 |
| Mixed British + American spelling in one text | 8 |
| Invisible / direction-control characters (12 for any, +3 per place) | 25 |
| Hidden message decoded from invisible characters | 15 |
| Unusual spaces (no-break, thin) | 2 |
| Sentence-style code comments | 4 |

All the formulas are in `buildBreakdown()` in `js/engine.js`. Their explanations appear in the UI's "How the score was calculated" table.

Click a category card to jump through that category's highlights, or use **Prev / Next** (keys `n` / `p`) above the highlighted text to step through every flag. Hidden characters get their own category and are drawn as loud badges.

The page also shows a per-paragraph map and the most-flagged sentences. These help spot one section that reads differently from the rest, which can suggest mixed authorship. It also gives a *weak* ChatGPT-vs-Claude lean, which only appears when there are enough model-specific phrases to compare.

## Editing rules

Add an entry to `PATTERNS` in `js/patterns.js`:

```js
rule("my-rule", "generic", 1.5, "prose", /\bsome phrase\b/giu, "Why this is suspicious."),
```

- The regex **must** have the `g` flag. Use `iu` as well. Write apostrophes as a plain `'`.
- Weights run from 0.5 (a faint hint) to 6 (for example, "as an AI language model").
- Run the tests afterwards. They check that ids are unique, that `g` is set, and that match offsets are correct.

## Limitations

- **It has not been trained or benchmarked.** The rules are hand-picked from public discussion of AI writing "tells". The GPT- and Claude-specific phrases come from the brief this project started from, which cites Graphite's "AI Tells" study. They have not been re-verified here.
- **False positives are expected.** Formal, corporate, academic and non-native English writing all trigger these rules.
- **British spellings count as a weak Claude-style signal.** This was added because Claude has been seen mixing them into American text. Each match is worth 0.5, but it also flags every UK and Commonwealth writer. To turn it off, delete the six `british-*` rules in `js/patterns.js`. Mixing British and American spelling in one text earns up to 8 more points (the "Mixed British/American spelling" signal). The American word list is `AMERICAN_SPELLINGS` in the same file.
- **It is easy to evade.** Light editing removes most of the signals.
- **Model habits drift between versions.** For example, em-dash use changes from one release to the next.
- **It does not check watermarks.** OpenAI, Anthropic and Google watermarks are statistical and need the provider's own detector. Invisible characters are not those watermarks.

## Possible next steps

The brief this project started from suggests replacing the hand-set weights with a logistic-regression model. You would train it offline in Python/scikit-learn on labelled human and AI text, for example from the RAID or MAGE datasets. The model would use hashed word and character n-grams plus the stylometric features above. Then you would ship its weights as a small `Int8Array`. The engine is already split so that a `classify(features)` step could replace `buildBreakdown()` without changing the UI.
