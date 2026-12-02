/*
 * LexiBox — shared translation core (bidirectional EN ↔ FA).
 *
 * Used by BOTH the popup (loaded via <script src="../shared/translate-core.js">)
 * and the background page (listed in the manifest "background".scripts array,
 * before background.js) so the provider list has a single source of truth.
 * Exposes:
 *   self.LexiBoxTranslate.fetchTranslation(word [, options]) → { text, source }
 *   self.LexiBoxTranslate.detectSourceLanguage(text)         → "en" | "fa"
 *
 * Vanilla JS only, no remote code. The direction is auto-detected from the
 * text itself (any Arabic-script letter ⇒ Persian, else English) so BOTH the
 * popup input and the right-click bubble translate in either direction:
 * EN→FA and FA→EN.
 *
 * Providers are raced IN PARALLEL; the first success wins, so a blocked or
 * rate-limited service never delays the result:
 *
 * 1. google-gtx  : the classic free Google endpoint (no API key). Heavily
 *                  rate-limited on some networks (HTTP 429) or blocked on
 *                  others, which is why it is NOT the only option.
 * 2. google-dict : the endpoint Google's own Dictionary extension uses
 *                  (clients5.google.com); usually still works when gtx
 *                  returns 429 or a block page. Verified working FA→EN.
 * 3. mymemory    : a fully independent free service (Translated.net, no API
 *                  key), so translation still works on networks where EVERY
 *                  Google host is unreachable (ISP blocks, firewalls, VPNs).
 *                  Verified working FA→EN.
 */

(() => {
  "use strict";

  /** fetch() with a hard timeout so a hanging API can never freeze the UI. */
  function fetchWithTimeout(url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
  }

  /** Recursively find the first non-empty string inside a JSON value. */
  function firstDeepString(value) {
    if (typeof value === "string") return value.trim();
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = firstDeepString(item);
        if (found) return found;
      }
    }
    return "";
  }

  /**
   * Script-based language detection for words and short phrases.
   * ANY Arabic-script (Persian) letter marks the text as Persian — Persian
   * phrases may embed a Latin acronym, so Persian letters win unless there
   * are more Latin letters than Persian ones. Pure Latin (or digits) → "en".
   */
  function detectSourceLanguage(text) {
    const s = String(text || "");
    let persian = 0;
    let latin = 0;
    for (const ch of s) {
      const code = ch.codePointAt(0);
      if ((code >= 0x0600 && code <= 0x06FF) || // Arabic block (incl. Persian)
          (code >= 0x0750 && code <= 0x077F) || // Arabic Supplement
          (code >= 0xFB50 && code <= 0xFDFF) || // Arabic Presentation A
          (code >= 0xFE70 && code <= 0xFEFF)) { // Arabic Presentation B
        persian++;
      } else if ((code >= 0x0041 && code <= 0x005A) ||
                 (code >= 0x0061 && code <= 0x007A)) {
        latin++;
      }
    }
    return persian > 0 && persian >= latin ? "fa" : "en";
  }

  const TRANSLATE_PROVIDERS = [
    {
      name: "google-gtx",
      timeoutMs: 5000,
      buildUrl(word, source) {
        const sl = source === "fa" ? "fa" : "en";
        const tl = source === "fa" ? "en" : "fa";
        return "https://translate.googleapis.com/translate_a/single" +
          "?client=gtx&sl=" + sl + "&tl=" + tl + "&dt=t&q=" + encodeURIComponent(word);
      },
      parse(data) {
        if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error("bad response");
        const text = data[0]
          .map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : ""))
          .join("");
        if (!text.trim()) throw new Error("empty translation");
        return text;
      }
    },
    {
      name: "google-dict",
      timeoutMs: 5000,
      buildUrl(word, source) {
        const sl = source === "fa" ? "fa" : "en";
        const tl = source === "fa" ? "en" : "fa";
        return "https://clients5.google.com/translate_a/t" +
          "?client=dict-chrome-ex&sl=" + sl + "&tl=" + tl + "&q=" + encodeURIComponent(word);
      },
      parse(data) {
        // Observed shape: ["ترجمه"] — the translation is the first string.
        // Some responses nest segments: [["ترجمه","word",...]]; handle both.
        let text = "";
        if (Array.isArray(data) && data.length > 0) {
          if (typeof data[0] === "string") text = data[0];
          else if (Array.isArray(data[0])) text = firstDeepString(data[0]);
        }
        if (!text.trim()) throw new Error("bad response");
        return text;
      }
    },
    {
      name: "mymemory",
      timeoutMs: 8000,
      buildUrl(word, source) {
        const pair = source === "fa" ? "fa%7Cen" : "en%7Cfa";
        return "https://api.mymemory.translated.net/get?q=" +
          encodeURIComponent(word) + "&langpair=" + pair;
      },
      parse(data) {
        if (!data || typeof data !== "object") throw new Error("bad response");
        const text = data.responseData && typeof data.responseData.translatedText === "string"
          ? data.responseData.translatedText.trim()
          : "";
        if (!text) throw new Error("empty translation");
        if (/MYMEMORY WARNING/i.test(text)) throw new Error("daily quota reached");
        return text;
      }
    }
  ];

  /** One provider attempt; rejects with "providerName: reason" on failure. */
  async function attemptProvider(provider, word, source) {
    try {
      const res = await fetchWithTimeout(provider.buildUrl(word, source), provider.timeoutMs);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      return provider.parse(data);
    } catch (err) {
      const message = err && err.name === "AbortError"
        ? "timeout"
        : (err && err.message ? err.message : "failed");
      throw new Error(provider.name + ": " + message);
    }
  }

  /**
   * Translate one word or phrase in the detected direction.
   * Returns { text, source } where source is "en" or "fa" — the language the
   * INPUT was in, so callers can mirror their UI. Pass options.source to
   * force a direction.
   * On total failure it throws an Error whose .details holds a per-provider
   * summary that the UI can display (makes remote debugging possible).
   */
  async function fetchTranslation(word, options) {
    const source = options && (options.source === "fa" || options.source === "en")
      ? options.source
      : detectSourceLanguage(word);
    const attempts = TRANSLATE_PROVIDERS.map((provider) => attemptProvider(provider, word, source));
    try {
      const text = await Promise.any(attempts); // Firefox 80+; first fulfilled wins
      return { text: text, source: source };
    } catch (err) {
      const aggregate = err && err.errors ? err.errors : [];
      const details = aggregate
        .map((e) => (e && e.message ? e.message : String(e)))
        .join("  ·  ") || "unknown error";
      const error = new Error("All translation providers failed");
      error.details = details;
      if (/(fetch|timeout|network)/i.test(details)) {
        error.details += "  ·  Tip: a VPN, proxy, firewall or ISP block can cause this.";
      }
      throw error;
    }
  }

  self.LexiBoxTranslate = { fetchTranslation, detectSourceLanguage };
})();
