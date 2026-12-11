# CLAUDE.md - modules/gui

React 19 single-page application (the SEPAL frontend).

## Commands

```bash
npm start       # Vite dev server
npm run build   # Production build (Vite)
npm test        # Vitest: every file runs on shared workers
npm test -- --isolate  # Run each file in isolation when diagnosing order failures
npm run lint    # ESLint (src/ and test/)
```

From the SEPAL dev environment, prefer the repository CLI so tests run in the module
container:

```bash
sepal npm-test gui -- --run <test-path>     # Development and review: targeted tests
sepal npm-test gui -- --run                 # Final readiness check before commit only
sepal npm-test gui -- --isolate --run <test-path>  # Diagnose a failure with file isolation
sepal eslint gui                           # Run GUI ESLint
```

Test files and fixtures live under `test/`, mirroring `src/`. Import production modules with `~/`
and shared test fixtures with `~test/`. Test files share a module cache. Restore any stores,
subscriptions, timers and stubs the suite installs.

## Key Architecture

### State Management
- **Redux** for global state with custom `actionBuilder` pattern (not standard Redux actions/reducers)
- `src/store.js`: Store setup with `select(path)` and `subscribe(path, callback)` helpers
- `src/action-builder.js`: Fluent API for state mutations - `actionBuilder('NAME').set(path, value).dispatch()`
- `src/stateUtils.js`: Path-based state access with `selectFrom(state, path)`
- No Redux Toolkit or Redux Saga - uses custom RxJS-based side effects

### RxJS Integration
- Heavy use of RxJS observables for async operations and side effects
- `src/subscription.jsx`: Both HOC (`withSubscriptions()`) and hook (`useSubscriptions()`) for managing RxJS subscriptions with automatic cleanup on unmount
- API calls return observables (suffix `$`), subscribed in components

### Routing
- React Router 7 (`react-router`)
- Route tree defined in `src/app/` directory structure

### Internationalization
- `react-intl` for i18n
- `src/translate.js`: `msg(key)` helper function
- Translation files in `src/translations/`

### API Layer
- `src/apiRegistry.js`: Central API registry
- API calls go through the gateway proxy at `/api/*`
- `src/http-client.js`: `rxjs/ajax`-based. Optional `responseType` option: `json` (**default**, unlike the
  shared lib's `httpClient.js`, which defaults to `text`), `text`, `arrayBuffer`, `blob`, `document`.
  Both `arrayBuffer` and XHR's own `arraybuffer` are accepted; an unsupported value throws rather than
  letting XHR silently fall back to text.

## Source Structure

```
src/
  app/                  # App shell and route pages
    home/map/           # Maps (Google Maps): lifetime and contexts, map-area controls, overlays, legend editing
      eeTableAsset/     # Earth Engine table-asset overlay: options panel, style, filter, categories, renderer
    home/monitoring/    # Application monitors Home mounts: budget, sessions, tasks, messages, login, connection
    home/body/
      apps/             # App launcher UI: instance picker modal, per-tab sessionId, appSessionMonitor
      browse/           # Asset listing (Assets), asset and workspace browsers and pickers
      process/          # Recipe processing (main feature area)
        recipe/         # Recipe types (mosaic, classification, timeSeries, ccdc, etc.) and shared groups:
                        # outputs, sources, requirements, collections, editing, map, charts, retrieve
        recipeSession/  # Drafts, recipe cache acceptance and claims, listing authority, save coordination
        sourceRuntime/  # Acquisition: source evidence, outputs, watches
      terminal/         # Web terminal (xterm.js)
      users/            # User management (admin)
    preferences/        # Theme and language selectors shared by Landing and the user menu
  widget/               # Reusable UI components (buttons, forms, panels, tabs, notifications)
```

## Non-Obvious Conventions

- **Path aliases**: `~/` resolves to `src/` (configured in `vite.config.js`). Imports look like `import {thing} from '~/store'`.
- **CSS Modules**: Component styles use `*.module.css`. Import as `import styles from './component.module.css'`.
- **`compose` HOC pattern**: `src/compose.js` chains multiple HOCs. Legacy pattern - newer code uses hooks.
- **`connect` HOC**: `src/connect.js` connects components to Redux store (custom, not react-redux's connect).
- **Logging**: `src/log.js` with `src/log.json` config. Uses `getLogger(name)` with level-based filtering per module.
- **Recipe system**: The core domain model. Recipes are saved with gzip compression, identified by type (MOSAIC, CLASSIFICATION, TIME_SERIES, CCDC, etc.). Recipe state lives under `process.loadedRecipes` in Redux.
- **ESLint**: Module has its own `eslint.config.js` extending root config with React plugin and `simple-import-sort`.
- **No backend code**: This module is purely frontend. Built to static files and served by nginx in production.
