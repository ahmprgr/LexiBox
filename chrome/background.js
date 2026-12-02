/*
 * LexiBox — background (Manifest V3, cross-browser: Chrome + Firefox).
 *
 * Responsibilities (same as the old Firefox MV2 background page):
 *  - Register the selection context menu:  ترجمه «word» با LexiBox
 *  - On demand, inject the in-page translation bubble (CSS + JS) into the
 *    tab via the scripting API and hand it the selected word directly.
 *    activeTab (granted by using the context menu item) covers the tab, so
 *    no broad host permission is needed for the injection itself.
 *  - Answer the bubble's two messages:
 *      lexibox-lookup → translate via the shared provider core
 *      lexibox-save   → add { word, meaningFa } to the word list
 *
 * Cross-browser notes (one build for both stores):
 *  - In Chrome this file runs as a service worker (manifest lists it under
 *    background.service_worker); in Firefox it runs as an MV3 event page
 *    (manifest background.scripts loads translate-core.js first, then this).
 *    importScripts() exists ONLY in the worker, so it is feature-detected.
 *  - `api` below aliases browser (Firefox, promise-based) or chrome (Chrome).
 *  - tabs.executeScript is gone in MV3 — scripting.executeScript is used
 *    instead, and the word is passed as a FUNCTION ARGUMENT (MV3 has no
 *    {code} string injection). Supported in Firefox since 102.
 *  - onMessage must respond via sendResponse and return true (returning a
 *    Promise from the listener does not work in Chrome).
 *  - The Chrome worker is killed after ~30 s idle and re-created on events,
 *    so the menu creation is re-runnable (duplicate-id error is swallowed).
 */

if (typeof importScripts === "function") {
  importScripts("shared/translate-core.js"); // Chrome service worker only
} // Firefox loads translate-core.js from manifest background.scripts

/* Firefox exposes the promise-based `browser` namespace; Chrome only has
   `chrome` (with promises since Chrome 88+). Prefer `browser` when present. */
const api = typeof browser !== "undefined" ? browser : chrome;

const STORAGE_KEY = "words";
const MAX_SELECTION_CHARS = 120;
const MENU_ID = "lexibox-translate";

/* ====================================================================
 * Context menu
 * ==================================================================== */

api.contextMenus.create({
  id: MENU_ID,
  title: "ترجمه «%s» با LexiBox",
  contexts: ["selection"]
}, () => void api.runtime.lastError); // duplicate id after a SW restart — swallow

api.contextMenus.onClicked.addListener((info, tab) => {
  if (!info || info.menuItemId !== MENU_ID) return;
  const word = String(info.selectionText || "").trim().slice(0, MAX_SELECTION_CHARS);
  if (!word) return;
  if (!tab || typeof tab.id !== "number" || tab.id < 0) return;

  // Selections inside iframes: target the frame the user actually used.
  const frameId = typeof info.frameId === "number" ? info.frameId : 0;

  // Inject the bubble script, then call its entry point with the selected
  // text as a real function argument.
  api.scripting.executeScript({
    target: { tabId: tab.id, frameIds: [frameId] },
    files: ["content/lexibox-bubble.js"]
  })
    .then(() => api.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [frameId] },
      func: (w) => window.__lexiboxShow(w),
      args: [word]
    }))
    .catch((err) => {
      // Restricted pages (chrome://*, Chrome Web Store, PDF viewer, …) can
      // never be scripted — log for diagnostics, the popup still works.
      console.warn("LexiBox: could not show the translation bubble:",
        err && err.message ? err.message : err);
    });
});

/* ====================================================================
 * Message router (from the content-script bubble)
 * ==================================================================== */

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;
  if (msg.type === "lexibox-lookup" && msg.word) {
    handleLookup(String(msg.word)).then(sendResponse, (err) => {
      console.warn("LexiBox: lookup failed:", err);
      sendResponse({ ok: false, error: "translation failed" });
    });
    return true; // keep the message channel open for the async response
  }
  if (msg.type === "lexibox-save" && msg.word && msg.meaningFa) {
    handleSave(String(msg.word), String(msg.meaningFa)).then(sendResponse, () => {
      sendResponse({ ok: false, error: "storage" });
    });
    return true;
  }
  return false;
});

async function handleLookup(word) {
  // Direction is auto-detected in the shared core: a Persian selection
  // returns its English meaning, a Latin selection its Persian meaning.
  const res = await LexiBoxTranslate.fetchTranslation(word);
  return { ok: true, meaningFa: res.text, source: res.source };
}

/* ====================================================================
 * Saving words into the list (same record model as the popup)
 * ==================================================================== */

async function loadList() {
  try {
    const stored = await api.storage.sync.get(STORAGE_KEY);
    if (Array.isArray(stored[STORAGE_KEY])) return stored[STORAGE_KEY];
  } catch (err) { /* fall through to local */ }
  try {
    const storedLocal = await api.storage.local.get(STORAGE_KEY);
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
    await api.storage.sync.set(payload);
  } catch (err) {
    try {
      await api.storage.local.set(payload); // quota fallback, like the popup
    } catch (err2) {
      return { ok: false, error: "storage" };
    }
  }
  return { ok: true, duplicate: false, total: next.length };
}
