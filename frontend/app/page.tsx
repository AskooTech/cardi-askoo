'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AttendanceDashboard } from './attendance';
import { CardiMark, Icon } from './brand';
import { Dashboard, Omnichat } from './dashboard';
import { Onboarding } from './onboarding';
import { ResearchPage, BlastPage } from './research';
import { SummaryPage } from './summary';
import { SimulationPage } from './simulation';

type Account = { username: string; vendor: { name: string; description?: string; onboardingCompleted: boolean } };
type Tab = 'Dashboard' | 'Chat' | 'Market Research' | 'Blast' | 'Summary' | 'Absensi' | 'Integrasi' | 'Simulasi';

const tabs: Array<{ id: Tab; description: string; icon: 'pipeline' | 'attendance' | 'chat' | 'integrations' }> = [
  { id: 'Dashboard', description: 'Ringkasan bisnis dan pipeline pelanggan', icon: 'pipeline' },
  { id: 'Chat', description: 'Percakapan dari semua kanal', icon: 'chat' },
  { id: 'Market Research', description: 'Temukan peluang bersama AI', icon: 'integrations' },
  { id: 'Blast', description: 'Siapkan posting dari hasil riset', icon: 'integrations' },
  { id: 'Summary', description: 'Pemasukan dan pengeluaran dari WhatsApp', icon: 'attendance' },
  { id: 'Absensi', description: 'Kelola kehadiran tim', icon: 'attendance' },
  { id: 'Integrasi', description: 'Hubungkan kanal bisnis', icon: 'integrations' },
  { id: 'Simulasi', description: 'Coba alur chat sebagai pelanggan', icon: 'chat' },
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
  const [tab, setTab] = useState<Tab>('Dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [chatId, setChatId] = useState('');
  const [chatStatus, setChatStatus] = useState('');
  useEffect(() => {
    const route = () => {
      const [path, query] = window.location.hash.slice(1).split('?');
      const [name, id] = path.split('/');
      const match = tabs.find((t) => t.id.toLowerCase().replaceAll(' ', '-') === name) || (name === 'omnichat' ? tabs.find((t) => t.id === 'Chat') : undefined);
      setTab(match?.id || 'Dashboard');
      setChatId((name === 'chat' || name === 'omnichat') && id ? decodeURIComponent(id) : '');
      setChatStatus(new URLSearchParams(query).get('status') || '');
    };
    route(); window.addEventListener('hashchange', route); return () => window.removeEventListener('hashchange', route);
  }, []);
  function navigate(id: Tab) { window.location.hash = id.toLowerCase().replaceAll(' ', '-'); setTab(id); }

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
      setTab('Dashboard');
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
      <section className="m-auto w-full max-w-lg py-12">
        <div className="mb-7 flex h-11 w-11 items-center justify-center rounded-lg border border-cardi-line bg-cardi-panel"><Icon name="integrations" /></div>
        <h1 className="text-2xl font-semibold tracking-tight">{register ? 'Buat ruang kerja' : 'Selamat datang kembali'}</h1>
        <p className="mt-2 text-sm leading-6 text-cardi-muted">Tim, kehadiran, dan percakapan. Semua dalam satu ruang kerja.</p>
        {register && <ol className="mt-5 flex gap-4 text-sm" aria-label="Langkah registrasi"><li aria-current="step" className="text-cardi-leaf">1. Personalization</li><li className="text-cardi-muted">2. Onboard</li></ol>}
        <form className="mt-7 space-y-4" onSubmit={submit}>
          {register && <label className="block text-xs font-medium">Nama bisnis<input className="auth-input" name="vendorName" placeholder="Nama bisnis Anda" required minLength={2} maxLength={100} /></label>}
          <label className="block text-xs font-medium">Username<input className="auth-input" name="username" autoComplete="username" placeholder="Username Anda" required minLength={3} maxLength={40} pattern="[a-zA-Z0-9_.\-]+" /></label>
          <label className="block text-xs font-medium">Password<input className="auth-input" name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} placeholder="Minimal 12 karakter" required minLength={12} maxLength={128} /></label>
          {register && <><label className="block text-sm font-medium">Jualannya apa?<textarea className="auth-input min-h-24 py-3" name="description" placeholder="Produk, layanan, dan informasi bisnis" required maxLength={2000} /></label><label className="block text-sm font-medium">Alamat<input className="auth-input" name="address" autoComplete="street-address" required maxLength={1000} /></label><label className="block text-sm font-medium">Email<input className="auth-input" name="email" type="email" autoComplete="email" required maxLength={254} /></label></>}
          {error && <p className="rounded-md border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">{error}</p>}
          <button className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-cardi-primary px-4 text-sm font-medium text-cardi-on-primary transition hover:opacity-90 disabled:opacity-50" disabled={busy}>{busy ? 'Memproses…' : register ? 'Lanjut ke Onboard' : 'Masuk'}<Icon name="arrow" className="h-4 w-4" /></button>
        </form>
        <p className="mt-5 text-center text-xs text-cardi-muted">{register ? 'Sudah punya akun?' : 'Belum punya akun?'} <button className="min-h-11 px-2 font-medium text-cardi-ink hover:underline" disabled={busy} onClick={() => { setRegister(!register); setError(''); }}>{register ? 'Masuk' : 'Daftar vendor'}</button></p>
      </section>
      <p className="text-center text-xs text-cardi-muted">Cardi · Ruang kerja bisnis</p>
    </main>
  );

  if (!account.vendor.onboardingCompleted) return <main className="min-h-screen bg-cardi-canvas p-6 text-cardi-ink sm:p-12"><Onboarding vendor={account.vendor} onDone={() => { void loadAccount(); navigate('Dashboard'); }} /></main>;

  const activeTab = tabs.find((item) => item.id === tab)!;
  return (
    <div className="min-h-screen bg-cardi-canvas text-cardi-ink">
      <aside className={`fixed inset-y-0 left-0 z-20 hidden flex-col border-r border-cardi-line bg-cardi-panel transition-[width] duration-200 md:flex ${sidebarOpen ? 'w-[208px]' : 'w-[68px]'}`}>
        <div className={`flex h-14 items-center gap-2 border-b border-cardi-line ${sidebarOpen ? 'px-4' : 'justify-center px-2'}`}><CardiMark className="h-6 w-6 shrink-0" />{sidebarOpen && <><span className="text-sm font-semibold tracking-tight">cardi</span><span className="ml-auto rounded border border-cardi-line px-1.5 py-0.5 text-[10px] text-cardi-muted">Workspace</span></>}</div>
        <div className={`m-2 flex items-center gap-2.5 rounded-md border border-cardi-line bg-cardi-elevated p-2.5 ${sidebarOpen ? '' : 'justify-center'}`} title={account.vendor.name}><span className="grid h-7 w-7 shrink-0 place-items-center rounded bg-cardi-line text-xs font-medium">{account.vendor.name.slice(0, 1).toUpperCase()}</span>{sidebarOpen && <div className="min-w-0"><p className="truncate text-xs font-medium">{account.vendor.name}</p><p className="mt-0.5 text-[11px] text-cardi-muted">Ruang kerja aktif</p></div>}</div>
        <nav className={`mt-4 space-y-1 ${sidebarOpen ? 'px-3' : 'px-2'}`} aria-label="Navigasi utama">
          {sidebarOpen && <p className="mb-3 px-2 text-[11px] font-medium text-cardi-muted">Operasional</p>}
          {tabs.map((item) => <button key={item.id} aria-label={item.id} title={sidebarOpen ? undefined : item.id} className={`flex min-h-10 w-full items-center gap-2.5 rounded-md text-left text-xs font-medium transition ${sidebarOpen ? 'px-2.5' : 'justify-center px-1'} ${tab === item.id ? 'bg-cardi-elevated text-cardi-ink' : 'text-cardi-muted hover:bg-cardi-elevated hover:text-cardi-ink'}`} aria-current={tab === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}><Icon name={item.icon} className="h-4 w-4 shrink-0" />{sidebarOpen && item.id}{sidebarOpen && tab === item.id && <span className="ml-auto h-1 w-1 rounded-full bg-cardi-ink" />}</button>)}
        </nav>
        <div className={`mt-auto border-t border-cardi-line p-2 ${sidebarOpen ? 'p-3' : ''}`}><div className={`flex items-center gap-2 px-2 py-3 ${sidebarOpen ? '' : 'justify-center'}`} title={'@' + account.username}><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-cardi-elevated text-xs">{account.username.slice(0, 1).toUpperCase()}</span>{sidebarOpen && <span className="min-w-0 truncate text-xs text-cardi-muted">@{account.username}</span>}</div><button title={sidebarOpen ? 'Keluar dari akun' : 'Keluar'} aria-label="Keluar dari akun" className={`flex min-h-11 w-full items-center gap-2 rounded-md text-xs text-cardi-muted hover:bg-cardi-elevated hover:text-cardi-ink disabled:opacity-50 ${sidebarOpen ? 'px-2' : 'justify-center'}`} onClick={logout} disabled={busy}><Icon name="logout" className="h-4 w-4" />{sidebarOpen && 'Keluar dari akun'}</button></div>
      </aside>
      <div className={`min-h-screen transition-[padding] duration-200 ${sidebarOpen ? 'md:pl-[208px]' : 'md:pl-[68px]'}`}>
        <header className="sticky top-0 z-10 flex min-h-14 items-center justify-between gap-3 border-b border-cardi-line bg-cardi-canvas px-4 sm:px-6">
          <div className="flex items-center gap-3"><button className="hidden h-10 w-10 place-items-center rounded-md text-cardi-muted hover:bg-cardi-panel md:grid" aria-expanded={sidebarOpen} aria-label={sidebarOpen ? 'Tutup sidebar' : 'Buka sidebar'} title={sidebarOpen ? 'Tutup sidebar' : 'Buka sidebar'} onClick={() => setSidebarOpen(!sidebarOpen)}><Icon name="menu" className="h-4 w-4" /></button><CardiMark className="h-6 w-6 md:hidden" /><Icon name={activeTab.icon} className="hidden h-4 w-4 text-cardi-muted md:block" /><span className="hidden h-4 border-l border-cardi-line md:block" /><h1 className="text-sm font-medium">{tab}</h1><span className="hidden text-xs text-cardi-muted lg:inline">/ {activeTab.description}</span></div>
          <div className="flex items-center gap-3"><span className="hidden text-xs capitalize text-cardi-muted sm:block">{today} · WIB</span><span className="hidden h-7 w-7 place-items-center rounded-full border border-cardi-line bg-cardi-panel text-xs md:grid" title={account.username}>{account.username.slice(0, 1).toUpperCase()}</span><button className="grid h-11 w-11 place-items-center rounded-md text-cardi-muted hover:bg-cardi-panel md:hidden" onClick={logout} disabled={busy} aria-label="Keluar dari akun"><Icon name="logout" className="h-4 w-4" /></button></div>
        </header>
        <nav className="flex gap-1 overflow-x-auto border-b border-cardi-line bg-cardi-panel p-2 md:hidden" aria-label="Navigasi utama">{tabs.map((item) => <button key={item.id} className={`flex min-h-11 min-w-max items-center justify-center gap-2 rounded-md px-2 text-xs ${tab === item.id ? 'bg-cardi-elevated text-cardi-ink' : 'text-cardi-muted'}`} aria-current={tab === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}><Icon name={item.icon} className="h-4 w-4" />{item.id}</button>)}</nav>
        <main className="mx-auto max-w-[1600px] p-4 sm:p-6">
          {error && <p className="mb-4 rounded-md border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">{error}</p>}
          <section key={tab} className="animate-fade-up" aria-label={activeTab.description}>{tab === 'Simulasi' ? <SimulationPage /> : tab === 'Dashboard' ? <Dashboard /> : tab === 'Chat' ? <Omnichat selectedId={chatId} initialStatus={chatStatus} /> : tab === 'Market Research' ? <ResearchPage /> : tab === 'Blast' ? <BlastPage /> : tab === 'Summary' ? <SummaryPage /> : tab === 'Integrasi' ? <Onboarding vendor={account.vendor} onDone={() => {}} standalone /> : tab === 'Absensi' ? <AttendanceDashboard tab="Absensi" onOpenIntegrations={() => navigate('Integrasi')} /> : null}</section>
          <footer className="mt-6 flex items-center justify-between border-t border-cardi-line pt-4 text-[11px] text-cardi-muted"><span>Cardi · {account.vendor.name}</span><span>Asia/Jakarta · WIB</span></footer>
        </main>
      </div>
    </div>
  );
}
