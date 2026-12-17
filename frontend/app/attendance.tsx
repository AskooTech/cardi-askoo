import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Icon } from './brand';
import { subscribeWorkspace } from './realtime';

type MetaLoginResponse = { authResponse?: { code?: string }; status?: string };
declare global {
  interface Window {
    FB?: {
      init(options: { appId: string; cookie: boolean; xfbml: boolean; version: string }): void;
      login(callback: (response: MetaLoginResponse) => void, options: Record<string, unknown>): void;
    };
    fbAsyncInit?: () => void;
  }
}

type Group = {
  id: string;
  name: string;
  externalId: string | null;
  inviteUrl: string | null;
  attendanceEnabled: boolean;
  failed: boolean;
};
type Connection = { id: string; externalId: string; isSimulation?: boolean };
type Member = { id: string; name: string; phone: string; clockIn: string | null; clockOut: string | null };
type Report = {
  date: string;
  members: Member[];
  pending: number;
  review: Array<{ id: string; reason: string; message: { sentAt: string } }>;
};

const reason: Record<string, string> = {
  SIMULATION_NO_FACE_VERIFICATION: 'Simulasi tercatat; verifikasi wajah tidak dijalankan.',
  MEMBER_NOT_LINKED: 'Pengirim belum terhubung ke member.',
  PHOTO_REQUIRED: 'Foto clock-in belum dikirim.',
  PHOTO_UNUSABLE: 'Foto belum bisa diverifikasi.',
  FACE_MISMATCH: 'Wajah belum cocok dengan foto referensi.',
  PROVIDER_ERROR: 'Layanan verifikasi gagal memproses pesan.',
};

const clock = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit',
});

function time(value: string | null) {
  return value ? clock.format(new Date(value)) : '—';
}

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api/' + path, { ...options, cache: 'no-store' });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(typeof error?.message === 'string' ? error.message : 'Permintaan gagal.');
  }
  return response.status === 204 ? undefined as T : response.json();
}

export function AttendanceDashboard({ tab, onOpenIntegrations }: { tab: 'Absensi' | 'Integrasi'; onOpenIntegrations: () => void }) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [instagramConnections, setInstagramConnections] = useState<Connection[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupId, setGroupId] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [metaSdkReady, setMetaSdkReady] = useState(false);
  const [signupCode, setSignupCode] = useState('');
  const [signupAssets, setSignupAssets] = useState<{ phoneId: string; wabaId: string } | null>(null);
  const signupActive = useRef(false);
  const metaAppId = process.env.NEXT_PUBLIC_META_APP_ID;
  const metaConfigId = process.env.NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID;
  const instagramConfigId = process.env.NEXT_PUBLIC_META_INSTAGRAM_CONFIG_ID;

  const activeGroups = groups.filter((group) => group.attendanceEnabled && group.externalId && !group.failed);
  const activeId = activeGroups.some((group) => group.id === groupId) ? groupId : activeGroups[0]?.id;

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const [nextConnections, nextGroups, nextInstagramConnections] = await Promise.all([
      api<Connection[]>('attendance/whatsapp', { signal }),
      api<Group[]>('attendance/groups', { signal }),
      api<Connection[]>('inbox/instagram', { signal }),
    ]);
    if (signal?.aborted) return;
    setConnections(nextConnections);
    setGroups(nextGroups);
    setInstagramConnections(nextInstagramConnections);
    setLoaded(true);
  }, []);

  const loadReport = useCallback(async (id: string, signal?: AbortSignal) => {
    const nextReport = await api<Report>(`attendance/groups/${id}/today`, { signal });
    if (!signal?.aborted) setReport(nextReport);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    refresh(controller.signal).catch((failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    const unsubscribe = subscribeWorkspace(() => { void refresh(controller.signal).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); }); });
    return () => { controller.abort(); unsubscribe(); };
  }, [refresh]);

  useEffect(() => {
    if (tab !== 'Integrasi' || !metaAppId || (!metaConfigId && !instagramConfigId)) return;
    const finishSignup = async (event: MessageEvent) => {
      if (typeof event.origin !== 'string' || !/^https:\/\/(?:[a-z0-9-]+\.)*facebook\.com$/i.test(event.origin)) return;
      let message: unknown = event.data;
      if (typeof message === 'string') {
        try { message = JSON.parse(message); } catch { return; }
      }
      if (!signupActive.current || !message || typeof message !== 'object') return;
      const signup = message as { type?: unknown; data?: { waba_id?: unknown; phone_number_id?: unknown } };
      if (signup.type !== 'WA_EMBEDDED_SIGNUP' || typeof signup.data?.waba_id !== 'string' ||
          typeof signup.data.phone_number_id !== 'string') return;
      setSignupAssets({ wabaId: signup.data.waba_id, phoneId: signup.data.phone_number_id });
    };
    window.addEventListener('message', finishSignup);
    if (window.FB) {
      window.FB.init({ appId: metaAppId, cookie: true, xfbml: false, version: 'v27.0' });
      setMetaSdkReady(true);
    } else {
      window.fbAsyncInit = () => {
        window.FB?.init({ appId: metaAppId, cookie: true, xfbml: false, version: 'v27.0' });
        setMetaSdkReady(true);
      };
      if (!document.getElementById('facebook-jssdk')) {
        const script = document.createElement('script');
        script.id = 'facebook-jssdk';
        script.src = 'https://connect.facebook.net/en_US/sdk.js';
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
    }
    return () => window.removeEventListener('message', finishSignup);
  }, [tab, metaAppId, metaConfigId, instagramConfigId]);

  useEffect(() => {
    if (!signupCode || !signupAssets) return;
    signupActive.current = false;
    const code = signupCode;
    const assets = signupAssets;
    setSignupCode('');
    setSignupAssets(null);
    void execute(async () => {
      await api('attendance/whatsapp/embedded-signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, ...assets }),
      });
      await refresh();
    });
  }, [signupCode, signupAssets]);

  useEffect(() => {
    setReport(null);
    setRemoving(null);
    if (tab !== 'Absensi' || !activeId) return;
    const controller = new AbortController();
    loadReport(activeId, controller.signal).catch((failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    const unsubscribe = subscribeWorkspace(() => { void loadReport(activeId, controller.signal).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); }); });
    return () => { controller.abort(); unsubscribe(); };
  }, [tab, activeId, loadReport]);

  async function execute(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Permintaan gagal.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>, path: string, multipart = false) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await execute(async () => {
      const target = path === 'attendance/groups' && connections.find((connection) => connection.id === data.get('connectionId'))?.isSimulation ? 'simulation/groups' : path;
      await api(target, {
        method: 'POST',
        headers: multipart ? undefined : { 'Content-Type': 'application/json' },
        body: multipart ? data : JSON.stringify({
          ...Object.fromEntries(data),
          ...(path === 'attendance/groups' ? { attendanceEnabled: data.has('attendanceEnabled') } : {}),
        }),
      });
      form.reset();
      if (multipart && activeId) await loadReport(activeId);
      else await refresh();
    });
  }

  function startWhatsAppSignup() {
    if (!window.FB || !metaConfigId || busy) return;
    setError('');
    setSignupCode('');
    setSignupAssets(null);
    signupActive.current = true;
    window.FB.login((response) => {
      const code = response.authResponse?.code;
      if (typeof code === 'string') setSignupCode(code);
      else signupActive.current = false;
    }, {
      config_id: metaConfigId,
      response_type: 'code',
      override_default_response_type: true,
      extras: { setup: {} },
    });
  }

  function startInstagramSignup() {
    if (!metaAppId || !instagramConfigId || busy) return;
    setError('');
    const state = crypto.randomUUID();
    sessionStorage.setItem('cardi-instagram-oauth-state', state);
    const redirectUri = `${window.location.origin}/meta/instagram/callback`;
    const params = new URLSearchParams({
      client_id: metaAppId,
      config_id: instagramConfigId,
      redirect_uri: redirectUri,
      response_type: 'code',
      state,
    });
    window.location.assign(`https://www.facebook.com/${'v27.0'}/dialog/oauth?${params}`);
  }

  const fieldClass = 'mt-2 block min-h-11 w-full rounded-md border border-cardi-line bg-cardi-panel px-3.5 text-sm text-cardi-ink outline-none transition placeholder:text-cardi-muted/60 focus:border-cardi-leaf focus:ring-4 focus:ring-cardi-mint/70';
  const selectClass = fieldClass + ' select-field cursor-pointer';
  const labelClass = 'block text-sm font-medium text-cardi-ink';
  const buttonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-cardi-primary px-4 text-sm font-semibold text-cardi-on-primary transition hover:bg-cardi-primary/90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-cardi-mint disabled:cursor-wait disabled:opacity-60';
  const secondaryButtonClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-cardi-line bg-cardi-panel px-3.5 text-sm font-semibold text-cardi-ink transition hover:border-cardi-leaf/30 hover:bg-cardi-canvas focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-cardi-mint disabled:cursor-wait disabled:opacity-60';
  const checkedIn = report?.members.filter((member) => member.clockIn).length ?? 0;
  const notCheckedIn = report ? report.members.length - checkedIn : 0;

  return (
    <div className="space-y-4">
      {tab === 'Absensi' && <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          { label: 'Grup absensi', value: loaded ? activeGroups.length : '—', detail: 'Grup aktif terhubung', icon: 'attendance' as const, tone: 'text-cardi-ink' },
          { label: 'Total member', value: report ? report.members.length : '—', detail: 'Dalam grup terpilih', icon: 'users' as const, tone: 'text-cardi-ink' },
          { label: 'Sudah clock-in', value: report ? checkedIn : '—', detail: 'Kehadiran hari ini', icon: 'check' as const, tone: 'text-cardi-leaf' },
          { label: 'Belum clock-in', value: report ? notCheckedIn : '—', detail: 'Menunggu kehadiran', icon: 'clock' as const, tone: 'text-cardi-amber' },
        ].map((stat) => <div key={stat.label} className="rounded-lg border border-cardi-line bg-cardi-panel p-4"><div className="flex items-center justify-between gap-2"><p className="text-xs text-cardi-muted">{stat.label}</p><Icon name={stat.icon} className={`h-4 w-4 ${stat.tone}`} /></div><p className="mt-4 text-2xl font-semibold tabular-nums">{stat.value}</p><p className="mt-1 text-[11px] text-cardi-muted">{stat.detail}</p></div>)}
      </div>}
      <div className="flex justify-end">
        <button className={`${secondaryButtonClass} !w-11 !px-0`} aria-label="Muat ulang" title="Muat ulang" disabled={busy} onClick={() => execute(async () => {
          await refresh();
          if (activeId && tab === 'Absensi') await loadReport(activeId);
        })}><Icon name="refresh" className={`h-4 w-4 ${busy ? 'motion-safe:animate-spin' : ''}`} /></button>
      </div>
      {error && <p className="rounded-md border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300" role="alert">{error}</p>}
      {!loaded && !error && <div className="flex items-center gap-3 rounded-lg bg-cardi-canvas px-4 py-5 text-sm text-cardi-muted" role="status"><span className="h-2 w-2 animate-pulse rounded-full bg-cardi-leaf" /> Memuat data ruang kerja…</div>}

      {tab === 'Integrasi' && <div className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { name: 'WhatsApp', status: connections.length ? `${connections.length} akun terhubung` : 'Belum terhubung', icon: 'whatsapp' as const, active: connections.length > 0, tone: 'bg-cardi-mint text-cardi-forest' },
            { name: 'Instagram', status: instagramConnections.length ? `${instagramConnections.length} akun ditautkan` : 'Belum terhubung', icon: 'instagram' as const, active: instagramConnections.length > 0, tone: 'bg-purple-400/10 text-purple-300' },
            { name: 'Shopee', status: 'Segera hadir', icon: 'shopee' as const, active: false, tone: 'bg-cardi-cream text-cardi-amber' },
          ].map((channel) => <div key={channel.name} className="flex items-center gap-3 rounded-lg border border-cardi-line p-4 transition hover:border-cardi-leaf/25">
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-md ${channel.tone}`}><Icon name={channel.icon} className="h-5 w-5" /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{channel.name}</span><span className="mt-1 flex items-center gap-1.5 text-xs text-cardi-muted"><span className={`h-1.5 w-1.5 rounded-full ${channel.active ? 'bg-cardi-leaf' : 'bg-cardi-muted'}`} />{channel.status}</span></span>
          </div>)}
        </div>

        <section className="overflow-hidden rounded-lg border border-cardi-line bg-cardi-panel p-5 sm:p-7">
          <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
            <div className="flex items-start gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-cardi-panel text-cardi-leaf shadow-sm"><Icon name="whatsapp" className="h-6 w-6" /></span>
              <div className="max-w-xl">
                <p className="text-xs font-semibold uppercase tracking-[.14em] text-cardi-leaf">WhatsApp Business</p>
                <h2 className="mt-1 text-lg font-semibold tracking-tight text-cardi-ink">Hubungkan lewat Meta</h2>
                <p className="mt-2 text-sm leading-6 text-cardi-muted">Pilih akun bisnis dan nomor WhatsApp Anda dengan aman melalui proses resmi Meta.</p>
                {(!metaAppId || !metaConfigId) && <p className="mt-3 rounded-md bg-cardi-panel/80 px-3 py-2 text-xs leading-5 text-cardi-muted" role="status">Onboarding akan aktif setelah konfigurasi aplikasi Meta selesai.</p>}
              </div>
            </div>
            {metaAppId && metaConfigId && <button className={buttonClass} disabled={busy || !metaSdkReady} onClick={startWhatsAppSignup}>
              {busy ? 'Menghubungkan…' : metaSdkReady ? 'Lanjutkan dengan Meta' : 'Memuat Meta…'} <Icon name="arrow" className="h-4 w-4" />
            </button>}
          </div>
        </section>

        <section className="overflow-hidden rounded-lg border border-cardi-line bg-cardi-panel p-5 sm:p-7">
          <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
            <div className="flex items-start gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-cardi-panel text-purple-300 shadow-sm"><Icon name="instagram" className="h-6 w-6" /></span>
              <div className="max-w-xl">
                <p className="text-xs font-semibold uppercase tracking-[.14em] text-purple-300">Instagram Unified Login</p>
                <h2 className="mt-1 text-lg font-semibold tracking-tight text-cardi-ink">Hubungkan Instagram profesional</h2>
                <p className="mt-2 text-sm leading-6 text-cardi-muted">Pilih akun Instagram Business atau Creator melalui proses resmi Meta.</p>
                {(!metaAppId || !instagramConfigId) && <p className="mt-3 rounded-md bg-cardi-panel/80 px-3 py-2 text-xs leading-5 text-cardi-muted" role="status">Login akan aktif setelah konfigurasi Instagram Unified Login ditambahkan.</p>}
              </div>
            </div>
            {metaAppId && instagramConfigId && <button className={buttonClass} disabled={busy} onClick={startInstagramSignup}>
              {busy ? 'Menghubungkan…' : 'Hubungkan Instagram'} <Icon name="arrow" className="h-4 w-4" />
            </button>}
          </div>
        </section>

        <div className="grid gap-5 lg:grid-cols-2">

          {connections.length > 0 && <details className="group rounded-lg border border-cardi-line bg-cardi-panel p-5 open:border-cardi-leaf/25">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg text-sm font-semibold text-cardi-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cardi-leaf">
              <span className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-md bg-cardi-mint text-cardi-leaf"><Icon name="plus" className="h-[18px] w-[18px]" /></span> Buat grup WhatsApp</span>
              <Icon name="plus" className="h-4 w-4 text-cardi-muted transition group-open:rotate-45" />
            </summary>
            <form className="mt-5 space-y-4 border-t border-cardi-line pt-5" onSubmit={(event) => submit(event, 'attendance/groups')}>
              <label className={labelClass}>Akun WhatsApp<select className={selectClass} name="connectionId">{connections.map((connection) => <option key={connection.id} value={connection.id}>{connection.externalId}{connection.isSimulation ? ' · Demo' : ''}</option>)}</select></label>
              <label className={labelClass}>Nama grup<input className={fieldClass} name="name" maxLength={64} placeholder="Contoh: Tim operasional" required /></label>
              <label className="flex min-h-11 items-center gap-3 rounded-md bg-cardi-canvas px-3.5 text-sm font-medium text-cardi-ink"><input className="h-4 w-4 accent-cardi-leaf" name="attendanceEnabled" type="checkbox" /> Gunakan grup untuk absensi</label>
              <button className={buttonClass} disabled={busy}>Buat grup</button>
            </form>
          </details>}
        </div>

        {groups.length > 0 && <section>
          <div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-semibold text-cardi-ink">Grup WhatsApp</h3><span className="rounded-full bg-cardi-canvas px-2.5 py-1 text-xs font-medium text-cardi-muted">{groups.length} grup</span></div>
          <div className="divide-y divide-cardi-line overflow-hidden rounded-lg border border-cardi-line">
            {groups.map((group) => <div key={group.id} className="flex flex-wrap items-center justify-between gap-3 bg-cardi-panel px-4 py-4 sm:px-5">
              <div className="min-w-0"><p className="truncate text-sm font-semibold">{group.name}{group.attendanceEnabled && <span className="ml-2 rounded-full bg-cardi-mint/70 px-2 py-0.5 text-[10px] font-semibold text-cardi-forest">Absensi</span>}</p><p className="mt-1 text-xs text-cardi-muted">{group.failed ? 'Grup gagal dibuat atau sudah dihapus' : group.externalId ? 'Grup aktif' : 'Menunggu konfirmasi Meta'}</p></div>
              {group.inviteUrl && <a className="inline-flex min-h-10 items-center gap-2 rounded-md bg-cardi-canvas px-3.5 text-xs font-semibold text-cardi-forest transition hover:bg-cardi-mint/70" href={group.inviteUrl} target="_blank" rel="noreferrer">Buka undangan <Icon name="arrow" className="h-3.5 w-3.5" /></a>}
            </div>)}
          </div>
        </section>}
      </div>}

      {tab === 'Absensi' && loaded && (!activeId ? <div className="rounded-lg border border-dashed border-cardi-line bg-cardi-canvas/50 px-5 py-12 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-lg bg-cardi-mint text-cardi-leaf"><Icon name="attendance" className="h-6 w-6" /></span>
        <h2 className="mt-4 text-base font-semibold">Belum ada grup absensi</h2>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-cardi-muted">Hubungkan WhatsApp dan buat grup absensi untuk mulai melihat kehadiran tim.</p>
        <button className={`${buttonClass} mt-5`} onClick={onOpenIntegrations}>Buka integrasi <Icon name="arrow" className="h-4 w-4" /></button>
      </div> : <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <label className={`${labelClass} min-w-[220px] max-w-sm flex-1`}>Grup absensi<select className={selectClass} value={activeId} disabled={busy} onChange={(event) => setGroupId(event.target.value)}>
            {activeGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select></label>
          <details className="group relative">
            <summary className={`${buttonClass} cursor-pointer list-none`}><Icon name="plus" className="h-4 w-4" /> Daftarkan member</summary>
            <form className="absolute right-0 z-10 mt-2 w-[min(22rem,calc(100vw-3rem))] space-y-4 rounded-lg border border-cardi-line bg-cardi-panel p-5 shadow-xl" onSubmit={(event) => submit(event, `attendance/groups/${activeId}/members`, true)}>
              <div><h3 className="text-base font-semibold">Member baru</h3><p className="mt-1 text-xs leading-5 text-cardi-muted">Masukkan detail dan foto referensi dengan persetujuan member.</p></div>
              <label className={labelClass}>Nama member<input className={fieldClass} name="name" maxLength={100} required /></label>
              <label className={labelClass}>Nomor WhatsApp<input className={fieldClass} name="phone" type="tel" placeholder="+6281234567890" required /></label>
              <label className={labelClass}>Foto referensi <span className="font-normal text-cardi-muted">JPEG/PNG, maks. 5 MB</span><input className="mt-2 block w-full rounded-md border border-dashed border-cardi-line bg-cardi-canvas p-3 text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-cardi-mint file:px-3 file:py-2 file:font-semibold file:text-cardi-forest" name="photo" type="file" accept="image/jpeg,image/png" required /></label>
              <label className="flex items-start gap-2.5 text-xs leading-5 text-cardi-muted"><input className="mt-1 h-4 w-4 shrink-0 accent-cardi-leaf" name="consent" type="checkbox" value="true" required /> Member menyetujui penggunaan fotonya untuk verifikasi absensi.</label>
              <button className={`${buttonClass} w-full`} disabled={busy}>Simpan member</button>
            </form>
          </details>
        </div>

        {report && <>
          {report.pending > 0 && <div className="flex items-center gap-2.5 rounded-md border border-cardi-amber/20 bg-cardi-cream/70 px-4 py-3 text-sm text-cardi-amber"><Icon name="clock" className="h-4 w-4 shrink-0" /> {report.pending} pesan masih diproses</div>}

          <section className="overflow-hidden rounded-lg border border-cardi-line bg-cardi-panel">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cardi-line bg-cardi-canvas/60 px-4 py-3.5 sm:px-5">
              <div><h2 className="text-sm font-semibold">Kehadiran hari ini</h2><p className="mt-0.5 text-xs text-cardi-muted">{report.date} · Waktu dalam WIB</p></div>
              <span className="rounded-full bg-cardi-panel px-2.5 py-1 text-xs font-medium text-cardi-muted">{report.members.length} member</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[650px] border-collapse text-left text-sm">
                <thead className="bg-cardi-panel text-xs font-semibold text-cardi-muted"><tr>
                  <th className="px-5 py-3">Member</th><th className="px-4 py-3">Clock-in</th><th className="px-4 py-3">Clock-out</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Aksi</th>
                </tr></thead>
                <tbody className="divide-y divide-cardi-line">
                  {report.members.length === 0 && <tr><td className="px-5 py-10 text-center text-sm text-cardi-muted" colSpan={5}>Belum ada member terdaftar.</td></tr>}
                  {report.members.map((member) => <tr key={member.id} className="transition hover:bg-cardi-canvas/40">
                    <td className="px-5 py-3.5"><span className="flex items-center gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-cardi-mint/70 text-xs font-bold text-cardi-forest">{member.name.slice(0, 1).toUpperCase()}</span><span><span className="block font-semibold">{member.name}</span><span className="mt-0.5 block text-xs text-cardi-muted">+{member.phone}</span></span></span></td>
                    <td className="px-4 py-3.5 text-cardi-ink/80">{time(member.clockIn)}</td>
                    <td className="px-4 py-3.5 text-cardi-ink/80">{time(member.clockOut)}</td>
                    <td className="px-4 py-3.5"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${member.clockOut ? 'bg-cardi-canvas text-cardi-muted' : member.clockIn ? 'bg-cardi-mint/70 text-cardi-forest' : 'bg-cardi-cream text-cardi-amber'}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{member.clockOut ? 'Selesai' : member.clockIn ? 'Hadir' : 'Belum hadir'}</span></td>
                    <td className="px-4 py-3.5 text-right">{removing === member.id ? <span className="inline-flex items-center justify-end gap-1.5"><button className="min-h-11 rounded-lg bg-red-600 px-2.5 text-xs font-semibold text-white transition hover:bg-red-700 disabled:opacity-60" disabled={busy} onClick={() => execute(async () => {
                      await api(`attendance/groups/${activeId}/members/${member.id}`, { method: 'DELETE' });
                      setRemoving(null);
                      await loadReport(activeId);
                    })}>Konfirmasi</button><button className="min-h-11 rounded-lg px-2 text-xs font-semibold text-cardi-muted hover:bg-cardi-canvas" disabled={busy} onClick={() => setRemoving(null)}>Batal</button></span> : <button className="grid h-11 w-11 ml-auto place-items-center rounded-lg text-cardi-muted transition hover:bg-red-400/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cardi-leaf" disabled={busy} onClick={() => setRemoving(member.id)} aria-label={`Hapus ${member.name}`}><Icon name="trash" className="h-4 w-4" /></button>}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          </section>

          {report.review.length > 0 && <section className="overflow-hidden rounded-lg border border-cardi-line bg-cardi-panel">
            <div className="flex items-center gap-2 border-b border-cardi-line px-4 py-3.5"><Icon name="alert" className="h-4 w-4 text-cardi-amber" /><h2 className="text-sm font-semibold">Pesan perlu ditinjau</h2><span className="ml-auto rounded-full bg-cardi-cream px-2 py-0.5 text-xs font-semibold text-cardi-amber">{report.review.length}</span></div>
            <ul className="divide-y divide-cardi-line">{report.review.map((event) => <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"><span className="text-cardi-ink/80">{reason[event.reason] ?? 'Verifikasi tertunda.'}</span><time className="text-xs text-cardi-muted">{time(event.message.sentAt)} WIB</time></li>)}</ul>
          </section>}
        </>}
      </div>)}
    </div>
  );
}
