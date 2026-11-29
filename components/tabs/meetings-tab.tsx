'use client';

import { useState } from 'react';
import { Download, Loader2, PlugZap } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export default function MeetingsTab() {
  const [ffStatus, setFfStatus] = useState<string | null>(null);
  const [transcripts] = useState<any[]>([]);
  const [loadingTranscripts, setLoadingTranscripts] = useState(false);

  async function testFireflies() {
    setFfStatus('Testing…');
    try {
      const res = await fetch('/api/fireflies/test');
      const json = await res.json();
      setFfStatus(json.ok ? `Connected as ${json.connectedAs}` : `Failed: ${json.error}`);
    } catch (err: any) {
      setFfStatus('Failed: ' + err.message);
    }
  }

  // Pulls recent Fireflies meetings and cleans and approves them now (the daily job does the same).
  async function loadTranscripts() {
    setLoadingTranscripts(true);
    try {
      const res = await fetch('/api/client-insights', { method: 'PUT' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setFfStatus(`${json.added} new meeting(s) pulled. ${json.approved} cleaned and approved automatically, ${json.held} waiting for you.`);
    } catch (err: any) {
      setFfStatus('Failed: ' + err.message);
    } finally {
      setLoadingTranscripts(false);
    }
  }

  async function importTranscript(t: any) {
    await fetch('/api/client-insights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transcript_id: t.id,
        title: t.title,
        meeting_date: new Date(t.date).toISOString(),
        overview: t.summary?.overview || t.summary?.short_summary || '',
        action_items: t.summary?.action_items || '',
        keywords: t.summary?.keywords || [],
      }),
    });
    setFfStatus(`Imported "${t.title}" for review.`);
  }

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Fireflies connection</CardTitle>
          <CardDescription>
            Pulls meeting summaries only, no raw transcript. New meetings are pulled once a day and
            cleaned automatically: names, companies, contact details, our prices and deal numbers are
            removed, then the insight is approved and the blog writer uses it for real client questions
            and FAQs. If anything identifying might be left, it waits below for you instead.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap gap-2">
            <Button onClick={testFireflies}>
              <PlugZap /> Test Fireflies connection
            </Button>
            <Button variant="outline" onClick={loadTranscripts} disabled={loadingTranscripts}>
              {loadingTranscripts && <Loader2 className="animate-spin" />}
              {loadingTranscripts ? 'Pulling and cleaning… (can take a few minutes)' : 'Pull meetings now'}
            </Button>
          </div>
          {ffStatus && <p className="text-muted-foreground text-sm">{ffStatus}</p>}

          {transcripts.map((t) => (
            <div key={t.id} className="bg-muted/30 rounded-lg border p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <strong className="text-sm">{t.title}</strong>
                  <div className="text-muted-foreground text-xs">{new Date(t.date).toLocaleString()}</div>
                </div>
                <Button variant="outline" size="sm" onClick={() => importTranscript(t)}>
                  <Download /> Import for review
                </Button>
              </div>
              <div className="mt-2 text-[13px] whitespace-pre-wrap">{t.summary?.overview || t.summary?.short_summary}</div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
