// Solution membership for one environment, from Dataverse: solutioncomponents of type 29 (workflow)
// joined to solutions. Keys are Dataverse workflow ids, which the Flow API exposes as workflowEntityId.
import type { EnvSolutions, SolutionRef, Tenant } from '@pab/shared';
import type { PaClient } from './client.ts';

// Every flow in a Dataverse environment is in these; they say nothing useful.
const SYSTEM = new Set(['Default', 'Active', 'Basic', 'System']);

interface RawSolution { solutionid: string; friendlyname: string; uniquename: string; ismanaged: boolean; isvisible: boolean }
interface RawComponent { objectid: string; _solutionid_value: string }

export async function fetchSolutions(client: PaClient, tenant: Tenant, dataverseUrl: string): Promise<EnvSolutions> {
  const api = `${dataverseUrl.replace(/\/$/, '')}/api/data/v9.2`;
  const [comps, sols] = await Promise.all([
    client.getAll<RawComponent>(tenant, `${api}/solutioncomponents?$select=objectid,_solutionid_value&$filter=componenttype eq 29`),
    client.getAll<RawSolution>(tenant, `${api}/solutions?$select=solutionid,friendlyname,uniquename,ismanaged,isvisible`),
  ]);
  const byId = new Map<string, SolutionRef>();
  for (const s of sols)
    if (!SYSTEM.has(s.uniquename))
      byId.set(s.solutionid, { id: s.solutionid, name: s.friendlyname, uniqueName: s.uniquename, isManaged: s.ismanaged, isVisible: s.isvisible });
  const byFlow: Record<string, string[]> = {};
  const used = new Set<string>();
  for (const c of comps) {
    if (!byId.has(c._solutionid_value)) continue;
    (byFlow[c.objectid] ??= []).push(c._solutionid_value);
    used.add(c._solutionid_value);
  }
  // Only solutions that contain at least one flow are useful for the list
  return { solutions: [...used].map((id) => byId.get(id)!).sort((a, b) => a.name.localeCompare(b.name)), byFlow };
}
