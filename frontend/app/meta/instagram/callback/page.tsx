'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

export default function InstagramCallback() {
  const [message, setMessage] = useState('Menyelesaikan koneksi Instagram…');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function finish() {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      const state = params.get('state');
      const expectedState = sessionStorage.getItem('cardi-instagram-oauth-state');
      sessionStorage.removeItem('cardi-instagram-oauth-state');
      if (!code || !state || !expectedState || state !== expectedState) {
        throw new Error(params.get('error_description') || 'Login Meta dibatalkan atau verifikasi sesi gagal.');
      }
      const response = await fetch('/api/inbox/instagram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
        cache: 'no-store',
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(typeof body?.message === 'string' ? body.message : 'Instagram gagal dihubungkan.');
      }
      if (!cancelled) setMessage('Instagram berhasil dihubungkan ke ruang Cardi.');
    }
    finish().catch((error: unknown) => {
      if (cancelled) return;
      setFailed(true);
      setMessage(error instanceof Error ? error.message : 'Instagram gagal dihubungkan.');
    });
    return () => { cancelled = true; };
  }, []);

  return <main className="grid min-h-screen place-items-center bg-cardi-canvas px-4 text-cardi-ink">
    <section className="w-full max-w-md rounded-lg border border-cardi-line bg-cardi-panel p-8 text-center ">
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-lg bg-purple-400/10 text-purple-300">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-6 w-6" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="18" cy="6" r="1" fill="currentColor" stroke="none"/></svg>
      </span>
      <h1 className="mt-5 text-xl font-semibold">Instagram</h1>
      <p className="mt-2 text-sm leading-6 text-cardi-muted" role="status">{message}</p>
      <Link href="/" className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-cardi-primary px-4 text-sm font-semibold text-cardi-on-primary transition hover:bg-cardi-primary/90">
        {failed ? 'Kembali ke Cardi' : 'Lanjut ke Cardi'}
      </Link>
    </section>
  </main>;
}
