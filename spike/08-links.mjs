// Prints candidate portal deep links for one flow, to verify by clicking (needs a browser signed in to that tenant).
// Usage: node spike/08-links.mjs --tenant <t> --env <envId> --flow <flowId> [--solution <solutionId>] [--run <runId>]
import { args, log } from './lib.mjs';

const { tenant, env, flow, solution, run } = args();
const pa = `https://make.powerautomate.com/environments/${env}`;
const t = `?tenantId=${tenant}`;
const links = {
  'details': `${pa}/flows/${flow}/details${t}`,
  'details (no tenant)': `${pa}/flows/${flow}/details`,
  'edit (designer)': `${pa}/flows/${flow}${t}`,
  'edit explicit': `${pa}/flows/${flow}/edit${t}`,
  'run history': `${pa}/flows/${flow}/runs${t}`,
  ...(run && { 'single run': `${pa}/flows/${flow}/runs/${run}${t}` }),
  ...(solution && {
    'solution (power automate)': `${pa}/solutions/${solution}${t}`,
    'solution (power apps)': `https://make.powerapps.com/environments/${env}/solutions/${solution}${t}`,
  }),
};
for (const [k, v] of Object.entries(links)) log(`${k.padEnd(26)} ${v}`);
