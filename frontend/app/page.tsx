'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AttendanceDashboard } from './attendance';
import { CardiMark, Icon } from './brand';
import { Inbox } from './inbox';

type Account = { username: string; vendor: { name: string } };
type Tab = 'Pipeline' | 'Absensi' | 'Chat' | 'Integrasi';

const tabs: Array<{ id: Tab; description: string; icon: 'pipeline' | 'attendance' | 'chat' | 'integrations' }> = [
  { id: 'Pipeline', description: 'Perjalanan pelanggan bersama AI', icon: 'pipeline' },
  { id: 'Absensi', description: 'Kelola kehadiran tim', icon: 'attendance' },
  { id: 'Chat', description: 'Pesan dari semua kanal', icon: 'chat' },
  { id: 'Integrasi', description: 'Hubungkan kanal bisnis', icon: 'integrations' },
];

const today = new Intl.DateTimeFormat('id-ID', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Jakarta',
}).format(new Date());

export default function Home() {
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('Pipeline');

  async function loadAccount() {
    const response = await fetch('/api/auth/me', { cache: 'no-store' });
    if (response.status === 401) return setAccount(null);
    if (!response.ok) throw new Error('Sesi gagal dimuat.');
    setAccount(await response.json());
  }

  useEffect(() => {
    loadAccount().catch(() => setError('Sesi gagal dimuat.')).finally(() => setLoading(false));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const input = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await fetch(`/api/auth/${register ? 'register' : 'login'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!result.ok) {
        const body = await result.json().catch(() => null);
        throw new Error(body?.message ?? 'Permintaan gagal.');
      }
      await loadAccount();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Permintaan gagal.');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    try {
      const result = await fetch('/api/auth/logout', { method: 'POST' });
      if (!result.ok) throw new Error();
      setAccount(null);
      setTab('Pipeline');
      setError('');
    } catch {
      setError('Gagal keluar. Coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return (
    <main className="grid min-h-screen place-items-center bg-cardi-canvas text-cardi-muted" role="status">
      <div className="flex items-center gap-3"><CardiMark className="h-7 w-7 text-cardi-ink" /><span className="text-sm">Menyiapkan ruang kerja…</span></div>
    </main>
  );

  if (!account) return (
    <main className="flex min-h-screen flex-col bg-cardi-canvas p-6 text-cardi-ink">
      <div className="flex items-center gap-2 text-sm font-semibold"><CardiMark className="h-7 w-7" /> cardi <span className="ml-2 border-l border-cardi-line pl-3 font-normal text-cardi-muted">Workspace</span></div>
      <section className="m-auto w-full max-w-sm py-16">
        <div className="mb-7 flex h-11 w-11 items-center justify-center rounded-lg border border-cardi-line bg-cardi-panel"><Icon name="integrations" /></div>
        <h1 className="text-2xl font-semibold tracking-tight">{register ? 'Buat ruang kerja' : 'Selamat datang kembali'}</h1>
        <p className="mt-2 text-sm leading-6 text-cardi-muted">Tim, kehadiran, dan percakapan. Semua dalam satu ruang kerja.</p>
        <form className="mt-7 space-y-4" onSubmit={submit}>
          {register && <label className="block text-xs font-medium">Nama bisnis<input className="auth-input" name="vendorName" placeholder="Nama bisnis Anda" required minLength={2} maxLength={100} /></label>}
          <label className="block text-xs font-medium">Username<input className="auth-input" name="username" autoComplete="username" placeholder="Username Anda" required minLength={3} maxLength={40} pattern="[a-zA-Z0-9_.\-]+" /></label>
          <label className="block text-xs font-medium">Password<input className="auth-input" name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} placeholder="Minimal 12 karakter" required minLength={12} maxLength={128} /></label>
          {error && <p className="rounded-md border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">{error}</p>}
          <button className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-cardi-primary px-4 text-sm font-medium text-cardi-on-primary transition hover:opacity-90 disabled:opacity-50" disabled={busy}>{busy ? 'Memproses…' : register ? 'Buat akun' : 'Masuk'}<Icon name="arrow" className="h-4 w-4" /></button>
        </form>
        <p className="mt-5 text-center text-xs text-cardi-muted">{register ? 'Sudah punya akun?' : 'Belum punya akun?'} <button className="min-h-11 px-2 font-medium text-cardi-ink hover:underline" disabled={busy} onClick={() => { setRegister(!register); setError(''); }}>{register ? 'Masuk' : 'Daftar vendor'}</button></p>
      </section>
      <p className="text-center text-xs text-cardi-muted">Cardi · Ruang kerja bisnis</p>
    </main>
  );

  const activeTab = tabs.find((item) => item.id === tab)!;
  return (
    <div className="min-h-screen bg-cardi-canvas text-cardi-ink">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[208px] flex-col border-r border-cardi-line bg-cardi-panel md:flex">
        <div className="flex h-14 items-center gap-2 border-b border-cardi-line px-4"><CardiMark className="h-6 w-6" /><span className="text-sm font-semibold tracking-tight">cardi</span><span className="ml-auto rounded border border-cardi-line px-1.5 py-0.5 text-[10px] text-cardi-muted">Workspace</span></div>
        <div className="m-3 flex items-center gap-2.5 rounded-md border border-cardi-line bg-cardi-elevated p-2.5"><span className="grid h-7 w-7 shrink-0 place-items-center rounded bg-cardi-line text-xs font-medium">{account.vendor.name.slice(0, 1).toUpperCase()}</span><div className="min-w-0"><p className="truncate text-xs font-medium">{account.vendor.name}</p><p className="mt-0.5 text-[11px] text-cardi-muted">Ruang kerja aktif</p></div></div>
        <nav className="mt-4 space-y-1 px-3" aria-label="Navigasi utama">
          <p className="mb-3 px-2 text-[11px] font-medium text-cardi-muted">Operasional</p>
          {tabs.map((item) => <button key={item.id} className={`flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-xs font-medium transition ${tab === item.id ? 'bg-cardi-elevated text-cardi-ink' : 'text-cardi-muted hover:bg-cardi-elevated hover:text-cardi-ink'}`} aria-current={tab === item.id ? 'page' : undefined} onClick={() => setTab(item.id)}><Icon name={item.icon} className="h-4 w-4" />{item.id}{tab === item.id && <span className="ml-auto h-1 w-1 rounded-full bg-cardi-ink" />}</button>)}
        </nav>
        <div className="mt-auto border-t border-cardi-line p-3"><div className="flex items-center gap-2 px-2 py-3"><span className="grid h-7 w-7 place-items-center rounded-full bg-cardi-elevated text-xs">{account.username.slice(0, 1).toUpperCase()}</span><span className="min-w-0 truncate text-xs text-cardi-muted">@{account.username}</span></div><button className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-xs text-cardi-muted hover:bg-cardi-elevated hover:text-cardi-ink disabled:opacity-50" onClick={logout} disabled={busy}><Icon name="logout" className="h-4 w-4" />Keluar dari akun</button></div>
      </aside>
      <div className="min-h-screen md:pl-[208px]">
        <header className="sticky top-0 z-10 flex min-h-14 items-center justify-between gap-3 border-b border-cardi-line bg-cardi-canvas px-4 sm:px-6">
          <div className="flex items-center gap-3"><CardiMark className="h-6 w-6 md:hidden" /><Icon name={activeTab.icon} className="hidden h-4 w-4 text-cardi-muted md:block" /><span className="hidden h-4 border-l border-cardi-line md:block" /><h1 className="text-sm font-medium">{tab}</h1><span className="hidden text-xs text-cardi-muted lg:inline">/ {activeTab.description}</span></div>
          <div className="flex items-center gap-3"><span className="hidden text-xs capitalize text-cardi-muted sm:block">{today} · WIB</span><span className="hidden h-7 w-7 place-items-center rounded-full border border-cardi-line bg-cardi-panel text-xs md:grid" title={account.username}>{account.username.slice(0, 1).toUpperCase()}</span><button className="grid h-11 w-11 place-items-center rounded-md text-cardi-muted hover:bg-cardi-panel md:hidden" onClick={logout} disabled={busy} aria-label="Keluar dari akun"><Icon name="logout" className="h-4 w-4" /></button></div>
        </header>
        <nav className="grid grid-cols-4 gap-1 border-b border-cardi-line bg-cardi-panel p-2 md:hidden" aria-label="Navigasi utama">{tabs.map((item) => <button key={item.id} className={`flex min-h-11 items-center justify-center gap-2 rounded-md text-xs ${tab === item.id ? 'bg-cardi-elevated text-cardi-ink' : 'text-cardi-muted'}`} aria-current={tab === item.id ? 'page' : undefined} onClick={() => setTab(item.id)}><Icon name={item.icon} className="h-4 w-4" />{item.id}</button>)}</nav>
        <main className="mx-auto max-w-[1600px] p-4 sm:p-6">
          {error && <p className="mb-4 rounded-md border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">{error}</p>}
          <section key={tab} className="animate-fade-up" aria-label={activeTab.description}>{tab === 'Pipeline' ? <Inbox view="pipeline" /> : tab === 'Chat' ? <Inbox /> : <AttendanceDashboard tab={tab} onOpenIntegrations={() => setTab('Integrasi')} />}</section>
          <footer className="mt-6 flex items-center justify-between border-t border-cardi-line pt-4 text-[11px] text-cardi-muted"><span>Cardi · {account.vendor.name}</span><span>Asia/Jakarta · WIB</span></footer>
        </main>
      </div>
    </div>
  );
}
