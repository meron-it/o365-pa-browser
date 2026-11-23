import { makeStyles } from '@fluentui/react-components';

const useStyles = makeStyles({
  dot: { display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', flexShrink: 0 },
});

export function ColorDot({ color }: { color: string }) {
  const s = useStyles();
  return <span className={s.dot} style={{ background: color }} />;
}

export const PROJECT_COLORS = [
  '#0f6cbd', '#13a10e', '#ca5010', '#c239b3', '#038387', '#8764b8', '#d13438', '#986f0b', '#4f6bed', '#5c5c5c',
];

export const nextColor = (used: string[]) => PROJECT_COLORS.find((c) => !used.includes(c)) ?? PROJECT_COLORS[used.length % PROJECT_COLORS.length]!;
