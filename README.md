# Force PiP — Chrome Extension for Netflix & Disney+

A lightweight Manifest V3 Chrome extension that re-enables **Picture-in-Picture (PiP)** mode on **Netflix** and **Disney+**, and restores timeline scrubbing and seek controls on Disney+. On all other websites, the extension requests no site access and stays inactive.

## Why did PiP and seeking break?

Streaming services like Netflix and Disney+ set the `disablePictureInPicture` attribute on `<video>` elements, encapsulate players inside Shadow DOMs, and place transparent overlays over the video player. This blocks Chrome's built-in context menu as well as standard PiP extensions.

In addition, Disney+ streams VOD titles via MediaSource Extensions with `video.duration = Infinity`, causing Chrome's Global Media Controls and PiP window to display **LIVE** and hide timeline scrubbing and skip controls.

## How it works

- **Automatic PiP Unlocking (`unlock.js`)**: Runs at `document_start` in the `MAIN` world on Netflix and Disney+, prevents `disablePictureInPicture` from being set, tracks open and closed Shadow DOMs, and watches for dynamically loaded videos (such as episode transitions) via `MutationObserver`.
- **Disney+ Seeking & Timeline Fix (`disney-media-session.js`)**: Reads the real VOD duration and playhead position from Disney+'s internal `disney-web-player.mediaPlayer.timeline.info` API (while leaving genuine live streams untouched), syncs it with Chrome's `MediaSession` API, and wires up `seekbackward`, `seekforward`, and `seekto` to Disney+'s native `quickRewind`, `quickFastForward`, and `seek` methods.
- **One-Click PiP Toggle (`toggle-pip.js` & `background.js`)**: Locates the active `<video>` element (including inside Shadow DOMs and iframes) and toggles Picture-in-Picture via toolbar icon, keyboard shortcut, or context menu. Uses strict `host_permissions` and `declarativeContent` so the extension stays disabled ("No access needed") on all other sites.

## Installation (Google Chrome)

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** in the top-left corner.
4. Select this extension folder (`chrome-pip`).
5. *(Optional)* Pin **Force PiP** to your toolbar via the Chrome Extensions (puzzle piece) menu.
6. Reload any already open Netflix or Disney+ tabs.

## Usage

Once a video is playing (or loaded while paused) on Netflix or Disney+, you can toggle PiP in any of these ways:

- **Toolbar Icon**: Click the **Force PiP** icon next to the address bar.
- **Keyboard Shortcut**: Press `Option + P` (macOS) or `Alt + P` (Windows/Linux). You can customize this shortcut at `chrome://extensions/shortcuts`.
- **Context Menu** *(Netflix & Disney+ only)*: Right-click anywhere on the page → **Picture-in-Picture (PiP) umschalten**.

> **Note:** Because `disablePictureInPicture` is removed automatically, Chrome's built-in Global Media Controls (the media icon in the top-right toolbar) will also offer the native PiP button and working seek controls again.

## License

This project is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE) — free for personal and noncommercial use; commercial use is prohibited.

Required Notice: Copyright 2026 Wheely20 (https://github.com/Wheely20/Force-PiP)
