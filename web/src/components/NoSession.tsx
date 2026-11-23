import { Body1, Button, Card, Subtitle1, Title2, makeStyles, tokens } from '@fluentui/react-components';
import { PlugDisconnectedRegular } from '@fluentui/react-icons';

const useStyles = makeStyles({
  wrap: { display: 'flex', justifyContent: 'center', padding: '80px 16px' },
  card: { maxWidth: '560px', padding: tokens.spacingHorizontalXXL, display: 'grid', gap: tokens.spacingVerticalM },
  title: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS },
  cmd: {
    display: 'block', padding: tokens.spacingHorizontalM, borderRadius: tokens.borderRadiusMedium,
    background: tokens.colorNeutralBackground3, fontFamily: tokens.fontFamilyMonospace,
  },
});

/** Shown when the server says this browser has no session cookie. */
export function NoSession() {
  const s = useStyles();
  return (
    <div className={s.wrap}>
      <Card className={s.card}>
        <div className={s.title}>
          <PlugDisconnectedRegular fontSize={28} />
          <Title2>Not connected</Title2>
        </div>
        <Body1>
          This browser isn't connected to the Flow Browser server yet. The server only answers browsers that opened its launch link
          once, so other websites can't read your flows.
        </Body1>
        <Subtitle1>To connect</Subtitle1>
        <Body1>Run this in the project folder. If the app is already running, it opens the launch link for it:</Body1>
        <code className={s.cmd}>pnpm start</code>
        <Body1>Or open the "Open:" link the server printed in its terminal.</Body1>
        <div><Button onClick={() => location.reload()}>Try again</Button></div>
      </Card>
    </div>
  );
}
