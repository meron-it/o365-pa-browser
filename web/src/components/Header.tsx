import { Button, Dropdown, Option, Text, Tooltip, makeStyles, tokens } from '@fluentui/react-components';
import { FlowRegular, LockClosedRegular, SettingsRegular } from '@fluentui/react-icons';
import { useNavigate } from 'react-router-dom';
import type { Tenant } from '@pab/shared';
import { useTenants } from '../api.ts';
import { RefreshIndicator } from './RefreshIndicator.tsx';

const useStyles = makeStyles({
  bar: {
    display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalL,
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalXXL}`,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, background: tokens.colorNeutralBackground2,
    position: 'sticky', top: 0, zIndex: 10,
  },
  brand: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, fontWeight: tokens.fontWeightSemibold, cursor: 'pointer' },
  spacer: { flex: 1 },
  option: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS },
});

export function Header({ tenant }: { tenant?: Tenant }) {
  const s = useStyles();
  const nav = useNavigate();
  const { data: tenants } = useTenants();

  return (
    <header className={s.bar}>
      <span className={s.brand} onClick={() => nav('/')}>
        <FlowRegular fontSize={20} />
        <Text weight="semibold">Flow Browser</Text>
      </span>
      {!!tenants?.length && (
        <Dropdown
          aria-label="Tenant"
          placeholder="Choose tenant"
          value={tenant?.label ?? ''}
          selectedOptions={tenant ? [tenant.id] : []}
          onOptionSelect={(_, d) => d.optionValue && nav(`/t/${d.optionValue}/environments`)}
          style={{ minWidth: 220 }}
        >
          {tenants.map((t) => (
            <Option key={t.id} value={t.id} text={t.label}>
              <span className={s.option}>
                {t.label}
                {t.readOnly && <LockClosedRegular aria-label="read-only" />}
              </span>
            </Option>
          ))}
        </Dropdown>
      )}
      {tenant?.readOnly && (
        <Tooltip content="Read-only: rename, copy, create and on/off are disabled for this tenant" relationship="description">
          <Text size={200}><LockClosedRegular /> Read-only</Text>
        </Tooltip>
      )}
      <span className={s.spacer} />
      {tenant && <RefreshIndicator />}
      <Tooltip content="Tenants and settings" relationship="label">
        <Button appearance="subtle" icon={<SettingsRegular />} onClick={() => nav('/settings/tenants')} />
      </Tooltip>
    </header>
  );
}
