'use client';
import { useEffect, useRef, useState } from 'react';
import { subscribeWorkspace } from './realtime';
export const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-cardi-line bg-cardi-panel px-4 text-sm font-medium hover:bg-cardi-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cardi-leaf disabled:opacity-50';
export const field = 'min-h-11 w-full rounded-lg border border-cardi-line bg-cardi-canvas px-3 py-2 text-sm text-cardi-ink focus:outline-none focus:ring-2 focus:ring-cardi-leaf';
export const selectField = field + ' select-field cursor-pointer pr-11';
export const panel = 'rounded-xl border border-cardi-line bg-cardi-panel';
export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api/' + path, { cache: 'no-store', ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'Permintaan gagal. Coba lagi.');
  return body as T;
}
export function post<T>(path: string, body: unknown = {}) { return api<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
export function useResource<T>(path: string) {
  const previousPath = useRef(path);
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(''), [version, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); let running = false, pending = false;
    if (previousPath.current !== path) { setData(null); setError(''); previousPath.current = path; }
    const load = async () => {
      if (running) { pending = true; return; } running = true;
      try { do { pending = false; const result = await api<T>(path, { signal: controller.signal }); if (!controller.signal.aborted) { setData(result); setError(''); } } while (pending && !controller.signal.aborted); }
      catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Gagal memuat.'); }
      finally { running = false; }
    };
    // One mutation makes the server notify every open resource. Collapse a burst of notifications
    // into a single refetch per resource instead of one request per event.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => { if (timer) return; timer = setTimeout(() => { timer = undefined; void load(); }, 250); };
    void load(); const unsubscribe = subscribeWorkspace(schedule);
    return () => { controller.abort(); unsubscribe(); if (timer) clearTimeout(timer); };
  }, [path, version]);
  return { data, error, reload: () => refresh((v) => v + 1) };
}
export function ErrorNotice({ text }: { text: string }) { return text ? <p role="alert" className="rounded-lg border border-red-400/25 bg-red-400/10 p-3 text-sm text-red-300">{text}</p> : null; }
export function openChat(id: string) { window.location.hash = 'chat/' + encodeURIComponent(id); }
