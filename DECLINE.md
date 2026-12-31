# Decline

**Decline** is a fork of [Cline](https://github.com/cline/cline) Desktop that installs **alongside** the official app as a separate product: its own binary, desktop entry, data directory and local Hub. The original Cline install (`~/.cline`, its Hub on 25463, its rpm/deb) is never touched.

The upstream project is Apache-2.0 licensed (© Cline Bot Inc.) — see [LICENSE](LICENSE). This fork keeps the license and attribution intact.

## What is different from upstream

- **Per-model capabilities.** A model can declare its own abilities (`images`, `files`, `reasoning`, `streaming`, `prompt-cache`) instead of inheriting everything from the provider:
  - `models.json` per-model overrides (`capabilities`, `supportsVision`, `supportsAttachments`, `supportsReasoning`) are accepted by the `providers.add` and `providers.models.update` Hub commands; `null` resets a model to the provider defaults;
  - provider settings gained a **Provider Definition** editor (name, Base URL, models source URL, default model, provider capabilities, timeout, custom headers) and per-model capability chips (sliders button on a model row);
  - the catalog cache is re-read after definition edits, so the edited field (e.g. the default model) applies immediately.
- **Import from the original Cline install.** *Settings → Import → “Cline (original install)” → Import from Cline* copies provider credentials, model catalogs, settings, chat history (`sessions/`, `db/`), plugins, cron and tasks from `~/.cline` into `~/.decline`. Databases are copied with a consistent `VACUUM INTO` snapshot; a fresh target replaces the placeholder files the app created on first launch; `locks/`, `logs/` and caches are never copied. This card intentionally keeps the upstream “Cline” wording (it talks about the original install) and opts out of the DOM translation pass with `data-no-translate`.
- **Russian localization.** Dictionary-driven DOM translation (`webview/lib/i18n.ts`, `webview/lib/locale-ru.ts`, ~750 strings + regex patterns for interpolated text) with a language switch in *Settings → General*. Add a string: append an `"English": "Русский"` pair to `RU_STRINGS` (or a `RU_PATTERNS` rule) and rebuild. Untranslated strings fall back to English.
- **Completed-turn marker.** `@cline/core` stamps `metadata.turnCompletion = { finishReason }` on the assistant message that closed a turn (`withLatestAssistantTurnMetadata`; key/shape in `@cline/shared`: `TURN_COMPLETION_METADATA_KEY`, `readTurnCompletionMetadata`), so the transcript itself says how a turn ended. The desktop webview projects it to `ChatMessage.meta.turnCompletion`; `collapseCompletedWork` (`webview/components/views/chat/messages/group-messages.ts`) flags the run's answer (assistant text or a `submit_and_exit` report) with `completion: true` when the turn's last assistant message says `finishReason === "completed"`, and `chat-messages.tsx` wraps a flagged answer in the green **Completed** card (`webview/components/views/chat/messages/completion-output.tsx`) — the desktop counterpart of the VS Code webview's `completion_result` / `CompletionOutputRow`. Aborted or failed turns keep their plain answer (no green card). Transcripts without the marker — the VS Code Cline extension records no metadata at all — fall back to structural completion: once a run settles on its answer, that answer is drawn as completed, matching the completion box VS Code shows for the same transcript.
- **Session folders.** Sessions can be dragged into user-named folders in the sidebar (also via the session context menu *Move to folder* / *Remove from folder*; folders are renamed/deleted from their ⋯ menu, deleting a folder returns its sessions to the plain list). The folder list (`id`, `name`) is shared by every client of this desktop install: the sidecar persists it in `<data dir>/settings/session-folders.json` (`get_session_folders` / `set_session_folders`, `sidecar/session-folders.ts`), so a paired phone/browser — which has its own origin and therefore its own `localStorage` — shows the same folders. The webview keeps a copy in its profile (`localStorage["cline.code.session-folders.v1"]`) as a cache and publishes a window-local list once on first run (migration). The assignment is session metadata (`metadata.folder`, written through `update_chat_session_metadata` like `pinned`), so it survives restarts and re-imports. Foldered sessions are excluded from the Pinned/Scheduled/project sections, so each session appears once.
- **Session-history environment filter.** The sidebar's filter menu gained an *Environment* section (`All environments` / `Local` / each SSH profile): the chosen scope is passed to `list_discovered_sessions` as `environmentId`, so the list (sidebar and *Sessions* view) shows only that runtime's history; the choice is remembered in `localStorage["cline.code.sidebar-environment.v1"]` (`webview/lib/session-environment-filter.ts`). With `All environments` the merged list shows each session once — `listSessionsFromSidecarManager` de-duplicates by session id and keeps the local copy when an SSH host reaches the same data dir (e.g. the localhost profile), so sessions no longer appear twice.
- **Time format setting.** *Settings → General* gained a *Time format* row (`System` / `12-hour` / `24-hour`), stored in `localStorage["cline.code.time-format.v1"]` (`webview/lib/time-format.ts`) and applied live (`useSyncExternalStore`, no reload). Message timestamps and their tooltips, schedule run labels and the schedule time field follow it via `formatClockTime`/`formatDateTime`: the 24-hour option forces `hourCycle: "h23"` (so 09:05 renders as `09:05`), the 12-hour one forces `h12` (AM/PM), `System` keeps the locale's clock.
- **Provider choice persists with the session.** A provider switched in the composer survives a restart. The runtime treats a `start` that carries `initialMessages` as a read-only resume and keeps the manifest's original `provider`/`model`, while the session list reads provider/model from the `sessions` table row — which `updateSessionConnection` never updated. Now `LocalRuntimeHost.updateSessionConnection` also writes `provider`/`model` into the row (`PersistedSessionUpdateInput` gained the fields, `UnifiedSessionPersistenceService.updateSession` syncs both row and manifest), and the desktop sidecar's `handleStart` refreshes the connection when a resumed start runs on a provider different from the manifest's.
- **Provider/model choice is shared across devices.** The composer's "last chosen provider and per-provider model" used to live only in the window's `localStorage`, so a paired phone (different origin) started new chats on whichever provider the catalog listed first (usually "openai-compatible"). It is now persisted by the sidecar in `<data dir>/settings/model-selection.json` (`get_model_selection` / `set_model_selection`, `sidecar/model-selection.ts`); the webview mirrors it in `localStorage` as a cache, publishes the window-local value once (migration) and refreshes on window focus. New chats on every client start with the same provider/model as the desktop.
- **Disconnecting a provider sticks.** *Settings → Providers → Disconnect* removes the provider's `providers.json` entry, but the legacy VS Code import (`migrateLegacyProviderSettings`, which runs on every `ProviderSettingsManager` construction) seeded it straight back from `globalState.json` (`actModeApiProvider` / `planModeApiProvider`) and `secrets.json` (e.g. `openAiApiKey` → `openai-compatible`), so the button looked like a no-op for every provider the legacy state names. The stored settings now record `disabledProviders` (`StoredProviderSettings`; written by `saveLocalProviderSettings` on `enabled: false` and by `removeProviderFromSettingsState` when a provider is deleted), the migration skips those candidates and carries the list through its rewrite, and `saveProviderSettings` takes a provider off the list when the user connects it again.
- **Providers can be hidden from the pickers.** Settings → Providers → provider → **Show in provider lists** toggle. A hidden provider keeps its credentials/catalogue but disappears from the chat provider/model pickers on every client (stored in `<data dir>/settings/hidden-providers.json`, `get_hidden_providers` / `set_provider_hidden`); a session that already talks to the provider stays visible so it never silently switches. It still appears in Settings so it can be turned back on.
- **Import rebases paths.** Imported session manifests (`messages_path`, `compaction_path`, …) and the `sessions` database (`messages_path`, `transcript_path`, `hook_path`, plus a chat session's `cwd`/`workspace_root`, which otherwise kept pointing at the original install's `data/workspaces/chat` — untrusted in this install) carry absolute paths of the source install. The import rewrites `<source>/…` → `<target>/…` (`rebaseSessionManifests`, `rebaseSessionDatabase`, exported as `rebaseImportedSessionPaths` for repairs); without that Decline kept reading and appending to the original Cline's message files, so both apps wrote one conversation and chats looked lost when switching between them. `~/.cline` itself is only ever read.
- **Crash-safe transcripts.** Session artifacts (transcript and manifest) are written atomically — temp file → `fsync` → `rename` → directory `fsync` (`writeFileAtomicSync` in `sdk/packages/core/src/session/stores/atomic-file.ts`) — so a hard reset or power loss mid-write leaves the previous complete file instead of a truncated one (a broken `*.messages.json` was read as an empty conversation, and the next save overwrote the rest of the history). The user prompt is also flushed as soon as the first iteration starts (`iteration_start` in `services/agent-events.ts`), instead of waiting for the first assistant message or iteration boundary.
- **cline.bot services are disabled.** The Decline profile pins the upstream Cline provider stage to `removed` (`CLINE_PROVIDER_STAGE=removed` in `src-tauri/src/main.rs`, read by `sidecar/feature-flags.ts`), which retires the Cline/ClinePass providers, account page, credit purchases, Cline Cloud tasks, connectors and Cline sign-in. Settings navigation, the sidebar account row, the onboarding card and the welcome notice are gated on the same capability.
- **Long sessions resume from the hub instead of riding in the start command.** A hub accepts one WebSocket message up to 16 MiB only (Bun's server drops the socket with “Received too big message”; clients see `Hub connection closed (code=1006, reason=Connection ended)`), and a resumed transcript was shipped as `initialMessages` inside `session.create` — a long conversation (tens of megabytes) killed the hub connection mid-start and the run failed. The sidecar now starts a session whose transcript already lives in the hub with `StartSessionInput.resumeStoredHistory` (`sidecar/chat-session.ts`: `handleStart` for a stored resume, `startRebuiltSession` for a provider switch), `HubRuntimeHost.startSession` sends `session.resume` instead of `session.create` and leaves the messages out of the payload, and the hub's `handleSessionResume` reads the transcript from its own store (that handler already existed for the cloud controller). Explicit messages — a fork, a checkpoint rebuild, a session the hub has lost — still travel with the request, and `NodeHubClient.command` refuses a frame above the limit with `hub_command_too_large` instead of taking every pending command on the connection down with it.
- **Rebranding.** User-visible copy renders as “Decline” via `webview/lib/brand.ts` (`rebrandText`, applied by the DOM pass and to the native window title). Links, the “Cline Bot Inc.” license attribution, and lowercase identifiers/commands (`cline-cli`, `cline doctor fix`, `cline_mcp_settings.json`, `~/.cline`) are deliberately left untouched.
- **Own channel and versioning.** `productName: Decline`, `identifier: bot.decline.app`, `mainBinaryName: decline-app`, bundled CLI `bin/decline-cli`, public version label from `apps/examples/desktop-app/package.json` (`X.Y.Z_pre`, currently `0.0.8_pre`), auto-update disabled (`plugins.updater.endpoints: []`).

## Runtime layout

| | Official Cline | Decline | Decline Dev (test channel) |
|---|---|---|---|
| Data dir | `~/.cline` | `~/.decline` (`CLINE_DIR`) | `~/.decline-dev` (`CLINE_DIR`) |
| Local Hub | `127.0.0.1:25463` | `127.0.0.1:25464` (`CLINE_HUB_PORT`) | `127.0.0.1:25465` (`CLINE_HUB_PORT`) |
| App state | `~/.local/share/bot.cline.app` | `~/.local/share/bot.decline.app` | `~/.local/share/bot.decline.app.dev` |
| Binary / CLI | `/usr/bin/cline-app`, `/usr/bin/cline-cli` | `/usr/bin/decline-app`, `/usr/bin/decline-cli` | `/usr/bin/decline-dev-app`, `/usr/bin/decline-dev-cli` (or `~/.local/opt/decline-dev/usr/bin/…` for the per-user install) |
| Resources | `/usr/lib/Cline` | `/usr/lib/Decline` | `/usr/lib/Decline Dev` |
| Updates | upstream feed | disabled | disabled |

The `CLINE_DIR`, `CLINE_HUB_PORT` and `CLINE_PROVIDER_STAGE` values are applied by the Rust shell (`src-tauri/src/main.rs`) to the desktop backend and inherited by every CLI/Hub child it spawns. Side-by-side channels own their profile: the shell sets these variables unconditionally (overriding anything inherited from the launching shell — e.g. a terminal panel spawned inside another channel exports that channel's profile), so a channel can never be pointed at another channel's data by accident. The bundled `decline-cli`/`decline-dev-cli` still honour explicit env variables when invoked directly.

## Test channel (Decline Dev)

Test builds ship as a separate channel that runs **next to** the installed Decline and cannot touch it: its own product name, identifier (`bot.decline.app.dev`), binaries (`decline-dev-app`/`decline-dev-cli`), resource directory (`/usr/lib/Decline Dev`), package (`decline-dev`), data directory (`~/.decline-dev`) and Hub port (25465). The window title reads `Decline Dev vX.Y.Z_pre`.

Build the rpm (with `CLINE_DESKTOP_CLI_NAME=decline-dev-cli`, which names the bundled CLI and is compiled into the shell):

```bash
CLINE_DESKTOP_CLI_NAME=decline-dev-cli ./node_modules/.bin/tauri build \
  --config src-tauri/tauri.decline-dev.conf.json
```

Install it either per-user (no root, recommended for tests):

```bash
./scripts/install-decline-dev.sh          # unpacks the rpm into ~/.local/opt/decline-dev
                                          # and writes ~/.local/share/applications/decline-dev.desktop
# launch from the menu ("Decline Dev") or ~/.local/opt/decline-dev/usr/bin/decline-dev-app
```

or as a separate system package (Tauri's rpm, `Name: decline-dev`; the `X.Y.Z+pre` version is fine for tests):

```bash
sudo dnf install './src-tauri/target/release/bundle/rpm/Decline Dev-<version>-1.x86_64.rpm'
# remove with: sudo dnf remove decline-dev
```

Uninstalling the per-user copy: `rm -rf ~/.local/opt/decline-dev ~/.local/share/applications/decline-dev.desktop` (data stays in `~/.decline-dev`; delete it to reset).

## Mobile web client (LAN)

The desktop sidecar can serve the built web UI to a phone or tablet on the same
network (`sidecar/mobile-web.ts`, `sidecar/mobile-access.ts`). The agent keeps
running on the desktop; the phone is a control surface for it.

**Settings -> Mobile access** (section `Mobile` in `sections.ts`) toggles the
feature. The banner there shows the pairing link(s), a copy button and a “New
pairing token” button. Settings are persisted in
`<data dir>/settings/mobile-access.json` (`{ enabled, token }`); the Tauri shell
reads the same file at launch (`mobile_access_enabled` in `main.rs`): when
enabled it sets `CLINE_SIDECAR_HOST=0.0.0.0`, and it always points
`CLINE_SIDECAR_WEB_DIR` at the bundled `webview-out` copy of the web UI.

Toggling the switch rebinds the sidecar listener **live** (`setLanExposed` on
the `startServer` handle): enabling binds `0.0.0.0`, disabling goes back to
loopback, on the same port, so the pairing link and the QR code appear right
away without restarting the app. The old listener is stopped with
`stop(false)` so established WebSocket connections (the desktop webview) stay
open; the runtime state is mirrored into `isLanExposed()` (an explicit host
argument stays a pure check) so `get_mobile_access` reports the live bind. If
the rebind fails the settings are rolled back and the command errors out.

### HTTPS (TLS)

Plain `http://` on the LAN is not a browser secure context: no notifications,
no service worker / PWA install, no clipboard. *Settings → Mobile access →
Serve over HTTPS* starts a **second listener** on `SIDECAR_PORT + 1`
(`CLINE_SIDECAR_TLS_PORT`) bound to `0.0.0.0` with a self-signed certificate.
The plain HTTP listener stays where it is — the desktop webview's loopback
transport must not become a self-signed TLS endpoint.

- `sidecar/mobile-tls.ts` runs `openssl` to create a local CA
  (`CN=Decline Local CA`) and a leaf covering `localhost`, the host name and
  every LAN IPv4 address, stored in `<data dir>/settings/mobile-tls/`
  (`ca.crt/ca.key`, `server.crt/server.key`, `san.txt`). The CA is stable; the
  leaf is reissued whenever the machine's addresses change (a new DHCP lease),
  so a phone trusts it once.
- `startServer` (`sidecar/server.ts`) exposes `setTlsEnabled`, wired to the
  `tls` flag of `set_mobile_access`; the listener starts at launch when
  `mobile-access.json` has `enabled: true, tls: true`. Settings are rolled back
  when the certificate cannot be created or the port is busy.
- `GET /ca.crt` serves the CA certificate (public material, no pairing token)
  so the phone can install it: Android → *Settings → Security → Encryption &
  credentials → Install a certificate → CA certificate*.
- The pairing links switch to `https://<lan ip>:<tlsPort>/?token=…`, the
  injected transport becomes `wss://`, and the pairing cookie gets `Secure`.
- Without the CA installed the browser/WebView shows a certificate warning —
  accepting it once works, but notifications and PWA install stay unavailable.

How serving works:

- The page is only served when opened as `http://<desktop>:<port>/?token=<token>`
  (401 “Pair this device” otherwise). The first response sets an HttpOnly cookie
  (`decline_mobile`) for the asset requests and injects
  `window.__SIDECAR_WS_ENDPOINT__` (with the per-instance approval token) and
  `window.__DECLINE_MOBILE_CLIENT__ = true` into `index.html`.
- Requests from the served page are trusted as same-origin (`Origin` host ==
  request host) so tool approvals work; any other origin is still rejected.
- While the sidecar is bound to the LAN (`CLINE_SIDECAR_HOST=0.0.0.0`) the
  transport stops trusting **originless** clients (those used to be the local
  CLI/scripts allowance on loopback) and `/transport` additionally requires the
  per-instance approval token (401 otherwise). The desktop shell and the paired
  page both receive that token, so they keep working; anything else on the
  network is refused. `isTrustedRequestOrigin` in `server.ts` and the
  `LAN-exposed sidecar hardening` tests cover this.
- `get_mobile_access` / `set_mobile_access` (sidecar commands) read/update the
  settings; changing them requires a trusted connection and works without a
  restart (the token is read per request).
- A cookie set by the HTTPS listener is `Secure`, and Chromium then ignores the
  plain-HTTP listener's `Set-Cookie` for the same name (“leave secure cookies
  alone”): the page loaded from `?token=` but every asset request answered 401,
  so the UI never booted and the phone could not even reach the settings. The
  Android client clears the WebView cookie jar before a pairing link
  (`MainActivity.clearWebViewCookies`) and the page sets a fresh cookie for the
  listener it is really served from; in a normal browser the workaround is to
  clear the site cookie (or keep using the same listener, http *or* https).
- Pages flagged as a mobile client skip first-run onboarding and the
  “what’s new” dialog (`webview/lib/mobile-client.ts`); everything else is the
  regular desktop UI, which already collapses its sidebar into a sheet below
  768px. The UI is installable as a PWA (`webview/public/manifest.webmanifest`).
- Root containers use `dvh` units (`h-dvh`, `min-h-dvh`) so mobile browser
  chrome no longer scrolls the app header off-screen.
- On phones the sidebar toggle sits at the very left of the web UI's title row
  (`SidebarTrigger` in `app/page.tsx`: `left-1.5`, a bordered chip with a
  16px icon) instead of 80px in; the chat header title lines up with it
  (`agent-header.tsx`: `max-md:pl-11`).

The build copies `webview/out` to `src-tauri/webview-out` (`bun.mts`) and the
Decline configs bundle it as a resource, so an installed app can serve the UI;
during development the path can be passed directly.

Local test with a USB phone (no Wi-Fi/TLS needed):

```bash
cd apps/examples/desktop-app
bun run build:web && cp -r webview/out src-tauri/webview-out
CLINE_SIDECAR_PORT=3131 CLINE_SIDECAR_WEB_DIR=$PWD/src-tauri/webview-out CLINE_DIR=<profile> CLINE_HUB_PORT=<hub port> CLINE_DESKTOP_CLI_PATH=$PWD/src-tauri/bin/decline-cli-x86_64-unknown-linux-gnu bun run sidecar/index.ts      # enable the feature via Settings -> Mobile access

adb reverse tcp:3131 tcp:3131 # then open the pairing link in the phone browser
```

`CLINE_SIDECAR_MOBILE_TOKEN=<token>` still enables serving directly without a
settings file (dev/test override; the packaged channels strip it).

Mobile UI behaviour:

- **Settings -> Mobile access** shows the pairing link(s) as a copyable list and
  renders the primary link (LAN address once the sidecar is bound to it) as a
  QR code (`PairingQr` in `mobile-view.tsx`, encoded locally by the vendored
  `webview/lib/vendor/qrcode-generator.js`). Scanning it with the phone camera
  opens the same `?token=` pairing link, so there is no in-app scanner. While
  the sidecar still answers on loopback only, no QR is drawn: the address would
  be unreachable from a phone.
- A paired phone counts as a mobile client (`isMobileRemoteClient()`): it skips
  onboarding/what’s new, gets a “back to sessions” button in the chat header,
  does not see the native “Open folder…” workspace picker, and uses the browser
  Notification API (`lib/desktop-notifications.ts`) instead of the Tauri shell.
- Push notifications for finished turns/approvals on a phone need HTTPS (and a
  service worker); the page itself works over plain `http://` on the LAN, and a
  PWA install likewise wants a secure context.
- **A running turn is shared state.** Run status is the session record (kept by
  the hub), not a per-client flag: `inferHydratedChatStatus` keeps a `running`
  record running instead of downgrading a mid-run transcript that ends on
  assistant narration, and the `chat_session_status: running` guard only drops
  a trailing projection within `STALE_RUNNING_AFTER_SETTLE_MS` of a *local*
  settle (`webview/hooks/use-chat-session.ts`). Opening a chat that a phone is
  driving, or reloading the phone page mid-run, now shows the working indicator
  and the Stop button, and pressing Stop/Esc aborts the run from whichever
  client is looking at it (`chat_session_command abort` → `run.abort` → host).
- Still desktop-only on small screens: the terminal tab and other
  hover/keyboard affordances.

Network checklist (Fedora):

- The sidecar listens on port `3126` (override with `CLINE_SIDECAR_PORT`).
  Fedora ships firewalld enabled and it drops incoming connections, so open the
  port for your trusted zone — otherwise the phone cannot reach the desktop:
  ```bash
  sudo firewall-cmd --add-port=3126/tcp --permanent && sudo firewall-cmd --reload
  ```
- Enable the feature only on networks you trust: the pairing token is the only
  gate and plain `http://` is not encrypted. On a shared/untrusted network keep
  the port closed and reach it over a VPN (WireGuard/Tailscale) or a TLS reverse
  proxy instead of exposing it directly.
- Browser notifications, `navigator.clipboard` and installing the PWA need a
  **secure context**: they work on `http://localhost` (e.g. via `adb reverse`)
  and over HTTPS (Tailscale Serve / reverse proxy), but not on plain
  `http://<lan-ip>`. The chat itself does not need them.

## Android app (WebView client)

`apps/decline-android/` is a small native Android client for the same mobile
web page: a WebView wrapped in a pairing screen. It remembers the last pairing
link, can paste one from the clipboard or receive it via *Share → Decline*, opens
file inputs (attachments) with the system picker, sends links to other hosts to
the browser, walks the WebView history on Back, and — for the self-signed HTTPS
listener — shows a confirmation dialog (or use the installed Decline CA and get
no dialog at all). The pairing QR code can be scanned in-app
(`QrScanActivity`: camera preview + ZXing core from `app/libs`, no Google Play
Services). Notifications: a JS shim injected into every page maps the standard
`Notification` API the mobile web UI already uses (turn finished, approval
needed, agent question) to Android system notifications through the
`DeclineAndroid` bridge (`NotificationBridge.java`), asking for the Android 13+
`POST_NOTIFICATIONS` permission on first use. It does not run any agent code:
the agent stays on the desktop, same as in a phone browser.

- **No native action bar, and the page starts below the status bar.** Android
  15+ (targetSdk 35+, the app targets 36) lays the window out behind the system
  bars whether the app asks or not. With the WebView as the whole content its
  y=0 was the top of the screen, so the first row of the web UI — the sidebar
  toggle — sat behind the status bar *and* behind the app's own action bar and
  could neither be seen nor tapped (a OnePlus on Android 16 reproduced it, an
  older Xiaomi did not). The action bar is gone (the web UI already reserves
  its own 28px title row) and the window goes edge-to-edge on purpose:
  `MainActivity.applySystemBarInsets` (`API 30+`,
  `setDecorFitsSystemWindows(false)` + `systemBars | ime | displayCutout`
  insets as padding) so page coordinates start right below the status bar and
  the composer stays above the keyboard. The three page actions (Refresh,
  pairing link, open in browser) moved from the action-bar overflow into a
  small ⋮ button over the web UI's empty title row (`buildWebContainer`,
  `showOverflowMenu` → the same `onOptionsItemSelected`). The strips the insets
  reserve take the page's own background/foreground colours (`PAGE_CHROME_JS`
  resolves the web UI's `lab()` colours through a canvas, `applyPageChrome`
  paints the strips and picks dark/light status & navigation icons).

Build without Gradle (uses the Android SDK build-tools directly, no network):

```bash
cd apps/decline-android
./scripts/build-apk.sh            # -> build/decline-android.apk (debug-signed)
./scripts/build-apk.sh --install  # same, then adb install -r
```

Needs `ANDROID_HOME` (or `~/Android/Sdk`, build-tools + a platform) and a JDK
(`JAVA_HOME`, `~/.local/opt/jdk-*`, `~/.jdks/*` or `javac` on PATH). The same
project also opens in Android Studio (`settings.gradle.kts`, AGP 8.7;
`java` sources only, no AndroidX dependencies).

## Building (Fedora, x86_64)

Prerequisites (once):

```bash
sudo dnf install gcc webkit2gtk4.1-devel gtk3-devel libsoup3-devel librsvg2-devel \
  openssl-devel libappindicator-gtk3-devel rpm-build
# bun 1.4.2 (the version the release pipeline pins) and Rust (rustup) are required
```

Then, from `apps/examples/desktop-app/`:

```bash
bun install                        # once; needs the full monorepo checkout
CLINE_DESKTOP_CLI_NAME=decline-cli ./node_modules/.bin/tauri build \
  --config src-tauri/tauri.decline.conf.json
./scripts/build-decline-rpm.sh     # -> bundle/rpm/Decline-<version>-1.x86_64.rpm
```

`CLINE_DESKTOP_CLI_NAME=decline-cli` is required: it names the bundled CLI (`bin/decline-cli`) and is compiled into the Rust shell, so the package never installs over `/usr/bin/cline-cli`.

### Why two version strings

`tauri.conf.json` must carry a **semver** version, and semver has no underscore — so the Tauri overlay uses `X.Y.Z+pre`. The public label with an underscore lives in `apps/examples/desktop-app/package.json` (`X.Y.Z_pre`, shown by *Settings → About* and used as `appVersion`), and `scripts/build-decline-rpm.sh` re-stamps the rpm from `X.Y.Z+pre` to `Version: X.Y.Z_pre` (rpm allows `_` but not `-`). The `.deb`/AppImage stay at `X.Y.Z+pre` (Debian policy forbids `_`).

The repack script reuses the payload of the rpm Tauri produced, disables post-install processing (`__os_install_post`) — `strip` would corrupt the Bun-compiled CLI — and keeps the same `Requires` (gtk3, webkit2gtk4.1, libappindicator3).

## Branching and releases

- `dev` is the integration branch: work from any device lands there (short-lived feature branches merged into `dev` are fine). `main` is the release branch — it is only advanced by merging `dev` into it (plus the version bump of a release).
- Typical loop: `git checkout dev && git pull` → commit → `git push origin dev`; when `dev` is ready: `git checkout main && git pull && git merge --ff-only dev && git push origin main`.
- A release is: bump versions (`package.json` `X.Y.Z_pre`, `tauri.decline.conf.json` and `tauri.decline-dev.conf.json` `X.Y.Z+pre`), build as above, tag `vX.Y.Z_pre`, push `main` + tag, then `gh release create vX.Y.Z_pre <rpm> --prerelease`.
- On another device: `git clone https://github.com/DELAGREEN/decline.git && cd decline && git switch dev`. Authenticate with `gh auth login` or a fine-grained personal access token limited to this repository (`Contents: Read and write`).
- Syncing upstream: `git fetch upstream && git merge upstream/main` (merge, not rebase — `main` is public). Upstream tags/branches are not kept in this fork; fetch them from the `upstream` remote when needed.
- Actions are disabled in this fork.

## Decline-specific files

| Path (under `apps/examples/desktop-app/` unless noted) | Purpose |
|---|---|
| `src-tauri/tauri.decline.conf.json` | channel overlay: product name, identifier, version, window title, bundled CLI, updater off, rpm/deb metainfo |
| `src-tauri/tauri.decline-dev.conf.json` | test-channel overlay (`Decline Dev`, `bot.decline.app.dev`, `decline-dev-app`/`decline-dev-cli`) |
| `src-tauri/linux/metainfo/decline/` | AppStream metadata for the Decline package |
| `src-tauri/linux/metainfo/decline-dev/` | AppStream metadata for the Decline Dev test channel |
| `src-tauri/src/main.rs` | channel profiles (`CLINE_DIR`, `CLINE_HUB_PORT`, `CLINE_PROVIDER_STAGE`, `CLINE_DESKTOP_PRODUCT_NAME`), `desktop_cli_name()` |
| `scripts/build-decline-rpm.sh` | re-stamps the rpm to the `package.json` (`X.Y.Z_pre`) label |
| `scripts/install-decline-dev.sh` | installs the Decline Dev rpm into `~/.local/opt/decline-dev` with a user launcher (no root) |
| `scripts/build-desktop-runtime.ts` | CLI binary name from `CLINE_DESKTOP_CLI_NAME` |
| `sidecar/cline-import.ts` | copy settings/history from the original Cline install |
| `sidecar/feature-flags.ts` | `CLINE_PROVIDER_STAGE` override |
| `sidecar/mobile-access.ts` | LAN web client settings (`mobile-access.json`), pairing token, LAN links |
| `sidecar/mobile-web.ts` | serves the built web UI to a paired device (token gate, cookie, injected transport) |
| `sidecar/mobile-tls.ts` | local CA + leaf certificates for the HTTPS listener (openssl) |
| `webview/components/views/settings/mobile-view.tsx` | Settings → Mobile access (toggle, pairing links, QR) |
| `webview/lib/mobile-access.ts`, `webview/lib/mobile-client.ts` | pairing link helpers, mobile-client flag |
| `webview/lib/vendor/qrcode-generator.*` | vendored QR encoder (MIT) for the pairing QR code |
| `webview/public/manifest.webmanifest`, `webview/public/icon-192.png` | PWA manifest and icon |
| `webview/lib/session-folders.ts`, `webview/components/agent-sidebar.tsx` (`FolderRow`) | sidebar session folders (drag & drop, context menu, persistence) |
| `webview/lib/brand.ts` | `rebrandText`, `displayVersion` |
| `webview/lib/i18n.ts`, `webview/lib/locale-ru.ts`, `webview/lib/dom-translate.ts` | localization + DOM pass |
| `webview/components/views/settings/cline-import-section.tsx` | import card |
| `webview/components/views/settings/provider-definition-editor.tsx`, `model-capability-chips.tsx`, `model-capabilities.ts` | provider definition and per-model capabilities UI |
| `apps/decline-android/` (repo root) | native Android WebView client for the mobile web page (+ `scripts/build-apk.sh`) |
| `DECLINE.md` (repo root) | this file |

## Known limitations

- Model selection in the chat follows “last chosen provider/model” (shared across the desktop and paired devices in `<data dir>/settings/model-selection.json`); the provider's *Default Model* only seeds first-time setup and CLI/Hub calls that do not pass a model explicitly.
- Automatic updates are disabled on purpose; install a new rpm to upgrade.
- The marketplace catalog is still the upstream one (GitHub Pages); only cline.bot account/cloud/connector surfaces are retired.
- `evals/cline-bench` is an upstream git submodule and is not populated in a default checkout.
- The mobile web client defaults to plain `http://` on the LAN; enable *Serve over HTTPS* (self-signed local CA) for a secure context (notifications, service worker/offline, PWA install, clipboard). Push notifications still need a service worker + a push service, neither of which Decline provides.

