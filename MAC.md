# Maxwell on macOS

Maxwell runs on Macs from 1.0: on Apple silicon (M1 and later) and on Intel Macs. It is the same app as on Windows and [Linux](LINUX.md): the same chats, assistants, tools and tests. This page covers what is different on a Mac. Everything else is in the [user guide](docs/GUIDE.md).

## Install

1. Download the disk image for your Mac and its `.sha256` file from [the latest release](https://github.com/Nyquest-ai/maxwell/releases/latest): `Maxwell-<version>-mac-arm64.dmg` for Apple silicon, `Maxwell-<version>-mac-x64.dmg` for an Intel Mac. (**Apple menu → About This Mac** shows **Chip: Apple M…** or **Processor: Intel**.) A release may have only the Intel image when GitHub had no Apple silicon Mac free to build it; the Intel image also runs on Apple silicon through Rosetta 2, which macOS offers to install the first time.
2. Check the download in Terminal, for example: `shasum -a 256 -c Maxwell-<version>-mac-arm64.dmg.sha256`.
3. Open the disk image and drag **Maxwell** to **Applications**.
4. Open Maxwell from Applications. The first time, macOS says it cannot check Maxwell for malicious software, because Maxwell is not yet signed with an Apple Developer ID or notarized. Choose **Done**, open **System Settings → Privacy & Security**, and next to the message about Maxwell choose **Open Anyway**. macOS asks once; later starts open directly.

Each disk image is built and tested on a GitHub macOS runner of its own kind (Intel or Apple silicon) by the [release workflow](.github/workflows/release.yml), from the tagged commit, with an ad hoc signature (Apple silicon runs nothing unsigned). Check each download against its `.sha256` file.

## Your keychain

Maxwell encrypts your chats, settings and keys with a key kept in your login keychain ("Maxwell Safe Storage"). macOS may ask once whether Maxwell may use it; choose **Always Allow**. Your profile is `~/Library/Application Support/Maxwell`.

## Assistants

Maxwell finds the coding CLIs on your `PATH` and in the usual install folders, even when you open it from Applications: Homebrew (`/opt/homebrew/bin`), `~/.local/bin`, npm's global folder, nvm's newest Node, `~/.bun/bin`, `~/.opencode/bin`, `~/.grok/bin` and `/usr/local/bin`.

- **Install:** install each CLI with its publisher's instructions for macOS, then choose **Check again** under **Connections**.
- **Sign in:** **Sign in** opens the CLI's own sign-in in Maxwell's terminal. A browser may open. Close the terminal when it is done; Maxwell then checks the sign-in.
- **Terminal:** the terminal button opens your login shell (zsh by default).

## Updates

Maxwell checks GitHub for a newer release as on Windows. On a Mac, **Download update** downloads the disk image for the kind of Maxwell you run (the Intel build stays on the Intel build, also under Rosetta), checks it against the release's `.sha256`, saves it in your Downloads folder and opens it. Drag Maxwell to Applications and replace the old copy, then quit Maxwell (Cmd + Q) and open it again. Your chats and settings stay where they are.

## What is Windows only

- **Voice input** uses Moonshine on a Mac (offline, English only; the model downloads once on first use). macOS asks once for the microphone.
- **Start with Windows** has no Mac setting yet. Add Maxwell under **System Settings → General → Login Items** instead.
- **Install for you** uses WinGet, so on a Mac you install the CLIs yourself (above).
- **Keyboard:** Maxwell's own shortcuts use Ctrl, as on Windows (Ctrl + K, Ctrl + B). Text editing uses the Mac keys (Cmd + C, Cmd + V, Cmd + Z).
- **Optional add-ons:** as on Windows, FFmpeg (media conversion and `/film`) and the document helpers are not part of the app. The Google Colab setup script is Windows only.

## Build from source

On a Mac (Apple silicon or Intel), Node.js 24, Python 3 and the Xcode command line tools (`xcode-select --install`):

```bash
npm ci
node tools/build-mac.cjs             # dist/Maxwell/Maxwell.app
node tools/build-mac.cjs --package   # and dist/release/Maxwell-<version>-mac-<arm64|x64>.dmg for this Mac
node tools/fuse-check.cjs            # the fuses and the app.asar integrity record
npm run verify                       # everything, as the release workflow runs it
```

The build sets the same Electron fuses as `Maxwell.exe`, including embedded ASAR integrity: `Info.plist` records the hash of the `app.asar` header, and Maxwell refuses to start with a changed archive.

For the UI tests, point `RELAY_CODEX_PATH`, `RELAY_CLAUDE_PATH`, `RELAY_AGY_PATH`, `RELAY_GROK_PATH` and `RELAY_OPENCODE_PATH` at a copy of `/usr/bin/true` when the CLIs are not installed, and set `TMPDIR` to a folder that is not behind a link (the default under `/var` is). For the media and document tests, set up FFmpeg and the document tools as in the [release workflow](.github/workflows/release.yml) macOS job; the reviewed FFmpeg from `imageio-ffmpeg` 0.8.2 is `ffmpeg-macos-aarch64-v9.0` on Apple silicon, SHA-256 `591260c945d0eef150e3bf82b0ef988bd36a9cecc18ff05d6679617159f0a95e`, and `ffmpeg-macos-x86_64-v9.0.2` on Intel, SHA-256 `a45b462cf91ed89148ae218c4577e30896485d7a6792c3673bcf5f823fa01b63`.
