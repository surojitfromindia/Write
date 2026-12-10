# Building Write on a Mac

This guide covers building Write as a Mac app (`Write.app`) and a disk image (`.dmg`) from this source code. The build has to run on a Mac: Apple's tools don't run on Windows.

## Before you start

Install these once on the Mac:

1. **Xcode Command Line Tools**

   ```sh
   xcode-select --install
   ```

2. **Rust**

   ```sh
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```

   Close the Terminal window and open a new one afterwards.

3. **Node.js 20 or later.** Download the installer from nodejs.org, or use Homebrew:

   ```sh
   brew install node
   ```

## Build the app

1. Unzip the source code and open Terminal in that folder.

   ```sh
   cd ~/Downloads/Write
   ```

2. Install the JavaScript packages. The zip leaves them out because they're large and are rebuilt for each system.

   ```sh
   npm ci
   ```

3. Build.

   ```sh
   npx tauri build
   ```

   The first build takes several minutes. Later builds are faster.

The finished files are in `src-tauri/target/release/bundle/`:

- `macos/Write.app`: the app. Drag it into Applications.
- `dmg/Write_1.0.0_aarch64.dmg`: a disk image for giving the app to someone else.

### Build for both Apple Silicon and Intel Macs

The steps above build for the kind of Mac you're on. To make one app that runs on both:

```sh
rustup target add x86_64-apple-darwin aarch64-apple-darwin
npx tauri build --target universal-apple-darwin
```

The files are then in `src-tauri/target/universal-apple-darwin/release/bundle/`.

## Open the app the first time

The app isn't signed with an Apple Developer ID, so macOS blocks it the first time with a message that it can't check the app for malicious software.

1. In Finder, right-click **Write** and choose **Open**.
2. In the message that appears, choose **Open**.

macOS remembers this, and Write opens normally after that.

> **Note:** To give the app to other people without this message, it has to be signed and notarised. That needs an Apple Developer account (US$99 a year). See "Code signing" in the Tauri documentation: https://v2.tauri.app/distribute/sign/macos/

## Work on the code

To run Write with live reloading while you change it:

```sh
npm run app
```

Changes to CSS and TypeScript show in the open window within a second. Changes to Rust rebuild and restart the app.

## How Write differs on a Mac

| | Windows | Mac |
|---|---|---|
| Window buttons | Write's own, at the top right | The system's red, yellow and green buttons, at the top left |
| Shortcut keys | Ctrl | ⌘ (Command). The labels in menus and tooltips change to match. |
| Next and previous tab | Ctrl+Tab | ⌃Tab (Control). ⌘Tab switches apps. |
| Find and replace | Ctrl+H | ⌥⌘F. ⌘H hides the app. |
| Focus mode | F11 | F11 or ⌃⌘F. F11 shows the desktop by default. |
| Close tab | Ctrl+W | ⌘W |
| Close window | The × button | ⇧⌘W, or the red button |
| Settings and drafts | `%APPDATA%\Write` | `~/Library/Application Support/Write` |

The menu bar has three menus:

- **Write:** About, Hide and Quit.
- **Edit:** Cut, Copy, Paste and Select All.
- **Window:** Minimise, Zoom and Close Window.

Everything else is in Write's own ⋮ menu and the command palette (⌘/).

## Check after the first build

These parts were written on Windows and couldn't be run there, so check them on the Mac:

- [ ] The red, yellow and green buttons sit centred in the title bar, clear of the pen logo. If they're too high or low, change `trafficLightPosition` in `src-tauri/tauri.macos.conf.json` and the matching numbers in `src-tauri/src/windows.rs` (`14.0, 13.0`). The second number moves them down.
- [ ] ⌘C, ⌘V and ⌘X work in the document, and ⌘Z undoes.
- [ ] ⌘W closes a tab, not the window.
- [ ] Double-clicking a `.md` file in Finder opens it in Write, both when Write is closed and when it's already open.
- [ ] ⌘Q with unsaved changes: the drafts come back the next time Write opens.
- [ ] Dragging the empty part of the title bar moves the window.

## Files that matter for the Mac build

- `src-tauri/tauri.macos.conf.json`: Mac-only settings, merged over `tauri.conf.json`. It sets the native window buttons, `.app` and `.dmg` output, and the `icon.icns` icon.
- `src-tauri/src/lib.rs`: the Mac menu bar (`mac_menu`) and opening files from Finder (`RunEvent::Opened`).
- `src-tauri/src/windows.rs`: the same window style for windows opened with New window.
- `src/lib/platform.ts`: detects the Mac and shows shortcuts as ⌘ ⌥ ⇧.
- `src/styles/app.css`: the `.ed.mac` rules make room for the window buttons.
