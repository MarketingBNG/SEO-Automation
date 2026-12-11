'use client';

// Measures how this tab is used (lib/timeTracking.ts ActivityMeter), only for a person the admin
// chose to track: active, idle and background time by page, how many clicks and scrolls, pages
// opened, and each switch to another tab or app. The keyboard is not listened to. It first asks
// /api/time-tracking/beat whether this person is tracked and does nothing if not. Otherwise it sends
// what it counted every 30 seconds; when the tab is hidden or closed, what is left goes with
// navigator.sendBeacon, which the browser delivers even as the page unloads. If the admin stops
// tracking the person, the next answer says so and the tab stops. The admin sees it on the Time on
// dashboard page.
import { useEffect, useRef } from 'react';
import { ActivityMeter, BEAT_MS, type InputKind, type Take } from '@/lib/timeTracking';

const BEAT_URL = '/api/time-tracking/beat';

// One id per browser tab, kept across reloads of that tab (sessionStorage), so a reload continues the visit.
function tabKey(): string {
  try {
    let k = sessionStorage.getItem('time-tracker-key');
    if (!k) {
      k = (crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`).replace(/[^A-Za-z0-9_-]/g, '');
      sessionStorage.setItem('time-tracker-key', k);
    }
    return k;
  } catch {
    return `t${Date.now()}${Math.floor(Math.random() * 1e9)}`;
  }
}

export function useTimeTracker(page: string, enabled = true) {
  const meter = useRef<ActivityMeter | null>(null);
  const pageRef = useRef(page);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let stop: ((final?: boolean) => void) | null = null;

    const start = () => {
      const key = tabKey();
      const m = new ActivityMeter(Date.now(), pageRef.current, document.visibilityState === 'visible');
      meter.current = m;
      if (!document.hasFocus()) m.setFocused(false, Date.now());
      let lastMove = 0;

      const send = (t: Take, unloading: boolean) => {
        const body = JSON.stringify({ key, ...t });
        if (unloading && navigator.sendBeacon?.(BEAT_URL, body)) return;
        fetch(BEAT_URL, { method: 'POST', body, keepalive: true, headers: { 'content-type': 'text/plain' } })
          .then(async (r) => {
            if (!r.ok && r.status >= 500) return m.putBack(t);
            const j = await r.json().catch(() => null);
            if (j && j.tracked === false) stop?.(); // the admin stopped tracking this person
          })
          .catch(() => m.putBack(t));
      };
      const flush = (unloading = false) => {
        const t = m.take(Date.now(), unloading ? 1 : 1000);
        if (t) send(t, unloading);
      };

      const on = (kind: InputKind) => () => m.input(Date.now(), kind);
      const onClick = on('click');
      // Wheel and touch only: the page also scrolls by itself (the assistant as it writes), which is not the person.
      const onScroll = on('scroll');
      // Mouse moves come many times a second: once a second is enough.
      const onMove = () => {
        const now = Date.now();
        if (now - lastMove < 1000) return;
        lastMove = now;
        m.input(now, 'move');
      };
      const onVisibility = () => {
        const visible = document.visibilityState === 'visible';
        m.setVisible(visible, Date.now());
        if (!visible) flush(true);
      };
      // Focus moving into a frame inside the page also blurs the window: only a real switch counts.
      const onBlur = () => setTimeout(() => !document.hasFocus() && m.setFocused(false, Date.now()), 0);
      const onFocus = () => m.setFocused(true, Date.now());
      const onHide = () => {
        m.close(Date.now());
        flush(true);
      };

      const opt = { passive: true, capture: true } as const;
      window.addEventListener('pointerdown', onClick, opt);
      window.addEventListener('wheel', onScroll, opt);
      window.addEventListener('touchmove', onScroll, opt);
      window.addEventListener('pointermove', onMove, opt);
      window.addEventListener('blur', onBlur);
      window.addEventListener('focus', onFocus);
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('pagehide', onHide);
      const timer = setInterval(() => flush(false), BEAT_MS);
      let stopped = false;
      stop = (final = false) => {
        if (stopped) return;
        stopped = true;
        clearInterval(timer);
        window.removeEventListener('pointerdown', onClick, opt);
        window.removeEventListener('wheel', onScroll, opt);
        window.removeEventListener('touchmove', onScroll, opt);
        window.removeEventListener('pointermove', onMove, opt);
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('focus', onFocus);
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('pagehide', onHide);
        if (final) flush(true);
        meter.current = null;
      };
    };

    fetch(BEAT_URL, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && j?.tracked === true) start();
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      stop?.(true);
    };
  }, [enabled]);

  useEffect(() => {
    pageRef.current = page;
    meter.current?.setPage(page, Date.now());
  }, [page]);
}
