import type { FlowSummary } from '@pab/shared';

export type TriggerKind = 'Scheduled' | 'Manual' | 'Automated' | 'HTTP' | 'Power Apps' | 'Copilot' | 'Other';
export const TRIGGER_KINDS: TriggerKind[] = ['Automated', 'Scheduled', 'Manual', 'HTTP', 'Power Apps', 'Copilot', 'Other'];

/** Raw trigger "type/kind" from the API -> the categories the portal uses. */
export function triggerKind(trigger: string): TriggerKind {
  const [type = '', kind = ''] = trigger.split('/');
  if (type === 'Recurrence') return 'Scheduled';
  if (type === 'Request') {
    if (kind === 'Button') return 'Manual';
    if (kind === 'Http') return 'HTTP';
    if (/PowerApp/i.test(kind)) return 'Power Apps';
    if (/Skills|Copilot|VirtualAgent/i.test(kind)) return 'Copilot';
    return 'Manual';
  }
  if (/^(OpenApiConnection|ApiConnection)/.test(type)) return 'Automated';
  return 'Other';
}

export function triggerLabel(f: Pick<FlowSummary, 'trigger' | 'triggerConnector'>): string {
  const k = triggerKind(f.trigger);
  return k === 'Automated' && f.triggerConnector ? `${f.triggerConnector}` : k;
}
