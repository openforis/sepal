# CLAUDE.md - modules/app-launcher

Manages Docker-based user applications. Monitors Git repos, builds/starts Docker containers, and proxies HTTP/WebSocket requests to running containers.

## Commands

```bash
npm test              # Node test runner
npm run testWatch     # Node test runner watch mode
```

## Key Architecture

### Entry Point
`src/main.js` - Starts **two servers**: main Express on port 80, management server on port 8080. Optionally monitors apps and creates GEE credentials.

### Dual Server Design
- **Main server (port 80)**: Proxies requests to Docker containers via `http-proxy-middleware`
- **Management server (port 8080)**: App management API endpoints (`src/managementRoutes.js`)

### Docker Integration
`src/docker.js` - Uses `dockerode` library for container lifecycle. Retry logic with MAX_RETRIES=3 and 5s delay.

`src/appsService.js` - Higher-level Docker operations: build, start, get container info, logs, health checking, stats.

### Proxy System
- `src/proxy.js` - HTTP proxy with `changeOrigin: true`, path rewriting, security headers (CSP, HSTS), `sepal-user` header injection
- `src/proxyManager.js` - Dynamic proxy endpoint registration. Mounts one stable Express layer and swaps the router behind it, so a refresh replaces the app routes rather than shadowing them.
- WebSocket upgrade handling via manual server listeners

### Git Operations
`src/git.js` - Clone (retried), checkout of the catalog's pinned commit, and commit info retrieval. The catalog is the only source of updates; nothing pulls. An app without a commit stays at the commit it was cloned at, so the catalog requires one for docker apps.

## Non-Obvious Conventions

- **Memory cap**: `startContainer` resolves the app's compose project and adds an override (`/var/lib/sepal/app-launcher/memory-limits/<app>.json`) capping every service at half the host's memory, keeping an app's own smaller limit (`src/memoryLimit.js`).
- **GEE credentials**: `src/gee.js` creates Earth Engine credentials file if configured
- **App network**: apps run on the local `sepal-apps` bridge, shared only with app-launcher. Their compose files name the network `sepal`; `config/apps-network.yml`, added to every compose command, maps that name to `sepal-apps`, so apps never join the swarm network. On AWS, `sepal-apps-firewall.sh` keeps the apps' address range (172.30.128.0/17) from private addresses, instance metadata and the host; app-launcher is pinned at 172.30.0.2, outside that range, so it can reach the apps but they cannot open connections to it.
