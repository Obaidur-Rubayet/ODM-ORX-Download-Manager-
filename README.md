# ODM (ORX Download Manager)

ODM (ORX Download Manager) is a Windows download manager with segmented,
resumable downloads and a browser extension that puts a quality picker right
on top of videos.

ODM is a clean-room build: no IDM code, assets or copy. It is inspired by
the workflow of classic download managers, not by their implementation.

## Features

- **Segmented HTTP downloads** — up to 32 connections per file, per-segment
  retry with backoff, resume after pause/restart/crash, merge at the end.
  When a server caps simultaneous connections, ODM recycles idle sockets and
  retries the unfinished parts with fewer connections instead of failing.
- **Resume state on disk** — `.partN` files plus an `.idm.json` journal in the
  target folder.
- **Speed limit** — a global limiter in KB/s that applies to running downloads
  the moment you change it.
- **Floating progress window** — the IDM-style dialog with **Download status**,
  **Speed limiter** and **Options on completion** tabs, live status rows, a
  green progress bar, the *start positions and download progress by
  connections* strip, a per-connection details table, and Pause / Resume /
  Open folder / Cancel. It collapses to a one-line strip and remembers its
  position.
- **Video quality picker** — an ODM pill appears on every `<video>`; open
  it, choose 1080p / 720p / 480p / audio-only and download the real stream.
- **Media sites and streams** — YouTube, Vimeo, TikTok, Twitch and other
  supported sites, plus direct `.m3u8` / `.mpd` links, go through yt-dlp.
- **Browser capture** - right-click any link, image, video or the page itself,
  or use the toolbar popup. Cookies and the referer are passed along.
- **Every browser download** - any file Chrome/Edge starts (a link, a form
  post, a "Download" button) is stopped and handed to ODM. The IDM-style
  **Download File Info** window lets you pick a category, save path and
  description, then **Start Download** or **Download Later**.
- **Clipboard monitor** - copy a link and ODM offers to download it.
- **Tray + background mode**, start with Windows, completion balloons,
  search and status filters, pause/resume/cancel per row.
- **Dark UI** with a matching dark title bar.

## Requirements

- Windows 10 or 11 (x64)
- .NET 10 desktop runtime (the SDK is enough to build)
- Optional: [yt-dlp](https://github.com/yt-dlp/yt-dlp) for video sites
- Optional: ffmpeg for muxing separate video/audio streams (auto-detected on
  PATH or in the WinGet package folder)

ODM still downloads normal files without yt-dlp or ffmpeg.

## Build

```powershell
cd C:\Users\PC\idm-clone
powershell -NoProfile -ExecutionPolicy Bypass -File tools\build.ps1
```

The script publishes a framework-dependent build into `dist\`, copies the
extension, registers the native messaging host for Chrome, Edge, Brave and
Chromium, and creates `dist\ODM-0.1.0.zip`.

Useful switches:

```powershell
tools\build.ps1 -NoRegister   # do not touch the registry
tools\build.ps1 -NoZip        # skip the zip
```

## Install and run

1. Run `dist\ODM.exe` (or unzip `ODM-0.1.0.zip` first).
2. The app starts in the tray. Double-click the tray icon to open the window.
3. Register the native host if you skipped it during the build:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File dist\install-native-host.ps1
   ```

4. Load the extension:
   - Open `chrome://extensions` (or `edge://extensions`).
   - Turn on **Developer mode**.
   - **Load unpacked** → select `dist\extension`.
   - The extension ID must be `mieiejkkpmlhapajkjcmdgkcnimilokm`.
     The manifest carries a fixed key, so the ID is stable and matches the
     native host allow-list.

## Using it

- **Add URL** in the app, or paste a link into the dialog. `Advanced` adds a
  referer and a Cookie header.
- **On a video**: hover the player, click the ODM pill, pick a quality
  and press **Download**. The item appears in the app and downloads with
  yt-dlp. If a page has no quality list, use **Download this video file**.
- **Any download button**: click it in the browser. Chrome's own copy is
  cancelled and ODM opens **Download File Info**:
  - **Category** (Programs, Documents, Music, Video, Compressed, Pictures,
    Other, or **+** for your own) chooses the default folder.
  - **Save As** is the full path; **...** picks another folder.
  - **Remember this path for "<Category>" category** stores the base folder
    for next time.
  - **Description** is shown as the row title.
  - **Start Download** starts now; **Download Later** parks it as *Paused*
    in the list until you resume it.
  - Turn the prompt off with **Settings → Behaviour → Ask before browser
    downloads**.
- **Right-click** a link/image/video → *Download with ODM*, or right-click
  the page → *Download this page with ODM*.
- **Toolbar popup** shows whether the app and native host are reachable, and
  lists the available qualities for the active video page.
- Rows support pause, resume, cancel, open folder and remove. The search box
  filters the list; the status chip filters by state.
- **While downloading**, the floating progress window shows the current file:
  percent in the title, URL, status, size, downloaded bytes, transfer rate,
  time left and resume support. The **Speed limiter** tab changes the cap live;
  **Options on completion** can open the file, open the folder and toggle the
  completion balloon. `« Hide details` hides the per-connection table,
  **Pause/Resume** and **Cancel** act on the selected download. The chevron
  button collapses the window to a slim mini strip; the minimize button sends
  it to the taskbar. The progress window is a normal, non-topmost window — click
  any other window and it moves behind it. When a download hits 100% the window
  shows Complete for a moment and then closes itself; if other downloads are
  still running it stays open for them. Use `‹ n/m ›` when more than one
  download is active.
- Closing the window keeps ODM in the tray; use **Exit** in the tray menu
  to quit.

## Command line

`ODM.Host.exe` is both the native messaging host and a small CLI:

```text
ODM.Host.exe add <url> [-o path] [-n connections] [-s kbps] [--referer] [--cookie]
ODM.Host.exe probe <url>
ODM.Host.exe native-host
ODM.Host.exe --version
```

The GUI accepts `--add <url>` with `--title`, `--referer`, `--cookie`,
`--directory`, `--format`, `--media`, `--confirm`, `--background`.

## Where things live

| What | Path |
| --- | --- |
| Settings, history | `%APPDATA%\ODM` |
| Native host manifest | `%LOCALAPPDATA%\ODM\native\com.orx.odm.json` |
| Registry keys | `HKCU\Software\{Google\Chrome, Microsoft\Edge, BraveSoftware\Brave-Browser, Chromium}\NativeMessagingHosts\com.orx.odm` |
| Default downloads | `%USERPROFILE%\Downloads\ODM` |

## Troubleshooting

- **"ODM native host is not installed"** — re-run
  `dist\install-native-host.ps1`, then restart the browser. Make sure the
  extension ID matches the manifest allow-list.
- **Upgrading from an older build** - reload the extension on
  `chrome://extensions` (and refresh open tabs) so it picks up the current
  native host name, labels and the new **downloads** permission. Chrome will
  ask you to accept the extra permission once.
- **Overlay does not appear** — reload the page after installing the
  extension. Very small videos (<220×120) and DRM players are skipped.
- **Popup says "Best available"** — the tab is not a supported video page, or
  ODM could not read the list. The small note under the Quality box says
  why. Reload the extension after every update, then refresh the page.
- **Quality list is empty** — install yt-dlp (`pip install -U yt-dlp`) and
  check that `yt-dlp --version` works. ODM also looks in the usual pip
  folders and `python -m yt_dlp`.
- **Video has no audio after download** — install ffmpeg; ODM passes
  `--ffmpeg-location` when it can find it.
- **Downloads folder is missing** — ODM creates it on the first download.

## Project layout

```
src/IdmClone.Core        HTTP engine, resume state, media (yt-dlp) wrapper, queue
src/IdmClone.App         WPF UI, tray, IPC server, settings, history
src/IdmClone.Cli         ODM.Host.exe: native messaging host + CLI
extension                MV3 extension (pill, quality panel, context menus)
tools/build.ps1          publish to dist\ + register + zip
tools/install-native-host.ps1   native host registration
tools/testserver.py      local range/throttle/chunked test server
```

## Notes

- ODM does not bypass DRM, paywalls or site terms. Use it for content you
  have the right to download.
- The engine writes `*.idm.json` next to partial downloads purely as a resume
  journal; the name is kept for compatibility with earlier builds.
