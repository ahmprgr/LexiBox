# LexiBox — EN↔FA Word Saver — Privacy Policy

Last updated: 2026-12-02

## 1. What LexiBox stores

All data LexiBox creates (your saved words, their translations, and the
timestamp of each save) is stored ONLY inside your own browser using
`storage.sync` (with an automatic `storage.local` fallback). Nothing is
uploaded to the developer, and the developer has no access to your saved
words or usage. On Chrome the sync runs through your Chrome/Google account;
on Firefox through Firefox Sync — the browser's own sync infrastructure,
used for the word list only.

## 2. What leaves your device (and why)

LexiBox is a translator, so to show you a meaning it must send the text you
ask about to public machine-translation services:

- Google Translate endpoints (translate.googleapis.com, clients5.google.com)
- MyMemory (api.mymemory.translated.net)

Only the word or phrase you looked up is sent — the word you type into the
popup or the text you select on a page and translate via the context menu.
No account data, identifiers, contacts, or browsing history is ever sent.
Responses are shown in the popup or bubble and (if you press Save) stored
locally as described above. These services process the request transiently;
LexiBox adds no tracking and keeps no logs.

## 3. Pronunciation

When you press the speaker button, your browser requests audio from Google
Translate's text-to-speech endpoint for the specific word being pronounced
(English words), or uses your browser's built-in speech synthesis
(en-US / fa-IR) as fallback and for Persian. The audio is played back only;
it is never recorded or stored.

## 4. Data collection disclosure (declared in the Firefox manifest)

- `websiteContent` — the text you select on a page and choose to translate.
- `searchTerms` — the word or phrase you type to translate.

Nothing else is collected, and no data is shared with the developer.

## 5. Permissions

- `storage` — keeping your saved word list.
- `contextMenus` / `activeTab` / `scripting` — adding the right-click
  "translate" item and showing the in-page bubble only on the page you
  invoked it on.
- The listed translate hosts — performing the translation and pronunciation.
  In Chrome these are granted at install; in Firefox MV3 the user grants
  them from the extension's Permissions tab (see the README).

## 6. Contact

Reach the developer through the support page of this add-on on the store
listing it was installed from (LexiBox by ahmprgr, NickCode devteam), or via
an issue on this repository.
