import { useState } from 'react';
import {
  Badge, Button, Skeleton, SkeletonItem, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow,
  Text, Title3, Tooltip, makeStyles, tokens,
} from '@fluentui/react-components';
import { CheckmarkRegular, CopyRegular, DatabaseRegular, OpenRegular } from '@fluentui/react-icons';
import { useParams } from 'react-router-dom';
import { useEnvironments } from '../api.ts';
import { portal } from '../util.ts';

const useStyles = makeStyles({
  head: { display: 'flex', alignItems: 'baseline', gap: tokens.spacingHorizontalM, marginBottom: tokens.spacingVerticalM },
  muted: { color: tokens.colorNeutralForeground3 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  actions: { display: 'flex', gap: '2px', justifyContent: 'flex-end' },
});

export function EnvironmentsPage() {
  const s = useStyles();
  const { tenantId } = useParams();
  const { data } = useEnvironments(tenantId);
  const envs = data?.data;

  return (
    <>
      <div className={s.head}>
        <Title3>Environments</Title3>
        {envs && <Text className={s.muted}>{envs.length}</Text>}
      </div>
      {!envs && data?.error && <Text>Couldn't load environments: {data.error}</Text>}
      <Table aria-label="Environments" size="medium">
        <TableHeader>
          <TableRow>
            <TableHeaderCell>Name</TableHeaderCell>
            <TableHeaderCell style={{ width: 120 }}>Type</TableHeaderCell>
            <TableHeaderCell style={{ width: 120 }}>Region</TableHeaderCell>
            <TableHeaderCell>Dataverse</TableHeaderCell>
            <TableHeaderCell style={{ width: 130 }} />
          </TableRow>
        </TableHeader>
        <TableBody>
          {!envs && !data?.error
            ? [0, 1, 2].map((i) => (
                <TableRow key={i}>
                  {[0, 1, 2, 3, 4].map((c) => (
                    <TableCell key={c}><Skeleton><SkeletonItem /></Skeleton></TableCell>
                  ))}
                </TableRow>
              ))
            : envs?.map((e) => (
                <TableRow key={e.id}>
                  <TableCell>
                    <Text weight="semibold">{e.name}</Text> {e.isDefault && <Badge appearance="tint" size="small">default</Badge>}
                    <div className={s.mono}>{e.id}</div>
                  </TableCell>
                  <TableCell>{e.sku ?? '—'}</TableCell>
                  <TableCell>{e.location ?? '—'}</TableCell>
                  <TableCell className={s.mono}>{e.dataverseUrl?.replace(/^https:\/\//, '') ?? '—'}</TableCell>
                  <TableCell>
                    <div className={s.actions}>
                      <CopyButton value={e.id} label="Copy environment id" />
                      {e.dataverseUrl && (
                        <Tooltip content="Open Dataverse" relationship="label">
                          <Button appearance="subtle" icon={<DatabaseRegular />} as="a" href={e.dataverseUrl} target="_blank" rel="noreferrer" />
                        </Tooltip>
                      )}
                      <Tooltip content="Open flows in Power Automate" relationship="label">
                        <Button appearance="subtle" icon={<OpenRegular />} as="a" href={portal.environmentFlows(e.id)} target="_blank" rel="noreferrer" />
                      </Tooltip>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
        </TableBody>
      </Table>
    </>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Tooltip content={done ? 'Copied' : label} relationship="label">
      <Button
        appearance="subtle"
        icon={done ? <CheckmarkRegular /> : <CopyRegular />}
        onClick={async () => { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}
      />
    </Tooltip>
  );
}
