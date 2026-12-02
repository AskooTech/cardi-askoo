'use client';

import { use, useEffect, useState, type FormEvent } from 'react';
import { CardiMark } from '../../../brand';

export default function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [group, setGroup] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/simulation/invites/${encodeURIComponent(token)}`, { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Undangan tidak tersedia atau sudah kedaluwarsa.');
        const result = await response.json() as { name: string };
        setGroup(result.name);
      }).catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Undangan gagal dimuat.');
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token]);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/simulation/invites/${encodeURIComponent(token)}/join`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: fields.get('name'), phone: fields.get('phone'), consent: fields.get('consent') === 'on' }),
      });
      if (!response.ok) throw new Error('Pendaftaran gagal. Periksa nomor telepon atau masa berlaku undangan.');
      setJoined(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Pendaftaran gagal.'); }
    finally { setBusy(false); }
  }

  const inputClass = 'mt-2 min-h-11 w-full rounded-md border border-cardi-line bg-cardi-canvas px-3 text-cardi-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cardi-leaf';
  return <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-5 py-12 text-cardi-ink">
    <section className="space-y-6 rounded-xl border border-cardi-line bg-cardi-panel p-6 sm:p-8">
      <CardiMark className="h-12 w-12 text-cardi-leaf" />
      <div><p className="text-sm text-cardi-muted">Cardi · Simulasi lokal</p><h1 className="mt-2 text-2xl font-semibold">Gabung grup absensi</h1></div>
      {loading && <p role="status">Memuat undangan…</p>}
      {error && <p role="alert" className="rounded-md bg-red-400/10 p-3 text-sm text-red-300">{error}</p>}
      {group && <p className="text-lg font-medium">{group}</p>}
      {joined ? <div role="status" className="space-y-3"><h2 className="text-xl font-semibold">Pendaftaran berhasil</h2><p>Nomor Anda sudah terdaftar dalam grup simulasi. Kirim pesan absensi melalui Postman menggunakan nomor yang sama.</p><a href="/" className="inline-block py-3 underline">Kembali ke Cardi</a></div> : group && <form onSubmit={(event) => void join(event)} className="space-y-5">
        <label className="block text-sm font-medium">Nama lengkap<input className={inputClass} name="name" required maxLength={100} autoComplete="name" /></label>
        <label className="block text-sm font-medium">Nomor WhatsApp<input className={inputClass} name="phone" type="tel" required pattern="\+?[1-9][0-9]{6,14}" maxLength={16} autoComplete="tel" aria-describedby="phone-help" /><span id="phone-help" className="mt-2 block text-sm font-normal text-cardi-muted">Format internasional, contoh 6281234567890.</span></label>
        <label className="flex min-h-11 items-start gap-3 text-sm leading-6"><input type="checkbox" name="consent" required className="mt-1 h-5 w-5 shrink-0 accent-current" />Saya setuju nama dan nomor saya disimpan untuk keanggotaan dan absensi grup simulasi ini.</label>
        <button type="submit" disabled={busy} className="min-h-11 w-full rounded-md bg-cardi-leaf px-4 font-semibold text-cardi-canvas focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-cardi-mint disabled:opacity-60">{busy ? 'Mendaftarkan…' : 'Setuju dan gabung'}</button>
      </form>}
      <p className="text-sm leading-6 text-cardi-muted">Ini grup simulasi di Cardi. Pendaftaran ini tidak menambahkan Anda ke grup WhatsApp nyata dan tidak memverifikasi identitas atau wajah.</p>
    </section>
  </main>;
}
