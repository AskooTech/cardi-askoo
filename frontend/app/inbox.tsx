'use client';

import { subscribeWorkspace } from './realtime';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './brand';

type ChatStatus = 'BOT' | 'HUMAN' | 'COMPLETED';
type Stage = 'NEW_LEAD' | 'CONTACTED' | 'NEEDS_IDENTIFIED' | 'PROPOSAL' | 'NEGOTIATION' | 'WON' | 'LOST';
type Channel = 'WHATSAPP' | 'INSTAGRAM' | 'SHOPEE';
type Conversation = {
  id: string; externalId: string; contactName?: string; pipelineManual?: boolean; chatStatus: ChatStatus; pipelineStage: Stage; revision: number;
  pipelineReason: string | null; pipelineUpdatedAt: string | null; handoffReason: string | null;
  lastMessagePreview: string | null; lastMessageAt: string; isGroup: boolean;
  connection: { channel: Channel; isSimulation: boolean };
};
type Message = { id: string; body: string | null; sentAt: string; direction: string; authorType: string; authorName: string | null; senderId: string; attachmentMimeType?: string | null };
type Detail = Conversation & { messages: Message[]; hasMore: boolean; canReply: boolean };
type Listing = { items: Conversation[]; total: number; summary: Partial<Record<ChatStatus, number>>; stages: Partial<Record<Stage, number>> };

const statuses = {
  BOT: { label: 'Otomatis', icon: 'chat', tone: 'bg-cardi-mint text-cardi-leaf', description: 'Bot aktif membantu pelanggan' },
  HUMAN: { label: 'Perlu dilayani', icon: 'users', tone: 'bg-amber-400/10 text-amber-300', description: 'Bot dijeda, menunggu admin' },
  COMPLETED: { label: 'Selesai', icon: 'check', tone: 'bg-sky-400/10 text-sky-300', description: 'Percakapan telah ditutup' },
} as const;
const stages: Record<Stage, string> = { NEW_LEAD: 'Lead baru', CONTACTED: 'Terhubung', NEEDS_IDENTIFIED: 'Kebutuhan jelas', PROPOSAL: 'Penawaran', NEGOTIATION: 'Negosiasi', WON: 'Berhasil', LOST: 'Tidak lanjut' };
const channels: Record<Channel, string> = { WHATSAPP: 'WhatsApp', INSTAGRAM: 'Instagram', SHOPEE: 'Shopee' };
const channelIcons = { WHATSAPP: 'whatsapp', INSTAGRAM: 'instagram', SHOPEE: 'shopee' } as const;
const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-cardi-line bg-cardi-panel px-3 text-xs font-medium transition hover:bg-cardi-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cardi-leaf disabled:opacity-50';
const field = 'min-h-11 rounded-md border border-cardi-line bg-cardi-panel px-3 text-sm text-cardi-ink focus:outline-none focus:ring-2 focus:ring-cardi-leaf';
const selectField = field + ' select-field cursor-pointer';

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api/inbox/conversations${path}`, { cache: 'no-store', ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'Permintaan gagal. Silakan coba lagi.');
  return body as T;
}
function StatusBadge({ status }: { status: ChatStatus }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[10px] font-medium ${statuses[status].tone}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{statuses[status].label}</span>;
}
function ConversationCard({ thread, onOpen, board }: { thread: Conversation; onOpen: () => void; board?: boolean }) {
  return <button onClick={onOpen} className={`w-full rounded-lg border border-cardi-line bg-cardi-panel p-4 text-left transition hover:border-cardi-leaf/40 hover:bg-cardi-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cardi-leaf ${board ? 'min-h-44' : ''}`}>
    <div className="flex items-start gap-2"><span className="mt-0.5 text-cardi-muted"><Icon name={channelIcons[thread.connection.channel]} className="h-4 w-4" /></span><span className="min-w-0 flex-1 truncate text-sm font-semibold">{thread.externalId}</span></div>
    <p className="mt-1 text-[10px] text-cardi-muted">{channels[thread.connection.channel]}{thread.connection.isSimulation && ' · Simulasi'}{thread.isGroup && ' · Grup absensi'}</p>
    <p className="mt-3 line-clamp-2 min-h-10 break-words text-xs leading-5 text-cardi-muted">{thread.lastMessagePreview || 'Pesan tanpa teks'}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2"><StatusBadge status={thread.chatStatus} />{!board && !thread.isGroup && <span className="text-[10px] text-cardi-muted">{stages[thread.pipelineStage]}</span>}</div>
    <time className="mt-3 block text-[10px] text-cardi-muted" dateTime={thread.lastMessageAt}>{dateFormat.format(new Date(thread.lastMessageAt))} WIB</time>
  </button>;
}

export function Inbox({ view = 'chat' }: { view?: 'chat' | 'pipeline' }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [stage, setStage] = useState('');
  const [search, setSearch] = useState('');
  const [querySearch, setQuerySearch] = useState('');
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const board = view === 'pipeline';

  useEffect(() => {
    const timer = setTimeout(() => { setQuerySearch(search); setPage(0); }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    let fetching = false, pending = false;
    const load = async (quiet = false) => {
      if (fetching) { pending = true; return; }
      fetching = true; pending = false;
      if (!quiet) setLoading(true);
      try {
        const params = new URLSearchParams({ view, status, channel, stage, search: querySearch, skip: String(page * 50) });
        const result = await api<Listing>(`?${params}`, { signal: controller.signal });
        if (!controller.signal.aborted) { setListing(result); setError(''); }
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Percakapan gagal dimuat.');
      } finally {
        fetching = false;
        if (!controller.signal.aborted) { setLoading(false); if (pending) void load(true); }
      }
    };
    void load();
    const unsubscribe = subscribeWorkspace(() => void load(true));
    const timer = setInterval(() => { if (!document.hidden) void load(true); }, 30000);
    return () => { controller.abort(); unsubscribe(); clearInterval(timer); };
  }, [view, status, channel, stage, querySearch, page, refresh]);

  const total = Object.values(listing?.summary ?? {}).reduce((sum, count) => sum + count, 0);
  const cards = [{ value: '', label: 'Semua percakapan', description: 'Sesuai pencarian dan kanal', icon: 'chat' as const, tone: 'bg-cardi-elevated text-cardi-ink', count: total }, ...Object.entries(statuses).map(([value, config]) => ({ ...config, value, count: listing?.summary[value as ChatStatus] ?? 0 }))];
  return <div className="space-y-5">
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{cards.map((card) => <button key={card.value} onClick={() => { setStatus(card.value); setPage(0); }} aria-pressed={status === card.value} className={`rounded-lg border bg-cardi-panel p-4 text-left transition hover:border-cardi-leaf/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cardi-leaf ${status === card.value ? 'border-cardi-leaf/50' : 'border-cardi-line'}`}>
      <div className="flex items-center justify-between gap-2"><span className="text-xs text-cardi-muted">{card.label}</span><span className={`grid h-8 w-8 shrink-0 place-items-center rounded-md ${card.tone}`}><Icon name={card.icon} className="h-4 w-4" /></span></div>
      <p className="mt-3 text-2xl font-semibold tabular-nums">{!listing || loading ? '—' : card.count}</p><p className="mt-1 text-[11px] text-cardi-muted">{card.description}</p>
    </button>)}</div>
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-semibold">{board ? 'Pipeline pelanggan' : 'Percakapan pelanggan'}</h2><p className="mt-1 text-xs text-cardi-muted">{board ? 'Tahap diperbarui AI dari percakapan · Grup absensi ada di Chat' : 'Pantau bot, bantu pelanggan, dan selesaikan percakapan'}</p></div><button className={`${button} w-11 px-0`} aria-label="Muat ulang percakapan" title="Muat ulang" disabled={loading} onClick={() => setRefresh((value) => value + 1)}><Icon name="refresh" className={`h-4 w-4 ${loading ? 'motion-safe:animate-spin' : ''}`} /></button></div>
    <div className="flex flex-wrap gap-2">
      <input className={`${field} min-w-0 flex-1 basis-52`} aria-label="Cari pelanggan atau pesan terakhir" placeholder="Cari pelanggan atau pesan…" value={search} onChange={(event) => setSearch(event.target.value)} />
      <select className={selectField} aria-label="Filter status chat" value={status} onChange={(event) => { setStatus(event.target.value); setPage(0); }}><option value="">Semua status chat</option>{Object.entries(statuses).map(([value, config]) => <option key={value} value={value}>{config.label}</option>)}</select>
      <select className={selectField} aria-label="Filter kanal" value={channel} onChange={(event) => { setChannel(event.target.value); setPage(0); }}><option value="">Semua kanal</option>{Object.entries(channels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <select className={selectField} aria-label="Filter tahap pipeline" value={stage} onChange={(event) => { setStage(event.target.value); setPage(0); }}><option value="">Semua tahap</option>{Object.entries(stages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
    </div>
    {error && <p role="alert" className="rounded-md border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300">{error} {listing && 'Data yang ditampilkan mungkin belum terbaru.'}</p>}
    {loading && <p role="status" className="text-xs text-cardi-muted">Memuat percakapan…</p>}
    <div aria-busy={loading}>
      {board ? <div className="flex gap-3 overflow-x-auto pb-4" aria-label="Papan pipeline">{Object.entries(stages).filter(([key]) => !stage || key === stage).map(([key, label]) => {
        const items = listing?.items.filter((item) => item.pipelineStage === key) ?? [];
        return <section key={key} className="min-h-80 w-[260px] shrink-0 rounded-xl border border-cardi-line bg-cardi-panel/40 p-2.5" aria-label={label}>
          <div className="mb-3 flex items-center justify-between px-1 py-2"><h3 className="flex items-center gap-2 text-xs font-semibold"><span className={`h-2 w-2 rounded-full ${key === 'WON' ? 'bg-cardi-leaf' : key === 'LOST' ? 'bg-red-300' : 'bg-cardi-muted'}`} />{label}</h3><span className="rounded bg-cardi-elevated px-2 py-1 text-[10px] tabular-nums text-cardi-muted">{listing?.stages[key as Stage] ?? 0}</span></div>
          <div className="space-y-2">{items.map((thread) => <ConversationCard key={thread.id} thread={thread} board onOpen={() => setSelected(thread.id)} />)}{!items.length && <p className="rounded-lg border border-dashed border-cardi-line px-3 py-8 text-center text-xs text-cardi-muted">Belum ada percakapan{(listing?.stages[key as Stage] ?? 0) > 0 ? ' di halaman ini' : ''}</p>}</div>
        </section>;
      })}</div> : <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">{listing?.items.map((thread) => <ConversationCard key={thread.id} thread={thread} onOpen={() => setSelected(thread.id)} />)}</div>}
      {!board && !loading && !error && listing?.total === 0 && <div className="rounded-lg border border-dashed border-cardi-line py-14 text-center"><Icon name="chat" className="mx-auto h-7 w-7 text-cardi-leaf" /><p className="mt-3 text-sm font-medium">Belum ada percakapan</p><p className="mt-1 text-xs text-cardi-muted">Pesan baru akan muncul di sini. Coba ubah filter Anda.</p></div>}
    </div>
    {listing && <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-cardi-muted"><p>{listing.total ? `${page * 50 + 1}–${Math.min(page * 50 + listing.items.length, listing.total)}` : '0'} dari {listing.total} percakapan{board && ' · Pilih tahap untuk fokus satu kolom'}</p><div className="flex gap-2"><button className={button} disabled={page === 0 || loading} onClick={() => setPage((value) => value - 1)}>Sebelumnya</button><button className={button} disabled={(page + 1) * 50 >= listing.total || loading} onClick={() => setPage((value) => value + 1)}>Berikutnya</button></div></div>}
    {selected && <ConversationPanel key={selected} id={selected} onClose={() => setSelected(null)} onChange={() => setRefresh((value) => value + 1)} />}
  </div>;
}

export function ConversationPanel({ id, onClose, onChange }: { id: string; onClose: () => void; onChange: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [olderBusy, setOlderBusy] = useState(false);
  const pendingReply = useRef<{ text: string; requestId: string } | null>(null);
  const requestVersion = useRef(0);
  const mutating = useRef(false);
  const scrollArea = useRef<HTMLDivElement>(null);
  const autoScroll = useRef(true);
  const reload = useCallback(async (signal?: AbortSignal) => {
    if (mutating.current) return;
    const version = ++requestVersion.current;
    try {
      const next = await api<Detail>(`/${id}`, { signal });
      if (signal?.aborted || version !== requestVersion.current) return;
      setDetail((old) => {
        if (!old) return next;
        const messages = new Map(old.messages.map((message) => [message.id, message]));
        next.messages.forEach((message) => messages.set(message.id, message));
        return { ...next, messages: [...messages.values()].sort((a, b) => a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id)), hasMore: old.hasMore };
      });
    } catch (failure) { if (!signal?.aborted && version === requestVersion.current) setError(failure instanceof Error ? failure.message : 'Gagal memuat percakapan.'); }
  }, [id]);
  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    const unsubscribe = subscribeWorkspace(() => void reload(controller.signal));
    const timer = setInterval(() => { if (!document.hidden) void reload(controller.signal); }, 30000);
    return () => { controller.abort(); unsubscribe(); clearInterval(timer); requestVersion.current++; };
  }, [reload]);
  useEffect(() => {
    if (autoScroll.current) scrollArea.current?.scrollTo({ top: scrollArea.current.scrollHeight });
  }, [detail?.messages.length]);

  async function change(action: 'status' | 'reply', chatStatus?: ChatStatus) {
    if (!detail || mutating.current) return;
    mutating.current = true;
    requestVersion.current++;
    setBusy(true); setError('');
    const text = draft.trim();
    if (action === 'reply' && pendingReply.current?.text !== text) pendingReply.current = { text, requestId: crypto.randomUUID() };
    try {
      const next = await api<Detail>(`/${id}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: detail.revision, ...(action === 'reply' ? pendingReply.current : { chatStatus }) }) });
      setDetail(next);
      if (action === 'reply') { setDraft(''); pendingReply.current = null; autoScroll.current = true; }
      onChange();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Perubahan gagal disimpan.');
    } finally { mutating.current = false; setBusy(false); void reload(); }
  }
  async function older() {
    if (!detail?.messages.length || olderBusy) return;
    setOlderBusy(true);
    autoScroll.current = false;
    try {
      const next = await api<Detail>(`/${id}?before=${encodeURIComponent(detail.messages[0].id)}`);
      setDetail((current) => current ? { ...current, hasMore: next.hasMore, messages: [...next.messages.filter((message) => !current.messages.some((item) => item.id === message.id)), ...current.messages] } : current);
    } catch { setError('Pesan sebelumnya gagal dimuat.'); }
    finally { setOlderBusy(false); }
  }

  return <section aria-label="Conversation" className="h-full min-h-[520px] min-w-0 bg-cardi-canvas text-cardi-ink">
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-cardi-line p-4"><div className="min-w-0"><h2 id="conversation-title" className="break-all text-sm font-semibold">{detail?.contactName || detail?.externalId || 'Percakapan'}</h2>{detail && <p className="mt-1 text-xs text-cardi-muted">{detail.externalId} · {channels[detail.connection.channel]}{detail.connection.isSimulation ? ' · Simulasi' : ''}{detail.isGroup && ' · Grup absensi'}</p>}</div><button className={button} disabled={busy} onClick={onClose}>Tutup</button></header>
      {detail ? <>
        <div className="shrink-0 space-y-3 border-b border-cardi-line p-4"><div className="flex flex-wrap items-center gap-2"><StatusBadge status={detail.chatStatus} />{!detail.isGroup && <span className="rounded-md border border-cardi-line px-2 py-1 text-[11px]">Pipeline · {stages[detail.pipelineStage]}</span>}</div>
          {!detail.isGroup && <p className="text-xs leading-5 text-cardi-muted">{detail.pipelineReason ? `${detail.pipelineManual ? 'Manual' : 'AI'}: ${detail.pipelineReason}` : 'Menunggu klasifikasi AI dari pesan berikutnya.'}</p>}
          {detail.handoffReason && <p className="text-xs text-amber-300">{detail.handoffReason}</p>}
          <div className="flex flex-wrap gap-2">{detail.chatStatus !== 'HUMAN' && <button className={button} disabled={busy} onClick={() => void change('status', 'HUMAN')}><Icon name="users" className="h-4 w-4" />Ambil alih</button>}{detail.chatStatus !== 'BOT' && detail.canReply && <button className={button} disabled={busy} onClick={() => void change('status', 'BOT')}><Icon name="chat" className="h-4 w-4" />Kembalikan ke bot</button>}{detail.chatStatus !== 'COMPLETED' && <button className={button} disabled={busy} onClick={() => void change('status', 'COMPLETED')}><Icon name="check" className="h-4 w-4" />Selesaikan</button>}</div>
        </div>
        <div ref={scrollArea} onScroll={(event) => { const node = event.currentTarget; autoScroll.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80; }} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" aria-label="Riwayat percakapan">
          {detail.hasMore && <button className={`${button} mx-auto flex`} disabled={olderBusy} onClick={() => void older()}>{olderBusy ? 'Memuat…' : 'Pesan sebelumnya'}</button>}
          {detail.messages.map((message) => <div key={message.id} className={`flex ${message.direction === 'OUTBOUND' ? 'justify-end' : 'justify-start'}`}><div className={`max-w-[88%] rounded-xl px-3.5 py-3 ${message.direction === 'OUTBOUND' ? 'border border-cardi-leaf/15 bg-cardi-mint' : 'border border-cardi-line bg-cardi-panel'}`}><p className="mb-1 text-[10px] font-semibold text-cardi-muted">{message.authorType === 'ADMIN' ? `Admin · ${message.authorName ?? 'Tim'}` : message.authorType === 'BOT' ? 'Bot · Vertex AI' : message.senderId}</p>{message.attachmentMimeType && <img alt="Lampiran pesan" loading="lazy" decoding="async" className="mb-2 max-h-64 max-w-full rounded-lg object-contain" src={`/api/inbox/conversations/${encodeURIComponent(id)}/messages/${encodeURIComponent(message.id)}/attachment`} />}<p className="whitespace-pre-wrap break-words text-sm leading-6">{message.body || 'Pesan tanpa teks'}</p><time className="mt-2 block text-[10px] text-cardi-muted" dateTime={message.sentAt}>{dateFormat.format(new Date(message.sentAt))} WIB</time></div></div>)}
        </div>
        <form className="shrink-0 space-y-2 border-t border-cardi-line bg-cardi-panel p-4" onSubmit={(event) => { event.preventDefault(); if (draft.trim()) void change('reply'); }}>
          <label htmlFor="admin-reply" className="block text-xs font-medium">Balasan admin</label>
          <textarea id="admin-reply" className={`${field} w-full resize-none py-2`} rows={3} maxLength={4096} placeholder={detail.chatStatus === 'HUMAN' ? 'Tulis balasan Anda…' : 'Ambil alih untuk membalas…'} value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy || !detail.canReply || detail.chatStatus !== 'HUMAN'} />
          <div className="flex items-center justify-between gap-3"><p className="text-[11px] leading-5 text-cardi-muted">{!detail.canReply ? 'Pengiriman ke provider belum diaktifkan untuk akun ini.' : detail.chatStatus === 'HUMAN' ? 'Simulasi: balasan disimpan di percakapan. Bot dijeda.' : detail.chatStatus === 'COMPLETED' ? 'Pesan baru pelanggan membuka percakapan kembali.' : 'Bot aktif. Ambil alih untuk menjeda bot.'}</p><button className={`${button} shrink-0 border-cardi-leaf/30 text-cardi-leaf`} disabled={busy || !draft.trim() || !detail.canReply || detail.chatStatus !== 'HUMAN'} type="submit">{busy ? 'Menyimpan…' : 'Kirim'}<Icon name="arrow" className="h-4 w-4" /></button></div>
        </form>
      </> : <p className="p-4 text-sm text-cardi-muted" role="status">Memuat percakapan…</p>}
      {error && <div className="shrink-0 border-t border-red-400/20 bg-red-400/10 p-3 text-xs text-red-300" role="alert">{error}<button className="ml-3 min-h-11 underline" onClick={() => { setError(''); void reload(); }}>Muat ulang</button></div>}
    </div>
  </section>;
}
