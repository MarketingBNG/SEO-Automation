'use client';

// Website Revenue: what the website brings in (Calendly, calls, email, WhatsApp, the form), where those
// visitors came from (SEO and the rest), and which blog topics bring leads and clients. All from the
// Zoho CRM connection shown at the top, plus Google Analytics.
import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useRole } from '@/hooks/use-role';
import { WebsiteRevenue } from '@/components/shared/website-revenue';
import { BusinessResults } from '@/components/shared/business-results';

function ZohoConnection() {
  const isAdmin = useRole().role === 'admin';
  const [s, setS] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const check = useCallback(async () => {
    setBusy(true);
    try {
      setS(await fetch('/api/zoho/status').then((r) => r.json()));
    } catch (e: any) {
      setS({ connected: false, ok: false, error: e.message });
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    check();
  }, [check]);

  const state = !s ? 'checking' : s.ok ? 'ok' : s.connected ? 'error' : 'off';
  const badge = {
    checking: ['Checking...', 'bg-muted text-muted-foreground'],
    ok: ['Connected', 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'],
    error: ['Not answering', 'bg-red-500/15 text-red-700 dark:text-red-300'],
    off: ['Not connected', 'bg-amber-500/15 text-amber-800 dark:text-amber-300'],
  }[state];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Zoho CRM connection
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge[1]}`}>{badge[0]}</span>
        </CardTitle>
        <CardDescription>
          Leads, deals and revenue on this page are read from Zoho CRM (read only: nothing in Zoho is changed).
          {s?.orgName ? ` Account: ${s.orgName}.` : ''}
        </CardDescription>
        <CardAction className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={check}>
            {busy && <Loader2 className="animate-spin" />}Test connection
          </Button>
          {isAdmin && (
            <Button size="sm" nativeButton={false} render={<a href="/api/zoho/auth-url" target="_blank" rel="noreferrer" />}>
              <ExternalLink /> {s?.connected ? 'Reconnect Zoho' : 'Connect Zoho'}
            </Button>
          )}
        </CardAction>
      </CardHeader>
      {state !== 'ok' && state !== 'checking' && (
        <CardContent className="text-sm">
          {state === 'off' && <p>Zoho is not connected, so the numbers below cannot be read. {isAdmin ? 'Press Connect Zoho and approve the access in Zoho; then press Test connection.' : 'Ask the admin to connect it.'}</p>}
          {state === 'error' && <p>Zoho did not answer: {s.error}. {isAdmin ? 'If this says the token is invalid, press Reconnect Zoho.' : 'Tell the admin.'}</p>}
        </CardContent>
      )}
    </Card>
  );
}

export default function RevenueTab() {
  return (
    <div className="grid gap-6">
      <ZohoConnection />
      <WebsiteRevenue />
      <BusinessResults days={90} />
    </div>
  );
}
