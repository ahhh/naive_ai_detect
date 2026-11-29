/*
 * patterns.js — the fingerprint database.
 *
 * This file is pure data: every phrase or code habit the detector looks for
 * lives here, so you can review, edit or delete rules without touching the
 * engine. Each rule has:
 *
 *   id        unique name, shown in the UI and the JSON report
 *   category  one of the CATEGORIES keys below
 *   weight    how much one match counts (0.5 = weak hint … 6 = near-certain)
 *   scope     "prose" (normal text), "code" (code blocks / pasted code) or "any"
 *   regex     the pattern; must have the g flag. Write apostrophes as a plain '
 *             because the engine converts curly quotes (’ “ ”) to straight ones.
 *   note      plain-English reason the rule exists
 *
 * IMPORTANT: these are heuristics collected from public discussion of AI
 * writing "tells", not a trained or validated model. Humans use every one of
 * these phrases. A single match means very little; many matches across a
 * document are more interesting.
 */
(function (root) {
  "use strict";

  const CATEGORIES = {
    generic: {
      label: "Generic AI phrasing",
      color: "#e0a800",
      description: "Phrases widely reported across many chatbots (\"delve\", \"in today's fast-paced world\", \"as an AI\").",
    },
    gpt: {
      label: "ChatGPT-associated",
      color: "#1f9e89",
      description: "Phrases reported as over-used by OpenAI GPT models. Model habits change between releases.",
    },
    claude: {
      label: "Claude-associated",
      color: "#d9622b",
      description: "Phrases reported as over-used by Anthropic Claude models. Model habits change between releases.",
    },
    agentic: {
      label: "Assistant / agent language",
      color: "#8e44d6",
      description: "How chat assistants and coding agents talk about their own work. It cannot prove any action was actually performed.",
    },
    code: {
      label: "AI-style code habits",
      color: "#2f7fe0",
      description: "Habits common in generated code: step-by-step comments, placeholder keys, emoji log lines, demo caveats.",
    },
    structure: {
      label: "Structural patterns",
      color: "#7b8794",
      description: "Lists of three, em dashes and repeated sentence openers. Highlighted for context; scored separately (see breakdown).",
    },
    hidden: {
      label: "Hidden characters",
      color: "#d64545",
      description: "Invisible characters, text-direction controls and unusual spaces. They can carry hidden messages, tracking marks or prompt-injection text. Scored separately (see breakdown).",
    },
  };

  // Shared note for rules taken from the project brief, which cites
  // Graphite's "AI Tells" corpus study. We have not re-verified those numbers.
  const BRIEF =
    "Listed in the project brief's summary of Graphite's 'AI Tells' corpus study. Corpus-specific frequency, not proof of authorship; not independently verified here.";

  const BRITISH =
    "British spelling. Added because Claude has been observed mixing British spellings into otherwise American text. Unvalidated, and it also flags every UK, Australian, Indian and other Commonwealth writer, so the weight is kept low.";

  const rule = (id, category, weight, scope, regex, note) => ({ id, category, weight, scope, regex, note });

  const PATTERNS = [
    // ------------------------------------------------------------------
    // Generic AI phrasing
    // ------------------------------------------------------------------
    rule("as-an-ai", "generic", 6, "any", /\bas an ai(?: language model| assistant| model)?\b/giu,
      "The model describing itself as an AI. Usually left in by accident; the strongest single phrase."),
    rule("knowledge-cutoff", "generic", 5, "any", /\b(?:my (?:knowledge|training)(?: data)? cut-?off|as of my last (?:update|training))\b/giu,
      "References to a training cutoff are almost exclusively chatbot output."),
    rule("no-real-time", "generic", 3, "prose", /\bI (?:don't|do not) have (?:access to )?(?:real-time|personal (?:opinions|experiences|feelings)|the ability to browse)\b/giu,
      "Standard chatbot disclaimer."),
    rule("delve", "generic", 2, "prose", /\bdelv(?:e|es|ed|ing)\b/giu,
      "'Delve' became the best-known marker of 2023–2024 chatbot text."),
    rule("tapestry", "generic", 2, "prose", /\btapestry\b/giu,
      "Common chatbot metaphor ('a rich tapestry of …')."),
    rule("testament-to", "generic", 2, "prose", /\btestament to\b/giu,
      "Common chatbot phrasing ('a testament to …')."),
    rule("important-to-note", "generic", 2, "prose", /\bit(?:'s| is) (?:important|worth|crucial|essential) (?:to note|noting|to remember|to consider|to understand)\b/giu,
      "Filler qualification typical of assistant answers."),
    rule("todays-world", "generic", 2, "prose", /\bin today's (?:[\w-]+ ){1,2}(?:world|landscape|age|era|environment)\b/giu,
      "Stock essay opener heavily associated with generated text."),
    rule("evolving-landscape", "generic", 2, "prose", /\bever-(?:evolving|changing) (?:landscape|world|field)\b/giu,
      "Stock phrase."),
    rule("navigate-complexities", "generic", 2, "prose", /\bnavigat(?:e|es|ing) the (?:complexities|intricacies|nuances|challenges)\b/giu,
      "Stock phrase."),
    rule("unlock-potential", "generic", 2, "prose", /\b(?:unlock|unleash|harness)(?:es|ed|ing|s)? the (?:full )?(?:power|potential)\b/giu,
      "Marketing-style stock phrase."),
    rule("embark-journey", "generic", 2, "prose", /\bembark(?:s|ed|ing)? on an? (?:\w+ )?journey\b/giu,
      "Stock phrase."),
    rule("crucial-role", "generic", 1, "prose", /\bplays? an? (?:crucial|pivotal|vital|key|significant|critical|essential) role\b/giu,
      "Common in generated explanatory text, but also in ordinary formal writing."),
    rule("not-only-but-also", "generic", 1, "prose", /\bnot only\b[^.!?]{1,80}?\bbut also\b/giu,
      "Balanced construction favoured by chatbots."),
    rule("whether-youre", "generic", 1, "prose", /\bwhether you're an? [^.!?]{1,40}? or\b/giu,
      "Audience-widening phrase ('Whether you're a beginner or an expert …')."),
    rule("realm-of", "generic", 1, "prose", /\b(?:in|into|within) the realm of\b/giu,
      "Stock phrase."),
    rule("in-conclusion", "generic", 1, "prose", /^\s*(?:in conclusion|in summary|to sum up|to summari[sz]e|ultimately),/gimu,
      "Explicit summary signpost at the start of a paragraph."),
    rule("hope-this-helps", "generic", 2, "prose", /\bI hope this (?:helps|clarifies|gives you)\b/giu,
      "Chat sign-off."),
    rule("buzzwords", "generic", 0.5, "prose", /\b(?:seamless(?:ly)?|robust|leverag(?:e|es|ed|ing)|holistic|multifaceted|pivotal|paramount|unparalleled|game-?changer|cutting-edge|streamlin(?:e|es|ed|ing))\b/giu,
      "Buzzwords over-represented in generated text. Very weak on their own; common in business writing."),

    // ------------------------------------------------------------------
    // ChatGPT-associated
    // ------------------------------------------------------------------
    rule("rather-than-relying", "gpt", 2, "prose", /\brather than relying\b/giu, BRIEF),
    rule("not-simply", "gpt", 1, "prose", /\bnot simply\b/giu, BRIEF),
    rule("another-dimension", "gpt", 2, "prose", /\banother dimension\b/giu, BRIEF),
    rule("together-these", "gpt", 1.5, "prose", /\btogether,? these\b/giu, BRIEF),
    rule("dependable", "gpt", 1, "prose", /\bdependab(?:le|ility)\b/giu, BRIEF),
    rule("meaningful", "gpt", 1, "prose", /\bmeaningful(?:ly)?\b/giu, BRIEF),
    rule("eager-opener", "gpt", 2, "prose", /^\s*(?:certainly|absolutely|of course|sure)[!,.]/gimu,
      "Eager one-word reply opener ('Certainly! Here's …')."),
    rule("heres-a-breakdown", "gpt", 2, "prose", /\bhere's (?:a|an|the) (?:quick |brief |detailed |step-by-step )?(?:breakdown|overview|rundown)\b/giu,
      "Common framing at the start of a ChatGPT answer."),
    rule("lets-dive", "gpt", 2, "prose", /\blet's (?:dive|delve|break (?:it|this) down|explore|unpack)\b/giu,
      "Common transition in ChatGPT answers."),
    rule("dive-into", "gpt", 1, "prose", /(?<!let's )\bdiv(?:e|ing) (?:deep(?:er)? )?into\b/giu,
      "'Dive into' metaphor."),
    rule("key-takeaways", "gpt", 1.5, "prose", /\bkey takeaways?\b/giu,
      "Summary heading common in ChatGPT answers."),
    rule("feel-free", "gpt", 1.5, "prose", /\bfeel free to\b/giu,
      "Chat sign-off ('Feel free to ask …')."),
    rule("in-essence", "gpt", 1.5, "prose", /\bin essence\b/giu,
      "Summarising signpost."),

    // ------------------------------------------------------------------
    // Claude-associated
    // ------------------------------------------------------------------
    rule("this-matters", "claude", 2, "prose", /\bthis matters\b/giu, BRIEF),
    rule("looking-ahead", "claude", 1.5, "prose", /\blooking ahead,? the\b/giu, BRIEF),
    rule("rather-than-simply", "claude", 2, "prose", /\brather than simply\b/giu, BRIEF),
    rule("another-layer", "claude", 2, "prose", /\badds? another layer\b/giu, BRIEF),
    rule("what-comes-next", "claude", 1.5, "prose", /\bwhat comes next\b/giu, BRIEF),
    rule("thoughtful", "claude", 1, "prose", /\bthoughtful(?:ly)?\b/giu, BRIEF),
    rule("in-practice", "claude", 1, "prose", /\bin practice,/giu, BRIEF),
    rule("genuinely", "claude", 1, "prose", /\bgenuine(?:ly)?\b/giu,
      "Intensifier often reported in Claude output."),
    rule("heres-the-thing", "claude", 1.5, "prose", /\bhere's the (?:thing|catch|key (?:point|insight))\b/giu,
      "Conversational pivot."),
    rule("worth-flagging", "claude", 1.5, "prose", /\bworth (?:flagging|calling out|being clear about)\b/giu,
      "Hedged-emphasis phrase often reported in Claude output."),
    rule("happy-to", "claude", 1.5, "prose", /\bI'd be (?:happy|glad) to\b/giu,
      "Polite assistant offer."),
    rule("short-answer", "claude", 1.5, "prose", /^\s*(?:\*\*)?(?:the )?short (?:answer|version)(?:\*\*)?:/gimu,
      "'Short answer:' opener."),

    // British spellings. Claude has been seen using these ("favoured",
    // "normalised", "capitalised") even when the rest of the text is American.
    // Low weight because every UK/Commonwealth writer uses them too. The word
    // lists are explicit stems to avoid words that end the same way in both
    // spellings (advise, exercise, surprise, analysis, hour, four …).
    rule("british-ise", "claude", 0.5, "any",
      /\b(?:organi|recogni|reali|prioriti|summari|optimi|minimi|maximi|categori|normali|capitali|characteri|utili|standardi|speciali|customi|initiali|finali|visuali|apologi|critici|memori|authori|synchroni|centrali|personali|moderni|stabili|emphasi)s(?:e|es|ed|ing|ation|ations)\b|\banalys(?:e|ed|ing)\b/giu,
      BRITISH),
    rule("british-our", "claude", 0.5, "any",
      /\b(?:col|fav|behavi|hon|lab|neighb|flav|hum|rum|harb|endeav|vap|cand|sav|arm|od|rig|vig|val|parl)our(?:s|ed|ing|ite|ites|able|ably|ful|er|ers|hood)?\b/giu,
      BRITISH),
    rule("british-re", "claude", 0.5, "any",
      /\b(?:cent|theat|fib|lit|calib|somb|spect|lust|meag)re(?:s|d)?\b/giu,
      BRITISH),
    rule("british-ence-ogue", "claude", 0.5, "any",
      /\b(?:defen|offen|preten|licen)ces?\b|\b(?:catalogu|analogu)e(?:s|d)?\b/giu,
      BRITISH),
    rule("british-double-l", "claude", 0.5, "any",
      /\b(?:travel|cancel|model|label|level|fuel|signal|counsel|marvel|total|channel)l(?:ed|ing|er|ers)\b/giu,
      BRITISH),
    rule("british-other", "claude", 0.5, "any",
      /\b(?:whilst|amongst|programmes?|cheques?|tyres?|aluminium|fulfils?|enrols?|aeroplanes?|manoeuvres?|sceptic(?:al|ism)?|storeys?|plough(?:s|ed|ing)?)\b/giu,
      BRITISH),

    // ------------------------------------------------------------------
    // Assistant / agent language
    // ------------------------------------------------------------------
    rule("task-acceptance", "agentic", 2, "prose", /\bhere's (?:what I'll do|my plan|the plan|how I'll approach)\b/giu,
      "Task acceptance: the assistant announcing a plan."),
    rule("planning-narration", "agentic", 1.5, "prose", /\b(?:(?:I'll|I will|let me) (?:first|start by|begin by|now)|(?:first|next|now|then),? (?:I'll|let me))\b/giu,
      "Planning narration ('I'll first check …', 'Now let me …')."),
    rule("task-completion", "agentic", 2, "prose", /\bI've (?:implemented|updated|added|created|fixed|made|refactored|completed|removed|renamed|written|wired)\b/giu,
      "Completion report. Describes work; does not prove it happened."),
    rule("verification-claim", "agentic", 2, "prose", /\bI've (?:verified|confirmed|tested|double-checked|ensured)\b/giu,
      "Verification claim. Cannot be checked from text alone."),
    rule("scope-summary", "agentic", 2, "prose", /\b(?:here's (?:what I changed|what changed|a summary of (?:the )?changes)|summary of changes)\b/giu,
      "Change summary typical of coding agents."),
    rule("handoff", "agentic", 2, "prose", /\b(?:if you'd like,? I can|let me know if you(?:'d like| want| have| need)|would you like me to|want me to|I can also)\b/giu,
      "Conversational hand-off at the end of a reply."),
    rule("corrective-framing", "agentic", 2, "prose", /\b(?:(?:it's|this is|that's) not|(?:this|it|that) isn't) (?:just |only |about )?[^.!?;\n]{1,40}?[,;:—–] ?(?:it's|this is|that's)\b/giu,
      "'It's not X — it's Y' contrast, a frequently noted assistant rhetorical habit."),
    rule("importance-framing", "agentic", 2, "prose", /\b(?:this is|here's) where (?:things|it) gets? (?:interesting|tricky|important)\b/giu,
      "Importance framing ('This is where things get interesting')."),
    rule("artificial-candor", "agentic", 1.5, "prose", /\b(?:my honest (?:take|assessment|opinion|answer)\b|to be (?:completely )?(?:honest|candid|transparent)\b|candidly,|honestly,)/giu,
      "Candour framing ('Here's my honest take')."),
    rule("affirmation", "agentic", 2, "prose", /\b(?:(?:that's|you're) (?:exactly|absolutely) right|great (?:question|catch|point)|excellent (?:question|point))\b/giu,
      "Over-affirmation of the person being answered."),
    rule("structured-delivery", "agentic", 1.5, "prose", /^\s*(?:#{1,4}\s*|\*\*)(?:summary|tl;dr|next steps|key (?:changes|findings|points)|findings|overview|what (?:changed|I did))\b/gimu,
      "Report-style headings (Summary → Findings → Next steps)."),

    // ------------------------------------------------------------------
    // AI-style code habits (checked inside code only)
    // ------------------------------------------------------------------
    rule("step-comments", "code", 2, "code", /(?:#|\/\/)\s*step \d+/giu,
      "Numbered 'Step 1 / Step 2' comments are a classic tutorial-style generation habit."),
    rule("example-usage", "code", 2, "code", /(?:#|\/\/)\s*(?:example usage|usage example|example:)/giu,
      "'# Example usage' block at the end of a snippet."),
    rule("narrating-comments", "code", 0.75, "code", /(?:#|\/\/) (?:initialize|create|define|import|set up|check if|loop (?:through|over)|iterate (?:through|over)|return the|calculate the|get the|add the|update the) /giu,
      "Comments that restate the next line ('# Initialize the list')."),
    rule("this-function", "code", 1, "code", /(?:#|\/\/|\/\*\*?|""")\s*(?:this|the following) (?:function|method|class|code|script|snippet) /giu,
      "Comments that introduce code in the third person ('This function …')."),
    rule("docstring-sections", "code", 0.5, "code", /^\s*(?:Args|Returns|Raises|Parameters):\s*$/gimu,
      "Fully filled-in docstring sections on every function. Also good human practice — weak."),
    rule("placeholder-secret", "code", 2, "code", /\b(?:your[_-]?(?:api[_-]?key|token|password|secret|username)(?:[_-]?here)?|replace with your)\b/giu,
      "Placeholder credentials ('your_api_key_here')."),
    rule("emoji-logs", "code", 2, "code", /(?:print|console\.log|console\.error|log(?:ger)?\.\w+|echo)\s*\(?[^\n]{0,40}?\p{Extended_Pictographic}/giu,
      "Emoji in log or print statements (✅ 🚀 ❌)."),
    rule("generic-error-print", "code", 1.5, "code", /(?:except Exception as \w+:\s*\n\s*print\(f?["']Error|catch\s*\(\s*\w+\s*\)\s*\{\s*console\.error\(["'`]Error)/giu,
      "Catch-all error handler that just prints 'Error: …'."),
    rule("demo-caveat", "code", 2, "any", /\b(?:in a real(?:-world)? (?:application|implementation|scenario|project)|for (?:demonstration|illustration) purposes|in production,? you (?:would|should|might))\b/giu,
      "Caveat that the code is a demo ('In a real application you would …')."),
    rule("todo-implement", "code", 2, "code", /\bTODO:? (?:implement|add|replace) (?:the )?(?:actual|real|your)\b/giu,
      "Placeholder TODO left by a generator."),
  ];

  // ------------------------------------------------------------------
  // American counterparts of the british-* rules above. These are NOT scored
  // on their own (American spelling is the default for most writers). The
  // engine only uses them to spot texts that MIX British and American
  // spelling, which a consistent human writer rarely does. Words where British
  // English uses the same spelling (license as a verb, program for software,
  // among, while, tire …) are deliberately left out.
  // ------------------------------------------------------------------
  const AMERICAN_SPELLINGS = [
    { id: "american-ize", regex: /\b(?:organi|recogni|reali|prioriti|summari|optimi|minimi|maximi|categori|normali|capitali|characteri|utili|standardi|speciali|customi|initiali|finali|visuali|apologi|critici|memori|authori|synchroni|centrali|personali|moderni|stabili|emphasi)z(?:e|es|ed|ing|ation|ations)\b|\banalyz(?:e|es|ed|ing)\b/giu },
    { id: "american-or", regex: /\b(?:col|fav|behavi|hon|lab|neighb|flav|hum|rum|harb|endeav|vap|cand|sav|arm|od|rig|vig|val|parl)or(?:s|ed|ing|ite|ites|able|ably|ful|er|ers|hood)?\b/giu },
    { id: "american-er", regex: /\b(?:cent|theat|fib|lit|calib|somb|spect|lust|meag)er(?:s|ed)?\b/giu },
    { id: "american-ense-og", regex: /\b(?:defen|offen|preten)ses?\b|\b(?:catalog|analog)(?:s|ed|ing)?\b/giu },
    { id: "american-single-l", regex: /\b(?:travel|cancel|model|label|level|fuel|signal|counsel|marvel|total|channel)(?:ed|ing|er|ers)\b/giu },
    { id: "american-other", regex: /\b(?:aluminum|fulfills?|fulfillment|enrolls?|enrollment|airplanes?|maneuver(?:s|ed|ing)?|skeptic(?:al|ism)?|plow(?:s|ed|ing)?)\b/giu },
  ];

  const api = { CATEGORIES, PATTERNS, AMERICAN_SPELLINGS };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AIDetectPatterns = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
