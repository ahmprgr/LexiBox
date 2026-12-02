/*
 * LexiBox — tiny popup shim for Chrome (Manifest V3).
 *
 * Chrome exposes the SAME promise-based APIs as Firefox, just under the
 * chrome.* namespace (there is no `browser` alias). popup.js is written
 * against the Firefox-style `browser` global, so this shim aliases chrome
 * to browser. It must be loaded BEFORE translate-core.js / popup.js
 * (popup.html does that).
 */
if (typeof window !== "undefined" &&
    typeof window.browser === "undefined" &&
    typeof chrome !== "undefined" &&
    chrome.storage && chrome.runtime) {
  window.browser = chrome;
}
