# Master Control Center

A local Electron desk for four teams: saved task queues, chat activity, reports, tool receipts and resource leases. Chat activity and saved operational health are shown separately. Missing or stale evidence stays unknown.

## Run the offline example

Use Node.js 22 or newer. These commands use Node's standard library and synthetic inputs; dependency installation and a Codex account are unnecessary:

```sh
node scripts/demo.cjs
node --test tests/*.test.cjs
```

The example reads a committed fixture at a fixed synthetic clock. It should report `synthetic: true`, `status: "ready"`, `health: "needs_mike"` and three tasks. Those are fixture states, not a running project or permission to act.

## Open the desktop app

```sh
npm ci
npm start
```

The dependency lockfile is included. Electron and its build tools may download platform binaries during installation. This export's automated checks exercise the offline modules; a fresh dependency installation, desktop launch and live mutation were not tested for this export.

The public roster contains synthetic IDs and example paths. The desktop bridge is disabled by default: `CALLER_THREAD` is null. Before using a local installation, configure the caller in the ignored `data/bridge-config.json`, and replace the roster and permitted source paths in `app/config.cjs`, `app/portfolio.cjs` and `app/portfolio-support.cjs`. Keep that local configuration private. The bridge uses the installed Codex desktop's local pipe protocol, whose compatibility can change; no live connection is needed for the offline example.

Task sending, new chats and sidebar moves require explicit actions in the UI. Delivery receipts do not imply task acceptance. An uncertain send is retained without an automatic retry. Corrupt delivery history blocks startup so previous request identities cannot silently disappear.

## Source layout

`app/main.cjs` owns Electron and validates IPC senders. The isolated preload exposes a narrow desk API; the renderer escapes source text and has a local content security policy. The controller retains bounded public messages and delivery identities. Portfolio readers validate project identity, timestamps, UTF-8 byte limits and explicit authority gates. Support readers distinguish supplied token measurements from static prompt proxies.

Optional Bolt DIY and Opsiforce integrations refer to separate local checkouts. Neither project, its dependencies nor its runtime is bundled. See [integration notes](docs/INTEGRATIONS.md).

Historical host validation scripts, runtime receipts, private roster IDs, datasets, credentials, installed dependencies and local app state are excluded. This public export does not launch workers, change trading books, fit models or modify project schedules.

MIT, matching the source package declaration. Original package author credit is retained.
