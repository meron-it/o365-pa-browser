# Flow Browser

A local web app for browsing Power Automate cloud flows across tenants and environments. See [PLAN.md](PLAN.md) for the full design and [spike/FINDINGS.md](spike/FINDINGS.md) for what the Power Automate APIs actually return.

**Status:** Phase 4. Tenants, sign-in, environments, the flow list (owned + shared, fuzzy search, persistent filters), local projects (naming rules with live preview, multi-select, undo, JSON backup), solution membership from Dataverse, a detail panel (connections with status, run history, action tree with inputs/outputs), a health check per flow (started by hand or for unhealthy flows only, results kept in the local cache, flows idle for 90+ days flagged), a local "deprecated" flag, a connection browser (account, creator, status, which flows use each) with links to edit a connection in Power Apps, and flows grouped by solution or by SharePoint site (Phase 4b).

## Requirements

- Node 22+ and pnpm 10 (`corepack enable` picks the version from package.json)
- Azure CLI (`az`), logged in to each tenant you want to browse. Or an app registration for browser sign-in (see below).

## Run

```bash
pnpm install
pnpm start
```

This builds the UI, starts the server on `http://127.0.0.1:4317` and opens the browser at a launch URL that signs the browser in to the local app. The URL is also printed in the terminal; open it again if you get "No session".

Development (auto-reload, Vite on port 5173):

```bash
pnpm dev
```

Then open the launch URL the server prints (it points at port 5173).

Other commands: `pnpm test`, `pnpm typecheck`.

If port 4317 is taken (for example by a running `pnpm dev`), stop that instance or use another port: `PA_BROWSER_PORT=4318 pnpm start`.

## Adding a tenant

Settings (⚙) → **Add tenant**.

- **Azure CLI (recommended)**: pick the account from the list. az can hold several accounts at once, and it chooses the account by *subscription*, so the app stores the subscription you picked. A tenant where you have no Azure subscription has to be logged in with:

  ```bash
  az login --tenant <tenant-id> --allow-no-subscriptions
  ```

  Then choose "Other tenant" and enter the tenant id. For a fully separate az profile, fill in `AZURE_CONFIG_DIR`.

- **App registration (browser sign-in)**: needs a public client app registration:
  - Platform "Mobile and desktop applications", redirect URI `http://localhost`
  - Delegated permissions on Power Automate (`https://service.flow.microsoft.com/`): `Flows.Read.All`, `Activity.Read.All` (and `Flows.Manage.All` for rename/copy/create later)

  Tokens are stored in the macOS Keychain / Windows DPAPI.

### A second login on the same tenant

Add the tenant again with the other account; it shows as its own entry (give it a name that says which user, e.g. "DKBUZA (admin)"). Each login keeps its own cache, projects and settings.

az needs to tell the two accounts apart:

- If the other account has its own subscription, just pick it from the az list.
- Otherwise log it in under a separate az profile, then choose "Other tenant", enter the tenant id and fill in that `AZURE_CONFIG_DIR`:

  ```bash
  AZURE_CONFIG_DIR=~/.azure-second az login --tenant <tenant-id> --allow-no-subscriptions
  ```

  Without a separate profile, az gives both entries the same account.

New tenants start **read-only**: rename, copy, create and on/off (later phases) stay disabled until you switch read-only off for that tenant.

## Data

Everything is stored in `~/.pa-browser/` (override with `PA_BROWSER_HOME`):

| File | Contents |
|---|---|
| `pa-browser.sqlite` | Tenant settings, cached API responses, local metadata |
| `session-token` | Secret for the launch URL. Delete it to sign out every open tab. |
| `msal-cache.json` | Encrypted MSAL token cache (app registration sign-in only) |

The port can be changed with `PA_BROWSER_PORT` (default 4317).

## Security

The server only listens on 127.0.0.1, checks the `Host` and `Origin` headers, and requires a session cookie that only the launch URL can set. No client secrets are used anywhere.

## Version

The version lives in the root `package.json` (the workspace packages carry the same number). It shows next to "Flow Browser" in the header and in `GET /api/health`. Each finished phase bumps the minor number (Phase 4 = 0.4.0) and gets a git tag:

```bash
git tag -a v0.5.0 -m "Phase 5"
```

## Layout

```
server/   Fastify API: auth (az / MSAL), SQLite cache, Power Automate client
web/      React + Fluent UI v9
shared/   Types and cache keys used by both
spike/    Phase 0 API probes (raw output in spike/out/, gitignored)
```
