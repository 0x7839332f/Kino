<div align="center">

<img src="assets/seyir-mark.svg" width="88" height="88" alt="Kino">

# Kino

**Private screen sharing for you and your friends.**

Share a window or a whole monitor, pick exactly which apps' audio goes out, and
watch together over a private peer-to-peer network — no accounts, no servers you
don't control, no public rooms.

[![Release](https://img.shields.io/github/v/release/0x7839332f/kino?color=c6f432&label=release)](https://github.com/0x7839332f/kino/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-c6f432.svg)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows%2011%20x64-2a2b29)

🇹🇷 **Türkçe:** [README.tr.md](README.tr.md)

</div>

---

<p align="center">
  <img src="docs/screenshots/home.png" width="49%" alt="Home">
  <img src="docs/screenshots/setup.png" width="49%" alt="Broadcast setup">
</p>
<p align="center">
  <img src="docs/screenshots/live.png" width="80%" alt="Live broadcast with chat">
</p>

## What is Kino?

Kino is a small Windows desktop app for watching things together with a close
group of friends — a game, a match, a movie night, a screen share. One person
**hosts** (shares a window or monitor and chooses which app audio and microphone
go into the stream); everyone else **joins** with a 6-digit code and watches
right inside the app. There's a chat, a viewer list, a cinema mode, and an
optional chat overlay you can show over a borderless-fullscreen game.

It's built for a **private friend group**, not the public internet: the group is
a shared secret, and only people who have it can find or join each other's
broadcasts.

## Features

- **Share a window or a full monitor**, 720p–1440p, 30 or 60 FPS, hardware H.264
  when available. A single total video budget is shared across viewers.
- **Per-app audio** — choose exactly which applications' sound (and your mic) go
  into the broadcast, each with its own volume. Your local monitoring is separate
  from what viewers hear.
- **Private peer-to-peer network** over [EasyTier](https://github.com/EasyTier/EasyTier) —
  friends on different networks connect directly with just a numeric code. A
  local-network mode is included too.
- **Chat, viewer list, cinema mode, real fullscreen**, a quiet per-message sound,
  and a transparent chat overlay with adjustable position and screen.
- **English & Turkish** — switch any time from the TR | EN toggle in the title
  bar; auto-selects from your system language.
- **In-app updates** straight from GitHub Releases, verified by SHA-256, with the
  friend-group key kept untouched.

## How it works

- **The friend group is a key**, not an account. It's a small secret
  (`friend-group-v2.json`) that defines a private EasyTier virtual network. Only
  holders of the same key can see each other.
- **The key never ships in a public build.** The installer you hand a friend
  directly carries the key; the first run copies it into the user's data folder
  (`%APPDATA%\Kino`). Public release packages are **keyless** and used only for
  updates — so the repository and the releases never expose your group.
- **Media is peer-to-peer (WebRTC)** inside the private network. Signaling, chat,
  names and the viewer list run over a small room server the host opens on the
  EasyTier address.
- **Admin prompt:** starting the internet network asks for Windows administrator
  permission once (EasyTier sets up a virtual adapter).

## Install

Kino is distributed as a per-user installer (no admin needed; it installs to
`%LOCALAPPDATA%\Kino` and auto-updates in place).

- **Joining a friend's group?** Ask the group's owner for their
  `Kino-<version>-Setup-kurulum.exe` — that installer carries the group key. Run
  it once; after that, updates arrive in-app.
- **Starting your own group?** Build from source (below). Your first package
  generates a fresh private key, and you hand the resulting keyed installer to
  your friends.

The public [Releases](https://github.com/0x7839332f/kino/releases) host the
**keyless** update packages (and an optional keyless installer for people who
import a key separately).

## Build from source

Requires **Node.js**, **CMake**, **Visual Studio C++ Build Tools**, and the
**Windows SDK** (Windows 11 x64).

```powershell
npm ci
npm run build:native
npm run package      # keyed installer for your friend group (generates a key on first run)
```

The native helpers (process-level audio capture, window/monitor info, the
elevated EasyTier launcher) build via CMake/MSVC. Packaging also needs the
EasyTier **engine binaries** — `easytier-core.exe`, `easytier-cli.exe`,
`wintun.dll`, `Packet.dll` — which are **not** in this repo. Fetch them from the
[EasyTier releases](https://github.com/EasyTier/EasyTier/releases) (v2.6.4) plus
Wintun, arrange them under an engine folder, and point `SEYIR_PIKO_PATH` at it
(see `scripts/package.cjs` for the expected layout).

Other scripts: `npm run setup` wraps a built folder into a per-user installer,
and `npm run release` builds the keyless update package. `npm test` runs the
unit/regression suite; `npm run test:cinema` / `test:desktop` drive the real
Electron app end-to-end.

## Tech

Electron · vanilla JS/HTML/CSS · WebRTC · `ws` for signaling · Windows C++17
native helpers (WASAPI per-process audio, window/monitor info, elevated network
launcher) · EasyTier for the private network · Playwright for app tests.

## License

Kino's own source is [MIT](LICENSE) © 2026 0x7839332f.

Release binaries bundle third-party components (EasyTier, Wintun, WinPcap/Npcap,
Electron) under their own licenses — see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). EasyTier and Wintun run as
separate processes / drivers, so Kino's code stays MIT; the components' licenses
and source travel inside each release package.

## Acknowledgments

Built on [EasyTier](https://github.com/EasyTier/EasyTier),
[Electron](https://www.electronjs.org/), and [Wintun](https://www.wintun.net/).
