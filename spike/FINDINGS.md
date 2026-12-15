# Phase 0 findings

Probed on 2026-11-23 against the **Meron** tenant (`meron-crm-sandbox` with 4 flows, default environment with 0). DKBUZA could not be probed yet (see "Blocked"). Raw responses are in `spike/out/` (gitignored, contains tenant data).

Run order: `01-environments` → `02-flows` → `03-flow-detail` / `04-runs` / `05-dataverse` (each takes `--tenant`, the last three also `--env`). Tests: `cd spike && npm test`.

## Status per question

| # | Question | Result |
|---|---|---|
| 1 | `az login` token for the Flow API | ✅ Works. Audience `https://service.flow.microsoft.com/`. **But** `--tenant` picks the wrong account when several are logged in (AADSTS50020). Passing `--subscription <a sub in that tenant>` picks the right account. A tenant without a subscription needs `az login --tenant … --allow-no-subscriptions`. |
| 2 | Environments | ✅ `GET /environments` on the Flow API returns everything needed, including the Dataverse URL (`properties.linkedEnvironmentMetadata.instanceUrl`). **BAP isn't needed.** |
| 3 | Owned vs shared | ⚠️ Filters work (`search('personal')`, `search('team')`, `include=includeSolutionCloudFlows`), but Meron has no shared flows, so the merge is **not verified**. Needs DKBUZA. |
| 4 | Solution flows in the list | ✅ For the owner, `include=includeSolutionCloudFlows` made no difference here (all 4 are solution flows and appear either way). Not verified for flows *shared* with you inside a solution. |
| 5 | Flow properties | ✅ See "Field map" below. |
| 6 | Runs / actions / I/O links | ⚠️ Endpoints answer 200, but the sandbox has **0 runs**, so the run, action and I/O shapes are **not verified**. `$filter=status eq 'Failed'` is accepted. |
| 7 | Newer endpoint `{env}.environment.api.powerplatform.com/powerautomate/flows/{id}/runs?api-version=1` | ✅ Works **with the Flow-audience token** (an `api.powerplatform.com` token gets 401). Host = env id without `Default-` and dashes, with a dot before the last 2 characters. `/powerautomate/cloudFlows` gets 401 with either token. |
| 8 | Dataverse solutions | ✅ One call: `solutioncomponents?$filter=objectid eq {workflowEntityId}&$expand=solutionid(...)`. Bulk: `componenttype eq 29` + `solutions`. Env vars: `environmentvariabledefinitions?$expand=environmentvariabledefinition_environmentvariablevalue`. |
| 9 | Rename / create / copy / save-as | ✅ Run in `meron-crm-sandbox`; all throwaway flows deleted afterwards (verified: 0 left). See "Write actions" below. |
| 10 | Portal deep links | ⏸ Candidates printed by `08-links.mjs`. Not verified: the built-in browser is signed in as another account, and `?tenantId=` **did not** switch accounts (the portal said "not permitted in this environment"). |
| 11 | SharePoint fixtures | ✅ 2 real definitions (anonymised) + synthetic cases. Extractor now in `shared/src/sharepoint.ts`; tests and fixtures in `server/test/` (Phase 4b). |

## Field map (flow list and detail)

| UI need | Field |
|---|---|
| ID | `name` (GUID) |
| Name | `properties.displayName` |
| On/off | `properties.state`: `Started` / `Stopped` / `Suspended` |
| Suspension | `properties.flowSuspensionReason` (`"None"` when fine) |
| Last modified | `properties.lastModifiedTime`; created: `properties.createdTime` |
| Trigger type | `properties.definitionSummary.triggers[0].type` + `.kind` (e.g. `Request/Button`, `OpenApiConnectionWebhook`, `Recurrence`) |
| Connectors used | `properties.definitionSummary.actions[].api.name`. **Already in the list response**, so "uses SharePoint" and the Connectors column need no extra call. |
| Solution flow | `properties.workflowEntityId` (= Dataverse `workflowid`), `isManaged`, `componentState`, `workflowUniqueId` |
| Failure alerts | `properties.flowFailureAlertSubscribed` |
| Definition | Detail call; **included even without `$expand`** |
| Connection refs | `properties.connectionReferences{}`: `id` (api), `connectionName`, `source` (`Embedded`/`Invoker`), `connectionReferenceLogicalName` |
| Owners | `/owners` returns only principal object IDs and type, **no names or roles**, so names need Microsoft Graph (`/directoryObjects/getByIds`) |
| Sharing | `properties.sharingType` = `CommonDataService` for solution flows. Other values still to be seen on DKBUZA, as it may help with "my role". |
| Connection health | `api.powerapps.com/.../connections?$filter=environment eq '{env}'`, `properties.statuses[].status` (`Connected` / `Error`) |

## Write actions (`07-write-actions.mjs`)

| Action | Call | Result |
|---|---|---|
| Create empty flow | `POST /environments/{env}/flows` with `displayName`, the minimal definition (manual Button trigger, no actions), `connectionReferences: {}`, `state: 'Stopped'` | ✅ 201, ~6 s. In a Dataverse environment the new flow is stored in Dataverse automatically (`workflowEntityId` = flow id, `sharingType: CommonDataService`), unmanaged and not in any solution. |
| Rename, name only | `PATCH` with `{ properties: { displayName } }` | ❌ 500 (`ArgumentNullException`). A partial body is **not** accepted. |
| Rename, full | `PATCH` with `displayName` + current `definition` + `connectionReferences` | ✅ 200, ~7 s. So rename = GET the flow, then PATCH name + definition + connection references. The definition must be fresh, otherwise a rename could overwrite a newer edit (re-fetch right before the PATCH). |
| Turn on / off | `POST …/flows/{id}/start` and `/stop` | ✅ 200, 3–4 s each; state confirmed on re-read. |
| Copy | GET source, `POST` new flow with new name + definition + connection references, `state: 'Stopped'` | ✅ 201. Same-environment copy works this way. |
| Built-in "Save As" / copy | `POST …/{id}/saveAs`, `POST …/{id}/copy` | ❌ 404: no such endpoints. Copy stays GET + POST. |
| Delete | `DELETE …/flows/{id}` | ✅ 200 (used for cleanup only; not an app feature). |

Write calls are slow (3–7 s). The UI should update the row straight away (marked as saving) and confirm when the call returns, rather than block.

## Things that change the plan

1. **Auth**: az works and needs no app registration. Make az the default provider and MSAL interactive the fallback. Store **per tenant which account** to use (an az subscription id or an MSAL account). Your Meron and DKBUZA identities differ.
2. **No BAP call** needed for environments.
3. **Dataverse returns far more flows than the Flow API** (120 vs 4 in the sandbox: all the Microsoft-managed Dynamics system flows). So **the Flow API stays the source for the list**, and Dataverse is only used for solution membership, environment variables and (maybe) shared solution flows.
4. **Solutions**: Microsoft's own managed solutions are `isvisible = false`. Show visible solutions normally, show hidden managed ones as a muted "Microsoft managed: <name>", and always drop `Default`/`Active`/`System`.
5. **Owner names** need a Graph token (`https://graph.microsoft.com/`, which az can issue). Add that to §4.
6. **Deep links**: `?tenantId=` doesn't switch the signed-in account. When the browser holds a different account, the link fails. Options: show which account each tenant expects next to the link, and/or try `login_hint` / `/{tenant}/` URL variants in the link check.
7. **SharePoint sites are often dynamic.** Both real SharePoint flows build the site at runtime (`@outputs('Site')` → Compose → parsed configuration), so static extraction returns "Dynamic site". Proposed addition to §6.6: **"seen at runtime"**, which reads the `dataset` input of SharePoint actions from the most recent successful run, caches it with the run, and labels it as such.
8. **Run history endpoint**: prefer the environment-scoped `powerplatform.com` endpoint when the comparison on real runs shows it's faster or richer. Otherwise keep `api.flow.microsoft.com`. Both use the same token.

## Blocked / still open

**DKBUZA is a client tenant: no probes or tests run there.** Everything below gets verified in the Meron sandbox, by setting up the missing situations there:

- **Owned + shared merge**: share a test flow from a second Meron account (or make yourself co-owner), then rerun `02-flows`. This also shows the `sharingType` values for shared flows.
- **Runs, actions and I/O links**: create a test flow with a manual trigger and a couple of actions (one failing on purpose), run it a few times, then rerun `04-runs`. This also gives the comparison between the two run endpoints.
- **Write actions on a solution flow and a co-owned flow**, and **copy with real connection references** (e.g. a test flow that uses a SharePoint connection on a Meron site).
- **SharePoint fixtures with literal sites**: a test flow on a Meron SharePoint site gives a real example of the common case.
- **Deep links**: check in a browser signed in as `cameron@meron.it`.

Once the app exists, connecting it to DKBUZA only reads data (list, detail, runs). The DKBUZA tenant should start in **read-only mode**, so rename, copy, create and on/off are switched off until you turn them on yourself.
- Deep links (`08`), in a browser signed in to the right account.

## Run data (checked 2026-11-25 against a real run in the Meron sandbox)

- `inputsLink`/`outputsLink` point at the environment's own host, `<env id without dashes, dot before the last 2 chars>.environment.api.powerplatformusercontent.com`, not `*.logic.azure.com`.
- Actions inside a Foreach have no links and no `repetitionCount` in `/runs/{run}/actions`. Their data is per iteration under `/actions/{name}/repetitions` (each with `repetitionIndexes` and its own links). The loop action itself returns 0 repetitions.
- Skipped actions carry `code` `ActionBranchingConditionNotSatisfied` / `ActionDependencyFailed`; succeeded actions often have `code: NotSpecified`.
- Probe: `spike/09-run-io.mjs`.

## Connections (checked 2026-11-25 in the Meron sandbox)

- `api.powerapps.com/.../connections?$filter=environment eq '{env}'` gives per connection: `apiId`, `displayName`, `iconUri`, `statuses`, `connectionParameters`, `createdBy`, `createdTime`, `lastModifiedTime`, `environment`, `allowSharing`.
- The sandbox only has child-flow (`shared_logicflows`) connections: `displayName` is the child flow's name, `createdBy` has only `id`/`type`/`tenantId` (no name or email), and `connectionParameters` hold `workflowName`/`workflowPath`/`logicAppHostType` (hidden in the app).
- Read-only look at DKBUZA (2026-11-26, field names and value shapes only, nothing saved): the az account sees 1 environment with 1 connection, a gateway SQL connection (`shared_sql`, Windows auth).
  - `createdBy` carries `id`, `displayName`, `email`, `userPrincipalName`, `type`, `userType`, `tenantId`, so the creator shows with name and email.
  - It has no `connectionParameters`. Its parameters sit in `connectionParametersSet.values.{gateway,server,database}.value`; `gateway.value` is `{ gatewayObjectId }`. The app now reads both places and shows "via on-premises gateway".
  - Still not seen: a sign-in connection (SharePoint, Outlook), so that `displayName` is the account there is unconfirmed.
- The flow list (`/flows`) doesn't include connection references, even with `$expand`; only the flow detail does. So "used by" comes from flow details.
- Connection details page: `make.powerapps.com/environments/{env}/connections/{apiName}/{connectionId}/details` (format from Microsoft's ALM docs; not opened yet with a Meron sign-in).
- Probe: `spike/10-connections.mjs`.
