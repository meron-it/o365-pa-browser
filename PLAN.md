# Power Automate Browser — Plan

A local Node.js web app that lists every Power Automate cloud flow you can access, across tenants and environments, in one searchable, filterable table. It caches data locally, keeps showing cached data while it refreshes in the background, and lets you group flows into projects with metadata stored locally.

---

## 1. Goals and non-goals

**Goals (v1)**
- One flat list of flows per tenant: owned and shared-with-me merged, with a "my role" column instead of separate tabs.
- Full flow names, fast fuzzy search, filters that stay put after you navigate away and come back.
- Per flow: on/off state, last modified/published, health (recent failures, suspended, broken connections), edit link, run-history link.
- Run history inside the app (runs list, then actions per run) with a cache of 5 minutes at most.
- Local project grouping, with auto-assignment from the naming convention and manual overrides.
- Multiple tenants, switchable from the header, each with its own sign-in.
- Stale-while-revalidate everywhere: cached data shows immediately, a visible but non-blocking refresh indicator runs, and data swaps in when the refresh finishes. A manual refresh is always available.
- Light write actions: rename a flow, create an empty flow, turn a flow on or off (see §8).

**Non-goals (v1)**
- A flow designer. Editing stays in make.powerautomate.com; we deep-link to it.
- Desktop flows, Power Apps, Copilot Studio (the design leaves room for them later).
- Hosting the app for other people. It runs locally and binds to 127.0.0.1 only.

---

## 1b. Prior art (searched 2026-11-23)

No existing project covers this. The closest ones, and what we take from them:

| Project | What it is | Use for us |
|---|---|---|
| [pnp/cli-microsoft365](https://github.com/pnp/cli-microsoft365) (MIT, TypeScript, npm `@pnp/cli-microsoft365`) | CLI with `m365 flow list/get/enable/disable/export/remove`, `flow run …`, `flow owner ensure` | **Reference for endpoints.** `flow-list.ts` confirms owned = `$filter=search('personal')`, shared = `$filter=search('team')`, `include=includeSolutionCloudFlows`, admin = `/scopes/admin/environments/{env}/v2/flows`, paging and dedupe by id. Not used as a dependency (it's a CLI, not a library). |
| [tachytelic/FlowAdmin](https://github.com/tachytelic/FlowAdmin) (MIT, vanilla JS + MSAL.js) | Client-side page: flows in one environment, start/stop/delete/export, run history | Confirms the app registration permissions (`Flows.Read.All`, `Flows.Manage.All`, `Activity.Read.All`). One environment at a time, no search, cache or grouping. |
| [twannooitmeer/flow-run-lens](https://github.com/twannooitmeer/flow-run-lens) (MIT, browser extension) | Run-status badges on the portal's flow lists | Uses the newer **`https://{env}.environment.api.powerplatform.com/powerautomate/flows/{id}/runs?api-version=1`** endpoint, with the Flow API as fallback. Also a good pattern for list health (last 10 runs as dots, failing first). |
| [wyattdave/my-power-platform](https://github.com/wyattdave/my-power-platform) (GPL-3.0, extension) | Dashboard of your own Power Platform work | Example of Dataverse calls for solutions, env vars and connection references. GPL, so we don't copy code. |
| [OwnOptic/power-platform-mcp](https://github.com/OwnOptic/power-platform-mcp) (MIT, Python) | MCP server for Claude | Confirms `az login` tokens for `https://service.flow.microsoft.com/` work, and that run errors need the `outputsLink` blob for the real connector error. |

## 2. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node 22 LTS, TypeScript | Common in the M365 world, shared types between server and UI |
| Repo | npm workspaces: `server/`, `web/`, `shared/` | One `npm install`, one `npm start` |
| Server | Fastify | Small, fast, good schema validation |
| Auth | `@azure/msal-node` + `@azure/msal-node-extensions` | Interactive browser sign-in, device code fallback, token cache in macOS Keychain / Windows DPAPI |
| Local store | SQLite via `better-sqlite3` (one file in `~/.pa-browser/`) | Cache plus metadata in one place, synchronous and fast, easy to inspect |
| Live updates | Server-Sent Events (`/api/events`) | Server tells the UI when a background refresh finishes |
| UI | React + Vite | |
| Data fetching | TanStack Query | Stale-while-revalidate is built in (`staleTime`, `isFetching`, background refetch) |
| Table | TanStack Table + TanStack Virtual | Handles thousands of rows, column resize, sort |
| Search | MiniSearch (in the browser) | Fuzzy and prefix search over name, project, owner, connectors, trigger |
| UI kit | Fluent UI React v9 (`@fluentui/react-components`) | Microsoft's own design system, so the app looks and feels at home next to M365. Accessible out of the box. Light/dark themes (`webLightTheme` / `webDarkTheme`) follow the OS setting. Pieces this app uses: `Table` primitives rendered by TanStack Table (we keep TanStack for sorting, grouping and virtualisation, where Fluent's own `DataGrid` is weaker), `Tooltip` + `Button` (icon-only) for the links, `OverlayDrawer`/`InlineDrawer` for the detail panel, `Dialog` for rename/copy/create, `Toast` for undo and refresh errors, `Combobox` and `TagPicker` for project assignment and filters, `Badge`/`Tag` for stage, solution and project chips, `Spinner` for the refresh indicator. |
| Icons | `@fluentui/react-icons` | The same icons the Power Automate portal uses (Edit, History, Box for solution, Star, Copy), so the icon buttons are recognisable straight away. |
| Command palette | `cmdk`, styled with Fluent tokens | Fluent v9 has no command palette component |
| Diff view | Monaco diff editor (`@monaco-editor/react`) | Raw JSON tab of the definition compare (§6.9) |

`npm start` builds the UI, starts the server on `127.0.0.1:<port>` and opens the browser.

---

## 3. Authentication and tenants

### 3.1 Recommended: your own app registration, public client, interactive sign-in
- Register one **multi-tenant** app (or one per tenant if a client tenant won't consent to a foreign app).
  - Platform: "Mobile and desktop applications", redirect URI `http://localhost`.
  - "Allow public client flows" = Yes (enables device code). No client secret is needed or stored.
  - Delegated API permissions on **Power Automate / Microsoft Flow Service** (`https://service.flow.microsoft.com/`): `Flows.Read.All`, `Flows.Manage.All` (only needed for rename/create/toggle), `Activity.Read.All`.
  - Dataverse `user_impersonation` (Dynamics CRM), needed for solution membership (§4.4) and possibly for solution-aware flows (§4.3). Tokens are per environment org URL.
  - Optional: BAP / Power Platform API for listing environments.
- Sign-in: MSAL `acquireTokenInteractive` with a loopback redirect, which opens the system browser and reuses your existing M365 session. Device code flow as a fallback (SSH, locked-down machines).
- Tokens are acquired silently from the persistent cache after the first sign-in.

### 3.2 Optional: `az login` reuse
- `@azure/identity`'s `AzureCliCredential` can request a token for `https://service.flow.microsoft.com/` with the Azure CLI's own client ID. Whether that works depends on tenant policy and pre-authorisation, so the Phase 0 spike tests it. If it works, offer it as a "use my az login" provider (no app registration required). If not, drop it.

### 3.3 Tenant awareness
- `tenants` config (stored in SQLite, editable in a settings screen): `{ id, label, tenantId, clientId, authMode, accountHint }`.
- Every cache row and metadata row is keyed by `tenantId`. Switching tenant never mixes data.
- Tenant switcher in the header. Each tenant shows its sign-in state (signed in as X / sign-in required).
- Deep links include the tenant: `https://make.powerautomate.com/environments/{envId}/flows/{flowId}/details?tenantId=...` (exact parameter verified in Phase 0) so they open in the right tenant even when your browser has several signed in.

---

## 4. Data sources (verify all of this in Phase 0)

The Flow management API is the one the maker portal and the PowerShell/CLI tooling use. It isn't formally documented, so Phase 0 pins down exact shapes.

Base: `https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple`, `api-version=2016-11-01`.

| Need | Endpoint (to verify) |
|---|---|
| Environments | `GET /environments` (or BAP `GET https://api.bap.microsoft.com/providers/Microsoft.BusinessAppPlatform/environments?api-version=2020-10-01`) |
| Flows I own | `GET /environments/{env}/flows?$filter=search('personal')` |
| Flows shared with me | `GET /environments/{env}/flows?$filter=search('team')` |
| Solution-aware flows | `include=includeSolutionCloudFlows` on the above, or Dataverse (§4.3) |
| Flow detail (definition, connections, owners) | `GET /environments/{env}/flows/{flowId}?$expand=properties.connectionreferences,properties.definition` |
| Owners | `GET /environments/{env}/flows/{flowId}/owners` |
| Runs | `GET /environments/{env}/flows/{flowId}/runs?$top=50` (pages via `nextLink`) |
| Run actions | `GET .../runs/{runId}/actions`; inputs/outputs via the SAS `inputsLink` / `outputsLink`, fetched on demand by the server |
| Connections (broken connection detection) | `GET https://api.powerapps.com/providers/Microsoft.PowerApps/connections?$filter=environment eq '{env}'` |
| Rename / toggle | `PATCH /environments/{env}/flows/{flowId}` with `properties.displayName`; `POST .../flows/{flowId}/start` and `/stop` |
| Create | `POST /environments/{env}/flows` with a minimal definition (§8.2) |

### 4.1 Owned + shared merge
Fetch both lists in parallel, dedupe on flow `name` (GUID), and record a `role` per flow: `owner`, `co-owner` or `run-only`. The UI shows one list with a role column and a role filter.

### 4.2 Paging and throttling
- Follow `nextLink` until exhausted.
- Global concurrency limit (e.g. 4 requests in flight per tenant), honour `Retry-After` on 429 and back off exponentially on 5xx.

### 4.3 Solution-aware flows and Dataverse (decide in Phase 0)
Flows inside solutions sometimes don't appear in the Flow API list for non-owners. If the spike shows gaps, add a Dataverse source per environment: `GET {orgUrl}/api/data/v9.2/workflows?$filter=category eq 5` gives every cloud flow you can read with `modifiedon`, `statecode` and solution membership. That needs the Dataverse permission and the environment's org URL (available from the environments call).

### 4.4 Solution membership
- Some flows live in solutions. Membership comes from Dataverse: `solutioncomponents?$filter=componenttype eq 29` (29 = workflow) joined to `solutions` for the display name, unique name and managed/unmanaged flag. Cache for 1 h per environment.
- The Flow API may already expose a hint (e.g. `properties.workflowEntityId` or a solution flag). Phase 0 checks this, but names still come from Dataverse.
- A flow can be in several solutions. Show all of them, and skip the system "Default" / "Common Data Services Default Solution" entries.

### 4.5 Portal links
- Edit: `https://make.powerautomate.com/environments/{envId}/solutions/~preferred/flows/{flowId}?v3=true` (confirmed by the user; opens the new designer).
- Run history: `https://make.powerautomate.com/environments/{envId}/flows/{flowId}/runs`.
- Single run: `https://make.powerautomate.com/environments/{envId}/flows/{flowId}/runs/{runId}`.
- Solution: `https://make.powerapps.com/environments/{envId}/solutions/{solutionId}` (used now; still to confirm it opens the object list directly).

---

## 5. Caching: stale-while-revalidate

### 5.1 Server cache
SQLite table `cache(key, tenantId, payload JSON, fetchedAt, ttlSeconds, etag)`.

| Resource | Default TTL | Notes |
|---|---|---|
| Environments | 24 h | |
| Flow list per environment | 30 min | Configurable |
| Flow detail (definition, connections, owners) | 1 h | Refreshed when a flow is opened if stale |
| Health summary per flow (last N runs) | Until rechecked | Checked on request, see §6.3 |
| Runs list per flow | **5 min max** | Hard limit, as requested |
| Run actions | 5 min | Completed runs never change, so this could be raised later as a setting |
| Connections | 1 h | |

### 5.2 Request flow
1. UI calls `GET /api/tenants/{t}/flows`.
2. Server returns whatever is cached right away: `{ data, fetchedAt, stale: boolean, refreshing: boolean }`.
3. If the data is stale (or `?refresh=1` was passed) the server starts a background refresh, deduped so only one refresh per key runs at a time.
4. When it finishes the server writes the cache and pushes `{"type":"updated","key":"flows:tenant:env"}` on SSE.
5. The UI invalidates the matching TanStack Query key and re-renders. The table keeps scroll position, selection and filters.
6. No cache yet (first run): the UI shows skeleton rows and fills them per environment as each one arrives, rather than waiting for all of them.

### 5.3 Refresh indicator
- A small status pill in the header: "Up to date · 2 min ago", or "Refreshing 3 of 7 environments…" with a spinner. Clicking it opens a popover with per-environment status and errors (for example "Env X: 403 Forbidden").
- A refresh button next to it (also `R`), plus per-flow refresh in the detail pane.
- Never a blocking overlay. Errors show as a non-blocking toast and the old data stays.

---

## 6. Features

### 6.1 Flow list (main screen)
- Columns (configurable, resizable, full names wrap or show in full on hover): Name, Project, Environment, State (on/off/suspended), Health, Trigger type, Last modified, Owner(s), My role, Solution, Connectors.
- **Search**: fuzzy across name, project, owner, connectors and trigger. `/` focuses it.
- **Filters**: tenant, environment (multi), project, state, health, trigger type, role, connector, solution / non-solution, "modified in last N days".
- **Filter and search state lives in the URL** and is mirrored to localStorage, so it survives navigation, reloads and restarts. This fixes the main complaint about the portal.
- **Saved views**: named filter combinations ("Failing in Prod", "Project ACME").
- Group-by: project (default), environment, or none. Collapsible groups with counts and a health roll-up per group.
- Sort on any column. Keyboard navigation (↑/↓, Enter opens detail).
- **Links are icon buttons**, not text. Each row ends with a compact icon group, each with a tooltip and an `aria-label`, opening in a new tab:
  - ✏️ Edit in portal
  - 🕘 Run history in portal
  - 📦 Open solution (only for solution flows; a menu if the flow is in more than one)
  - 📋 Copy link
  - Keyboard: `E` edit, `H` history, `S` solution on the focused row.
- **Solution indicator**: a small solution badge in the name column (name on hover, managed/unmanaged shown by icon style), a "Solution" column, and a filter for solution / non-solution / a specific solution. Group-by also offers "solution".

### 6.2 Flow detail (side panel, list stays visible)
- Name, description, state, created/modified, owners, trigger (with schedule recurrence if it's a recurrence trigger), connection references with a status for each connection.
- Solutions the flow belongs to, each with an open-solution icon button.
- The same icon-button group as the row (edit, run history, solution, copy link), plus refresh, rename and an on/off toggle.
- Project assignment, tags, notes (local metadata).
- Run history tab (§6.4).

### 6.3 Health
"Health" is a combination of:
- `state == Suspended` (with the suspension reason if the API provides one).
- Broken or unauthenticated connections used by the flow.
- Failures in the recent runs: failed count out of the last N runs (default 10) or the last 24 h.

Fetching runs for every flow is expensive, so it never starts on its own. Health is read from the cached runs (kept in SQLite across restarts); it is (re)checked only on request: click a flow's health badge, "Recheck health" on selected flows, or "Check health" for the listed environments (one flow at a time, skipping flows checked in the last 30 minutes; flows that are on first). Opening a flow's runs also updates its health. The heart button on a row or in the flow panel rechecks that one flow. "Check health → Unhealthy only" rechecks just the failing, warning, idle and unreadable flows, without the 30-minute skip (to confirm a fix). The Health column shows "Not checked" until it has data. Values: OK / Warning (some failures) / Failing (latest run failed) / Suspended / Idle 90d+ / No runs / Connection error.

**Idle 90d+.** Connections unused for about 90 days tend to lose their sign-in, so a flow that hasn't run that long often fails on its next run. Power Automate keeps only 28 days of run history and the flow list has no last-run field, so the app remembers the newest run it has seen per flow (kept with the cached runs) and marks the flow idle once that is 90+ days old. "No runs" only means none in the last 28 days. The flag fills in over time: a flow already quiet before the app first checked it stays "No runs".

### 6.4 Run history browser
- Runs list: status, start time, duration, trigger, error code/message for failures. Filter by status, paging via "load more".
- Click a run to see its action tree: status per action, duration, error. Scopes, conditions and loops are collapsible.
- Inputs/outputs load on click (the server fetches the SAS link, the content isn't stored long-term). Large payloads are truncated with a "show all" option.
- An open-in-portal icon button for each run.
- Cache ≤ 5 min with the same SWR behaviour. While the run tab is open, auto-refresh every 60 s if any run is still "Running".

### 6.5 Projects and local metadata
SQLite tables:
- `projects(id, tenantId, name, color, description)`
- `naming_rules(id, tenantId, pattern, projectId, priority)`: a regex or prefix, e.g. `^(?<project>[A-Z0-9]+)\s*[-_|]` puts "ACME - Invoice sync" in project ACME automatically. A rule can capture the project name, so new projects are created without setup.
- `flow_meta(tenantId, flowId, projectId, projectSource: 'rule'|'manual', stage, stageSource: 'rule'|'manual', pairId, tags JSON, notes, favorite, lastViewedAt)`
- `stage_rules(id, tenantId, projectId?, pattern, stage, priority)`
- `definition_snapshots(tenantId, flowId, lastModifiedTime, definition JSON)`

Project metadata is **local only**. It lives in the SQLite file and nothing is written back to Power Automate. A JSON export/import exists only as a backup or for moving to another machine.

Behaviour:
- Rules apply automatically. A manual assignment overrides them and is marked "manual". A manual exclusion ("not part of this project, even though the name matches") is stored too, so rules never re-add a flow you removed.
- An "Unassigned" bucket plus a **naming linter** view: flows that match no rule, so naming gaps are easy to fix (ideally with the rename action in §8.1).

#### Adding and removing flows (UX)
- **From the list**: multi-select rows (checkbox, Shift-click for ranges, `Cmd+A` on a filtered view), then use the action bar: "Add to project ▾" (type to pick an existing project or create a new one inline) and "Remove from project".
- **Drag and drop**: drag selected rows onto a project in the sidebar or onto a group header.
- **From a row**: the project cell is a chip. Click it to get a combobox to change the project, `×` to remove.
- **From the project page**: a project view lists its flows with an "Add flows" button that opens a search picker over all flows (with "show only unassigned" on by default). Checkbox to add, with immediate effect.
- **Rule preview**: when you create or edit a naming rule, a live preview shows which flows it would add (and which are already manual members of another project) before you save.
- Every change can be undone (an "Undo" toast for 10 s), and a membership badge shows whether a flow is in a project through a rule or manually.
- **Project sidebar**: projects listed with flow count and health roll-up. Click to filter the main list, double-click to rename, colour picker, delete (flows go back to Unassigned).

---

### 6.6 SharePoint sites used by a flow
Most flows talk to SharePoint, so the app reads the flow definition and lists the SharePoint sites the trigger and actions use.

**Extraction** (server side, from the cached definition):
- Walk the trigger and every action recursively, including actions nested inside scopes, conditions, switches and loops.
- SharePoint operations are recognised by the connector: `inputs.host.apiId` / `connectionName` ending in `shared_sharepointonline` (`OpenApiConnection`), or `ApiConnection` actions whose connection reference points at SharePoint.
- The site comes from `inputs.parameters.dataset` (newer format), or is parsed out of `inputs.path` (`/datasets/@{encodeURIComponent(encodeURIComponent('https://…'))}/tables/…`) in older definitions.
- Also captured per operation: trigger or action, the action name, the operation (e.g. `GetItems`, `CreateFile`, `HttpRequest`) and the list/library (`table` parameter, resolved to a display name when it's a GUID, see below).
- "Send an HTTP request to SharePoint" is included (same `dataset` parameter). Plain HTTP actions whose URL contains `.sharepoint.com` are included too, marked "HTTP".
- **Dynamic values**: when the site is an expression rather than a literal:
  - Environment variable (`@parameters('…')` in solution flows): resolve it through Dataverse (`environmentvariabledefinitions` + `environmentvariablevalues`), show the resolved site, and mark it "via env var".
  - Anything else (variables, trigger outputs, compose): show "Dynamic site" with the raw expression on hover, so it's visible that the flow touches a site that can't be determined statically.
- Results are deduplicated per flow: one entry per site, expandable to the operations and lists that use it.

**Display:**
- The tenant root (`https://{tenant}.sharepoint.com`) is trimmed, so `https://contoso.sharepoint.com/sites/HR-Onboarding` shows as `/sites/HR-Onboarding`. The tenant's SharePoint domain is detected from the URLs themselves and saved per tenant. Other hosts (OneDrive `-my.sharepoint.com`, other tenants) keep a short marker (`my:` / full host) so they aren't confused with normal sites.
- A "SharePoint sites" column in the list (chips, trigger site marked with a ⚡ icon), a filter and group-by on site, and a site section in the detail panel with an open-site icon button (full URL) per site, plus open-list where a list was found.
- A **Sites view**: every site found, with the flows that use it. This answers "what breaks if this site or list changes?".

**When it runs** (as built: sites are worked out on request from the cached flow details, so they follow a changed definition as soon as its details are read again; flows not read yet sit in a "Details not read yet" group with a "Read flow details" button. The SharePoint host used for trimming is guessed per environment, not saved. The original plan follows.)
- A "Scan SharePoint usage" icon button in the detail panel, and "Scan selected" / "Scan all" in the action bar.
- Results are stored in local metadata with the definition's `lastModifiedTime`. If a flow's definition changes, the result is marked stale and re-scanned the next time the definition refreshes in the background. Once a flow has been scanned, the column stays filled without anyone pressing the button again.
- Optionally (setting): scan automatically whenever a definition is fetched, which also feeds the definition search in §7.
- The same extractor can later be generalised to other connectors (Dataverse tables, Outlook mailboxes, Teams channels).

### 6.7 Favourites and recently used
- Star a flow (icon button on the row, `F` on the focused row). Favourites are local metadata.
- A "Favourites" and a "Recent" section in the sidebar, and a toggle to pin favourites to the top of the list.
- "Recent" tracks flows you opened in the detail panel or followed a portal link for (last 20, per tenant).

### 6.8 Stage (TEST / PROD) and pairing
In DKBUZA there is no separate DEV environment. Test flows carry `demo` or `test` in the name and the prod flow has no marker, so stage comes from the name, with a local override.

- **Stage rules** per tenant (optionally per project): an ordered list of `pattern → stage`. Default for DKBUZA:
  - name contains `test` or `demo` as a word (case-insensitive, e.g. `ACME - Invoice sync (TEST)`, `ACME demo - Invoice sync`) → **TEST**
  - no marker → **PROD**
  - Configurable so other tenants can add `dev` → DEV, or decide stage by environment instead of name.
- **Local override**: set the stage tag by hand on one flow or a selection. The override wins over rules and is shown as "manual".
- Stage badge in the name column, a Stage column, a filter and group-by.
- **Pairing**: the app strips the stage marker and separators from the name to get a base name, then pairs flows with the same base name in the same project (e.g. `Invoice sync (TEST)` ↔ `Invoice sync`). Pairs can be fixed or linked by hand when names drifted, and are stored locally.
- **Stage view per project**: one row per base flow with TEST and PROD side by side. Each side shows state, health, last modified and icon links. It flags:
  - TEST modified after PROD (changes not yet promoted)
  - a flow that exists in only one stage
  - definitions that differ (via §6.9)

### 6.9 Export and compare definitions
- **Export**: download a flow's definition as JSON (icon button), or a zip of the selection. Optionally include connection references and the trigger/action list. Secrets don't appear in definitions, but the export is still marked "contains internal URLs".
- **Snapshots**: whenever a definition is fetched and its `lastModifiedTime` changed, the previous version is kept locally (last N versions per flow, configurable). That gives a "what changed since last week" history that the portal doesn't offer.
- **Compare**:
  - TEST vs PROD of a pair (the main use case), or any two flows you pick.
  - A snapshot vs the current version.
- The diff is **structural**, not raw JSON text: per trigger/action it shows added, removed and changed steps, and for changed steps the changed inputs. A "raw JSON" tab is the fallback (Monaco diff editor). Noise is filtered out: the stage marker in names, connection reference names that differ by design, and `metadata` / `operationMetadataId` GUIDs.

### 6.10 CSV export
- Export the current filtered and sorted view to CSV, with the visible columns (or all columns, as an option). Projects, stage, solutions and SharePoint sites are included as text.
- Excel-friendly: UTF-8 with BOM, ISO dates, full URLs for the portal links.

## 7. Later / advanced

- **Run now** for flows with a manual or HTTP trigger (form built from the trigger schema), **resubmit** and **cancel** runs from the history browser. Mainly for testing TEST flows. Behind a per-tenant setting and blocked on PROD flows by default.
- **Failure dashboard**: every run that failed in the last 24 h / 7 d across all flows, grouped by flow or project.
- **Definition search**: search inside definitions ("which flows call this URL"). It reuses the cached definitions and the §6.6 walker.
- **Connection view** ✅ built early (Connections tab): connections per environment with account, creator, non-secret parameters, status and which flows use each (from cached flow details; "Find usage" reads the rest on request). Each connection links to its Power Apps details page (edit, switch account); a flow's panel links each of its connections there and to the connection browser, and an unset connection reference to its Dataverse record.
- **Stale flow report**: no runs in N days, switched off, only owner has left.
- **Command palette** (`Cmd+K`): jump to any flow, project or site.
- **Owner management**: show co-owners and add one.

---

## 8. Write actions (requested: rename, create empty flow)

All write actions ask for confirmation, show a toast with the result, invalidate the affected cache keys and refresh in the background. They need `Flows.Manage.All`.

### 8.1 Rename
- Inline rename in the detail panel, or bulk rename with a find/replace preview (e.g. add the project prefix to every unassigned flow the linter found).
- Non-solution flows: `PATCH` with `properties.displayName` via the Flow API. Phase 0 checks whether the API accepts a partial body or needs the full definition sent back.
- Solution flows: may need to update the Dataverse `workflows.name` instead. Verify in Phase 0.
- After a rename, naming rules re-run, so the flow can move to the right project automatically.

### 8.2 Create an empty flow
- A flow can't exist without a trigger, so "empty" means a minimal flow with a **manual trigger** ("Manually trigger a flow") and no actions, created **off**.
- Dialog: tenant, environment, name (prefilled with the project prefix when you start from a project group), optional description, optional target solution.
- After creating, open the new flow in the portal editor, where you replace the trigger and build it out.
- Optional later: a small set of local templates (scheduled, SharePoint item created, HTTP request) to start from a different trigger.
- Solution-aware creation goes through Dataverse (`POST workflows` with `category=5` and `clientdata`, then add it to the solution). This is more work, so it comes after non-solution creation.

### 8.3 Turn on/off
A toggle in the list and detail panel (`start` / `stop` endpoints).

### 8.4 Copy flow (with rename first)
- A copy icon button on the row and in the detail panel opens a dialog. You confirm the name **before** anything is created.
- **Name field**, prefilled as `<original name> (copy)` and selected for editing. Quick buttons work with the stage rules from §6.8:
  - "Make TEST": removes any marker and adds the TEST marker (e.g. ` (TEST)`, configurable per tenant)
  - "Make PROD": removes the stage marker
  - Live hints under the field: which project and stage the new name will land in according to the rules, and a warning if a flow with that name already exists in the target environment.
- **Options**:
  - Target environment (default: same as the source).
  - Target solution (default: the source flow's solution if it has one, otherwise none).
  - State after copy: **off** by default, so a copied trigger doesn't start firing next to the original.
  - Copy description, and optionally add "Copied from <name> on <date>" to it.
- **How**: read the source definition and connection references, then create a new flow with the new name (same create call as §8.2, or the portal's "Save As" endpoint if Phase 0 finds one that works). Solution flows go through Dataverse, like §8.2.
- **Connections**:
  - Same environment: reuse the same connection references.
  - Other environment: a mapping step lists each connector the flow uses, with a picker for an existing connection in the target environment. Copying is blocked until every connector is mapped. This is the more complex path, so cross-environment copy comes after same-environment copy.
- **Afterwards**: the new flow appears in the list right away (cache invalidated and refreshed). The project and stage rules run on its name, and when the copy is the TEST/PROD counterpart of the source, the two are paired automatically. A toast offers "Open in editor".

---

## 9. Server API (local)

```
GET    /api/tenants
POST   /api/tenants                      add/update tenant config
POST   /api/tenants/:t/login             start interactive or device-code sign-in
GET    /api/tenants/:t/environments
GET    /api/tenants/:t/flows             all envs merged; ?env=…&refresh=1
GET    /api/tenants/:t/flows/:env/:id    detail
GET    /api/tenants/:t/flows/:env/:id/runs
GET    /api/tenants/:t/flows/:env/:id/runs/:runId/actions
GET    /api/tenants/:t/flows/:env/:id/runs/:runId/actions/:action/io
PATCH  /api/tenants/:t/flows/:env/:id    rename / toggle
POST   /api/tenants/:t/flows/:env        create empty flow
GET/PUT /api/tenants/:t/projects, /naming-rules, /flow-meta
GET    /api/events                       SSE: cache updated, refresh progress, auth required
```

Every response carries `fetchedAt`, `stale` and `refreshing`.

---

## 10. Security
- Server binds to `127.0.0.1` only and checks the `Origin` header on every request. A random session token is set when `npm start` opens the browser.
- No client secrets anywhere (public client). Tokens stay in the OS keychain through msal-node-extensions.
- The cache database lives in your home directory with `0600` permissions. Run inputs/outputs are never stored past the 5-minute cache.
- Write actions are behind confirmations, and a per-tenant "read-only mode" toggle disables them entirely (handy for client tenants).

---

## 11. Phases

**Phase 0: API spike (½–1 day)**
A throwaway script per question, against one real tenant:
- Does the `az login` token work for the Flow API? (First check done: az issues Flow, BAP and PowerApps tokens for the Meron tenant. DKBUZA lives in the Vlaamse Overheid tenant under a separate `service.vlaanderen.be` account, so that tenant needs its own `az login --tenant …` with that account, or the MSAL interactive flow. The tenant config must store which account to use.)
- Compare the newer `{env}.environment.api.powerplatform.com/powerautomate/...` endpoints with `api.flow.microsoft.com` (speed, shape, which token audience they need).
- Exact list endpoints and filters for owned vs shared, and whether solution flows show up. Decide whether Dataverse is needed.
- Property names for state, suspension reason, last modified, trigger type, connection references.
- Runs and actions shapes, SAS input/output links.
- Rename (`PATCH`) and create body shapes, for both solution and non-solution flows, and whether a "Save As"/copy endpoint exists.
- Correct portal deep-link formats, including a tenant parameter.
- Save 5–10 real definitions that use SharePoint (old and new format, env var site, dynamic site, HTTP to SharePoint) as anonymised test fixtures.

**Phase 1: Skeleton, auth, tenants (1–2 days)** ✅ done
Workspaces, Fastify, Vite, SQLite with migrations, MSAL interactive + device code with a persistent cache, tenant config screen, environment list.

**Phase 2: Flow list with SWR cache (2–3 days)** ✅ done
Owned + shared merge, paging, throttling, cache layer, SSE, refresh indicator, virtualised table, search, filters persisted in the URL, portal links.

**Phase 3: Projects, metadata and solutions (2–3 days)** ✅ done, except: drag and drop, group-by-project, the "Add flows" picker on a project page, and rules that create projects from a capture group. Multi-select plus the Unassigned view cover adding flows for now.
Naming rules with live preview, project sidebar, add/remove UX (multi-select action bar, drag and drop, chip combobox, "Add flows" picker, undo), manual exclusions, group-by-project, unassigned/linter view, JSON backup export/import. Solution membership from Dataverse, solution badge/column/filter and open-solution icon button.

**Phase 4: Detail, health and run history (2–3 days)** ✅ built; run, action and input/output shapes are covered by fixture tests but not yet checked against real runs (the Meron sandbox flows have none).
Detail panel, connections, on-demand health check, runs list, action tree, lazy inputs/outputs, 5-minute cache.
Also added: a local "deprecated" flag with a note per flow (panel switch, bulk action, filter, Undo), and connection status for solution flows resolved through Dataverse connection references (an unbound reference shows as an error).

**Phase 4b: SharePoint site extraction (1–2 days)** ✅ built as list groupings: the Flows page has three views (All · By solution · By site, `?view=` in the URL). Groups are collapsible, show the flow count and a health roll-up, and can be selected as a whole; a flow in two solutions or on three sites shows in each group. Sites come from cached flow details, read through the same "Read flow details" scan as connection usage; environment variables are read from Dataverse (1 h cache). The detail panel has a "SharePoint sites" section, and site names are searchable. A Site filter (shown in By site, or while set) works like the Solution filter, and in the grouped views both filters also limit which groups show, so a flow on sites A and B filtered on A shows only under A. Not built: the site column, scan buttons in the panel and action bar, and storing results in local metadata (the cache plays that role). Original scope:
Definition walker, site/list parsing for both definition formats, environment variable resolution, domain trimming, scan buttons, site column/filter/group-by, Sites view. Unit tests against a handful of real (anonymised) definitions collected in Phase 0.

**Phase 5: Write actions (1–2 days)**
Rename (single and bulk), create empty flow, toggle on/off, copy flow with rename (same environment first, cross-environment with connection mapping after), read-only mode.

**Phase 6: Favourites, stage, compare, CSV (3–4 days)**
Favourites and recent (§6.7), stage rules with DKBUZA defaults, overrides, pairing and the stage view (§6.8), export, snapshots and structural diff (§6.9), CSV export (§6.10). Favourites and CSV are small and can move earlier if wanted.

**Phase 7: Later (§7)**
Run now / resubmit / cancel first, then the rest based on use.

---

## 12. Open questions
1. Are you a Power Platform admin in these tenants? Admin endpoints (`scopes/admin/...`) list every flow in an environment, not only the ones you have access to. That could be a per-tenant "admin mode" option.
2. Will client tenants consent to one multi-tenant app registration, or do you need one registration per tenant? The design supports both.
3. Dataverse access is now needed anyway for solution names. Are there environments without Dataverse, or where you can't read solutions? Those would show flows without the solution indicator.
