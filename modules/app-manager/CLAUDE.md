# CLAUDE.md - modules/app-manager

Monitors and serves Jupyter/Shiny applications. Polls a config file for app definitions, auto-updates from Git repos, and serves static assets.

## Commands

```bash
npm test              # Node test runner
npm run testWatch     # Node test runner watch mode
```

## Key Architecture

### Entry Point
`src/main.js` - HTTP server on port 80, starts `monitorApps()` interval-based monitoring.

### App Monitoring
`src/apps.js` - RxJS interval polls every 5 seconds using `exhaustMap` + `concatMap` for sequential Git update operations. Calls external `update-app.sh` shell script per app.

### Catalog Fields
- Optional per-app `requirements: {minRamGiB, minCpuCount, minGpuCount}` in the config file (GiB /
  CPU count / GPU count). Passed through `GET /list` verbatim, unvalidated — the GUI's app catalog
  normalizer makes bundle children inherit the parent's `requirements` wholesale unless the child
  defines its own, and the instance picker uses it to filter/pick a suitable instance type.

### Routes
- `GET /list` - App listing
- `GET /images` - App image assets
- `GET /labextensions` - Jupyter labextension static middleware

### Supporting Files
- `src/file.js` - RxJS wrappers for filesystem (`fileToJson$`, `lastModifiedDate$`)
- `src/terminal.js` - Child process execution via RxJS Subject
- `src/sendFile.js` - HTTP file serving with cache control
- `kernels/` - Jupyter kernel configs (ir, javascript, python3)

## Non-Obvious Conventions

- **No database or message queue** - purely filesystem-based app discovery
- **Earth Engine in app venvs** — Phase 1 adds unpinned `earthengine-api` to the pip install for fresh app venvs.
  Pip resolves it with the app requirements, including any explicit version or fork. Apps that use Earth Engine
  should declare it directly or through a dependency. See [sandbox Earth Engine credentials](../../docs/design/sandbox-earth-engine-credentials.md).
