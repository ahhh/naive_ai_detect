/*
 * ui.js — connects the page to the engine. It only reads the report from
 * AIDetect.analyze() and turns it into HTML; it contains no detection logic.
 */
(function () {
  "use strict";

  const { analyze, VERSION, CATEGORIES, PATTERNS } = window.AIDetect;
  const { SAMPLES } = window.AIDetectSamples;

  const $ = (id) => document.getElementById(id);
  const escapeHtml = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const catStyle = (key) => `style="--c:${CATEGORIES[key].color}"`;

  let currentText = "";
  let currentResult = null;
  const hiddenCategories = new Set(); // categories toggled off in the highlight view
  const SCORED_SEPARATELY = new Set(["structure", "hidden"]);

  // Flag navigation: every rendered highlight carries data-flag; we step through them in text order.
  let flagFilter = null; // category key, or null for all categories
  let flagIndex = -1; // position in the filtered list; -1 = nothing selected yet

  // ---------------------------------------------------------------------
  // Main loop: analyse on every edit (debounced)
  // ---------------------------------------------------------------------
  function run() {
    currentText = $("input").value;

    if (!currentText.trim()) {
      $("input-stats").textContent = "0 words";
      $("results").hidden = true;
      $("export-btn").disabled = true;
      currentResult = null;
      return;
    }

    const t0 = performance.now();
    currentResult = analyze(currentText);
    const ms = performance.now() - t0;
    $("input-stats").textContent = `${currentResult.input.words.toLocaleString()} words · ${currentText.length.toLocaleString()} characters`;

    $("results").hidden = false;
    $("export-btn").disabled = false;
    renderScore(currentResult, ms);
    renderCategories(currentResult);
    renderLegend();
    renderHighlighted(currentText, currentResult);
    if (flagFilter && !currentResult.categories[flagFilter]?.count) flagFilter = null;
    flagIndex = -1;
    updateFlagNav();
    renderBreakdown(currentResult);
    renderParagraphs(currentResult);
    renderSentences(currentResult);
    renderMatches(currentResult);
    renderUnicode(currentResult);
    renderMetrics(currentResult);
    $("watermark-msg").textContent = currentResult.watermark.message;
  }

  let timer;
  const scheduleRun = () => {
    clearTimeout(timer);
    timer = setTimeout(run, 200);
  };

  // ---------------------------------------------------------------------
  // Score card
  // ---------------------------------------------------------------------
  function renderScore(r, ms) {
    const total = r.score.total;
    $("score-value").textContent = total;
    $("score-ring").style.setProperty("--pct", total);
    $("score-ring").dataset.band = total < 20 ? "low" : total < 45 ? "some" : total < 70 ? "many" : "strong";
    $("score-label").textContent = r.score.label;
    $("score-summary").textContent = `${r.score.summary} Analysed in ${ms.toFixed(1)} ms.`;
    const rel = $("score-reliability");
    rel.textContent = r.score.reliability.message;
    rel.dataset.level = r.score.reliability.level;
    $("score-lean").textContent = r.lean.message;
  }

  function renderCategories(r) {
    $("categories").innerHTML = Object.entries(r.categories)
      .map(
        ([key, c]) => `
        <button type="button" class="cat ${key === flagFilter ? "active" : ""} ${key === "hidden" && c.count ? "alarm" : ""}" data-cat="${key}" ${catStyle(key)}
          title="${escapeHtml(c.description)}${c.count ? "\n\nClick to jump through these in the text." : ""}" ${c.count ? "" : "disabled"}>
          <div class="cat-count">${c.count}</div>
          <div class="cat-label">${escapeHtml(c.label)}</div>
          <div class="cat-weight muted small">${SCORED_SEPARATELY.has(key) ? "scored in breakdown" : `weight ${c.weight}`}</div>
        </button>`
      )
      .join("");
  }

  // ---------------------------------------------------------------------
  // Highlighted text
  // ---------------------------------------------------------------------
  function renderLegend() {
    $("legend").innerHTML = Object.entries(CATEGORIES)
      .map(
        ([key, c]) => `
        <button type="button" class="legend-item ${hiddenCategories.has(key) ? "off" : ""}" data-cat="${key}" ${catStyle(key)} aria-pressed="${!hiddenCategories.has(key)}">
          <span class="swatch"></span>${escapeHtml(c.label)}
        </button>`
      )
      .join("");
  }

  /**
   * Escape a piece of the original text, replacing invisible characters with
   * visible badges. Runs of the same invisible character collapse to "TAG×21".
   */
  function renderPlain(text, offset, invisibleAt, flagged = true) {
    let out = "";
    let i = 0;
    while (i < text.length) {
      const pos = invisibleAt.get(offset + i);
      if (!pos) {
        out += escapeHtml(text[i]);
        i++;
        continue;
      }
      let run = 1;
      let j = pos.end - offset;
      while (j < text.length && invisibleAt.get(offset + j)?.short === pos.short) {
        run++;
        j = invisibleAt.get(offset + j).end - offset;
      }
      const label = run > 1 ? `${pos.short}×${run}` : pos.short;
      const flag = flagged ? `data-flag data-cat="hidden" data-start="${pos.start}"` : "";
      out += `<span class="invis kind-${pos.kind}" ${flag} title="${escapeHtml(pos.name)} (${pos.codePoint})${run > 1 ? ` ×${run}` : ""}">${escapeHtml(label)}</span>`;
      i = j;
    }
    return out;
  }

  function renderHighlighted(text, r) {
    const invisibleAt = new Map(r.unicode.positions.map((p) => [p.start, p]));
    const showHidden = !hiddenCategories.has("hidden");

    // Pick non-overlapping hits. Hits in the category being navigated are placed first so
    // none of them is lost to an overlap; then earliest first, longest wins on ties.
    // Hidden characters are drawn as badges by renderPlain, not as marks.
    const candidates = r.hits.filter((h) => h.category !== "hidden" && !hiddenCategories.has(h.category));
    const priority = (h) => (flagFilter && h.category === flagFilter ? 0 : 1);
    candidates.sort((a, b) => priority(a) - priority(b) || a.start - b.start || b.end - a.end);
    const marks = [];
    for (const h of candidates) {
      if (marks.some((m) => h.start < m.end && m.start < h.end)) continue;
      marks.push(h);
    }
    marks.sort((a, b) => a.start - b.start);

    let html = "";
    let pos = 0;
    for (const m of marks) {
      html += renderPlain(text.slice(pos, m.start), pos, invisibleAt, showHidden);
      const tip = `${CATEGORIES[m.category].label} · ${m.patternId}${m.weight ? ` · weight ${m.weight}` : ""}\n${m.note}`;
      html += `<mark ${catStyle(m.category)} data-flag data-cat="${m.category}" data-start="${m.start}" data-tip="${escapeHtml(tip)}" title="${escapeHtml(tip)}">${renderPlain(text.slice(m.start, m.end), m.start, invisibleAt, showHidden)}</mark>`;
      pos = m.end;
    }
    html += renderPlain(text.slice(pos), pos, invisibleAt, showHidden);

    const el = $("highlighted");
    el.innerHTML = html;
    el.classList.toggle("is-code", r.input.mode === "code");
  }

  // ---------------------------------------------------------------------
  // Flag navigation (Prev / Next, category cards, keyboard n / p)
  // ---------------------------------------------------------------------
  function flagElements() {
    const all = [...$("highlighted").querySelectorAll("[data-flag]")];
    return flagFilter ? all.filter((el) => el.dataset.cat === flagFilter) : all;
  }

  function flagReason(el) {
    if (el.dataset.tip) return el.dataset.tip;
    const hit = currentResult.hits.find((h) => h.category === "hidden" && h.start === Number(el.dataset.start));
    return hit ? `${CATEGORIES.hidden.label} · ${hit.note.replace(". ", ".\n")}` : `${CATEGORIES.hidden.label} · ${el.title}`;
  }

  function updateFlagNav() {
    const flags = flagElements();
    const n = flags.length;
    $("flag-prev").disabled = $("flag-next").disabled = n === 0;
    $("flag-count").textContent = n === 0 ? "No flags" : flagIndex < 0 ? `${n} flag${n === 1 ? "" : "s"}` : `${flagIndex + 1} of ${n}`;

    const filter = $("flag-filter");
    filter.hidden = !flagFilter;
    if (flagFilter) {
      filter.style.setProperty("--c", CATEGORIES[flagFilter].color);
      filter.querySelector("span").textContent = CATEGORIES[flagFilter].label;
    }

    document.querySelectorAll("#categories .cat").forEach((c) => c.classList.toggle("active", c.dataset.cat === flagFilter));

    $("highlighted").querySelectorAll(".flag-active").forEach((el) => el.classList.remove("flag-active"));
    const detail = $("flag-detail");
    const current = flags[flagIndex];
    if (!current) {
      detail.hidden = true;
      return;
    }
    current.classList.add("flag-active");
    const cat = current.dataset.cat;
    const [head, ...rest] = flagReason(current).split("\n");
    detail.hidden = false;
    detail.style.setProperty("--c", CATEGORIES[cat].color);
    detail.innerHTML = `<strong>${escapeHtml(head)}</strong>${rest.length ? `<br>${escapeHtml(rest.join(" "))}` : ""}`;
  }

  function stepFlag(delta) {
    const flags = flagElements();
    if (!flags.length) return;
    flagIndex = flagIndex < 0 ? (delta > 0 ? 0 : flags.length - 1) : (flagIndex + delta + flags.length) % flags.length;
    updateFlagNav();
    flags[flagIndex].scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
  }

  /** Clicking a category card: show that category's highlights and jump to the first (or next) one. */
  function focusCategory(key) {
    if (flagFilter === key) return stepFlag(1);
    flagFilter = key;
    flagIndex = -1;
    if (hiddenCategories.delete(key)) renderLegend();
    renderHighlighted(currentText, currentResult);
    stepFlag(1);
  }

  function clearFlagFilter() {
    const current = flagElements()[flagIndex];
    flagFilter = null;
    renderHighlighted(currentText, currentResult);
    // Keep the same highlight selected, now counted among all flags
    flagIndex = current ? flagElements().findIndex((el) => el.dataset.start === current.dataset.start && el.dataset.cat === current.dataset.cat) : -1;
    updateFlagNav();
  }

  // ---------------------------------------------------------------------
  // Breakdown, paragraphs, sentences, matches
  // ---------------------------------------------------------------------
  function renderBreakdown(r) {
    $("breakdown").innerHTML = r.score.breakdown
      .map((b) => {
        const pct = (b.points / b.max) * 100;
        return `
        <tr class="${b.applies ? "" : "na"}">
          <td><strong>${escapeHtml(b.label)}</strong></td>
          <td>${escapeHtml(b.value)}</td>
          <td class="points">
            ${b.applies ? `<span class="bar"><span style="width:${pct}%"></span></span> ${b.points} / ${b.max}` : `<span class="muted">n/a</span>`}
          </td>
          <td class="muted small">${escapeHtml(b.explain)}</td>
        </tr>`;
      })
      .join("") +
      `<tr class="total"><td colspan="2"><strong>Total</strong> (capped at 100)</td><td class="points"><strong>${r.score.total}</strong></td><td></td></tr>`;
  }

  function renderParagraphs(r) {
    if (r.paragraphs.length < 2) {
      $("paragraphs").innerHTML = `<p class="muted">Needs at least two prose paragraphs.</p>`;
      return;
    }
    const maxDensity = Math.max(4, ...r.paragraphs.map((p) => p.density));
    $("paragraphs").innerHTML = r.paragraphs
      .map(
        (p) => `
        <div class="para-row" title="${escapeHtml(p.preview)}…">
          <span class="para-idx">¶${p.index}</span>
          <span class="bar wide"><span style="width:${(p.density / maxDensity) * 100}%"></span></span>
          <span class="para-val">${p.density}</span>
          <span class="para-words muted small">${p.words} words</span>
        </div>`
      )
      .join("");
  }

  function renderSentences(r) {
    const top = r.sentences.filter((s) => s.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, 8);
    $("sentences").innerHTML = top.length
      ? top
          .map(
            (s) => `
            <li>
              <span class="sent-text">${escapeHtml(s.text.length > 220 ? s.text.slice(0, 220) + "…" : s.text)}</span>
              <span class="chips">${[...new Set(s.patterns)].map((p) => `<span class="chip">${escapeHtml(p)}</span>`).join("")}
                <span class="muted small">weight ${s.weight}</span></span>
            </li>`
          )
          .join("")
      : `<p class="muted">No sentence matched a phrase rule.</p>`;
  }

  function renderMatches(r) {
    const groups = new Map();
    for (const h of r.hits) {
      if (!groups.has(h.patternId)) groups.set(h.patternId, { ...h, count: 0, examples: new Set() });
      const g = groups.get(h.patternId);
      g.count++;
      if (g.examples.size < 3) g.examples.add(h.text.length > 60 ? h.text.slice(0, 60) + "…" : h.text);
    }
    const rows = [...groups.values()].sort((a, b) => b.count * b.weight - a.count * a.weight || b.count - a.count);
    $("matches").innerHTML = rows.length
      ? rows
          .map(
            (g) => `
            <tr>
              <td title="${escapeHtml(g.note)}"><code>${escapeHtml(g.patternId)}</code></td>
              <td><span class="dot" ${catStyle(g.category)}></span>${escapeHtml(CATEGORIES[g.category].label)}</td>
              <td>${g.count}</td>
              <td>${g.weight || "—"}</td>
              <td class="small">${[...g.examples].map((e) => `“${escapeHtml(e)}”`).join(", ")}</td>
            </tr>`
          )
          .join("")
      : `<tr><td colspan="5" class="muted">No matches.</td></tr>`;
  }

  // ---------------------------------------------------------------------
  // Unicode, metrics
  // ---------------------------------------------------------------------
  const KIND_INFO = {
    hidden: ["Invisible", "Can carry hidden data, tracking marks or prompt-injection text."],
    bidi: ["Direction control", "Can make text display in a different order than it is stored."],
    space: ["Unusual space", "Common from word processors and PDFs; some AI tools output narrow no-break spaces."],
    typography: ["Typography", "Normal in edited text. Listed for context only."],
  };

  function renderUnicode(r) {
    const u = r.unicode;
    $("decoded").innerHTML = u.decoded
      .map(
        (d) => `<div class="alert"><strong>Hidden text decoded</strong> (${escapeHtml(d.method)}):
          <code class="decoded">${escapeHtml(d.text)}</code></div>`
      )
      .join("");

    if (!u.findings.length) {
      $("unicode").innerHTML = `<p class="muted">No unusual characters found.</p>`;
      return;
    }
    $("unicode").innerHTML = `
      <table>
        <thead><tr><th>Character</th><th>Code</th><th>Type</th><th>Count</th></tr></thead>
        <tbody>${u.findings
          .map(
            (f) => `
            <tr class="kind-${f.kind}">
              <td>${escapeHtml(f.name)}</td>
              <td><code>${escapeHtml(f.codePoint)}</code></td>
              <td title="${escapeHtml(KIND_INFO[f.kind][1])}">${KIND_INFO[f.kind][0]}</td>
              <td>${f.count}</td>
            </tr>`
          )
          .join("")}</tbody>
      </table>`;
  }

  function renderMetrics(r) {
    $("metrics").innerHTML = r.metrics
      .map(
        (m) => `<tr><th>${escapeHtml(m.label)}</th><td>${escapeHtml(m.value)}</td><td class="muted small">${escapeHtml(m.note || "")}</td></tr>`
      )
      .join("");
  }

  // ---------------------------------------------------------------------
  // Static content: samples, rule catalogue
  // ---------------------------------------------------------------------
  function renderSamples() {
    $("samples").innerHTML =
      `<span class="muted small">Try:</span>` +
      Object.entries(SAMPLES)
        .map(([key, s]) => `<button type="button" class="btn small" data-sample="${key}">${escapeHtml(s.label)}</button>`)
        .join("");
  }

  function renderCatalogue() {
    $("catalogue").innerHTML = Object.entries(CATEGORIES)
      .filter(([key]) => !SCORED_SEPARATELY.has(key))
      .map(([key, c]) => {
        const rows = PATTERNS.filter((p) => p.category === key)
          .map(
            (p) => `
            <tr>
              <td><code>${escapeHtml(p.id)}</code></td>
              <td>${p.weight}</td>
              <td>${p.scope}</td>
              <td><code class="regex">${escapeHtml(p.regex.source)}</code></td>
              <td class="small">${escapeHtml(p.note)}</td>
            </tr>`
          )
          .join("");
        return `<tr class="group" ${catStyle(key)}><td colspan="5"><span class="dot"></span><strong>${escapeHtml(c.label)}</strong>: <span class="muted">${escapeHtml(c.description)}</span></td></tr>${rows}`;
      })
      .join("");
  }

  function exportJson() {
    if (!currentResult) return;
    const report = { generatedAt: new Date().toISOString(), text: currentText, result: currentResult };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ai-fingerprint-report-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ---------------------------------------------------------------------
  // Wire up events
  // ---------------------------------------------------------------------
  $("input").addEventListener("input", scheduleRun);
  $("clear-btn").addEventListener("click", () => {
    $("input").value = "";
    run();
    $("input").focus();
  });
  $("export-btn").addEventListener("click", exportJson);
  $("samples").addEventListener("click", (e) => {
    const key = e.target.closest("[data-sample]")?.dataset.sample;
    if (!key) return;
    $("input").value = SAMPLES[key].text;
    run();
  });
  $("legend").addEventListener("click", (e) => {
    const key = e.target.closest("[data-cat]")?.dataset.cat;
    if (!key) return;
    hiddenCategories.has(key) ? hiddenCategories.delete(key) : hiddenCategories.add(key);
    if (hiddenCategories.has(flagFilter)) flagFilter = null;
    renderLegend();
    if (currentResult) {
      renderHighlighted(currentText, currentResult);
      flagIndex = -1;
      updateFlagNav();
    }
  });
  $("categories").addEventListener("click", (e) => {
    const key = e.target.closest("[data-cat]:not(:disabled)")?.dataset.cat;
    if (key && currentResult) focusCategory(key);
  });
  $("flag-prev").addEventListener("click", () => stepFlag(-1));
  $("flag-next").addEventListener("click", () => stepFlag(1));
  $("flag-filter").addEventListener("click", clearFlagFilter);
  $("highlighted").addEventListener("click", (e) => {
    // Clicking a highlight selects it, so Next / Prev continue from there.
    const el = e.target.closest("[data-flag]");
    if (!el) return;
    if (!flagElements().includes(el)) flagFilter = null; // clicked outside the navigated category
    flagIndex = flagElements().indexOf(el);
    updateFlagNav();
  });
  document.addEventListener("keydown", (e) => {
    if (!currentResult || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest("textarea, input, select, [contenteditable]")) return;
    if (e.key === "n" || e.key === "j") stepFlag(1);
    else if (e.key === "p" || e.key === "k") stepFlag(-1);
    else if (e.key === "Escape" && flagFilter) clearFlagFilter();
  });

  $("version").textContent = "v" + VERSION;
  renderSamples();
  renderCatalogue();
  // index.html#sample=essay opens with a sample loaded (handy for demos and testing)
  const sampleFromHash = new URLSearchParams(location.hash.slice(1)).get("sample");
  if (SAMPLES[sampleFromHash]) $("input").value = SAMPLES[sampleFromHash].text;
  run();
})();
