/*
 * LexiBox — in-page translation bubble content script (bidirectional).
 *
 * Injected ON DEMAND by the background page (right-click menu → translate),
 * never on page load. Renders a small fixed-position bubble near the
 * selected text: the word, its meaning, a speaker button and an
 * "add to word list" button. A Persian selection translates FA→EN, a Latin
 * selection EN→FA — the layout mirrors itself accordingly.
 *
 * v1.4 robustness notes (this fixes the "menu does nothing" v1.3.0 bug):
 *   - The script is deliberately RE-RUNNABLE. Every injection redefines
 *     window.__lexiboxShow() and SWAPS the runtime listener (remove + add),
 *     so re-injecting after an extension reload can never be blocked by an
 *     "already loaded" guard, and listeners can never stack up.
 *   - All CSS is embedded below and injected as a <style> element — there is
 *     no separate .css file and no tabs.insertCSS step that could fail.
 *   - Any stale bubble from a previous extension session is removed first.
 *
 * XSS-safe: every dynamic string is inserted via textContent/createElement;
 * innerHTML is only ever given the static SVG constants below.
 */

(() => {
  "use strict";

  /* Chrome MV3 content scripts expose chrome.* only (no `browser` alias).
     Alias it so the exact same Firefox code runs unchanged. Content-script
     worlds are isolated, so this never touches the page's own window. */
  if (typeof browser === "undefined" && typeof chrome !== "undefined") {
    window.browser = chrome;
  }

  const TTS_MAX_CHARS = 180;

  /* Static, trusted inline SVG icons (no external requests). */
  const ICONS = Object.freeze({
    speaker: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>',
    close: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>',
    plus: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
    check: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>'
  });

  /* The complete bubble stylesheet, embedded. Same dark-amber palette as the
     popup, nothing new. !important keeps page author styles from winning. */
  const BUBBLE_CSS = [
    ".lexibox-bubble {",
    "  position: fixed !important;",
    "  z-index: 2147483647 !important;",
    "  box-sizing: border-box !important;",
    "  width: 280px !important;",
    "  max-width: calc(100vw - 24px) !important;",
    "  background: #292A2D !important;",
    "  color: #E8EAED !important;",
    "  border: 1px solid #3C4043 !important;",
    "  border-radius: 14px !important;",
    "  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.4) !important;",
    "  padding: 12px 14px !important;",
    '  font-family: system-ui, "Segoe UI", Roboto, Tahoma, Arial, sans-serif !important;',
    "  font-size: 13px !important;",
    "  line-height: 1.5 !important;",
    "  text-align: left !important;",
    "  direction: ltr !important;",
    "  cursor: default !important;",
    "}",
    ".lexibox-bubble * { box-sizing: border-box !important; }",
    ".lexibox-bubble .lbx-head { display: flex !important; align-items: center !important; gap: 8px !important; }",
    ".lexibox-bubble .lbx-word {",
    "  flex: 1 1 auto !important;",
    "  min-width: 0 !important;",
    "  font-size: 17px !important;",
    "  font-weight: 700 !important;",
    "  letter-spacing: -0.2px !important;",
    "  overflow-wrap: anywhere !important;",
    "  color: #E8EAED !important;",
    "  text-align: left !important;",
    "}",
    '.lexibox-bubble .lbx-word.lbx-fa-text { font-family: "Vazirmatn", "Segoe UI", Tahoma, Arial, sans-serif !important; letter-spacing: 0 !important; }',
    ".lexibox-bubble .lbx-btn {",
    "  appearance: none !important;",
    "  border: 1px solid #3C4043 !important;",
    "  background: #202124 !important;",
    "  color: #9AA0A6 !important;",
    "  width: 30px !important;",
    "  height: 30px !important;",
    "  min-width: 0 !important;",
    "  min-height: 0 !important;",
    "  padding: 0 !important;",
    "  border-radius: 50% !important;",
    "  display: inline-flex !important;",
    "  align-items: center !important;",
    "  justify-content: center !important;",
    "  cursor: pointer !important;",
    "  flex: 0 0 auto !important;",
    "  font: inherit !important;",
    "  transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease !important;",
    "}",
    ".lexibox-bubble .lbx-btn:hover { color: #FFB74D !important; border-color: #FFB74D !important; }",
    ".lexibox-bubble .lbx-btn svg { display: block !important; }",
    ".lexibox-bubble .lbx-fa {",
    "  margin-top: 10px !important;",
    "  padding-top: 10px !important;",
    "  border-top: 1px solid #3C4043 !important;",
    "  direction: rtl !important;",
    "  text-align: right !important;",
    '  font-family: "Vazirmatn", "Segoe UI", Tahoma, Arial, sans-serif !important;',
    "  font-size: 15px !important;",
    "  line-height: 1.9 !important;",
    "  color: #E8EAED !important;",
    "  overflow-wrap: anywhere !important;",
    "}",
    /* English meaning (FA→EN selections) — mirror back to LTR. */
    '.lexibox-bubble .lbx-fa.lbx-en { direction: ltr !important; text-align: left !important; font-family: system-ui, "Segoe UI", Roboto, Tahoma, Arial, sans-serif !important; font-size: 14px !important; line-height: 1.7 !important; }',
    ".lexibox-bubble .lbx-fa.lbx-loading { color: #9AA0A6 !important; font-size: 13px !important; }",
    ".lexibox-bubble .lbx-fa.lbx-error { color: #F28B82 !important; font-size: 13px !important; }",
    ".lexibox-bubble .lbx-foot { margin-top: 10px !important; display: flex !important; justify-content: flex-end !important; }",
    ".lexibox-bubble .lbx-add {",
    "  appearance: none !important;",
    "  border: 0 !important;",
    "  background: #FFB74D !important;",
    "  color: #202124 !important;",
    "  font: inherit !important;",
    "  font-weight: 600 !important;",
    "  font-size: 12.5px !important;",
    "  padding: 7px 13px !important;",
    "  border-radius: 999px !important;",
    "  cursor: pointer !important;",
    "  display: inline-flex !important;",
    "  align-items: center !important;",
    "  gap: 6px !important;",
    "  transition: background-color 150ms ease !important;",
    "}",
    ".lexibox-bubble .lbx-add:hover { background: #FFC66E !important; }",
    ".lexibox-bubble .lbx-add:disabled { cursor: default !important; opacity: 0.7 !important; }",
    ".lexibox-bubble .lbx-add.lbx-done,",
    ".lexibox-bubble .lbx-add.lbx-done:hover {",
    "  background: rgba(129, 201, 149, 0.14) !important;",
    "  color: #81C995 !important;",
    "  border: 1px solid rgba(129, 201, 149, 0.45) !important;",
    "  cursor: default !important;",
    "  opacity: 1 !important;",
    "}"
  ].join("\n");

  let bubbleEl = null;
  let activeAudio = null;

  /* ------------------------------------------------------------------
   * Small helpers
   * ------------------------------------------------------------------ */

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  /** Same heuristic as shared/translate-core.js (content scripts stand alone). */
  function looksPersian(text) {
    let persian = 0;
    let latin = 0;
    for (const ch of String(text || "")) {
      const code = ch.codePointAt(0);
      if ((code >= 0x0600 && code <= 0x06FF) ||
          (code >= 0x0750 && code <= 0x077F) ||
          (code >= 0xFB50 && code <= 0xFDFF) ||
          (code >= 0xFE70 && code <= 0xFEFF)) {
        persian++;
      } else if ((code >= 0x0041 && code <= 0x005A) ||
                 (code >= 0x0061 && code <= 0x007A)) {
        latin++;
      }
    }
    return persian > 0 && persian >= latin;
  }

  function ensureStyles() {
    let style = document.getElementById("lexibox-bubble-style");
    if (!style) {
      style = document.createElement("style");
      style.id = "lexibox-bubble-style";
      style.textContent = BUBBLE_CSS;
      (document.head || document.documentElement).appendChild(style);
    }
  }

  /* ------------------------------------------------------------------
   * Pronunciation — Google TTS voice for English, browser voice for Persian
   * (Google's translate_tts endpoint has no Persian voice: HTTP 400).
   * ------------------------------------------------------------------ */

  function googleTtsUrl(word, lang) {
    const q = word.slice(0, TTS_MAX_CHARS);
    return "https://translate.google.com/translate_tts" +
      "?ie=UTF-8&client=tw-ob&tl=" + (lang === "fa" ? "fa" : "en") +
      "&q=" + encodeURIComponent(q);
  }

  function stopAudio() {
    if (activeAudio) {
      try { activeAudio.pause(); } catch (err) { /* already gone */ }
      activeAudio = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  function ttsSpeak(word, lang) {
    if (!("speechSynthesis" in window)) return;
    try {
      const utterance = new SpeechSynthesisUtterance(word);
      utterance.lang = lang === "fa" ? "fa-IR" : "en-US";
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch (err) { /* nothing we can do */ }
  }

  function playWord(word, lang) {
    stopAudio();
    // Persian words: straight to the built-in voice (Google has none).
    if (lang === "fa") {
      ttsSpeak(word, "fa");
      return;
    }
    try {
      const audio = new Audio(googleTtsUrl(word, "en"));
      activeAudio = audio;
      const playing = audio.play();
      if (playing && typeof playing.catch === "function") {
        playing.catch(() => ttsSpeak(word, "en")); // blocked / offline → built-in voice
      }
      return;
    } catch (err) { /* fall through to TTS */ }
    ttsSpeak(word, "en");
  }

  /* ------------------------------------------------------------------
   * Bubble lifecycle
   * ------------------------------------------------------------------ */

  function onKeydown(event) {
    if (event.key === "Escape") closeBubble();
  }

  function onOutsidePointer(event) {
    if (bubbleEl && !bubbleEl.contains(event.target)) closeBubble();
  }

  function closeBubble() {
    if (bubbleEl) {
      bubbleEl.remove();
      bubbleEl = null;
    }
    stopAudio();
    document.removeEventListener("keydown", onKeydown, true);
    document.removeEventListener("mousedown", onOutsidePointer, true);
    document.removeEventListener("touchstart", onOutsidePointer, true);
  }

  function positionBubble(bubble, rect) {
    const w = bubble.offsetWidth || 280;
    const h = bubble.offsetHeight || 120;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let x = rect ? rect.left : (vw - w) / 2;
    x = Math.max(8, Math.min(x, vw - w - 8));

    let y = rect ? rect.bottom + 8 : Math.max(16, (vh - h) / 2);
    if (y + h > vh - 8) {
      y = rect ? Math.max(8, rect.top - h - 8) : Math.max(8, vh - h - 8);
    }
    bubble.style.left = Math.round(x) + "px";
    bubble.style.top = Math.round(y) + "px";
  }

  function showBubble(word) {
    ensureStyles();
    closeBubble();

    const bubble = el("div", "lexibox-bubble");
    bubble.setAttribute("role", "dialog");
    bubble.setAttribute("aria-label", "LexiBox translation");

    // The selected text keeps its own script (works for FA and EN alike).
    const wordIsFa = looksPersian(word);

    // Header: word + speaker + close
    const head = el("div", "lbx-head");
    const wordEl = el("div", "lbx-word" + (wordIsFa ? " lbx-fa-text" : ""), word);
    wordEl.dir = wordIsFa ? "rtl" : "ltr";
    wordEl.lang = wordIsFa ? "fa" : "en";

    const speakBtn = el("button", "lbx-btn");
    speakBtn.type = "button";
    speakBtn.innerHTML = ICONS.speaker;
    speakBtn.setAttribute("aria-label", "تلفظ");
    speakBtn.title = "تلفظ";

    const closeBtn = el("button", "lbx-btn");
    closeBtn.type = "button";
    closeBtn.innerHTML = ICONS.close;
    closeBtn.setAttribute("aria-label", "بستن");
    closeBtn.title = "بستن";

    head.appendChild(wordEl);
    head.appendChild(speakBtn);
    head.appendChild(closeBtn);

    // Meaning line, starts in the loading state
    const faEl = el("div", "lbx-fa lbx-loading", "در حال ترجمه…");

    // Footer: add-to-list action (enabled once the meaning arrives)
    const foot = el("div", "lbx-foot");
    const addBtn = el("button", "lbx-add");
    addBtn.type = "button";
    addBtn.disabled = true;
    addBtn.innerHTML = ICONS.plus + "<span>افزودن به لیست</span>";
    foot.appendChild(addBtn);

    bubble.appendChild(head);
    bubble.appendChild(faEl);
    bubble.appendChild(foot);
    document.body.appendChild(bubble);
    bubbleEl = bubble;

    // Place next to the selection (or centered when there is none).
    let rect = null;
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
      try { rect = selection.getRangeAt(0).getBoundingClientRect(); } catch (err) { rect = null; }
    }
    positionBubble(bubble, rect);

    // Close interactions: Esc, or any click/tap outside the bubble.
    document.addEventListener("keydown", onKeydown, true);
    document.addEventListener("mousedown", onOutsidePointer, true);
    document.addEventListener("touchstart", onOutsidePointer, true);

    closeBtn.addEventListener("click", closeBubble);
    speakBtn.addEventListener("click", () => playWord(word, wordIsFa ? "fa" : "en"));

    let currentMeaning = null;
    addBtn.addEventListener("click", async () => {
      if (!currentMeaning || addBtn.classList.contains("lbx-done")) return;
      addBtn.disabled = true;
      try {
        const res = await browser.runtime.sendMessage({
          type: "lexibox-save",
          word: word,
          meaningFa: currentMeaning
        });
        if (res && res.ok) {
          addBtn.classList.add("lbx-done");
          addBtn.innerHTML = ICONS.check + "<span>" +
            (res.duplicate ? "در لیست شماست" : "ذخیره شد") + "</span>";
        } else {
          addBtn.disabled = false;
          addBtn.textContent = "ذخیره نشد";
        }
      } catch (err) {
        addBtn.disabled = false;
        addBtn.textContent = "ذخیره نشد";
      }
    });

    // Ask the background page for the meaning — direction is auto-detected
    // there (Persian selection → English meaning, Latin → Persian meaning).
    browser.runtime.sendMessage({ type: "lexibox-lookup", word: word }).then((res) => {
      if (bubbleEl !== bubble || !bubble.contains(faEl)) return; // closed meanwhile
      if (res && res.ok && res.meaningFa) {
        currentMeaning = res.meaningFa;
        // Trust the background's detected direction; fall back to a local
        // check for older responses.
        const meaningIsFa = typeof res.source === "string"
          ? res.source !== "fa"
          : looksPersian(res.meaningFa);
        faEl.textContent = res.meaningFa;
        faEl.dir = meaningIsFa ? "rtl" : "ltr";
        faEl.lang = meaningIsFa ? "fa" : "en";
        faEl.classList.toggle("lbx-en", !meaningIsFa);
        faEl.classList.remove("lbx-loading");
        addBtn.disabled = false;
      } else {
        faEl.textContent = "ترجمه ناموفق — اتصال را بررسی کنید";
        faEl.classList.remove("lbx-loading");
        faEl.classList.add("lbx-error");
        foot.remove(); // nothing to save
      }
    }).catch(() => {
      if (bubbleEl !== bubble || !bubble.contains(faEl)) return;
      faEl.textContent = "ترجمه ناموفق — اتصال را بررسی کنید";
      faEl.classList.remove("lbx-loading");
      faEl.classList.add("lbx-error");
      foot.remove();
    });
  }

  /* ------------------------------------------------------------------
   * Entry points — redefined on EVERY injection.
   *
   * 1. window.__lexiboxShow(word): called by the background directly via
   *    tabs.executeScript({ code }), so no messaging round-trip is needed.
   * 2. The runtime listener stays as a fallback for re-shows in the same
   *    frame; it is swapped (never stacked) on each injection.
   * ------------------------------------------------------------------ */

  // Remove any bubble left over from a previous extension session.
  const staleBubbles = document.querySelectorAll(".lexibox-bubble");
  for (const stale of staleBubbles) stale.remove();

  window.__lexiboxShow = showBubble;

  if (window.__lexiboxOnMsg) {
    try { browser.runtime.onMessage.removeListener(window.__lexiboxOnMsg); }
    catch (err) { /* stale listener from a dead extension copy — ignore */ }
  }
  window.__lexiboxOnMsg = (msg) => {
    if (msg && msg.type === "lexibox-show" && msg.word) {
      showBubble(String(msg.word));
    }
  };
  browser.runtime.onMessage.addListener(window.__lexiboxOnMsg);
})();
