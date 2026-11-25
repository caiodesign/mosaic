# RO Multi: design

Date: 2026-11-24

## Intent

Play several Ragnarok accounts on https://play.roclassicidle.com.br/ at the same time, all visible in one window, without
juggling separate browser profiles or browsers. Each account must stay logged in between sessions.

## Goals

- One desktop window showing every account at once: 2 accounts side by side, 3 or 4 accounts in a 2x2 grid.
- Each account has fully separate storage (cookies, local storage), so logins never mix and survive restarts.
- Logins work with Google, Discord and username/password (proven by the login test on 2026-11-24).
- Every account keeps running at full speed, including when the window is minimized or another panel is focused.
- Adding accounts 3 and 4 later takes a click, with no code change.

## Non-goals

- No bots: the app never plays for the player. The only exceptions are the plugins below, each one small, visible in the
  panel bar and switchable per account (changed on 2026-11-24, see "Plugins").
- No server, account system, telemetry, remote code or auto-update.
- No installer for now.

## Anti-goals

- Anything that sends logins, cookies or game data off the PC.
- Disguising the app to bypass Google's login checks.

## Constraints

- Windows 11, single user. Node.js is already installed.
- Built with Electron, pinned to an exact version (45.2.3, already checksum-verified for this project).
- Every game panel is sandboxed with context isolation, no Node access and no preload script.

## Approaches considered

1. **Firefox Multi-Account Containers.** Zero code and real-browser logins, but only one account is visible at a time and
   background tabs can slow down. Rejected: the user wants to see all accounts at once.
2. **Own Electron app (chosen).** One window, one isolated session per account, layout and speed under our control. The
   risk was Google refusing the login in an app; the login test showed Google and Discord both work.

## Decisions

- **Layout:** 1 account fills the window, 2 split it in half, 3 or 4 use a 2x2 grid with an empty slot when there are 3.
- **Panel bar (my call):** each panel gets a thin bar with the account label, an Enlarge/Restore button and a Reload
  button. Double-click to enlarge was dropped because double-clicks belong to the game.
- **Top bar (my call):** an "Add account" button (up to 4) and, per account, rename and remove. Removing asks first and
  also deletes that account's saved login.
- **Login popups:** Google and Discord popups open as small windows that share their account's session; only https pages
  may open.
- **Persistence:** accounts list, labels and window size/position are saved in a small JSON file in the app's data
  folder.
- **Reuse test logins (my call):** the first launch reuses the Google and Discord sessions from the login test, so the
  player does not log in again. The test folder is deleted afterward.
- **Launch (my call):** a desktop shortcut starts the app. Packaging into a single .exe can come later.
- **Location:** `C:\Users\caioo\Workspace\ro-multi`.

## Left to the builder

- File structure and code organization.
- Exact visual styling of the bars (keep them thin and out of the game's way).
- How to handle a panel that crashes or fails to load (show a short message and a Reload button).

## Plugins (added 2026-11-24)

The app is meant to host other websites later, so anything specific to one site lives in a plugin
(`src/plugins/<id>/`), listed in `src/plugins/index.js`. The contract is documented at the top of `src/plugins/host.js`.

- **Per panel.** Every game panel runs its own copy of each plugin, so accounts in different parties get separate
  numbers.
- **The game page stays untouched.** Plugins run in the main process. A plugin that needs the page's WebSocket traffic,
  or needs to press a page button, gets it through Electron's DevTools protocol, attached to that panel only while
  such a plugin runs. Game panels keep their sandbox, context isolation and no-preload rule.
- **Match by address.** A plugin starts and stops as the panel's page changes, based on its `matches(url)`.
- **UI.** A plugin can add an on/off switch to the panel bar, and a side panel (drawn by `src/ui/plugins/<id>.js`
  from the plugin's `status()` data) that takes a strip on the right of that account's panel.
- **Saved per account:** whether each plugin is on and whether its side panel is open (`accounts[].plugins` in
  `state.json`).

### DPS meter (`ro-dps`), on by default on the Ragnarok site

A port of the party DPS meter from `ro-classic-idle-helper` (spec: that project's `docs/dps-meter.md`). Read-only.
The bar shows the player's DPS and the party's; the button opens the full board with per-skill breakdown and Reset.
Only hits within about 14 cells of the character are visible to the client, so far-away members show as incomplete.
Tables come from the live client: `node scripts/gen-ro-tables.mjs` after a game update.

### Anti-idle (`ro-anti-idle`), off by default

The server puts a character to sleep after 30 minutes standing still in a town. The client never kicks on lack of
mouse or keyboard input, so fake input would not help. Instead: when the character has been in a town for 2 minutes
without moving or fighting, and the party leader is online on another map, the plugin clicks the game's own
"Teleportar até o líder" button (at most once every 30 s). It does nothing when the player is the leader, has no
party, or the leader is in the same map.
