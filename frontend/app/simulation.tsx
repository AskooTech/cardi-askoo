'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { subscribeWorkspace } from './realtime';
import { Icon } from './brand';
import { selectField } from './workspace-ui';

type Channel = 'WHATSAPP' | 'INSTAGRAM' | 'SHOPEE';
type Connection = { id: string; channel: Channel; simulationProfile: { businessName?: string; phoneNumber?: string } };
type Message = { id: string; body: string | null; sentAt: string; direction: string; authorType: string; authorName: string | null; attachmentMimeType: string | null };
type Conversation = { id: string; externalId: string; messages: Message[] };
type Callback = { status: string; error: string | null };
const channels: Channel[] = ['WHATSAPP', 'INSTAGRAM', 'SHOPEE'];
const labels: Record<Channel, string> = { WHATSAPP: 'WhatsApp', INSTAGRAM: 'Instagram', SHOPEE: 'Shopee' };
const icons = { WHATSAPP: 'whatsapp', INSTAGRAM: 'instagram', SHOPEE: 'shopee' } as const;
const field = 'min-h-11 rounded-md border border-cardi-line bg-cardi-canvas px-3 text-sm text-cardi-ink placeholder:text-cardi-muted/70 focus:outline-none focus:ring-2 focus:ring-cardi-leaf';
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-cardi-line bg-cardi-elevated px-4 text-sm font-medium hover:border-cardi-leaf/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cardi-leaf disabled:opacity-50';
async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api/' + path, { cache: 'no-store', ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.message === 'string' ? body.message : 'Permintaan gagal.');
  return body as T;
}

export function SimulationPage() {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [channel, setChannel] = useState<Channel>('WHATSAPP');
  const [accountId, setAccountId] = useState('');
  const [sender, setSender] = useState('6280000000202');
  const [contactName, setContactName] = useState('Pelanggan Demo');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [callbackId, setCallbackId] = useState('');
  const [callbackState, setCallbackState] = useState<Callback | null>(null);
  const [business, setBusiness] = useState('Cardi Demo');
  const [phone, setPhone] = useState('6280000000001');
  const [knowledge, setKnowledge] = useState('Kedai kopi demo. Kopi susu Rp25.000, americano Rp18.000. Buka 08.00–18.00 WIB.');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [connected, setConnected] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const channelAccounts = connections.filter((item) => item.channel === channel);
  const selected = channelAccounts.find((item) => item.id === accountId) || channelAccounts[0];

  const load = useCallback(async (signal?: AbortSignal) => {
    const next = await api<Connection[]>('simulation/connections', { signal });
    if (!signal?.aborted) {
      setConnections(next);
      if (next[0]) setBusiness(next[0].simulationProfile.businessName || 'Cardi Demo');
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch((e) => { if (!controller.signal.aborted) { setError(e.message); setLoading(false); } });
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [conversation?.messages.length]);

  async function setup(onlyChannel?: Channel) {
    setBusy(true); setError('');
    try {
      const result = await api<Connection[]>('simulation/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel: onlyChannel, businessName: business, phoneNumber: phone.replace(/^\+/, ''), knowledge }) });
      await load(); if (onlyChannel) setChannel(onlyChannel);
      setNotice('Integrasi simulasi diterima melalui webhook. Akun demo siap.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Gagal menyiapkan demo.'); }
    finally { setBusy(false); }
  }
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy || (!text.trim() && !file)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      let data: string | undefined;
      if (file) data = (await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('Foto gagal dibaca.'));
        reader.readAsDataURL(file);
      }));
      const queued = await api<{ threadId: string; callbackId: string; status: string }>('simulation/messages/' + channel.toLowerCase(), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionId: selected.id, sender: sender.trim(), contactName: contactName.trim(), text, attachmentData: data, attachmentMimeType: file?.type }),
      });
      setText(''); setFile(null);
      setCallbackId(queued.callbackId); setCallbackState({ status: queued.status, error: null });
      setNotice(queued.status === 'PAUSED' ? 'Chat menunggu admin.' : 'Pesan masuk. Menunggu balasan Vertex AI…');
      setConversation(await api<Conversation>('inbox/conversations/' + queued.threadId));
    } catch (e) { setError(e instanceof Error ? e.message : 'Pesan gagal dikirim.'); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    let running = false, pending = false;
    const refresh = async () => {
      if (running) { pending = true; return; }
      running = true;
      try {
        do {
          pending = false;
          if (conversation?.id) {
            const next = await api<Conversation>('inbox/conversations/' + conversation.id, { signal: controller.signal });
            if (!controller.signal.aborted) setConversation(next);
          }
          if (callbackId) {
            const state = await api<Callback>('simulation/callbacks/' + callbackId, { signal: controller.signal });
            if (!controller.signal.aborted) {
              setCallbackState(state);
              if (state.status === 'REPLIED') setNotice('Balasan Vertex AI tersimpan.');
            }
          }
        } while (pending && !controller.signal.aborted);
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Pembaruan chat gagal.'); }
      finally { running = false; }
    };
    void refresh();
    const unsubscribe = subscribeWorkspace(() => void refresh(), setConnected);
    return () => { controller.abort(); unsubscribe(); };
  }, [conversation?.id, callbackId]);

  const chat = <div className="flex min-h-[580px] flex-col">
    <div className="flex flex-wrap gap-2 border-b border-cardi-line p-4">{channels.map((item) =>
      <button key={item} aria-pressed={item === channel} className={button} onClick={() => { setChannel(item); setConversation(null); setCallbackId(''); setCallbackState(null); setNotice(''); }}><Icon name={icons[item]} className="h-4 w-4" />{labels[item]}</button>)}</div>
    {selected ? <>
      <label className="block border-b border-cardi-line p-4 text-xs font-medium">Kirim ke akun demo<select className={selectField + ' mt-2'} value={selected.id} onChange={(event) => { setAccountId(event.target.value); setConversation(null); setCallbackId(''); setCallbackState(null); setNotice(''); }}>
        {channelAccounts.map((account) => <option key={account.id} value={account.id}>{account.simulationProfile.businessName || labels[channel]} · {account.simulationProfile.phoneNumber}</option>)}
      </select></label>
      <div className="flex items-center gap-3 border-b border-cardi-line p-4"><Icon name={icons[channel]} className="h-5 w-5 text-cardi-leaf" /><div><p className="text-sm font-medium">{conversation?.externalId || sender}</p><p className="text-xs text-cardi-muted">{labels[channel]} · Simulasi lokal</p></div></div>
      <div className="flex flex-1 flex-col justify-end gap-3 overflow-y-auto bg-cardi-canvas/40 p-4" aria-label="Pratinjau chat">
        {!conversation?.messages.length && <div className="m-auto max-w-sm py-8 text-center"><Icon name="chat" className="mx-auto h-7 w-7 text-cardi-leaf" /><p className="mt-3 text-sm font-medium">Mulai percakapan</p><p className="mt-1 text-xs leading-5 text-cardi-muted">Tulis sebagai pelanggan, lalu jalankan simulasinya.</p></div>}
        {conversation?.messages.map((message) => <div key={message.id} className={'flex ' + (message.direction === 'OUTBOUND' ? 'justify-end' : 'justify-start')}><div className={'max-w-[85%] rounded-xl border px-3.5 py-3 ' + (message.direction === 'OUTBOUND' ? 'border-cardi-leaf/20 bg-cardi-mint' : 'border-cardi-line bg-cardi-panel')}>
          {message.direction === 'OUTBOUND' && <p className="mb-1 text-[10px] font-semibold text-cardi-leaf">{message.authorType === 'ADMIN' ? (message.authorName || 'Admin') : 'Bot · Vertex AI'}</p>}
          {message.attachmentMimeType && conversation && <img alt="Foto pelanggan" loading="lazy" decoding="async" className="mb-2 max-h-64 rounded-md object-contain" src={`/api/inbox/conversations/${encodeURIComponent(conversation.id)}/messages/${encodeURIComponent(message.id)}/attachment`} />}
          {message.body && <p className="whitespace-pre-wrap break-words text-sm leading-6">{message.body}</p>}
        </div></div>)}
        <div ref={bottom} />
      </div>
      <form className="space-y-3 border-t border-cardi-line p-4" onSubmit={(event) => void send(event)}>
        <label className="block text-xs font-medium">Nama kontak<input className={field + ' mt-1 w-full'} value={contactName} onChange={(e) => setContactName(e.target.value)} maxLength={100} /></label>
        <label htmlFor="sim-sender" className="block text-xs font-medium">Identitas pelanggan</label>
        <input id="sim-sender" className={field + ' w-full'} value={sender} onChange={(event) => setSender(event.target.value)} placeholder={channel === 'WHATSAPP' ? '6280000000202' : 'customer_demo'} required maxLength={128} />
        <div className="flex items-end gap-2"><label htmlFor="sim-text" className="sr-only">Pesan pelanggan</label><textarea id="sim-text" className={field + ' min-h-20 flex-1 py-2'} value={text} onChange={(event) => setText(event.target.value)} maxLength={4096} placeholder="Tulis pesan sebagai pelanggan…" />
          <label className={button + ' w-11 shrink-0 cursor-pointer px-0'} title="Lampirkan foto"><Icon name="plus" className="h-4 w-4" /><span className="sr-only">Lampirkan foto</span><input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { const next = event.target.files?.[0] || null; if (next && next.size > 2 * 1024 * 1024) { setError('Ukuran foto maksimal 2 MB.'); event.target.value = ''; return; } setError(''); setFile(next); }} /></label>
          <button className="grid min-h-11 w-12 shrink-0 place-items-center rounded-md bg-cardi-primary text-cardi-on-primary disabled:opacity-50" aria-label="Jalankan simulasi dan kirim" disabled={busy || (!text.trim() && !file)}><Icon name="arrow" className="h-4 w-4" /></button></div>
        {preview && <div className="flex items-center gap-3 rounded-md border border-cardi-line p-2"><img src={preview} alt="Pratinjau foto" className="h-14 w-14 rounded object-cover" /><span className="flex-1 truncate text-xs text-cardi-muted">{file?.name}</span><button type="button" className="min-h-11 px-2 text-xs" onClick={() => setFile(null)}>Hapus</button></div>}
        {(busy || (callbackState && ['PENDING', 'PROCESSING'].includes(callbackState.status))) && <p role="status" className="text-xs text-cardi-muted">{busy ? 'Menjalankan simulasi…' : 'Bot sedang memproses…'}</p>}
        {callbackState?.status === 'FAILED' && <p role="alert" className="text-xs text-red-300">Balasan gagal: {callbackState.error || 'Vertex AI tidak dapat membalas.'} Lihat callback di Chat.</p>}
        {callbackState?.status === 'PAUSED' && <p className="text-xs text-amber-300">Bot dijeda. Buka Chat untuk membalas atau mengembalikan ke bot.</p>}
      </form>
    </> : <div className="m-auto space-y-4 p-6 text-center"><p className="text-sm text-cardi-muted">Belum ada akun demo untuk kanal ini.</p><button className={button} disabled={busy} onClick={() => void setup(channel)}>Integrasi {labels[channel]} melalui webhook</button></div>}
  </div>;

  return <div className="mx-auto max-w-6xl space-y-5">
    <p role="status" className="text-xs text-cardi-muted">{connected ? 'Pembaruan langsung terhubung' : 'Menghubungkan pembaruan langsung…'}</p>
    <div className="rounded-xl border border-cardi-line bg-cardi-panel">
      <div className="border-b border-cardi-line p-5"><h2 className="text-base font-semibold">Coba percakapan pelanggan</h2><p className="mt-1 text-sm text-cardi-muted">Kirim chat dan foto, lalu lihat AI menangani skenario melalui alur Cardi.</p></div>
      {loading ? <p role="status" className="p-6 text-sm text-cardi-muted">Memuat…</p> : !connections.length ?
        <div className="grid gap-5 p-5 lg:grid-cols-2"><div className="space-y-3"><h3 className="text-sm font-semibold">Siapkan akun demo</h3><label className="block text-xs">Nama bisnis<input className={field + ' mt-1 w-full'} value={business} onChange={(e) => setBusiness(e.target.value)} maxLength={100} /></label><label className="block text-xs">Nomor WhatsApp demo<input className={field + ' mt-1 w-full'} value={phone} onChange={(e) => setPhone(e.target.value)} /></label><label className="block text-xs">Fakta untuk bot<textarea className={field + ' mt-1 min-h-20 w-full py-2'} value={knowledge} onChange={(e) => setKnowledge(e.target.value)} maxLength={4000} /></label><button className={button} onClick={() => void setup()} disabled={busy || !business.trim()}><Icon name="plus" className="h-4 w-4" />{busy ? 'Menyiapkan…' : 'Buat akun simulasi'}</button></div><div className="rounded-lg border border-cardi-line bg-cardi-canvas p-4"><p className="text-sm font-medium">Tiga kanal demo</p><p className="mt-2 text-xs leading-5 text-cardi-muted">Akun simulasi WhatsApp, Instagram, dan Shopee dibuat untuk vendor yang sedang masuk. Foto JPEG, PNG, atau WebP hingga 2 MB dapat dikirim ke AI.</p></div></div> :
        <div className="grid lg:grid-cols-[minmax(0,1fr)_300px]"><div className="lg:border-r lg:border-cardi-line">{chat}</div><aside className="space-y-4 p-5"><div><p className="text-xs font-semibold">Skenario chat</p><p className="mt-1 text-xs leading-5 text-cardi-muted">Pesan dikirim sebagai pelanggan ke antrean bot. Respons dan label percakapan tampil di Chat dan Dashboard.</p></div><div className="rounded-lg border border-cardi-line bg-cardi-canvas p-3"><p className="text-[11px] text-cardi-muted">Bisnis demo</p><p className="mt-1 text-sm font-medium">{selected?.simulationProfile.businessName}</p><p className="mt-1 text-xs text-cardi-muted">WA · {selected?.simulationProfile.phoneNumber}</p></div><div className="rounded-lg border border-cardi-line bg-cardi-canvas p-3 text-xs leading-5 text-cardi-muted">Coba tanya harga atau jam buka, lalu minta admin untuk mencoba handoff.</div>{channel === 'WHATSAPP' && <div className="space-y-2"><p className="text-xs font-semibold">Contoh invoice</p><button className={button + ' w-full'} onClick={() => { setContactName('Supplier Bola Demo'); setSender('6280000000301'); setText('Saya supplier Anda. Berikut invoice INV-DEMO-BELI-001 untuk pembelian toko Anda: 5 bola sepak x Rp100.000 = Rp500.000. Ini tagihan dari supplier kepada toko Anda, belum dibayar.'); }}>Invoice pembelian</button><button className={button + ' w-full'} onClick={() => { setContactName('SPG Demo'); setSender('6280000000302'); setText('Saya SPG toko. Laporan penjualan INV-DEMO-JUAL-001: pelanggan membeli 3 bola sepak x Rp150.000 = Rp450.000. Ini penjualan toko kepada pelanggan, sudah diterima tunai.'); }}>Invoice penjualan</button><p className="text-xs leading-5 text-cardi-muted">Contoh mengisi pesan; tekan kirim untuk menjalankan webhook. Bisa lampirkan foto invoice. Hasil analisis muncul di Summary.</p></div>}<p className="rounded-lg border border-amber-300/15 bg-amber-300/5 p-3 text-[11px] leading-5 text-amber-200/80">Hanya simulasi lokal. Tidak ada pesan ke provider atau pelanggan asli.</p></aside></div>}
    </div>
    {(notice || error) && <p role={error ? 'alert' : 'status'} className={'rounded-md border px-4 py-3 text-sm ' + (error ? 'border-red-400/20 bg-red-400/10 text-red-300' : 'border-cardi-leaf/20 bg-cardi-mint text-cardi-leaf')}>{error || notice}</p>}
  </div>;
}
