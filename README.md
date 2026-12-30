# XGame Web

**English** · [简体中文](Readme_ZH.md)

XGame Web runs the supported two-disc XGame release in a browser. The story is in Japanese and the player controls are in Chinese. A local Python server reads resources from the disc archive on demand. You can leave the original installer on the disc.

**You can run the tests without a disc.** Run `npm ci --ignore-scripts` followed by `npm test` at the repository root. See the [synthetic test suite](tests/README.md) and [GitHub automation](#github-automation).

Choose [Docker Compose](#docker-compose) for a single container, or [run locally](#quick-start) with **Python 2.7 or 3.9**. Both paths use the bundled JavaScript by default.

## Docker Compose

Install Docker with Compose v2 and start Docker. The container includes Python. You can play without installing Python or Node.js on the host. **Supply your own disc files.** The image and source package contain only the engine and its supporting files.

| Host folder | What to put there |
|---|---|
| [data/](data/) | Required. Place `DATA1.CAB` or one Disc 1 ISO here. The CAB takes priority. |
| [CD-DA/](CD-DA/) | Optional. Add individual audio tracks or a matching CUE and single BIN. |
| [saves/](saves/) | Optional. Place existing native `.sav` files here for import. |

Run this command in the directory containing [compose.yml](compose.yml).

~~~sh
docker compose up -d --build --wait
~~~

Open [http://127.0.0.1:19898/](http://127.0.0.1:19898/) once the service is healthy. Compose publishes the port on loopback only. Use `docker compose logs xgame` to inspect startup and `docker compose down` to stop. After replacing Disc 1, rerun the command above with `--force-recreate`.

All three folders are mounted read-only. Docker reads the CAB directly, including when it is inside an ISO. No copy or extraction is needed. The [build allowlist](.dockerignore) excludes player files. Browser saves stay in the same browser profile on the same host and port. Exporting a save writes through the browser's file picker or downloads.

**Optional settings.** Put one setting per line in a local `.env` beside `compose.yml`, then rerun the build command.

| Setting | When to use it |
|---|---|
| `XGAME_MODE=ts` | Include the locked TypeScript compiler and build in memory at startup. Use `js` for the smaller default image. |
| `XGAME_PORT=19900` | Choose another host port and open `http://127.0.0.1:19900/`. |
| `XGAME_DATA_DIR`, `XGAME_AUDIO_DIR`, `XGAME_SAVES_DIR` | Point to existing host folders, for example `XGAME_DATA_DIR=/path/to/disc1`. Keep CUE and BIN together in the audio folder. |
| `XGAME_USER=1000:1000` | Default container UID and GID. For private files on Linux, set these to the file owner's numeric IDs from `id -u` and `id -g`. |

## Quick start

1. **Prepare Disc 1.** If `data/DATA1.CAB` is already present, skip this step. For a fresh copy of the portable package, put one Disc 1 ISO image or the complete `DATA1.CAB` in [data](data/).
2. **Add music.** Put individual Disc 2 audio tracks or a matching CUE and single BIN in [CD-DA](CD-DA/). If no track is playable, the player displays 静音计时 and continues on a silent clock.
3. **Launch the player.** On macOS, double-click [启动.command](启动.command). On Windows, run [Start.bat](Start.bat). Press Enter or type `1` for the bundled JavaScript. Type `2` to build from TypeScript at startup. On other systems, run `python3 start.py`.
4. **Start playing.** Open the [local page](http://127.0.0.1:19898/). If you see 开启声音, click it to enable sound. Choose **New Game** for the story or 片头 for the opening sequence. Keep the terminal open while you play. Press Ctrl+C there to stop the server.

The portable package contains the engine, documentation and tests. Supply your own disc data, audio and any existing saves. Local paths are excluded. Use a browser with Canvas 2D, Shift_JIS decoding, Web Audio and native dialog support.

## Launch options and disc access

The server uses the Python standard library and has been tested with CPython 2.7.18 and 3.9.6. Run these commands from the project directory, substituting your own paths.

~~~sh
python3 start.py --disc "/path/disc1.iso" --cue "/path/disc2.cue" --mode js
python2 start.py --disc "/path/disc1" --mode js
python3 start.py --cab "/path/disc1/DATA1.CAB" --mode ts
python3 start.py --check
~~~

| Option | What it does |
|---|---|
| `--disc PATH` | Accepts an ISO 9660 image with 2,048-byte sectors, a mounted disc root or a complete CAB. Copies the verified CAB intact if the local copy is missing. |
| `--cab PATH` | Reads an external CAB in place. Use this option on each launch. Choose either `--cab` or `--disc`. |
| `--audio DIR` | Changes the folder for individual tracks. The default is `CD-DA/`. |
| `--cue FILE` | Selects a single-BIN mixed-mode CUE for this session. Overrides the CUE in the local configuration or audio folder. |
| `--mode js` / `--mode ts` | Uses the bundled JavaScript or compiles TypeScript at startup. |
| `--port N` / `--no-browser` | Changes the default port of 19898 or suppresses automatic browser launch. |
| `--check` | Checks the archive and selected build, lists detected track numbers, then exits. |

The launcher checks the CAB size and SHA-256 digest for the supported release. It reads individual members and decodes scripts, images and voices in memory. It never runs an executable from the disc or extracts temporary game files to disk.

## Music and opening sequence

Track 01 contains data. The scripts use tracks 02–33 and the disc also contains track 34. Use disc numbers in filenames, such as `Track02.wav`, `03.m4a`, `04.mp3` and `05.ogg`. FLAC, Opus, AAC and WebM are also supported when the browser can decode them.

- **Track numbers.** The scanner checks an explicit [tracks.json mapping](CD-DA/README.txt), then the filename, then common track tags. If the complete set is numbered 01–32 or 01–33 with no mapping, file 01 is assigned to disc track 02.
- **Playback.** Individual files take priority. If one fails, the player tries other formats and then the disc image. Keep the CUE and BIN together. The reader uses successive INDEX 01 positions as boundaries. After adding files, leave the opening sequence, open the track panel at the top right and click 重新扫描音轨 (Rescan).
- **Local paths.** To remember a CUE, put `{"cue":"../CD-DA/disc2.cue"}` in `data/local.json`. Relative paths start in `data/`. If music goes missing after you move the project, update this path or pass `--cue`.
- **Sync check.** Play the opening on the [diagnostics page](http://127.0.0.1:19898/?sync=1) and open the track panel to compare target times with media positions. The opening plays track 33 followed by track 02. Click 略过 (Skip intro) to return to the title menu, which loops track 07.

When scrolling crosses a track cue, the player finishes scrolling before checking that cue. Later waits follow the media clock. The synthetic tests simulate missed frames. Exact delays depend on the device.

## Controls

| Action | Result |
|---|---|
| Click the screen, press Space or press Enter | Complete the current line. Repeat to advance. |
| Hold the screen for about 420 ms | Skip dialogue until release. Choices, maps and name entry stop skipping. |
| Click 跳过 (Skip) | Start skipping and select button-only mode. Click 停止 (Stop) or the screen to stop. Holding stays disabled across stops, loads and reloads. |
| 设置 → 跳过方式 (Settings → Skip mode) | Choose 长按跳过 to restore hold-to-skip or 仅按钮跳过 to disable holding. |
| Right-click or press Esc | Return to the previous menu where the script permits. During regular dialogue, Esc opens settings. |
| 回顾 (History) | Review up to 250 recent lines and replay available voices. |
| 全屏 (Full screen) | Move the pointer to the bottom edge to reveal the toolbar. |

Settings also control music and voice volume, text speed, transitions and ENS ending hints. The default transition rate is 60 Hz, adjustable from 30 to 120 Hz. Scripted scrolling continues when transitions are off. The player requests Japanese Mincho or Gothic fonts according to the script. The exact glyphs depend on the fonts installed on your system.

## Two-way save compatibility

At startup, the server reads the naming rules from `XGame.exe` in the verified disc archive, entirely in memory. Web slots 01–10 map to native indices 0–9. The original program specifies the system filename separately. **Exported `.sav` files use the native filenames and binary format. No renaming or conversion is required.**

### Export from the Web player

1. Close the original program and back up its save folder. Choose an export button.

   | Where to click | What it exports |
   |---|---|
   | 存档 (Save) → 导出 01 through 导出 10 | The current chapter checkpoint under the selected number. Clicking the slot on the left saves only to the browser. |
   | 读档 (Load) → 导出 01 through 导出 10 | The checkpoint previously stored in that browser slot. Empty slots have no export. |
   | Either panel → 导出系统档 (Export system save) | Ending history. To transfer both story progress and ending history, export both files. |

2. If the browser opens a save dialog, keep the suggested name and choose the original save folder. If it starts a download, copy the file there unchanged. Browsers may append a suffix such as `(1)` when a download already exists. Move the earlier download aside and export again to avoid this.
3. Start the original program and load the matching slot. The program reads the system save at startup. Replacing the system save overwrites its ending history. To keep both sets of endings, import the original system save into the Web player first, then export the merged history.

### Import into the Web player

Choose 读档 (Load) → 打开原版 .sav 文件 (Open original .sav), select a file and confirm. You can also drop a file onto the page or put it in [saves](saves/) under its original name and open 读档. Opening a system save manually asks for confirmation before merging. System files in that folder merge automatically on each page load. The local server only reads this folder.

You can still load earlier Web exports. To transfer an older file to the original program, open it here and export it again. To export the browser autosave, first restore it and choose a numbered slot. Browser slots remain available for names that cannot be encoded in CP932.

**Why did a choice come up again?** Both versions save the last chapter checkpoint. If you visit several locations and save before reaching another checkpoint, you may need to repeat those choices after loading. To keep the new choices, wait for the next checkpoint before exporting.

Earlier Web saves and settings remain readable in the same browser profile on the same host and port. Download important saves before changing browsers or addresses, or clearing site data. Native saves omit the exact line position, dialogue history and playing audio.

## Troubleshooting

| Symptom | What to check |
|---|---|
| The player will not open | Keep the server running and use the URL printed in the terminal. Opening `web/index.html` directly cannot load disc data. |
| The terminal shows 33 tracks and the panel shows 32 / 32 | Both counts are complete. The terminal counts all audio tracks. The panel counts only tracks 02–33 used by the scripts. |
| Newly added music is silent | Click 开启声音 (Enable sound) if shown, then rescan. Check track numbers, browser codec support and the BIN filename inside the CUE. |
| Earlier browser saves are missing | Use the same browser profile, address and port as before. Browsers keep separate storage for `localhost` and `127.0.0.1`. |

## Build and test

Development and CI use Node.js 22 or 24, npm and the TypeScript compiler pinned in the lockfile. These commands run without a disc. After editing `src/`, run `npm run build` and commit the updated `web/game.js` alongside the source. Playing in JavaScript mode requires no npm installation.

~~~sh
npm ci --ignore-scripts
npm test
~~~

The [synthetic tests](tests/README.md) cover archive handling, HTTP, branching, save encoding and decoding, skip controls, audio, animation and text layout. The launcher and Python unit tests support Python 2.7 and 3.9. Packaging requires Python 3.9 or newer.

## GitHub automation

[GitHub Actions](.github/workflows/ci.yml) runs on pushes, pull requests and manual dispatch. Python 2.7 and 3.9 run in separate containers with networking disabled and a read-only checkout. Node.js 22 and 24 each check the compiled bundle and run the frontend tests. After these checks pass, the workflow audits the Git index, builds two identical ZIPs, retests an extracted copy in a temporary directory and uploads the ZIP and SHA-256 checksum.

Before packaging, the Docker jobs also build both image targets and check the running services with a synthetic ISO and CAB. The workflow keeps the images local to the test runners.

Review staged changes before running these commands locally. Add new public files to the [manifest](tools/public-files.txt). The `audit` command requires a Git repository. The `verify` command also works from an extracted source package. Output goes to `dist/`.

~~~sh
python3 -B tools/distribute.py audit
python3 -B tools/distribute.py verify
~~~

Pushing a `vMAJOR.MINOR.PATCH` tag matching the version in `package.json` creates a GitHub Release draft with the verified attachments. Review and publish the draft manually. Other pushes and pull requests only produce temporary workflow artifacts.

## Local reference checks

Disc data, audio, existing saves, recorded routes and local configuration stay outside the public repository. Maintainers with the separate local kit can test a reviewed checkout with `python3 ../XGame-Local-Checks/run.py --project . --cab "/path/DATA1.CAB"`. Add `--native` for isolated x86 routines and timing comparisons. Keep the kit and its reports outside the checkout.

Synthetic inputs exercise engine logic. The full Windows interface, installed fonts and hardware playback timing require separate testing.
