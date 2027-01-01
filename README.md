<p align="center">
  <img src="./assets/brand/kiln-ember-k-1024.png" width="120" height="120" alt="Kilne" />
</p>

<h1 align="center">Kilne</h1>

<p align="center"><strong>Where things get forged and shipped.</strong><br />An open-source, voice-first control plane for coding agents across <strong>AR, VR (Meta Quest), Mobile, Desktop, and Web</strong>.</p>

<p align="center">
  <a href="https://kilne.ai">Website</a> ·
  <a href="https://github.com/5dlabs/kilne">Source</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="./docs/designs/kiln-spatial-architecture.md">Spatial Architecture</a>
</p>

<p align="center">
  <strong>Built on</strong><br />
  <a href="https://github.com/pingdotgg/t3code"><img src="https://img.shields.io/badge/T3_Code-18181B?style=for-the-badge&logo=typescript&logoColor=white" alt="T3 Code" /></a>
  <a href="https://livekit.io"><img src="https://img.shields.io/badge/LiveKit-0B1020?style=for-the-badge&logo=livekit&logoColor=38BDF8" alt="LiveKit" /></a>
  <a href="https://omarchy.org"><img src="https://img.shields.io/badge/Omarchy-111827?style=for-the-badge&logo=archlinux&logoColor=1793D1" alt="Omarchy" /></a>
  <a href="https://deepmind.google/technologies/gemini/"><img src="https://img.shields.io/badge/Gemini-1A1D2E?style=for-the-badge&logo=googlegemini&logoColor=8AB4F8" alt="Google Gemini" /></a>
  <a href="https://expo.dev"><img src="https://img.shields.io/badge/Expo_%2B_Horizon_OS-000020?style=for-the-badge&logo=expo&logoColor=white" alt="Expo + Meta Horizon OS" /></a>
  <a href="https://cua.ai"><img src="https://img.shields.io/badge/Cua_Spaces-141414?style=for-the-badge&logo=linux&logoColor=white" alt="Cua Spaces" /></a>
</p>

> **Kilne is an unofficial fork based on the T3 Code source code (https://github.com/pingdotgg/t3code).** It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. "T3 Code" and related marks are trademarks of T3 Tools, Inc.; see [TRADEMARK.md](./TRADEMARK.md). Source code is licensed under the MIT License; see [LICENSE](./LICENSE).

Kilne runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from another device.

It works with Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, Kilne can control it.

## What you get

- **Your subscriptions.** Kilne does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Hardware-agnostic multi-modal surfaces.** One shared runtime across **Meta Quest (Horizon OS via `expo-horizon-core`)**, **AR display glasses**, **iOS & Android**, **Desktop**, **Web**, and hands-free **Voice**.
- **On-demand Omarchy Linux VMs.** Spin up or wake remote Hyprland dev desktops and stream them straight into a panel.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or a relay ([remote access](./docs/user/remote-access.md)).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed.

## Install

Kilne is built from source. The official T3 Code downloads, install scripts, npm package, and app store listings install upstream T3 Code, not Kilne.

```bash
git clone https://github.com/5dlabs/kilne
cd kilne && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

Prebuilt releases, when published, are on [GitHub Releases](https://github.com/5dlabs/kilne/releases). [Install Kilne](./docs/user/install.md) has the details. The command-line entry point is still named `t3`.

### Sign in to an agent

Kilne needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent. [Install Kilne](./docs/user/install.md) covers nightly builds, AppImage, WSL, and NixOS.

## Documentation

- [Spatial & multi-modal architecture (Quest, AR glasses, Omarchy VMs)](./docs/designs/kiln-spatial-architecture.md)
- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Report Kilne issues at [github.com/5dlabs/kilne.ai/issues](https://github.com/5dlabs/kilne.ai/issues), not in the upstream T3 Code repository.
- The [architecture overview](./docs/internals/01_architecture.md) explains how it works.

## License

The source code in this repository is licensed under the [MIT License](./LICENSE). The license does not grant rights to T3 Tools, Inc.'s trademarks; see [TRADEMARK.md](./TRADEMARK.md).
