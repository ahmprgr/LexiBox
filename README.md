# LexiBox — EN ↔ FA Word Saver

A bilingual (English ↔ Persian) translator and vocabulary keeper for Chrome and
Firefox. Type a word and see its meaning as you type, save words to a synced
list, and right-click any selection on a page to translate it in a small
in-page bubble — no accounts, no tracking, nothing leaves your device except
the word you ask about.

<div dir="rtl">

**لکسی‌باکس** — مترجم دوطرفهٔ انگلیسی↔فارسی با ذخیرهٔ لغات، برای کروم و فایرفاکس.
متن را تایپ کنید تا معنی آن همان لحظه نمایش داده شود، لغات را در فهرست شخصی
ذخیره کنید، و با راست‌کلیک روی هر متنی در صفحه، ترجمه را داخل یک حباب کوچک
ببینید.

</div>

> Design and developed by **ahmprgr** in **NickCode** devteam — all rights reserved.

---

## Features

- **Live translation while typing** — EN → FA and FA → EN, auto-detected direction.
- **Right-click bubble** — select any text on a page, choose
  “ترجمه «word» با LexiBox”, and get the translation in a floating bubble
  with a speaker button (pronunciation) and an **Add to Word List** button.
- **Word list** — searchable, with JSON export, duplicate protection and
  delete-with-confirmation. Stored in `storage.sync` (Chrome / Firefox Sync)
  with an automatic `storage.local` fallback on quota errors.
- **Pronunciation** — Google Translate TTS voice for English words, built-in
  speech synthesis (en-US / fa-IR) as fallback and for Persian.
- **Robust provider chain** — google-gtx, google-dict and MyMemory are raced
  in parallel; the first healthy answer wins. Offline / quota errors degrade
  gracefully with a clear inline message.
- **Privacy-first** — only the looked-up word is ever sent to the translation
  services. See [PRIVACY.md](PRIVACY.md).

## Screenshots

| Popup — EN→FA | Popup — FA→EN | Word list | In-page bubble |
| --- | --- | --- | --- |
| ![Popup EN→FA](docs/screenshots/chrome-popup-en2fa.png) | ![Popup FA→EN](docs/screenshots/chrome-popup-fa2en.png) | ![Word list](docs/screenshots/chrome-popup-list.png) | ![Bubble](docs/screenshots/chrome-bubble.png) |

More previews (Firefox build — the UI is identical on Chrome):

| Translate result | Persian input (FA→EN) | Word list | Live search filter |
| --- | --- | --- | --- |
| ![Translate result](docs/screenshots/preview-translate-result.png) | ![Persian input](docs/screenshots/preview-translate-fa.png) | ![Word list](docs/screenshots/preview-word-list.png) | ![Search filter](docs/screenshots/preview-search-filter.png) |

| Bubble EN→FA | Bubble FA→EN | Delete confirmation | Offline state |
| --- | --- | --- | --- |
| ![Bubble EN→FA](docs/screenshots/preview-bubble.png) | ![Bubble FA→EN](docs/screenshots/preview-bubble-fa.png) | ![Delete confirmation](docs/screenshots/preview-delete-confirm.png) | ![Offline state](docs/screenshots/preview-offline-error.png) |

## Repository layout

```
chrome/    Manifest V3 build — Chrome 121+ AND Firefox 121+ (one source for both)
firefox/   Manifest V2 build — classic Firefox build (installable today, accepted by AMO)
docs/      screenshots and publishing guides
```

Both builds share the same popup, content script and translation core
(`shared/translate-core.js`); they differ only in the manifest and background
wiring required by each platform.

## Install (from source, no store needed)

### Chrome / Edge / Brave

1. Download or clone this repository.
2. Open `chrome://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `chrome/` folder.

### Firefox

**Option A — the MV2 build (recommended, zero extra steps):**

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `firefox/manifest.json`.

**Option B — the MV3 build (Firefox 121+):**

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `chrome/manifest.json`.
3. One-time permission step (Firefox MV3 does **not** grant host permissions
   at install): click the LexiBox icon in the toolbar → open the extension's
   **Permissions** tab → enable access for
   `translate.googleapis.com`, `clients5.google.com`, `translate.google.com`
   and `api.mymemory.translated.net`.

> Temporary add-ons are removed when Firefox closes — that is normal for
> unsigned extensions. Permanent installs go through
> [addons.mozilla.org](https://addons.mozilla.org/developers/) (MV2 or MV3 both accepted).

## Publishing status

- **Chrome Web Store** — upload `chrome/` zipped (`manifest_version: 3`).
- **Firefox Add-ons (AMO)** — upload either `firefox/` (MV2) or `chrome/`
  (MV3, includes the required `browser_specific_settings.gecko` block).
- Store zips are **not** kept in git — publish them via
  [GitHub Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)
  (see `docs/upload-guide-fa.md` for a step-by-step Persian guide).

## Privacy

LexiBox stores everything locally / in your browser sync. To show a meaning it
must send only the word you looked up to public translation services (Google
Translate endpoints and MyMemory). No accounts, no analytics, no logs —
full text in [PRIVACY.md](PRIVACY.md).

## License

Copyright (c) ahmprgr / NickCode devteam. **All rights reserved.**
The repository has no open-source license by default, which legally means
others may read but not reuse or redistribute the code. If you want forks and
reuse to be allowed, add an [MIT](https://opensource.org/license/mit) `LICENSE`
file and say so here.
