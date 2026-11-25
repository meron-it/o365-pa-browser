// Probe: run action shapes (link hosts, loop repetitions) for one run. Read-only.
// Usage: node spike/09-run-io.mjs --tenant <t> --env <envId> --flow <flowId> --run <runId>
import { args, req, log, FLOW, FLOW_V } from './lib.mjs';

const { tenant, env, flow, run } = args();
const base = `${FLOW}/environments/${env}/flows/${flow}/runs/${run}`;
const host = (u) => (u ? new URL(u).hostname : null);

const acts = await req(`${base}/actions?${FLOW_V}`, { tenant });
for (const a of acts.json?.value ?? []) {
  const p = a.properties ?? {};
  log(`${a.name}: ${p.status} keys=${Object.keys(p).join(',')} in=${host(p.inputsLink?.uri)} out=${host(p.outputsLink?.uri)} rep=${p.repetitionCount ?? ''}`);
}
const trig = await req(`${base}?${FLOW_V}`, { tenant });
const t = trig.json?.properties?.trigger ?? {};
log(`trigger: in=${host(t.inputsLink?.uri)} out=${host(t.outputsLink?.uri)}`);

const reps = await req(`${base}/actions/Upper/repetitions?${FLOW_V}`, { tenant });
log(`repetitions: ${reps.status} ${reps.json?.value?.length}`);
for (const r of (reps.json?.value ?? []).slice(0, 2)) {
  const p = r.properties ?? {};
  log(`  ${r.name}: ${p.status} keys=${Object.keys(p).join(',')} idx=${JSON.stringify(p.repetitionIndexes)} in=${host(p.inputsLink?.uri)}`);
}
const loopReps = await req(`${base}/actions/Loop_items/repetitions?${FLOW_V}`, { tenant });
log(`loop repetitions: ${loopReps.status} ${loopReps.json?.value?.length ?? JSON.stringify(loopReps.json).slice(0, 200)}`);
