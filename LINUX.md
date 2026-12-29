# Maxwell on Linux

Maxwell runs on 64-bit Linux (x64) from 0.100. It is the same app as on Windows: the same chats, assistants, tools and tests. This page covers what is different on Linux. Everything else is in the [user guide](docs/GUIDE.md).

## Install

Each release carries two Linux files, each with a `.sha256` file:

| File | For |
|---|---|
| `maxwell_<version>_amd64.deb` | Ubuntu, Debian and other Debian-based systems (tested on Ubuntu 24.04). Installs Maxwell in `/opt/Maxwell`, adds it to your app menu and the `maxwell` command. |
| `Maxwell-<version>-linux-x64.tar.gz` | Other x64 distributions. Unpack it and run `maxwell` from the folder. |

Install the `.deb` with your software installer, or in a terminal:

```bash
sha256sum -c maxwell_<version>_amd64.deb.sha256
sudo apt install ./maxwell_<version>_amd64.deb
```

The `.deb` sets up Chromium's sandbox helper (`chrome-sandbox`, owned by root). The `.tar.gz` cannot do that. If Maxwell from the `.tar.gz` stops with a message about the sandbox, either install the `.deb`, or as root run `chown root:root chrome-sandbox && chmod 4755 chrome-sandbox` in the Maxwell folder. Do not run Maxwell with `--no-sandbox`.

Linux packages are not signed. Check each download against its `.sha256` file.

## Your keyring

Maxwell encrypts your chats, settings and keys with your desktop keyring: GNOME Keyring, KWallet, or another Secret Service. GNOME, KDE Plasma, Cinnamon, Xfce and most desktops start one when you sign in.

Without a keyring Chromium would fall back to a fixed password that anyone can read, so Maxwell refuses to start and says so. On a desktop without a keyring, install `gnome-keyring` (the `.deb` recommends it), sign out and sign in again. Maxwell asks Chromium for GNOME Keyring through libsecret everywhere except KDE, where it uses KWallet. To choose a backend yourself, start Maxwell with `--password-store=gnome-libsecret` or `--password-store=kwallet6`.

Your profile is `~/.config/Maxwell` (`relay-v1.bin` and its backups).

## Assistants

Maxwell finds the coding CLIs on your `PATH` and in the usual install folders, even when you start it from the app menu: `~/.local/bin`, npm's global folder (`~/.npm-global/bin`), nvm's newest Node, `~/.bun/bin`, `~/.opencode/bin`, `~/.grok/bin`, `/usr/local/bin` and `/snap/bin`.

- **Install:** install each CLI with its publisher's instructions for Linux, then choose **Check again** under **Connections**. Windows installs them through WinGet, which Linux does not have.
- **Sign in:** **Sign in** opens the CLI's own sign-in in Maxwell's terminal (`codex login`, `claude auth login`, `agy login`, `grok login --oauth`, `opencode auth login`). A browser may open. Close the terminal when it is done; Maxwell then checks the sign-in.
- **Terminal:** the terminal button opens your login shell (from `/etc/shells`, else bash) where Windows opens PowerShell.

## Updates

Maxwell checks GitHub for a newer release as on Windows. On Linux, **Download update** downloads the package for your copy, checks it against the release's `.sha256`, saves it in your Downloads folder and shows it. An installed copy (`/opt/Maxwell`) gets the `.deb`: open it with your software installer, or run `sudo apt install ./maxwell_<version>_amd64.deb`. A copy from the `.tar.gz` gets the new `.tar.gz`. Then quit Maxwell (Ctrl + Q) and open it again. Your chats and settings stay in `~/.config/Maxwell`.

## What is Windows only

- **Voice input** uses Moonshine on Linux (offline, English only; the model downloads once on first use). Windows dictation, with its other languages, is Windows only.
- **Start with Windows** has no Linux setting yet. Add `maxwell --hidden` to your desktop's startup apps instead.
- **Install for you** uses WinGet, so on Linux you install the CLIs yourself (above).
- **Optional add-ons:** as on Windows, FFmpeg (media conversion and `/film`) and the document helpers (PDF page pictures and older Office formats) are not part of the packages. For a source build, set them up as in [Tests](#tests). The Google Colab setup script is Windows only.

## Build from source

Use Ubuntu 24.04 (or WSL 2 with Ubuntu 24.04 on Windows) with Node.js 24, Python 3 and a C++ compiler for the terminal runtime:

```bash
sudo apt install build-essential python3 python3-pip python3-venv rsync \
  libgtk-3-0t64 libnss3 libasound2t64 libgbm1 libsecret-1-0 libxss1 libxtst6 \
  xvfb dbus-x11 gnome-keyring
npm ci
node tools/build-linux.cjs            # dist/Maxwell/maxwell
node tools/build-linux.cjs --package  # and dist/release: the .deb and .tar.gz
```

The build compiles node-pty for the terminal from the pinned `tools/package-lock.json` with npm's own node-gyp. It sets the same Electron fuses as `Maxwell.exe`, except embedded ASAR integrity, which Electron does not offer on Linux. `node tools/fuse-check.cjs` checks them on the built app.

## Tests

`npm test` runs the unit tests on Linux as on Windows. The UI tests need a display and an unlocked keyring. On a server or in WSL, run them under Xvfb with a session keyring:

```bash
export XDG_CURRENT_DESKTOP=GNOME
xvfb-run -a -s "-screen 0 1600x1000x24" dbus-run-session -- \
  bash -c 'printf test | gnome-keyring-daemon --unlock --components=secrets >/dev/null; npm run verify'
```

The UI tests list an assistant only when its program exists. Point `RELAY_CODEX_PATH`, `RELAY_CLAUDE_PATH`, `RELAY_AGY_PATH`, `RELAY_GROK_PATH` and `RELAY_OPENCODE_PATH` at a copy of `/usr/bin/true` when the CLIs are not installed. For the media and document tests, put the Linux FFmpeg from `imageio-ffmpeg` 0.8.2 (SHA-256 `0d709a0bed1a43f24cd2c420878c63afea4580671b6949ad19ed124572f3bc3d`) at `dist/tools/gambit-media/ffmpeg`, and install the document tools and `dist/test-python` as in the [release workflow](.github/workflows/release.yml) Linux job.

Each release builds and tests Linux on GitHub's Ubuntu 24.04 runners in the same workflow as Windows, and is published only when both pass.
