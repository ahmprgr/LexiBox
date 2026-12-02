"use strict";

/*
 * LexiBox — background page (MV2, persistent).
 *
 * Responsibilities:
 *  - Register the selection context menu:  ترجمه «word» با LexiBox
 *  - On demand, inject the in-page translation bubble (CSS + JS) into the tab
 *    and tell it which word to show. Injection uses tabs.executeScript with
 *    the activeTab permission (granted by using the context menu item), so no
 *    content script runs on pages the user never asked about.
 *  - Answer the bubble's two messages:
 *      lexibox-lookup → translate via the shared provider core
 *      lexibox-save   → add { word, meaningFa } to the word list
 *
 * The popup has its own UI and keeps working exactly as before.
 *
 * NOTE: shared/translate-core.js is loaded BEFORE this file through the
 * manifest ("background".scripts array) — background pages run in a window
 * context, where importScripts() does not exist.
 */

const STORAGE_KEY = "words";
const MAX_SELECTION_CHARS = 120;

/* ====================================================================
 * Context menu
 * ==================================================================== */

// Top-level create: the background page runs once per browser session (and
// again on every temporary add-on reload), so this is always enough. A
// duplicate id only happens after hot reloads — swallow that lastError.
try {
  browser.contextMenus.create({
    id: "lexibox-translate",
    title: "ترجمه «%s» با LexiBox",
    contexts: ["selection"]
  }, () => void browser.runtime.lastError);
} catch (err) {
  /* contextMenus missing — the popup still works */
}

browser.contextMenus.onClicked.addListener((info, tab) => {
  if (!info || info.menuItemId !== "lexibox-translate") return;
  const word = String(info.selectionText || "").trim().slice(0, MAX_SELECTION_CHARS);
  if (!word) return;
  if (!tab || typeof tab.id !== "number" || tab.id < 0) return;

  // Selections inside iframes: target the frame the user actually used.
  const frameId = typeof info.frameId === "number" ? info.frameId : 0;

  // Inject the bubble script, then hand it the selected text DIRECTLY as a
  // call argument. The old v1.3.0 flow (insertCSS + executeScript +
  // tabs.sendMessage) had three independent failure points and swallowed all
  // of them, so the menu looked dead. This flow has a single script file and
  // no messaging round-trip — and errors are logged instead of hidden.
  browser.tabs.executeScript(tab.id, { file: "content/lexibox-bubble.js", frameId: frameId })
    .then(() => browser.tabs.executeScript(tab.id, {
      code: "window.__lexiboxShow(" + JSON.stringify(word) + ");",
      frameId: frameId
    }))
    .catch((err) => {
      // Restricted pages (about:*, addons.mozilla.org, PDF viewer, …) can
      // never be scripted — log for diagnostics, the popup still works.
      console.warn("LexiBox: could not show the translation bubble:",
        err && err.message ? err.message : err);
    });
});

/* ====================================================================
 * Message router (from the content-script bubble)
 * ==================================================================== */

browser.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg !== "object") return undefined;
  if (msg.type === "lexibox-lookup" && msg.word) {
    return handleLookup(String(msg.word));
  }
  if (msg.type === "lexibox-save" && msg.word && msg.meaningFa) {
    return handleSave(String(msg.word), String(msg.meaningFa));
  }
  return undefined;
});

async function handleLookup(word) {
  try {
    // Direction is auto-detected in the shared core: a Persian selection
    // returns its English meaning, a Latin selection its Persian meaning.
    const res = await LexiBoxTranslate.fetchTranslation(word);
    return { ok: true, meaningFa: res.text, source: res.source };
  } catch (err) {
    return { ok: false, error: err && err.details ? err.details : "translation failed" };
  }
}

/* ====================================================================
 * Saving words into the list (same record model as the popup)
 * ==================================================================== */

async function loadList() {
  try {
    const stored = await browser.storage.sync.get(STORAGE_KEY);
    if (Array.isArray(stored[STORAGE_KEY])) return stored[STORAGE_KEY];
  } catch (err) { /* fall through to local */ }
  try {
    const storedLocal = await browser.storage.local.get(STORAGE_KEY);
    if (Array.isArray(storedLocal[STORAGE_KEY])) return storedLocal[STORAGE_KEY];
  } catch (err) { /* empty list */ }
  return [];
}

async function handleSave(word, meaningFa) {
  const cleanWord = word.trim();
  const cleanMeaning = meaningFa.trim();
  if (!cleanWord || !cleanMeaning) return { ok: false, error: "empty" };

  const list = await loadList();
  const wordLower = cleanWord.toLowerCase();

  // Duplicates are impossible in the list — the existing entry wins.
  if (list.some((r) => r && r.wordLower === wordLower)) {
    return { ok: true, duplicate: true, total: list.length };
  }

  const next = list.concat([{
    word: cleanWord,
    wordLower: wordLower,
    meaningFa: cleanMeaning,
    addedAt: new Date().toISOString()
  }]);
  const payload = { [STORAGE_KEY]: next };

  try {
    await browser.storage.sync.set(payload);
  } catch (err) {
    try {
      await browser.storage.local.set(payload); // quota fallback, like the popup
    } catch (err2) {
      return { ok: false, error: "storage" };
    }
  }
  return { ok: true, duplicate: false, total: next.length };
}
