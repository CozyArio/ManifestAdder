# Steam Lua Watcher

Steam Lua Watcher is a Windows Electron desktop app that captures short-lived `.lua` files from Steam plugin config folders, resolves game names from Steam App IDs, and keeps a searchable capture history.

## Features

- Real-time folder monitoring with `chokidar`
- Fast retry capture for short-lived files
- Steam appdetails lookup with fallback to `Unknown`
- Auto-create save folder and collision-safe file naming
- Searchable history with details pane and toast notifications
- Export history as JSON or TXT
- Copy App ID / path and reveal copied file in Explorer
- Persistent settings and history via `electron-store`
- Tray support and desktop capture notifications

## Default folders

- Watched folder: `C:\Program Files (x86)\Steam\config\stplug-in`
- Save folder: `%USERPROFILE%\Documents\SteamLuaWatcher\Captures`

## Install

```bash
npm install
```

## Run in development

```bash
npm run dev
```

## Typecheck

```bash
npm run typecheck
```

## Tests

```bash
npm run test
```

## Build app

```bash
npm run build
```

## Package Windows executable

Install Inno Setup 6 first:

- Download: https://jrsoftware.org/isdl.php
- Expected path: `C:\Program Files (x86)\Inno Setup 6\ISCC.exe`

```bash
npm run dist
```

Build output is created in `release/` (including Inno Setup installer).

## Custom app icon (Windows)

Place your icon file here:

`build/icon.ico`

Then rebuild:

```bash
npm run dist
```

This icon will be used for:
- app executable
- installer
- uninstaller

## Website for public Lua downloads

The repo also includes a polished download website in `/website` that lists game name, app id, file size, and direct `.lua` download links.

### 1. Sync captured files into website catalog

```bash
npm run site:sync
```

By default it reads files from:
`%USERPROFILE%\Documents\SteamLuaWatcher\Captures`

You can override source folder:

```bash
$env:LUA_CAPTURE_DIR="D:\MyLuaFolder"; npm run site:sync
```

### 2. Run website locally

```bash
npm run site:dev
```

### 3. Build static website for deployment

```bash
npm run site:build
```

Output is created in `website-dist/`.

### One-command Netlify publish (no manual drag-drop)

First-time setup (once):

```bash
npx netlify login
npx netlify init
```

After that, publish updates with one command:

```bash
npm run site:release
```
