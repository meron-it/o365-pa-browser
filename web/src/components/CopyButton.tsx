import { useState } from 'react';
import { Button, Tooltip } from '@fluentui/react-components';
import { CheckmarkRegular, CopyRegular } from '@fluentui/react-icons';

export function CopyButton({ value, label, icon = <CopyRegular /> }: { value: string; label: string; icon?: React.ReactElement }) {
  const [done, setDone] = useState(false);
  return (
    <Tooltip content={done ? 'Copied' : label} relationship="label">
      <Button
        appearance="subtle"
        icon={done ? <CheckmarkRegular /> : icon}
        onClick={async () => { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); }}
      />
    </Tooltip>
  );
}
