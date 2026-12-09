# Third-Party Notices

Kino's own source code is licensed under the MIT License (see `LICENSE`).

Kino's **release binaries** bundle, or run as separate helper processes, the
third-party components listed below. These components are **not** part of this
source repository — they are fetched at package time and shipped only inside the
release archives, where their full license texts and source archives are
included (the `network-licenses/` folder of each package). This file is a
summary; the bundled texts are authoritative.

| Component | Version | Used as | License |
| --- | --- | --- | --- |
| [EasyTier](https://github.com/EasyTier/EasyTier) | 2.6.4 | Separate helper processes (`easytier-core.exe`, `easytier-cli.exe`) invoked as subprocesses for the private friend network | LGPL-3.0 |
| [Wintun](https://www.wintun.net/) | prebuilt | Virtual network adapter driver used by EasyTier (`wintun.dll`) | Wintun Prebuilt Binaries License |
| WinPcap / Packet.dll | — | Packet capture helper (`Packet.dll`) used by the network stack | WinPcap License; Packet.dll under a BSD-style license |
| [Electron](https://www.electronjs.org/) | 45.3.4 | Application runtime | MIT |
| [ws](https://github.com/websockets/ws) | 8.23.0 | WebSocket signaling | MIT |

### Notes on the copyleft components

- **EasyTier (LGPL-3.0)** and **Wintun** are invoked as independent executables /
  loaded drivers, not linked into Kino's code. Kino and EasyTier communicate over
  a local control channel; this is mere aggregation, so Kino's own code remains
  under the MIT License. The corresponding source for EasyTier v2.6.4 is included
  in every release (`network-licenses/EasyTier-v2.6.4-source.zip`), and the
  LGPL-3.0 / GPL-3.0 texts ship alongside it, satisfying the LGPL's requirement to
  provide the library's source and license.
- **WinPcap source** is likewise included in releases
  (`network-licenses/WpcapSrc_4_1_3.zip`) with its provenance notes.

If you redistribute Kino's **binaries**, keep the `network-licenses/` folder
intact so these notices and sources travel with them. Redistributing only this
**source** repository (which contains none of those binaries) carries no such
obligation beyond the MIT terms above.

### Attribution

Kino stands on the shoulders of EasyTier for its peer-to-peer private network,
Electron and Chromium for the app and WebRTC, and Wintun for the virtual
adapter. Thank you to those projects.
