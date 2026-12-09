<img src="assets/icon.svg" alt="" width="96" align="right">

# Mosaic

Several websites side by side in one window, each with its own address and its own saved login.

![Four windows of the same game, each logged in to a different account](docs/screenshots/windows.png)

Mosaic is a small desktop app for keeping up to four sites (or four accounts on the same site) open and visible at
once. Each panel has its own storage, so logins never mix, and everything is remembered between sessions: the
windows, their names, their addresses and the app's size and position.

It started as a way to play several Ragnarok Classic Idle accounts at the same time, so it comes with plugins for that
game. On any other site those plugins stay off.

## Features

- **Up to 4 panels in one window.** One panel fills the window, two sit side by side, three or four form a 2x2 grid.
  Any panel can be enlarged to fill the window and restored with one click.
- **An address per panel.** Click the address in a panel's bar, type a new one and press Enter. It is saved, so the
  panel opens there next time. A new panel starts on the same site as the last one you added.
- **Separate logins.** Every panel has its own cookies and storage, so you can be logged in to several accounts of
  the same site. Google and Discord login popups work.
- **Full speed in the background.** Panels keep running when the window is minimized or another panel has focus.
- **Plugins for specific sites,** listed on the Plugins tab. Each one runs only on its own site and can be switched
  on or off.

## Plugins

![The Plugins tab](docs/screenshots/plugins.png)

### RO Classic Idle

Only used on `https://play.roclassicidle.com.br/`. The plugins read the game and use its own buttons; they never play
for you.

![Four accounts hunting at once, each panel bar showing its DPS](docs/screenshots/playing.png)

- **DPS meter:** your DPS and your party's in the panel bar. The button opens the full board with a per-skill
  breakdown. Only hits within about 14 cells of your character reach the client, so members far away show as
  incomplete.

  ![An enlarged panel with the DPS board open: each party member's DPS, share, live rate and total damage](docs/screenshots/dps-meter.png)
- **Anti-idle:** the server puts a character to sleep after 30 minutes standing still in town. After 2 minutes idle in
  town, this plugin teleports to your party leader (when the leader is on another map) or goes back to your last
  hunting map. It is off until you switch it on in a panel's bar.

## Download

Get the latest version from the [Releases page](https://github.com/caiodesign/mosaic/releases) (Windows 10 and 11,
64-bit):

- **`Mosaic-Setup-<version>.exe`**: installer, adds Mosaic to the Start menu and the desktop.
- **`Mosaic-<version>-portable.exe`**: runs without installing.

The files are not code-signed yet, so Windows SmartScreen may say it "protected your PC". Click **More info**, then
**Run anyway**.

## Running from source

You need Windows and [Node.js](https://nodejs.org/) (version 22 or newer).

```sh
git clone https://github.com/caiodesign/mosaic.git
cd mosaic
npm install
npm start
```

To get a desktop shortcut, run this once:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/create-shortcut.ps1
```

Electron also runs on macOS and Linux, but Mosaic has only been tested on Windows 11.

## Using it

| To | Do this |
| --- | --- |
| Add a panel | **+ Add window** in the top bar (up to 4) |
| Rename a panel | Click its name in the panel bar |
| Change its address | Click its address in the panel bar, type, press Enter (Esc cancels) |
| Fill the window with one panel | **Enlarge**, then **Restore** to go back |
| Go back to the panel's own address | **Reload** |
| Remove a panel | **Remove** (this also deletes its saved login) |
| Turn a plugin on or off | **Plugins** tab |

Only `https` addresses are accepted. Typing `example.com` opens `https://example.com/`.

## Privacy and security

- Nothing leaves your computer: no server, no account, no telemetry, no auto-update.
- Every site panel is sandboxed, with context isolation and no access to Node.js.
- Plugins run in the app itself, not inside the page. A plugin that needs the game's traffic is attached only to its
  own panel, and only while it runs.
- Saved data lives in `%APPDATA%\mosaic`: `state.json` for the window list and settings, plus one storage folder per
  panel.

## Development

```sh
npm test
npm run dist   # builds the installer and the portable .exe into dist/
```

- `src/main.js`: the app window, panels and everything the UI can ask for
- `src/ui/`: the top bar, panel bars and Plugins tab
- `src/plugins/`: plugins (the contract is documented at the top of `host.js`; groups for the Plugins tab are in
  `catalog.js`)
- `docs/design.md`: design decisions and their history

After a game update, regenerate the RO Classic Idle tables from the live client with
`node scripts/gen-ro-tables.mjs`.

### Writing a plugin

A plugin is a module in `src/plugins/<id>/` that exports an `id`, a `name`, a `description` and a `matches(url)`
check, plus a `create(ctx)` that returns its instance. Add it to `src/plugins/index.js` and to a group in
`src/plugins/catalog.js`. A test checks that every plugin is in exactly one group and that each group lists only the
site its plugins really run on.

## License

MIT.
