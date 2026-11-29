/*
 * engine.js — the analysis engine. No dependencies, no network calls.
 *
 * Public API:
 *   AIDetect.analyze(text)          -> report object (see the end of analyze())
 *   AIDetect.describeChar(cp, prev) -> info about an unusual Unicode character, or null
 *
 * Reading order (each section builds on the previous one):
 *   1. Helpers
 *   2. Preprocessing      — normalise quotes, separate code from prose
 *   3. Segmentation       — words, sentences, paragraphs
 *   4. Unicode inspection — invisible / unusual characters, hidden-text decoding
 *   5. Pattern matching   — rules from patterns.js
 *   6. Structural signals — lists of 4+ items, em dashes, repeated openers, markdown
 *   7. Code signals       — comment density and style
 *   8. Scoring            — every point in the score is explained in `breakdown`
 *   9. analyze()          — ties it all together
 *
 * The score is a transparent sum of heuristic points, NOT a calibrated
 * probability. It answers "how many AI-style habits does this text show?",
 * not "was this written by AI?".
 */
(function (root) {
  "use strict";

  const isNode = typeof module === "object" && module.exports;
  const { CATEGORIES, PATTERNS, AMERICAN_SPELLINGS } = isNode ? require("./patterns.js") : root.AIDetectPatterns;

  const VERSION = "0.1.0";

  // Tunable constants -------------------------------------------------------
  const MAX_REPEATS_PER_PATTERN = 3; // a rule stops adding weight after this many matches
  const MIN_RELIABLE_WORDS = 80; // below this, results are flagged as unreliable
  const DENSITY_FLOOR_WORDS = 100; // short texts are scored as if they had at least this many words

  // =========================================================================
  // 1. Helpers
  // =========================================================================
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const round = (x, digits = 2) => Math.round(x * 10 ** digits) / 10 ** digits;
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  const mean = (xs) => (xs.length ? sum(xs) / xs.length : 0);
  const stdev = (xs) => {
    if (xs.length < 2) return 0;
    const m = mean(xs);
    return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
  };
  /** Coefficient of variation: stdev relative to the mean (0 = all identical). */
  const coefficientOfVariation = (xs) => (mean(xs) ? stdev(xs) / mean(xs) : 0);
  const per100 = (count, words) => (words ? (count / words) * 100 : 0);
  const countMatches = (text, regex) => (text.match(regex) || []).length;

  // =========================================================================
  // 2. Preprocessing
  // =========================================================================

  /**
   * Replace curly quotes with straight ones so rules only need to handle '.
   * Every replacement is one UTF-16 unit for one, so character offsets in the
   * normalised text are identical to offsets in the original text.
   */
  function normalizeQuotes(text) {
    return text.replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"');
  }

  const CODE_LINE_RE =
    /(?:[;{}]\s*$|^\s*(?:def|class|import|from|function|const|let|var|return|elif|else|try|except|catch|public|private|protected|static|async|await|package|fn|func|SELECT|INSERT|UPDATE)\b|^\s*(?:if|for|while)\s*\(|=>|^\s*(?:#(?!#)|\/\/|\/\*)|\w\(.*\)\s*:?\s*$|^\s*[\w.]+\s*=\s*\S)/;

  /** Heuristic: does this text (with no ``` fences) look like source code? */
  function looksLikeCode(text) {
    const lines = text.split("\n").filter((l) => l.trim());
    if (lines.length < 3) return false;
    const codeLike = lines.filter((l) => CODE_LINE_RE.test(l)).length;
    return codeLike / lines.length >= 0.4;
  }

  /** Find code: ``` fenced blocks, or the whole text if it looks like code. */
  function findCodeRegions(text) {
    const regions = [];
    for (const m of text.matchAll(/```[^\n]*\n[\s\S]*?(?:```|$)/g)) {
      regions.push({ start: m.index, end: m.index + m[0].length });
    }
    if (regions.length === 0 && looksLikeCode(text)) regions.push({ start: 0, end: text.length });
    return regions;
  }

  /**
   * Return a copy of `text` where either the code regions (keepRegions=false)
   * or everything except them (keepRegions=true) is replaced with spaces.
   * Newlines are kept, so offsets and line structure stay the same.
   */
  function blankOut(text, regions, keepRegions) {
    const blank = (s) => s.replace(/[^\n]/g, " ");
    let out = "";
    let pos = 0;
    for (const r of regions) {
      const before = text.slice(pos, r.start);
      const inside = text.slice(r.start, r.end);
      out += keepRegions ? blank(before) + inside : before + blank(inside);
      pos = r.end;
    }
    const rest = text.slice(pos);
    return out + (keepRegions ? blank(rest) : rest);
  }

  // =========================================================================
  // 3. Segmentation
  // =========================================================================
  const WORD_RE = /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu;

  function findWords(text) {
    return [...text.matchAll(WORD_RE)].map((m) => ({
      word: m[0].toLowerCase(),
      start: m.index,
      end: m.index + m[0].length,
    }));
  }

  const segmenter =
    typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter("en", { granularity: "sentence" }) : null;

  /** Split prose into sentences. Each line is segmented separately so headings and bullets don't merge. */
  function splitSentences(prose) {
    const sentences = [];
    for (const line of prose.matchAll(/[^\n]+/g)) {
      const pieces = segmenter
        ? [...segmenter.segment(line[0])].map((s) => ({ text: s.segment, index: s.index }))
        : [...line[0].matchAll(/[^.!?]+(?:[.!?]+["')\]]*|$)/g)].map((m) => ({ text: m[0], index: m.index }));
      for (const piece of pieces) {
        const trimmed = piece.text.trim();
        if (!/[\p{L}\p{N}]/u.test(trimmed)) continue;
        const start = line.index + piece.index + (piece.text.length - piece.text.trimStart().length);
        sentences.push({ text: trimmed, start, end: start + trimmed.length, words: findWords(trimmed).length });
      }
    }
    return sentences;
  }

  /** Split prose into paragraphs (blocks separated by a blank line). */
  function splitParagraphs(prose) {
    const paragraphs = [];
    for (const m of prose.matchAll(/\S[\s\S]*?(?=\n[ \t]*\n|$)/g)) {
      const words = findWords(m[0]).length;
      if (words > 0) paragraphs.push({ start: m.index, end: m.index + m[0].length, words });
    }
    return paragraphs;
  }

  /** Moving-average type-token ratio: vocabulary variety that doesn't drift with text length. */
  function mattr(words, windowSize = 50) {
    if (words.length === 0) return 0;
    if (words.length <= windowSize) return new Set(words).size / words.length;
    const counts = new Map();
    let unique = 0;
    let total = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      counts.set(w, (counts.get(w) || 0) + 1);
      if (counts.get(w) === 1) unique++;
      if (i >= windowSize) {
        const old = words[i - windowSize];
        counts.set(old, counts.get(old) - 1);
        if (counts.get(old) === 0) unique--;
      }
      if (i >= windowSize - 1) total += unique / windowSize;
    }
    return total / (words.length - windowSize + 1);
  }

  // =========================================================================
  // 4. Unicode inspection
  // =========================================================================
  // kind: hidden     = invisible characters (can carry hidden data or tracking)
  //       bidi       = text-direction controls (can make text display differently than it reads)
  //       space      = unusual spaces (often from word processors, PDFs, some AI outputs)
  //       typography = typographic punctuation (normal in edited text; listed for context)
  const CHAR_INFO = new Map([
    [0x200b, ["Zero-width space", "ZWSP", "hidden"]],
    [0x200c, ["Zero-width non-joiner", "ZWNJ", "hidden"]],
    [0x200d, ["Zero-width joiner", "ZWJ", "hidden"]],
    [0x2060, ["Word joiner", "WJ", "hidden"]],
    [0xfeff, ["Zero-width no-break space / BOM", "BOM", "hidden"]],
    [0x00ad, ["Soft hyphen", "SHY", "hidden"]],
    [0x180e, ["Mongolian vowel separator", "MVS", "hidden"]],
    [0x2061, ["Invisible function application", "INV", "hidden"]],
    [0x2062, ["Invisible times", "INV", "hidden"]],
    [0x2063, ["Invisible separator", "INV", "hidden"]],
    [0x2064, ["Invisible plus", "INV", "hidden"]],
    [0x202a, ["Left-to-right embedding", "LRE", "bidi"]],
    [0x202b, ["Right-to-left embedding", "RLE", "bidi"]],
    [0x202c, ["Pop directional formatting", "PDF", "bidi"]],
    [0x202d, ["Left-to-right override", "LRO", "bidi"]],
    [0x202e, ["Right-to-left override", "RLO", "bidi"]],
    [0x2066, ["Left-to-right isolate", "LRI", "bidi"]],
    [0x2067, ["Right-to-left isolate", "RLI", "bidi"]],
    [0x2068, ["First strong isolate", "FSI", "bidi"]],
    [0x2069, ["Pop directional isolate", "PDI", "bidi"]],
    [0x200e, ["Left-to-right mark", "LRM", "bidi"]],
    [0x200f, ["Right-to-left mark", "RLM", "bidi"]],
    [0x00a0, ["No-break space", "NBSP", "space"]],
    [0x202f, ["Narrow no-break space", "NNBSP", "space"]],
    [0x2007, ["Figure space", "FSP", "space"]],
    [0x2009, ["Thin space", "THSP", "space"]],
    [0x200a, ["Hair space", "HSP", "space"]],
    [0x3000, ["Ideographic space", "IDSP", "space"]],
    [0x2014, ["Em dash", "—", "typography"]],
    [0x2013, ["En dash", "–", "typography"]],
    [0x2026, ["Horizontal ellipsis", "…", "typography"]],
    [0x201c, ["Left double quote", "“", "typography"]],
    [0x201d, ["Right double quote", "”", "typography"]],
    [0x2018, ["Left single quote", "‘", "typography"]],
    [0x2019, ["Right single quote / apostrophe", "’", "typography"]],
  ]);

  const isEmoji = (cp) => cp !== undefined && /\p{Emoji}/u.test(String.fromCodePoint(cp));

  /** Describe an unusual character, or return null for ordinary ones. `prevCp` avoids flagging normal emoji sequences. */
  function describeChar(cp, prevCp) {
    if (cp >= 0xe0000 && cp <= 0xe007f) return { name: "Unicode tag character", short: "TAG", kind: "hidden" };
    if (cp >= 0xe0100 && cp <= 0xe01ef) return { name: "Supplementary variation selector", short: "VS", kind: "hidden" };
    if (cp >= 0xfe00 && cp <= 0xfe0f) {
      if (isEmoji(prevCp)) return null; // one selector after an emoji is normal
      return { name: "Variation selector", short: "VS", kind: "hidden" };
    }
    if (cp === 0x200d && isEmoji(prevCp)) return null; // joiner inside an emoji sequence is normal
    const info = CHAR_INFO.get(cp);
    return info ? { name: info[0], short: info[1], kind: info[2] } : null;
  }

  const RANGE_LABELS = {
    "Unicode tag character": "U+E0000–E007F",
    "Supplementary variation selector": "U+E0100–E01EF",
    "Variation selector": "U+FE00–FE0F",
  };

  const codePointLabel = (cp) => "U+" + cp.toString(16).toUpperCase().padStart(4, "0");

  /**
   * Scan for unusual characters. Also tries to decode two known ways of
   * hiding text inside invisible characters:
   *   - Unicode tag characters (U+E0020–E007E map directly to ASCII)
   *   - Variation-selector "emoji smuggling" (each selector encodes one byte)
   */
  function scanUnicode(text) {
    const groups = new Map();
    const positions = []; // hidden + bidi characters, for highlighting
    const tagChars = [];
    const selectorBytes = [];
    let prevCp;

    for (let i = 0; i < text.length; ) {
      const cp = text.codePointAt(i);
      const len = cp > 0xffff ? 2 : 1;
      const info = describeChar(cp, prevCp);
      if (info) {
        // Character ranges (tags, variation selectors) are grouped by name; everything else by code point.
        const isRange = cp >= 0xe0000 || (cp >= 0xfe00 && cp <= 0xfe0f);
        const key = isRange ? info.name : codePointLabel(cp);
        if (!groups.has(key)) {
          groups.set(key, { ...info, codePoint: isRange ? RANGE_LABELS[info.name] : codePointLabel(cp), count: 0 });
        }
        groups.get(key).count++;
        if (info.kind !== "typography") positions.push({ start: i, end: i + len, short: info.short, name: info.name, kind: info.kind, codePoint: codePointLabel(cp) });
        if (cp >= 0xe0020 && cp <= 0xe007e) tagChars.push(cp - 0xe0000);
        if (cp >= 0xe0100 && cp <= 0xe01ef) selectorBytes.push(cp - 0xe0100 + 16);
        if (cp >= 0xfe00 && cp <= 0xfe0f) selectorBytes.push(cp - 0xfe00);
      }
      prevCp = cp;
      i += len;
    }

    const decoded = [];
    if (tagChars.length >= 2) decoded.push({ method: "Unicode tag characters", text: String.fromCharCode(...tagChars) });
    if (selectorBytes.length >= 2 && typeof TextDecoder !== "undefined") {
      const s = new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(selectorBytes));
      const printable = s.replace(/[^\x20-\x7e -￿]/g, "");
      if (printable.length >= 2 && printable.length / s.length > 0.8) decoded.push({ method: "Variation-selector smuggling", text: s });
    }

    // Merge back-to-back characters of the same type into runs ("TAG×21" is one finding, not 21).
    const runs = [];
    for (const p of positions) {
      const last = runs[runs.length - 1];
      if (last && last.end === p.start && last.short === p.short) {
        last.end = p.end;
        last.length++;
      } else runs.push({ ...p, length: 1 });
    }

    const kindOrder = { hidden: 0, bidi: 1, space: 2, typography: 3 };
    const findings = [...groups.values()].sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || b.count - a.count);
    const count = (kind) => sum(findings.filter((f) => f.kind === kind).map((f) => f.count));
    return {
      findings,
      positions,
      runs,
      suspiciousRuns: runs.filter((r) => r.kind !== "space").length,
      decoded,
      hiddenCount: count("hidden"),
      bidiCount: count("bidi"),
      spaceCount: count("space"),
      typographyCount: count("typography"),
    };
  }

  // =========================================================================
  // 5. Pattern matching
  // =========================================================================

  /** Run every rule from patterns.js against the right view of the text (prose, code or all). */
  function matchPatterns(views) {
    const hits = [];
    for (const p of PATTERNS) {
      const source = p.scope === "code" ? views.code : p.scope === "prose" ? views.prose : views.all;
      for (const m of source.matchAll(p.regex)) {
        const trimmed = m[0].trim();
        if (!trimmed) continue;
        const start = m.index + (m[0].length - m[0].trimStart().length);
        hits.push({ patternId: p.id, category: p.category, weight: p.weight, start, end: start + trimmed.length, text: trimmed, note: p.note });
      }
    }
    return hits;
  }

  /** Total weight of hits, where each rule counts at most MAX_REPEATS_PER_PATTERN times. */
  function cappedWeight(hits) {
    const seen = new Map();
    let total = 0;
    for (const h of hits) {
      const n = (seen.get(h.patternId) || 0) + 1;
      seen.set(h.patternId, n);
      if (n <= MAX_REPEATS_PER_PATTERN) total += h.weight;
    }
    return total;
  }

  // =========================================================================
  // 6. Structural signals (prose only)
  // =========================================================================
  function findStructure(prose, sentences) {
    const hits = [];
    const structureHit = (patternId, start, text, note) =>
      hits.push({ patternId, category: "structure", weight: 0, start, end: start + text.length, text, note });

    // Lists of four or more: "clarity, empathy, curiosity, and adaptability"
    let longLists = 0;
    const longList = /\b[\p{L}-]+(?: [\p{L}-]+){0,2}(?:, [\p{L}-]+(?: [\p{L}-]+){0,2}){2,},? (?:and|or) [\p{L}-]+\b/giu;
    for (const m of prose.matchAll(longList)) {
      longLists++;
      structureHit("long-list", m.index, m[0], "A list of four or more items. Chatbots pile up long inline lists; people rarely go past three.");
    }

    // Em dashes (and the ASCII stand-in " -- ")
    let emDashes = 0;
    for (const m of prose.matchAll(/—| -- /g)) {
      emDashes++;
      structureHit("em-dash", m.index, m[0], "Em dash. Heavily used by some models, but also by many human writers and word processors.");
    }

    // Three or more sentences in a row starting with the same word
    let openerRuns = 0;
    const firstWord = (s) => findWords(s.text)[0];
    for (let i = 0; i + 2 < sentences.length; i++) {
      const [a, b, c] = [firstWord(sentences[i]), firstWord(sentences[i + 1]), firstWord(sentences[i + 2])];
      if (a && b && c && a.word === b.word && b.word === c.word) {
        openerRuns++;
        for (const [s, w] of [[sentences[i], a], [sentences[i + 1], b], [sentences[i + 2], c]]) {
          structureHit("repeated-opener", s.start + w.start, s.text.slice(w.start, w.end), "Three sentences in a row open with the same word (rhetorical repetition).");
        }
        i += 2;
      }
    }

    // Markdown formatting
    const markdown = {
      headings: countMatches(prose, /^ {0,3}#{1,6}\s+\S/gm),
      bullets: countMatches(prose, /^\s*(?:[-*•]|\d+[.)])\s+\S/gm),
      bold: countMatches(prose, /\*\*[^*\n]+\*\*/g),
    };

    return { hits, longLists, emDashes, openerRuns, markdown };
  }

  /**
   * Mixed British + American spelling in one text (e.g. "analyze" next to
   * "favoured"). British words are already found by the british-* rules; here
   * we count American counterparts and, only when BOTH appear, highlight the
   * American ones so the clash is visible.
   */
  function findSpellingMix(text, phraseHits) {
    const british = phraseHits.filter((h) => h.patternId.startsWith("british-")).length;
    const americanMatches = AMERICAN_SPELLINGS.flatMap((a) => [...text.matchAll(a.regex)]);
    const american = americanMatches.length;
    const hits =
      british > 0
        ? americanMatches.map((m) => ({
            patternId: "mixed-spelling",
            category: "structure",
            weight: 0,
            start: m.index,
            end: m.index + m[0].length,
            text: m[0],
            note: "American spelling in a text that also uses British spelling. Consistent human writers rarely mix the two.",
          }))
        : [];
    return { british, american, hits };
  }

  // =========================================================================
  // 7. Code signals
  // =========================================================================
  function codeCommentStats(code) {
    const lines = code.split("\n").filter((l) => l.trim() && !/^\s*```/.test(l));
    const commentRe = /^\s*(?:#(?!!|include|define|pragma|\[)|\/\/|\/\*|\*)/;
    const comments = lines.filter((l) => commentRe.test(l)).map((l) => l.replace(/^\s*(?:#|\/\/+|\/\*+|\*+)\s?/, "").trim());
    // "Sentence-like" comments: capitalised and either end with a full stop or have 5+ words.
    const sentenceLike = comments.filter((c) => /^[A-Z]/.test(c) && (/\.$/.test(c) || c.split(/\s+/).length >= 5));
    return {
      lines: lines.length,
      commentLines: comments.length,
      commentRatio: lines.length ? comments.length / lines.length : 0,
      sentenceLikeRatio: comments.length ? sentenceLike.length / comments.length : 0,
    };
  }

  // =========================================================================
  // 8. Scoring
  // =========================================================================

  /**
   * Each signal contributes points up to a maximum. The final score is the
   * capped sum. Every formula is here in one place so it can be reviewed and
   * tuned; the explanation strings are shown verbatim in the UI.
   */
  function buildBreakdown(c) {
    const items = [];
    const add = (id, label, value, points, max, explain, applies = true) =>
      items.push({ id, label, value, points: applies ? round(Math.min(max, Math.max(0, points)), 1) : 0, max, explain, applies });

    // (a) Phrase rules ------------------------------------------------------
    const phraseWeight = cappedWeight(c.phraseHits);
    const density = per100(phraseWeight, Math.max(c.wordCount, DENSITY_FLOOR_WORDS));
    add("phrases", "AI-style phrases", `${round(phraseWeight, 1)} weight from ${c.phraseHits.length} match(es) — ${round(density, 2)} per 100 words`,
      density * 10, 40,
      "Sum of rule weights (each rule counts at most 3 times), per 100 words. 4+ per 100 words gives the maximum.");

    // (b) Sentence length uniformity ("burstiness") --------------------------
    const lengths = c.sentences.filter((s) => s.words >= 3).map((s) => s.words);
    const sentenceCv = coefficientOfVariation(lengths);
    add("sentence-uniformity", "Even sentence lengths", lengths.length >= 6 ? `variation ${round(sentenceCv)} across ${lengths.length} sentences` : "needs 6+ sentences",
      clamp01((0.6 - sentenceCv) / 0.3) * 15, 15,
      "Human writing tends to mix short and long sentences (variation often 0.5+). Very even lengths (≤0.3) are a weak AI signal — the 'burstiness' idea from early GPTZero.",
      lengths.length >= 6);

    // (c) Paragraph length uniformity ---------------------------------------
    const paraLengths = c.paragraphs.filter((p) => p.words >= 10).map((p) => p.words);
    const paraCv = coefficientOfVariation(paraLengths);
    add("paragraph-uniformity", "Even paragraph lengths", paraLengths.length >= 4 ? `variation ${round(paraCv)} across ${paraLengths.length} paragraphs` : "needs 4+ paragraphs",
      clamp01((0.45 - paraCv) / 0.3) * 5, 5,
      "Generated text often has neatly balanced paragraphs.",
      paraLengths.length >= 4);

    // (d) Em dashes ---------------------------------------------------------
    const dashRate = c.proseWordCount ? (c.structure.emDashes / c.proseWordCount) * 1000 : 0;
    add("em-dashes", "Em dash density", `${c.structure.emDashes} (${round(dashRate, 1)} per 1,000 words)`,
      clamp01(dashRate / 8) * 6, 6,
      "Some models use em dashes heavily, but newer releases changed this habit and many humans love dashes. Deliberately low weight.",
      c.proseWordCount >= 50);

    // (e) Markdown formatting -----------------------------------------------
    const md = c.structure.markdown;
    add("markdown", "Chat-style formatting", `${md.headings} heading(s), ${md.bullets} bullet(s), ${md.bold} bold span(s)`,
      md.headings * 1.5 + md.bullets * 0.4 + md.bold * 0.75, 8,
      "Chat assistants format answers with headings, bullets and bold labels. So do READMEs and notes — weak on its own.",
      c.mode !== "code");

    // (f) Lists of four or more ---------------------------------------------
    const longListRate = per100(c.structure.longLists, c.proseWordCount);
    add("long-list", "Lists of 4+", `${c.structure.longLists} (${round(longListRate, 2)} per 100 words)`,
      clamp01(longListRate / 0.5) * 6, 6,
      "'W, X, Y, and Z' lists of four or more are a strong habit in generated prose.",
      c.proseWordCount >= 50);

    // (g) Repeated sentence openers -----------------------------------------
    add("repeated-openers", "Repeated sentence openers", `${c.structure.openerRuns} run(s) of 3+`,
      c.structure.openerRuns * 2.5, 5,
      "Three consecutive sentences starting with the same word (rhetorical repetition).",
      c.sentences.length >= 3);

    // (g2) Mixed British + American spelling --------------------------------
    // Separate from (and on top of) the british-* phrase rules.
    const sp = c.spelling;
    const mixed = sp.british > 0 && sp.american > 0;
    add("mixed-spelling", "Mixed British/American spelling", `${sp.british} British + ${sp.american} American spelling(s)`,
      mixed ? 4 + 1.5 * Math.min(sp.british, sp.american) : 0, 8,
      "Both spelling systems in one text (e.g. 'analyze' and 'favoured'). Claude has been observed doing this; a consistent writer usually sticks to one. 4 points for any mix, more as both sides grow. Unvalidated.");

    // (h) Invisible characters ----------------------------------------------
    // Weighted heavily: unlike phrasing, these are never typed by accident on a keyboard.
    const invisible = c.unicode.hiddenCount + c.unicode.bidiCount;
    const runs = c.unicode.suspiciousRuns;
    add("invisible-chars", "Invisible characters", `${invisible} hidden / direction-control character(s) in ${runs} place(s)`,
      runs > 0 ? 12 + 3 * runs : 0, 25,
      "Not a ChatGPT or Claude watermark. Invisible characters can come from copy-paste, tools, or deliberate tracking / prompt-injection. 12 points for any, plus 3 per place they appear.");

    // (h2) Decoded hidden text ----------------------------------------------
    const decoded = c.unicode.decoded.length;
    add("hidden-text", "Hidden message decoded", decoded ? `${decoded} hidden message(s) decoded` : "none",
      decoded ? 15 : 0, 15,
      "Text was encoded inside invisible characters (tag characters or variation selectors). This is deliberate: tracking marks, watermarking attempts or prompt injection.");

    // (h3) Unusual spaces ---------------------------------------------------
    const spaces = c.unicode.spaceCount;
    add("unusual-spaces", "Unusual spaces", `${spaces} no-break / thin space(s)`,
      spaces * 0.5, 2,
      "Narrow and non-breaking spaces come from word processors and PDFs, and some AI tools emit them. Weak on its own.");

    // (i, j) Code comments ---------------------------------------------------
    const cs = c.codeStats;
    const codeApplies = !!cs && cs.lines >= 5;
    add("code-comment-density", "Comment density (code)", cs ? `${cs.commentLines} of ${cs.lines} lines are comments (${round(cs.commentRatio * 100, 0)}%)` : "no code found",
      cs ? clamp01((cs.commentRatio - 0.15) / 0.25) * 8 : 0, 8,
      "Generated code is often commented far more densely than typical hand-written code (15%+ starts to count, 40%+ is the maximum).",
      codeApplies);
    add("code-comment-style", "Sentence-style comments (code)", cs ? `${round(cs.sentenceLikeRatio * 100, 0)}% of comments read like full sentences` : "no code found",
      cs ? clamp01((cs.sentenceLikeRatio - 0.3) / 0.5) * 4 : 0, 4,
      "Generated comments tend to be tidy, capitalised sentences explaining the obvious.",
      codeApplies && cs.commentLines >= 3);

    return items;
  }

  function scoreLabel(total) {
    if (total < 20) return "Few AI-style signals";
    if (total < 45) return "Some AI-style signals";
    if (total < 70) return "Many AI-style signals";
    return "Strong AI-style pattern";
  }

  function reliability(wordCount) {
    if (wordCount < MIN_RELIABLE_WORDS) return { level: "low", message: `Only ${wordCount} words. Short texts give unreliable results — treat this as a curiosity.` };
    if (wordCount < 250) return { level: "medium", message: "Medium-length text. Results are indicative at best." };
    return { level: "normal", message: "Enough text for the heuristics to be meaningful — but still not proof." };
  }

  /** Which model family's phrases dominate, if either. Deliberately conservative. */
  function modelLean(categories) {
    const g = categories.gpt.weight;
    const c = categories.claude.weight;
    if (Math.max(g, c) < 3) return { lean: "none", message: "Not enough model-specific phrases to suggest a lean." };
    if (g >= c * 1.5) return { lean: "gpt", message: "Phrasing leans ChatGPT-style (weak signal)." };
    if (c >= g * 1.5) return { lean: "claude", message: "Phrasing leans Claude-style (weak signal)." };
    return { lean: "mixed", message: "Both ChatGPT- and Claude-associated phrasing present; no clear lean." };
  }

  // =========================================================================
  // 9. analyze()
  // =========================================================================
  function analyze(input) {
    const text = String(input ?? "");
    const normalized = normalizeQuotes(text);

    // Separate code from prose (offsets are preserved in every view)
    const codeRegions = findCodeRegions(normalized);
    const views = {
      all: normalized,
      prose: blankOut(normalized, codeRegions, false),
      code: blankOut(normalized, codeRegions, true),
    };
    const isAllCode = codeRegions.length === 1 && codeRegions[0].start === 0 && codeRegions[0].end === normalized.length;
    const mode = codeRegions.length === 0 ? "prose" : isAllCode ? "code" : "mixed";

    // Segment
    const allWords = findWords(normalized);
    const proseWords = findWords(views.prose);
    const sentences = splitSentences(views.prose);
    const paragraphs = splitParagraphs(views.prose);

    // Collect evidence
    const unicode = scanUnicode(text);
    const phraseHits = matchPatterns(views);
    const structure = findStructure(views.prose, sentences);
    const codeStats = mode === "prose" ? null : codeCommentStats(views.code);
    const spelling = findSpellingMix(normalized, phraseHits);
    const RUN_NOTES = {
      hidden: "Invisible character. It can carry hidden data, tracking marks or prompt-injection text.",
      bidi: "Text-direction control. It can make text display in a different order than it is stored.",
      space: "Unusual space. Common from word processors and PDFs; some AI tools emit narrow no-break spaces.",
    };
    const unicodeHits = unicode.runs.map((r) => ({
      patternId: `${r.kind === "space" ? "unusual-space" : r.kind === "bidi" ? "bidi-control" : "invisible-char"}`,
      category: "hidden",
      weight: 0,
      start: r.start,
      end: r.end,
      text: text.slice(r.start, r.end),
      note: `${r.name} (${r.codePoint})${r.length > 1 ? ` ×${r.length}` : ""}. ${RUN_NOTES[r.kind]}`,
    }));
    const hits = [...phraseHits, ...structure.hits, ...spelling.hits, ...unicodeHits].sort((a, b) => a.start - b.start || b.end - a.end);

    // Score
    const breakdown = buildBreakdown({
      phraseHits, sentences, paragraphs, structure, spelling, unicode, codeStats, mode,
      wordCount: allWords.length,
      proseWordCount: proseWords.length,
    });
    const total = Math.min(100, Math.round(sum(breakdown.map((b) => b.points))));

    // Per-category totals
    const categories = {};
    for (const key of Object.keys(CATEGORIES)) {
      const inCat = hits.filter((h) => h.category === key);
      categories[key] = { ...CATEGORIES[key], count: inCat.length, weight: round(cappedWeight(inCat), 1) };
    }

    // Sentence- and paragraph-level views (to spot sections that differ from the rest)
    const hitsWithin = (start, end) => phraseHits.filter((h) => h.start >= start && h.start < end);
    const sentenceReport = sentences.map((s) => {
      const inside = hitsWithin(s.start, s.end);
      return { text: s.text, start: s.start, end: s.end, words: s.words, weight: round(sum(inside.map((h) => h.weight)), 1), patterns: inside.map((h) => h.patternId) };
    });
    const paragraphReport = paragraphs.map((p, i) => {
      const w = sum(hitsWithin(p.start, p.end).map((h) => h.weight));
      return { index: i + 1, start: p.start, end: p.end, words: p.words, weight: round(w, 1), density: round(per100(w, Math.max(p.words, 20)), 2), preview: views.prose.slice(p.start, p.end).trim().slice(0, 90) };
    });

    // Informational metrics (shown, but not scored)
    const proseList = proseWords.map((w) => w.word);
    const sentenceLengths = sentences.map((s) => s.words);
    const metrics = [
      { label: "Words", value: allWords.length },
      { label: "Sentences (prose)", value: sentences.length },
      { label: "Paragraphs (prose)", value: paragraphs.length },
      { label: "Detected content", value: mode, note: "prose, code, or mixed (``` fenced blocks)" },
      { label: "Average sentence length", value: round(mean(sentenceLengths), 1), note: "words" },
      { label: "Sentence length std. dev.", value: round(stdev(sentenceLengths), 1), note: "words" },
      { label: "Vocabulary variety (MATTR)", value: round(mattr(proseList), 3), note: "0–1, unique words per 50-word window. Research disagrees on direction; shown for context." },
      { label: "Contractions per 100 words", value: round(per100(countMatches(views.prose, /\b(?:\w+n't|\w+'(?:re|ve|ll|m|d)|(?:it|that|there|here|what|let|he|she|who)'s)\b/giu), proseWords.length), 2) },
      { label: "Hedging words per 100 words", value: round(per100(countMatches(views.prose, /\b(?:may|might|could|perhaps|potentially|generally|typically|often|likely|arguably|somewhat|relatively)\b/giu), proseWords.length), 2), note: "may, might, potentially, typically…" },
      { label: "First-person 'I' per 100 words", value: round(per100(countMatches(views.prose, /\bI\b/gu), proseWords.length), 2) },
      { label: "Commas per sentence", value: round(sentences.length ? countMatches(views.prose, /,/g) / sentences.length : 0, 2) },
      { label: "Exclamation marks", value: countMatches(views.prose, /!/g) },
      { label: "Question marks", value: countMatches(views.prose, /\?/g) },
      { label: "Semicolons", value: countMatches(views.prose, /;/g) },
    ];
    if (codeStats) metrics.push({ label: "Code lines (non-empty)", value: codeStats.lines }, { label: "Comment lines", value: codeStats.commentLines });

    const topSignals = breakdown.filter((b) => b.points > 0).sort((a, b) => b.points - a.points).slice(0, 3).map((b) => b.label.toLowerCase());

    return {
      version: VERSION,
      input: { characters: text.length, words: allWords.length, mode },
      score: {
        total,
        label: scoreLabel(total),
        summary: topSignals.length ? `Main contributors: ${topSignals.join(", ")}.` : "No scored signals found.",
        reliability: reliability(allWords.length),
        breakdown,
      },
      categories,
      lean: modelLean(categories),
      hits,
      unicode,
      sentences: sentenceReport,
      paragraphs: paragraphReport,
      metrics,
      watermark: {
        status: "not-checked",
        message: "Provider watermarks (OpenAI, Anthropic, Google SynthID) are statistical and need the provider's private key or official detector. This app cannot check them, and nothing above is a watermark verification.",
      },
    };
  }

  const api = { analyze, describeChar, codePointLabel, VERSION, CATEGORIES, PATTERNS };
  if (isNode) module.exports = api;
  else root.AIDetect = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
