import { useCallback, useEffect } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { Spinner, Toast, ToastBody, ToastTitle, Toaster, makeStyles, tokens, useToastController } from '@fluentui/react-components';
import { useSessionLost, useTenants } from './api.ts';
import { useServerEvents } from './events.ts';
import { Header } from './components/Header.tsx';
import { AuthBanner } from './components/AuthBanner.tsx';
import { NoSession } from './components/NoSession.tsx';
import { ConnectionsPage } from './pages/Connections.tsx';
import { EnvironmentsPage } from './pages/Environments.tsx';
import { FlowsPage } from './pages/Flows.tsx';
import { TenantsPage } from './pages/Tenants.tsx';
import { TOASTER_ID, lastTenant } from './util.ts';

const useStyles = makeStyles({
  main: { padding: `${tokens.spacingVerticalL} ${tokens.spacingHorizontalXXL}`, maxWidth: '1920px', margin: '0 auto' },
  center: { display: 'flex', justifyContent: 'center', padding: '80px' },
});

export function App() {
  const toasterId = TOASTER_ID;
  const { dispatchToast } = useToastController(toasterId);
  const onFailure = useCallback(
    (key: string, error: string) =>
      dispatchToast(
        <Toast>
          <ToastTitle>Refresh failed</ToastTitle>
          <ToastBody subtitle={key}>{error}. Showing the last known data.</ToastBody>
        </Toast>,
        { intent: 'warning', timeout: 8000 },
      ),
    [dispatchToast],
  );
  useServerEvents(onFailure);
  const sessionLost = useSessionLost();
  if (sessionLost) return <NoSession />;

  return (
    <>
      <Toaster toasterId={toasterId} position="bottom-end" />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/settings/tenants" element={<Shell><TenantsPage /></Shell>} />
        <Route path="/t/:tenantId/connections/:envId?/:connectionName?" element={<TenantShell><ConnectionsPage /></TenantShell>} />
        <Route path="/t/:tenantId/environments" element={<TenantShell><EnvironmentsPage /></TenantShell>} />
        <Route path="/t/:tenantId/flows/:envId?/:flowId?/:tab?/:runId?" element={<TenantShell><FlowsPage /></TenantShell>} />
        <Route path="/t/:tenantId" element={<Navigate to="flows" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

function Home() {
  const s = useStyles();
  const { data: tenants, isLoading } = useTenants();
  if (isLoading) return <div className={s.center}><Spinner label="Loading" /></div>;
  if (!tenants?.length) return <Navigate to="/settings/tenants" replace />;
  const last = lastTenant.get();
  const t = tenants.find((x) => x.id === last) ?? tenants[0]!;
  return <Navigate to={`/t/${t.id}/flows`} replace />;
}

function Shell({ children }: { children: React.ReactNode }) {
  const s = useStyles();
  return (
    <>
      <Header />
      <main className={s.main}>{children}</main>
    </>
  );
}

function TenantShell({ children }: { children: React.ReactNode }) {
  const s = useStyles();
  const { tenantId } = useParams();
  useEffect(() => { if (tenantId) lastTenant.set(tenantId); }, [tenantId]);
  const { data: tenants, isLoading } = useTenants();
  if (isLoading) return <div className={s.center}><Spinner /></div>;
  const tenant = tenants?.find((t) => t.id === tenantId);
  if (!tenant) return <Navigate to="/" replace />;
  return (
    <>
      <Header tenant={tenant} />
      <main className={s.main}>
        <AuthBanner tenant={tenant} />
        {children}
      </main>
    </>
  );
}
