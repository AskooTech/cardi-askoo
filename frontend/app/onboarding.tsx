'use client';
import { useState } from 'react';
import { AttendanceDashboard } from './attendance';
import { Icon } from './brand';
import { button, ErrorNotice, field, panel, post, useResource } from './workspace-ui';
type Profile = { name: string; description?: string };
export function Onboarding({ vendor, onDone, standalone = false }: { vendor: Profile; onDone: () => void; standalone?: boolean }) {
  const {data, error,reload} = useResource<Array<{ channel: string }>>('simulation/connections');
  const [busy,setBusy] = useState(''),[failure,setFailure] = useState(''),[phone,setPhone] = useState('6280000000001'),[live,setLive] = useState(false);
  async function connect(channel: string) {
    setBusy(channel); setFailure('');
    try { await post('simulation/setup', { channel, businessName: vendor.name, phoneNumber: phone, knowledge: vendor.description || vendor.name }); reload(); }
    catch (e) { setFailure(e instanceof Error ? e.message : 'Integrasi gagal.'); }
    finally { setBusy(''); }
  }
  async function finish() { setBusy('finish'); try { await post('auth/onboarding/complete'); onDone(); } catch(e) { setFailure(e instanceof Error ? e.message : 'Gagal menyimpan.'); } finally { setBusy(''); } }
  return <div className="mx-auto max-w-4xl space-y-6">{!standalone && <ol className="flex gap-3 text-sm" aria-label="Langkah registrasi"><li className="text-cardi-muted">1. Personalization ✓</li><li aria-current="step" className="font-semibold text-cardi-leaf">2. Onboard</li></ol>}
    <div><h2 className="text-2xl font-semibold">Hubungkan kanal {vendor.name}</h2><p className="mt-2 text-sm text-cardi-muted">Mulai dengan kanal demo untuk mencoba alur pelanggan. Anda juga bisa menghubungkan akun nanti.</p></div>
    <label className="block max-w-sm text-sm">Nomor WhatsApp bisnis demo<input className={field + ' mt-2'} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
    <ErrorNotice text={failure || (error && !error.includes('404') ? error : '')} />
    <div className="grid gap-4 sm:grid-cols-3">{(['WHATSAPP','INSTAGRAM','SHOPEE'] as const).map((channel) => { const connected=data?.some((c) => c.channel===channel); return <section key={channel} className={panel+' p-5'}><Icon name={channel.toLowerCase() as 'whatsapp'|'instagram'|'shopee'} className="mb-4 h-8 w-8 text-cardi-leaf" /><h3 className="font-semibold">{channel==='SHOPEE'?'Shopee':channel==='WHATSAPP'?'WhatsApp':'Instagram'}</h3><p className="my-3 text-sm text-cardi-muted">{connected?'Akun demo terhubung':'Integrasi simulasi melalui webhook'}</p><button className={button+' w-full'} disabled={!!busy || connected} onClick={() => void connect(channel)}>{busy===channel?'Menghubungkan…':connected?'Terhubung':'Hubungkan demo'}</button></section>; })}</div>
    <button className={button} onClick={() => setLive(!live)} aria-expanded={live}>{live?'Tutup koneksi asli':'Gunakan koneksi Meta asli'}</button>
    {live && <><AttendanceDashboard tab="Integrasi" onOpenIntegrations={() => {}} /><p className="text-sm text-cardi-muted">Shopee asli memerlukan konfigurasi partner. Akun Shopee demo tersedia untuk POC.</p></>}
    {!standalone && <div className="flex flex-wrap justify-end gap-3"><button className={button} disabled={!!busy} onClick={() => void finish()}>Hubungkan nanti</button><button className={button+' bg-cardi-primary text-cardi-on-primary'} disabled={!!busy} onClick={() => void finish()}>Lanjut ke Dashboard <Icon name="arrow" /></button></div>}
  </div>;
}
