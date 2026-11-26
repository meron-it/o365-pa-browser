import { Button, Dropdown, Option, Tab, TabList, Text, Tooltip, makeStyles, tokens } from '@fluentui/react-components';
import { FlowRegular, LockClosedRegular, SettingsRegular } from '@fluentui/react-icons';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Tenant } from '@pab/shared';
import { useTenants } from '../api.ts';
import { RefreshIndicator } from './RefreshIndicator.tsx';

/** Fixed so sticky elements below it (table headers) know where to stick */
export const HEADER_HEIGHT = '52px';

const useStyles = makeStyles({
  bar: {
    display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalL,
    height: HEADER_HEIGHT, boxSizing: 'border-box', padding: `0 ${tokens.spacingHorizontalXXL}`,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, background: tokens.colorNeutralBackground2,
    position: 'sticky', top: 0, zIndex: 10, '& *': { whiteSpace: 'nowrap' },
  },
  brand: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, fontWeight: tokens.fontWeightSemibold, cursor: 'pointer' },
  version: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  spacer: { flex: 1 },
  option: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS },
});

export function Header({ tenant }: { tenant?: Tenant }) {
  const s = useStyles();
  const nav = useNavigate();
  const { data: tenants } = useTenants();
  const section = useLocation().pathname.split('/')[3] ?? 'flows';

  return (
    <header className={s.bar}>
      <span className={s.brand} onClick={() => nav('/')}>
        <FlowRegular fontSize={20} />
        <Text weight="semibold">Flow Browser</Text>
        <Text size={200} className={s.version}>v{__APP_VERSION__}</Text>
      </span>
      {!!tenants?.length && (
        <Dropdown
          aria-label="Tenant"
          placeholder="Choose tenant"
          value={tenant?.label ?? ''}
          selectedOptions={tenant ? [tenant.id] : []}
          onOptionSelect={(_, d) => d.optionValue && nav(`/t/${d.optionValue}/${section}`)}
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
      {tenant && (
        <TabList size="small" selectedValue={section} onTabSelect={(_, d) => nav(`/t/${tenant.id}/${d.value as string}`)}>
          <Tab value="flows">Flows</Tab>
          <Tab value="connections">Connections</Tab>
          <Tab value="environments">Environments</Tab>
        </TabList>
      )}
      <span className={s.spacer} />
      {tenant && <RefreshIndicator />}
      <Tooltip content="Tenants and settings" relationship="label">
        <Button appearance="subtle" icon={<SettingsRegular />} onClick={() => nav('/settings/tenants')} />
      </Tooltip>
    </header>
  );
}
