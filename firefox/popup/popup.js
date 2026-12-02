"use strict";

/*
 * LexiBox — popup logic (EN → FA translator + vocabulary keeper)
 *
 * Design notes:
 *  - Vanilla JS only, no frameworks, no remote code. The only network calls
 *    go to the hosts whitelisted in manifest.json.
 *  - Translation lives in shared/translate-core.js (self.LexiBoxTranslate) so
 *    the popup and the background page (right-click bubble) share one
 *    provider list: google-gtx, google-dict and mymemory, raced in parallel.
 *    The direction is auto-detected, so BOTH English and Persian input work:
 *    EN→FA and FA→EN (the result card shows an EN→FA / FA→EN chip).
 *  - Pronunciation chain (no IPA is fetched or stored anymore):
 *      1. Google Translate TTS voice for ENGLISH words (translate_tts) —
 *         the same voice Google Translate itself uses; the URL is
 *         deterministic, so no lookup is needed at all. (Google's TTS
 *         endpoint has no Persian voice — verified HTTP 400 for tl=fa.)
 *      2. built-in speech synthesis (en-US / fa-IR) — always the fallback,
 *         and the PRIMARY voice for Persian words.
 *  - Anything that comes from the user or an API is inserted with
 *    textContent / createElement ONLY; innerHTML is used exclusively for the
 *    static icon constants below.
 *  - All storage and network access is wrapped so failures degrade gracefully
 *    and never crash the popup.
 *  - The list lives in browser.storage.sync under the key "words" (Firefox
 *    Account sync); on quota errors it transparently falls back to
 *    browser.storage.local.
 *  - Translation runs LIVE while typing (debounced); the Translate button /
 *    Enter key simply skips the debounce wait. A sequence token makes stale
 *    responses harmless, so rapid typing can never mix up results.
 */

(() => {
  /* ====================================================================
   * Constants
   * ==================================================================== */

  const STORAGE_KEY = "words";            // storage.sync / storage.local key
  const SAVE_DEBOUNCE_MS = 300;           // coalesce rapid edits into one write
  const DELETE_CONFIRM_MS = 3000;         // two-step delete confirmation window
  const TOAST_MS = 2600;                  // toast visibility
  const LIVE_TRANSLATE_DEBOUNCE_MS = 450; // wait after the last keystroke
  const TTS_MAX_CHARS = 180;              // Google TTS accepts ~200 characters

  const GOOGLE_TTS_URL = "https://translate.google.com/translate_tts";

  /* ====================================================================
   * Inline SVG icons (no icon libraries, no external requests).
   * These strings are static and trusted; nothing dynamic is interpolated.
   * ==================================================================== */

  const ICONS = Object.freeze({
    speaker: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>',
    trash: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>',
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
    check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>'
  });

  /* ====================================================================
   * DOM handles
   * ==================================================================== */

  const $ = (id) => document.getElementById(id);

  const tabTranslate = $("tab-translate");
  const tabList = $("tab-list");
  const listCount = $("list-count");
  const panelTranslate = $("panel-translate");
  const panelList = $("panel-list");

  const translateForm = $("translate-form");
  const wordInput = $("word-input");
  const translateBtn = $("translate-btn");

  const resultCard = $("result-card");
  const resultSkeleton = $("result-skeleton");
  const resultContent = $("result-content");
  const resultWord = $("result-word");
  const resultDir = $("result-dir");
  const resultFa = $("result-fa");
  const speakBtn = $("speak-btn");
  const addBtn = $("add-btn");
  const resultError = $("result-error");
  const errorDetailEl = $("result-error-detail");

  const searchInput = $("search-input");
  const exportBtn = $("export-btn");
  const wordListEl = $("word-list");
  const noResults = $("no-results");
  const noMatchTerm = $("no-match-term");
  const emptyState = $("empty-state");

  const toastEl = $("toast");

  /* ====================================================================
   * State
   * ==================================================================== */

  let words = [];                 // array of record objects (see sanitizeRecord)
  let currentResult = null;       // { word, wordLower, meaningFa }
  let cardState = "hidden";       // "hidden" | "loading" | "updating" | "result" | "error"
  let saveTimer = null;           // pending debounced storage write
  let toastTimer = null;
  let quotaFallbackNotified = false;   // show the local-fallback notice once
  let activeAudio = null;              // HTMLAudioElement currently playing
  let playSequence = 0;                // token that invalidates stale playbacks
  let translateSeq = 0;                // token that invalidates stale translations
  let liveTimer = null;                // pending debounced live translation
  let searchQuery = "";                // current word-list filter text

  /* ====================================================================
   * Storage layer
   * ==================================================================== */

  const browserGlobal = typeof browser !== "undefined" ? browser : null;
  const hasBrowserStorage = !!(
    browserGlobal &&
    browserGlobal.storage &&
    browserGlobal.storage.sync &&
    browserGlobal.storage.local
  );

  // In-memory shim used only when the page runs outside Firefox (design
  // previews). Inside Firefox this is never touched.
  const memoryAreas = hasBrowserStorage ? null : { sync: new Map(), local: new Map() };

  function areaGet(areaName, key) {
    if (hasBrowserStorage) return browserGlobal.storage[areaName].get(key);
    const map = memoryAreas[areaName];
    return Promise.resolve(
      map.has(key) ? { [key]: map.get(key) } : {}
    );
  }

  function areaSet(areaName, payload) {
    if (hasBrowserStorage) return browserGlobal.storage[areaName].set(payload);
    const map = memoryAreas[areaName];
    for (const [k, v] of Object.entries(payload)) map.set(k, v);
    return Promise.resolve();
  }

  /**
   * Normalize any incoming object (storage record) into the canonical record
   * model: { word, wordLower, meaningFa, addedAt }. Old records that still
   * carry an "ipa" field are silently cleaned; unknown fields are dropped.
   * Returns null when the item is invalid.
   */
  function sanitizeRecord(item) {
    if (!item || typeof item !== "object") return null;
    const word = typeof item.word === "string" ? item.word.trim() : "";
    const meaningFa = typeof item.meaningFa === "string" ? item.meaningFa.trim() : "";
    if (!word || !meaningFa) return null;
    const wordLower = word.toLowerCase(); // always recomputed, never trusted
    const addedAt = typeof item.addedAt === "string" && item.addedAt
      ? item.addedAt
      : new Date().toISOString();
    return { word, wordLower, meaningFa, addedAt };
  }

  /** Load the list: storage.sync first, storage.local as fallback. */
  async function loadWords() {
    try {
      let list = null;
      try {
        const stored = await areaGet("sync", STORAGE_KEY);
        list = stored ? stored[STORAGE_KEY] : null;
      } catch (err) {
        /* sync read failed — try local below */
      }
      if (!Array.isArray(list)) {
        try {
          const storedLocal = await areaGet("local", STORAGE_KEY);
          list = storedLocal ? storedLocal[STORAGE_KEY] : null;
        } catch (err) {
          list = null;
        }
      }
      words = Array.isArray(list) ? list.map(sanitizeRecord).filter(Boolean) : [];
    } catch (err) {
      words = []; // storage errors must never crash the popup
    }
  }

  /** Debounced write — rapid edits collapse into a single storage call. */
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistWords, SAVE_DEBOUNCE_MS);
  }

  /** Write immediately if a debounced save is still pending (popup closing). */
  function flushPendingSave() {
    if (saveTimer === null) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    persistWords();
  }

  async function persistWords() {
    saveTimer = null;
    const payload = { [STORAGE_KEY]: words };
    try {
      await areaSet("sync", payload);
    } catch (err) {
      // Quota exceeded (or any sync write failure): fall back to local storage.
      try {
        await areaSet("local", payload);
      } catch (err2) {
        return; // nothing else we can do — the UI keeps working in memory
      }
      if (!quotaFallbackNotified) {
        quotaFallbackNotified = true;
        showToast("List too large for sync — saved locally.");
      }
    }
  }

  /* ====================================================================
   * Small utilities
   * ==================================================================== */

  function showToast(message, durationMs = TOAST_MS) {
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), durationMs);
  }

  /** Local (not UTC) date stamp for export file names: YYYY-MM-DD. */
  function localDateStamp(date = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  /* ====================================================================
   * Tabs
   * ==================================================================== */

  function switchTab(tabName) {
    const showTranslate = tabName === "translate";
    tabTranslate.classList.toggle("active", showTranslate);
    tabList.classList.toggle("active", !showTranslate);
    tabTranslate.setAttribute("aria-selected", String(showTranslate));
    tabList.setAttribute("aria-selected", String(!showTranslate));
    panelTranslate.hidden = !showTranslate;
    panelList.hidden = showTranslate;
  }

  /* ====================================================================
   * Translate tab — live translation while typing
   * ==================================================================== */

  /**
   * Card states:
   *   "hidden"   — no word yet
   *   "loading"  — skeleton (first translation, or an explicit submit)
   *   "updating" — previous result stays on screen, dimmed, while a live
   *                re-translation loads
   *   "result"   — word + meaning on screen
   *   "error"    — friendly inline error with per-provider diagnostics
   */
  function showCardState(state) {
    cardState = state;
    resultCard.hidden = state === "hidden";
    resultSkeleton.hidden = state !== "loading";
    resultContent.hidden = state !== "result" && state !== "updating";
    resultError.hidden = state !== "error";
    resultCard.classList.toggle("updating", state === "updating");
  }

  /**
   * One translation run. `live` = triggered by typing (skip the big skeleton
   * when a result is already shown). A monotonically increasing sequence
   * token invalidates every response that arrives after a newer keystroke.
   */
  async function runTranslation(rawWord, options) {
    const live = !!(options && options.live);
    const word = rawWord;
    const wordLower = rawWord.toLowerCase();
    const seq = ++translateSeq;
    const hadResult = cardState === "result" || cardState === "updating";

    if (hadResult && currentResult && currentResult.wordLower === wordLower) {
      return; // that exact word is already on screen
    }

    if (live && hadResult) {
      showCardState("updating"); // dim the old result; the new one replaces it
    } else {
      currentResult = null;
      showCardState("loading");
    }

    try {
      const res = await LexiBoxTranslate.fetchTranslation(word);
      if (seq !== translateSeq) return; // a newer keystroke superseded us

      currentResult = { word, wordLower, meaningFa: res.text, source: res.source };
      renderResult();
      showCardState("result");
    } catch (err) {
      if (seq !== translateSeq) return; // superseded — never show stale errors

      if (live && hadResult && currentResult) {
        // A transient failure during live typing must not wipe the word that
        // is already on screen; the next keystroke retries automatically.
        showCardState("result");
        return;
      }
      currentResult = null;
      // Friendly message plus a small technical diagnostics line showing
      // exactly which providers failed and why (visible under the error).
      errorDetailEl.textContent = err && err.details ? err.details : "";
      errorDetailEl.hidden = !(err && err.details);
      showCardState("error"); // friendly inline message; the popup stays usable
    }
  }

  /**
   * Paint the current result for EITHER direction: the word keeps its own
   * script (dir/lang/font), the meaning is laid out in the opposite language,
   * and the chip shows which way the translation ran.
   */
  function renderResult() {
    const r = currentResult;
    if (!r) return;

    const wordIsFa = LexiBoxTranslate.detectSourceLanguage(r.word) === "fa";
    resultWord.textContent = r.word;
    resultWord.dir = wordIsFa ? "rtl" : "ltr";
    resultWord.lang = wordIsFa ? "fa" : "en";
    resultWord.classList.toggle("is-fa", wordIsFa);

    // r.source is the input language — the meaning is in the OTHER one.
    const meaningIsFa = r.source !== "fa";
    resultFa.textContent = r.meaningFa;
    resultFa.dir = meaningIsFa ? "rtl" : "ltr";
    resultFa.lang = meaningIsFa ? "fa" : "en";
    resultFa.classList.toggle("is-en", !meaningIsFa);

    resultDir.textContent = r.source === "fa" ? "FA → EN" : "EN → FA";
    resultDir.hidden = false;

    speakBtn.setAttribute("aria-label", "Play pronunciation of " + r.word);
    updateAddButtonState();
  }

  /** Debounced live translation from the input field. */
  function scheduleLiveTranslation() {
    clearTimeout(liveTimer);
    const raw = wordInput.value.trim();

    if (!raw) {
      translateSeq++; // invalidate anything in flight
      currentResult = null;
      showCardState("hidden");
      return;
    }
    if (currentResult && currentResult.wordLower === raw.toLowerCase()) return;

    liveTimer = setTimeout(() => {
      liveTimer = null;
      runTranslation(wordInput.value.trim(), { live: true });
    }, LIVE_TRANSLATE_DEBOUNCE_MS);
  }

  /** Explicit submit (Translate button / Enter): skip the debounce wait. */
  function handleTranslateSubmit(event) {
    event.preventDefault();
    clearTimeout(liveTimer);
    const raw = wordInput.value.trim();
    if (!raw) return; // ignore empty submissions
    runTranslation(raw, { live: false });
  }

  /** Render the add button in its default or its "✓ In your list" state. */
  function updateAddButtonState() {
    if (!currentResult) return;
    const inList = words.some((w) => w.wordLower === currentResult.wordLower);
    if (inList) {
      addBtn.classList.add("added");
      addBtn.disabled = true;
      addBtn.innerHTML = ICONS.check + "<span>In your list</span>";
      addBtn.setAttribute("aria-label", currentResult.word + " is already in your word list");
    } else {
      addBtn.classList.remove("added");
      addBtn.disabled = false;
      addBtn.innerHTML = ICONS.plus + "<span>Add to Word List</span>";
      addBtn.setAttribute("aria-label", "Add " + currentResult.word + " to your word list");
    }
  }

  function addToWordList() {
    if (!currentResult) return;
    if (words.some((w) => w.wordLower === currentResult.wordLower)) {
      updateAddButtonState(); // duplicates are impossible — just reflect it
      return;
    }
    words.push({
      word: currentResult.word,
      wordLower: currentResult.wordLower,
      meaningFa: currentResult.meaningFa,
      addedAt: new Date().toISOString()
    });
    scheduleSave();
    renderList();
    updateAddButtonState();
  }

  /* ====================================================================
   * Pronunciation playback (shared by result card and list rows)
   *
   * Chain: Google Translate voice (ENGLISH words only — Google's TTS
   * endpoint has no Persian voice) → built-in speech synthesis.
   * The Google URL needs no lookup, so playback starts instantly; Persian
   * words go straight to the browser's fa-IR speech voice when one exists.
   * ==================================================================== */

  function stopActiveAudio() {
    if (activeAudio) {
      try { activeAudio.pause(); } catch (err) { /* already gone */ }
      activeAudio = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  function googleTtsUrl(word, lang) {
    const q = word.slice(0, TTS_MAX_CHARS);
    return GOOGLE_TTS_URL +
      "?ie=UTF-8&client=tw-ob&tl=" + (lang === "fa" ? "fa" : "en") +
      "&q=" + encodeURIComponent(q);
  }

  function playTTS(word, lang) {
    if (!("speechSynthesis" in window)) return;
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = lang === "fa" ? "fa-IR" : "en-US";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  /** Try to play one URL; resolves true when playback actually started. */
  function playAudioUrl(url) {
    return new Promise((resolve) => {
      try {
        const audio = new Audio(url);
        activeAudio = audio;
        let settled = false;
        const finish = (ok) => {
          if (!settled) {
            settled = true;
            resolve(ok);
          }
        };
        const playing = audio.play();
        if (playing && typeof playing.then === "function") {
          playing.then(() => finish(true)).catch(() => finish(false));
        } else {
          finish(true); // very old engines: play() returns undefined
        }
        audio.addEventListener("error", () => finish(false));
      } catch (err) {
        resolve(false);
      }
    });
  }

  async function playWord(record) {
    const token = ++playSequence;
    stopActiveAudio();
    const lang = LexiBoxTranslate.detectSourceLanguage(record.word) === "fa" ? "fa" : "en";

    // 1) Google Translate voice — English words only (no fa voice upstream).
    if (lang !== "fa" && await playAudioUrl(googleTtsUrl(record.word, lang))) return;
    if (token !== playSequence) return; // superseded by a newer click

    // 2) Built-in speech synthesis — always works, even fully offline.
    playTTS(record.word, lang);
  }

  /* ====================================================================
   * Word list tab — search + sorted rendering
   * ==================================================================== */

  function updateCountBadge() {
    listCount.textContent = "(" + words.length + ")";
  }

  /** Filter by the search box: English word OR Persian meaning, substring. */
  function filteredWords() {
    const query = searchQuery.trim();
    if (!query) return words.slice();
    const queryLower = query.toLowerCase();
    return words.filter((record) =>
      record.wordLower.includes(queryLower) || record.meaningFa.includes(query)
    );
  }

  /**
   * Rebuild the list, always sorted case-insensitively (apple < Banana).
   * The count badge always shows the TOTAL; the search only filters rows.
   */
  function renderList() {
    updateCountBadge();
    const sorted = filteredWords().sort((a, b) =>
      a.wordLower.localeCompare(b.wordLower, "en", { sensitivity: "base" })
    );
    wordListEl.replaceChildren();
    for (const record of sorted) wordListEl.appendChild(buildRow(record));

    emptyState.hidden = words.length !== 0;
    const query = searchQuery.trim();
    noResults.hidden = !(words.length > 0 && sorted.length === 0);
    if (!noResults.hidden) noMatchTerm.textContent = "“" + query + "”";
    wordListEl.hidden = sorted.length === 0;
  }

  /** Build one list row. All record strings go through textContent. */
  function buildRow(record) {
    const row = document.createElement("li");
    row.className = "word-row";

    const main = document.createElement("div");
    main.className = "word-main";

    // Words can now be English OR Persian — mirror the script of each string.
    const wordIsFa = LexiBoxTranslate.detectSourceLanguage(record.word) === "fa";
    const wordEl = document.createElement("div");
    wordEl.className = "word-en" + (wordIsFa ? " is-fa" : "");
    wordEl.dir = wordIsFa ? "rtl" : "ltr";
    wordEl.lang = wordIsFa ? "fa" : "en";
    wordEl.textContent = record.word;

    const meaningIsFa = LexiBoxTranslate.detectSourceLanguage(record.meaningFa) === "fa";
    const faEl = document.createElement("div");
    faEl.className = "word-fa" + (meaningIsFa ? "" : " is-en");
    faEl.dir = meaningIsFa ? "rtl" : "ltr";
    faEl.lang = meaningIsFa ? "fa" : "en";
    faEl.textContent = record.meaningFa;

    main.appendChild(wordEl);
    main.appendChild(faEl);

    const actions = document.createElement("div");
    actions.className = "word-actions";

    const speakButton = document.createElement("button");
    speakButton.type = "button";
    speakButton.className = "icon-btn";
    speakButton.innerHTML = ICONS.speaker;
    speakButton.setAttribute("aria-label", "Play pronunciation of " + record.word);
    speakButton.addEventListener("click", () => playWord(record));

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "icon-btn";
    deleteButton.innerHTML = ICONS.trash;
    deleteButton.setAttribute("aria-label", "Delete " + record.word);
    deleteButton.addEventListener("click", () => handleDeleteClick(deleteButton, record));

    actions.appendChild(speakButton);
    actions.appendChild(deleteButton);

    row.appendChild(main);
    row.appendChild(actions);
    return row;
  }

  /**
   * Two-step delete: first click turns the trash icon into a red "Delete?"
   * pill for 3 s; a second click within that window deletes the word.
   */
  function handleDeleteClick(button, record) {
    if (button.classList.contains("confirming")) {
      clearTimeout(button._confirmTimer);
      words = words.filter((w) => w.wordLower !== record.wordLower);
      scheduleSave();
      renderList(); // re-renders the list and updates the count badge
      return;
    }
    button.classList.add("confirming");
    button.textContent = "Delete?";
    button.setAttribute("aria-label", "Confirm deleting " + record.word);
    button._confirmTimer = setTimeout(
      () => resetDeleteButton(button, record),
      DELETE_CONFIRM_MS
    );
  }

  function resetDeleteButton(button, record) {
    button.classList.remove("confirming");
    button.innerHTML = ICONS.trash;
    button.setAttribute("aria-label", "Delete " + record.word);
  }

  /* ------------------------------------------------------------------
   * Export JSON backup
   * ------------------------------------------------------------------ */

  function exportJson() {
    try {
      const payload = {
        app: "lexibox",
        version: 1,
        exportedAt: new Date().toISOString(),
        words: words
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "lexibox-words-" + localDateStamp() + ".json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err) {
      showToast("Export failed — please try again.");
    }
  }

  /* ====================================================================
   * Init and event wiring
   * ==================================================================== */

  function init() {
    // Tabs: click + ArrowLeft/ArrowRight for keyboard users.
    tabTranslate.addEventListener("click", () => switchTab("translate"));
    tabList.addEventListener("click", () => switchTab("list"));
    [tabTranslate, tabList].forEach((tabButton) => {
      tabButton.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
        event.preventDefault();
        const next = tabButton === tabTranslate ? tabList : tabTranslate;
        next.focus();
        switchTab(next === tabTranslate ? "translate" : "list");
      });
    });

    // Translation: live while typing + explicit submit skips the debounce.
    wordInput.addEventListener("input", scheduleLiveTranslation);
    translateForm.addEventListener("submit", handleTranslateSubmit);

    speakBtn.addEventListener("click", () => {
      if (currentResult) playWord(currentResult);
    });
    addBtn.addEventListener("click", addToWordList);

    // Word list search: filter on every keystroke; Esc clears.
    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value;
      renderList();
    });
    searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && searchInput.value) {
        searchInput.value = "";
        searchQuery = "";
        renderList();
      }
    });

    exportBtn.addEventListener("click", exportJson);

    // Flush any pending debounced write when the popup is closed or hidden,
    // so a quick add→close can never lose a word.
    window.addEventListener("pagehide", flushPendingSave);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushPendingSave();
    });

    loadWords()
      .then(renderList)
      .catch((err) => console.error("LexiBox: initial render failed:", err));
    wordInput.focus(); // type immediately when the popup opens
  }

  try {
    init();
  } catch (err) {
    // Last-resort safety net: never leave the user with a silent blank popup.
    console.error("LexiBox init failed:", err);
    document.body.textContent =
      "LexiBox failed to start: " + (err && err.message ? err.message : String(err));
  }
})();
