# Windnotes Worklog

This file records implementation progress, design decisions, verification results, and known gaps. It is intentionally written in English.

## 2026-12-24

### MVP baseline

- Committed the Android local-first and encrypted remote-vault MVP as `9cbd25b` (`Build Windnotes offline and encrypted remote vault MVP`).
- The MVP keeps the original editor and local database while adding optional encrypted remote sync over WebDAV, FTP, FTPS, and SFTP.
- Added remote-vault create/join flows, vault binding, Argon2id key wrapping on Android, QR pairing primitives, native transport modules, and local version-history integration.
- Verified Mobile TypeScript, `git diff --check`, an arm64-v8a Android release build, production signing, installation on the Redmi 9 test device, cold launch, and absence of startup fatal errors.
- The ignored local SFTP test executable remains outside Git.

### Phase 2 scope decisions

- Phase 2 is focused on Android mobile and Windows desktop.
- A standalone Web product is no longer a delivery target.
- `apps/web` cannot be deleted immediately because the Electron desktop build currently consumes it as the renderer/build dependency. It will remain as an internal implementation dependency until the Windows renderer is separated or the build pipeline is restructured.
- Windnotes will remove commercial gating only from already-implemented local/open-source client functionality. It will not impersonate a paid Notesnook subscription, bypass server-side authorization, alter Notesnook cloud quotas, or reimplement proprietary/cloud-only entitlements.
- Upstream GPL attribution, third-party licenses, compatibility identifiers, storage formats, and migration-sensitive package identifiers must not be changed merely for branding.

### Phase 2 planned work

- Rebrand visible product text and Android/Windows application assets to Windnotes while preserving upstream attribution.
- Replace the Android launcher artwork with the requested white-background, black-foreground notepad icon sourced from `D:\Code\WindPlayer\icons\SVGs\bold\notepad-bold.svg`, including its Phosphor Icons MIT notice.
- Route every encrypted-remote-sync call to the Windnotes remote server setup/management screen.
- Remove the Settings Community section and About/Roadmap entry; point project, support, issues, and update checks to `ECeternalcat/Windnotes` on GitHub while retaining the upstream Notesnook documentation with an explicit upstream label.
- Replace Notesnook release checking with Windnotes GitHub Releases and stop guessing upstream APK asset names.
- Remove local-feature upgrade/paywall prompts and lift local client limits without touching Notesnook cloud/service entitlements.
- Add Traditional Chinese (`zh-Hant`), Simplified Chinese (`zh-Hans`), and Japanese (`ja`) localization, including Windnotes-specific strings. The catalogs are wired into Lingui with English fallback; the new Windnotes-specific strings are translated while inherited upstream coverage remains incremental.
- Align new Windnotes screens with the original mobile Settings layout, typography, spacing, buttons, themes, and navigation patterns.

### 2026-12-24 implementation progress

- Added the English-source Windnotes string keys for onboarding, remote sync, support, releases, and About text.
- Added `zh-Hant`, `zh-Hans`, and `ja` Lingui catalogs/loaders with English fallback and script-aware Chinese locale selection. The 14 new Windnotes-specific strings are translated in all three catalogs; inherited upstream strings still use existing translations or English fallback where untranslated.
- Updated Android and Windows icon assets from the requested WindPlayer Phosphor notepad source, added the source SVG and MIT license notice, and retained adaptive-icon structure.
- Updated mobile/Windows GitHub links and release lookup to `ECeternalcat/Windnotes`; removed the mobile Community and Roadmap Settings entries.
- Added a local-edition policy for client-side commercial limits. Cloud authorization, cloud quotas, account billing, and server-only entitlements remain untouched.
- Android arm64-v8a release assembly and Mobile TypeScript checks passed after the Phase 2 changes. Verified the external PKCS12 keystore password from `WINDNOTES_KEYSTORE_PASSWORD`, built a production-signed APK with alias `key0`, and confirmed the signer SHA-256 is `d85c6bd0db17cc93ef24f04f8ee0c49058742e08abd078ef4de66bd00dab9710`.
- Added a shared typed navigation helper so message cards and the user sheet open the encrypted remote-sync Settings group directly.
- Hid Notesnook cloud-only Circle, Inbox API, account 2FA, and inactive-subscription recovery controls in the Windnotes local edition while leaving server authorization and account logic unchanged.
- Extended the local-edition feature policy to App Lock and full-quality local images without bypassing App Lock authentication or cloud/file-size limits.
- Added human translations for the 14 new Windnotes-specific strings in Traditional Chinese, Simplified Chinese, and Japanese; inherited upstream entries retain their existing translations or English fallback where untranslated.
- Rebuilt the Windows `app.ico` from the requested Windnotes artwork with multiple icon sizes instead of the previous single 16×16 ICO frame.
- `packages/common` and `packages/intl` builds pass, and Mobile TypeScript plus `git diff --check` pass. The main Windnotes remote-vault setup/pairing labels now use intl strings. The desktop Electron bundle is currently blocked by missing workspace dependencies in the local install (`electron-trpc/main`, `@notesnook/intl`, `zod`), not by a TypeScript error from these changes.

### Known Phase 2 implementation constraints

- Direct entry into `windnotes-remote-sync` is now wired through a typed navigation helper, but it still needs device-level back-navigation regression testing from Welcome, message cards, the user sheet, and Settings.
- Android update checking now uses Windnotes GitHub Releases only and selects formal `vX.Y.Z-android` releases plus arm64 APK assets. Empty-list and network-failure results now settle to a stable no-update state; rate-limit behavior still needs regression testing.
- Local feature gating is centralized partly in `packages/common/src/utils/is-feature-available.ts`, but remaining direct plan checks and startup reset paths still need audit so only local functionality is relaxed.
- Windows branding, GitHub updater configuration, and multi-size icon assets are implemented, but a full Electron build is blocked in the current local dependency installation because several desktop workspace dependencies are unresolved.
- Focused core regression tests pass: locale resolution (68 tests) and note history (18 tests), 86 tests total. The earlier full core run had six failures: three obsolete locale expectations (now corrected) and three reminder fixture failures unrelated to this Phase 2 work.

### Next implementation order

1. Branding assets and product-visible names.
2. Settings cleanup, GitHub links, update source, and direct remote-sync navigation.
3. Local feature-entitlement policy and paywall removal for mobile/Windows only.
4. Traditional Chinese, Simplified Chinese, and Japanese localization.
5. Android and Windows build/regression verification. Android assembly and production signing are passing; Redmi 9 UI regression and a dependency-complete Windows bundle remain pending.

## 2026-12-26

### Phase 3 first slice: AI reflection, chat and grounding

- Added `docs/Dev/Phase-3.md` (product design, privacy model, provider architecture, MVP scope) and an implementation-status section describing the delivered slice.
- Added `packages/ai` (`@windnotes/ai`): dependency-free OpenAI-compatible provider with injectable fetch, stable `AIError` codes, versioned prompts with prompt-injection defenses and per-request source fences, citation parsing that drops hallucinated ids, block-aware chunking, context budgeting, Float32 vector codec, in-memory `VectorIndex`, and an `AIAssistant` facade for summarize/reflect/chat. 59 Vitest tests pass; `npm run test:ai` added.
- Added the Android AI service (`services/ai/`): provider settings in the encrypted database with the API key only in the OS keychain; App Lock gating; per-note `Exclude from AI`; remote-provider disclosure confirmation per host and scope; single-note summarize/reflect; chat with this note, selected notes, or "My notes" (semantic index when an embedding model is set, keyword search otherwise); local-only chat history; Markdown-to-tiptap conversion for insert/create-note; full reset of AI data.
- Added the AI search index store: chunks plus compact embeddings in the encrypted database with a per-note content hash manifest, incremental indexing of new notes, manual update/clear, and removal on exclusion.
- Added mobile UI: the AI sheet (context switcher, quick actions, suggestions, citation chips that open the source note, copy/insert/create-note, cancel, interpretation notice), Settings → AI (provider, endpoint, key, models, access level, index, privacy controls), and `AI` / `Exclude from AI` actions in the note properties grid.
- Localized all new strings in English, Traditional Chinese, Simplified Chinese and Japanese; the three new catalogs now report 0 missing for Windnotes-specific strings. Filled the remaining remote-sync translations and common strings used by the AI screens.
- Replaced remaining hard-coded remote-sync labels with intl strings, regenerated the subsetted MaterialCommunityIcons font for the new icons, converted Windnotes-authored files to the repository license header, and normalized touched files to LF. ESLint reports 0 errors for the new code.
- Verified on the Redmi 9 with a production-signed arm64-v8a APK against a local mock OpenAI-compatible server over `adb reverse`: settings persistence, model loading, summarize with a hallucinated citation removed, multi-turn chat with persisted history, automatic indexing plus semantic retrieval for "My notes", exclusion and re-inclusion, index update/stats, create-note from an answer, and Simplified Chinese UI.

- Simplified the encrypted remote-sync setup: the explicit "Create new vault" / "Join existing vault" choice was replaced by detection after "Check storage location". An existing key file leads only to the join flow and none leads only to the create flow, each with a notice; the strict preconditions (refuse to create over an existing key file, refuse to join without one, second-passphrase verification after upload) are unchanged. Localized the remaining hard-coded placeholders and pairing error on that screen.

- Cleared the Phase 2 leftovers seen on device: the side-menu header now shows the Windnotes logo and name, the user sheet links to the Windnotes issue tracker instead of upstream email support, and the local edition hides the Notesnook `Publish` action, server-URL configuration, and upstream Terms/Privacy entries; the About and Legal descriptions no longer say Notesnook.
- Added a background index queue (`services/ai/index-queue.ts`): note and content changes are debounced and re-indexed only while the app is unlocked and the user has enabled vault access with an embedding model; failed items stay queued. It starts with the other app-level services.

### Windows desktop: builds again, first AI integration

- Resolved the desktop bundle blocker: `apps/desktop`, `apps/web` and `extensions/web-clipper` had never had their dependencies installed, and `@notesnook/streamable-fs` had never been built. After installing them (git dependencies allowed for that one command with `--ignore-scripts`) and building the missing packages, the desktop TypeScript build, the esbuild Electron bundle and the Vite renderer build (`build:desktop`) all succeed. Also fixed a syntax error in `apps/web/src/global.d.ts` left by the earlier local-edition flag (`var x?: boolean`).
- Added the desktop AI integration on top of `@windnotes/ai`: `apps/web/src/services/ai/` (settings in the encrypted database, API key encrypted with Electron `safeStorage`, exclusion list, remote-provider disclosure through the confirm dialog, summarize/reflect/chat, semantic or keyword retrieval, local-only chat history, Markdown-to-tiptap conversion, insertion through the open editor session), an `AI` settings section (desktop only), an AI dialog opened from the note properties panel with source citations and copy/insert/create-note actions, and an `Exclude from AI` toggle.
- Replaced the upstream sign-up page in the local edition with a Windnotes welcome (`Continue offline` as the primary action; the Notesnook account form is only shown on request), removed the upstream marketing panel, testimonials and server-instance footer, and set the window title to Windnotes. Notesnook server URL settings are hidden in the local edition.
- Replaced the Windows code-signing hook: it invoked Streetwriters' Azure Trusted Signing account, which Windnotes must not use. Windnotes builds are unsigned unless `WINDNOTES_SIGN_COMMAND` provides a signing command.
- Produced the first Windows x64 installer and portable build (`windnotes_win_x64.exe`, `windnotes_win_x64_portable.exe`, about 98 MB each) with the native modules rebuilt by the local Visual Studio toolchain, and smoke-tested the portable build in an isolated folder: the app starts into the Windnotes welcome screen.

### Known Phase 3 constraints

- Android permits plain HTTP only for localhost-like hosts; LAN model servers need HTTPS, an on-device server, or port forwarding. Remote HTTPS providers are unaffected.
- The background queue re-indexes changed notes after a short debounce; notes edited while the app is locked are picked up on the next change or manual "Update index".
- Streaming, notebook/tag-level exclusion, the Insights page, Weekly Reflection, Changed views and note-history comparison are pending.
- Windows builds are unsigned (no Authenticode certificate); arm64 packaging needs the ARM64 build tools, which this machine lacks. The desktop AI entry is a dialog opened from the properties panel rather than the side panel described in the design, the desktop has no background index queue yet, and the encrypted remote-sync (WebDAV/FTP/SFTP/FTPS) feature has not been ported from Android.
- Windows packaging is verified only up to the first screen and the AI/dialog code compiling; the desktop AI flow has not been exercised against a model.
- Phase 2 leftovers still visible on device: "Notesnook" side-menu title, "Email support" in the user sheet, `Publish` shown in the local edition, and two Notesnook-branded About/Legal strings.

### Next implementation order

1. Exercise the Windows AI dialog and settings against a model, move the entry to an editor side panel, and add the desktop index queue.
2. Port encrypted remote sync to the desktop (WebDAV first; FTP/SFTP need Node transports).
3. Selected-notes picker regression, notebook/tag context, and richer citation anchors.
4. Insights page, Weekly Reflection and note-history comparison (P3.1).
5. Device regression of the remaining inherited upstream translations (many still fall back to English).
