'use client';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './brand';
import { button, ErrorNotice, field, selectField, panel, post, useResource } from './workspace-ui';
type Plan = { productSummary: string; targetCustomers: string[]; expandedKeywords: string[]; searches: Array<{ angle: string; query: string }> };
type Objective = {
  id: string; title: string; goal: string; products: string; keywords: string[]; hashtags: string[]; region: string;
  platforms: string[]; intervalHours: number; enabled: boolean; runRequested: boolean; leaseUntil: string | null;
  lastRunAt: string | null; lastError: string | null; runProgress: string | null; searchPlan: Plan | null;
  messages?: Array<{ id: string; role: string; text: string }>;
  searchEvidence?: Array<{ platform: string; query?: string; queries?: string[]; summary: string; searchHtml: string }>;
  _count?: { results: number };
};
type Result = {
  id: string; title: string; url: string; platform: string; kind: string; excerpt: string; status: string;
  template: string | null; vendorFeedback: string | null; objective: { title: string }; leadScore: number;
  leadType: string; discoveredAt: string; matchedQuery?: string;
  assessment?: { intent: string; evidence: string; reason: string; approach: string; uncertainty: string };
};
const statuses = { NOT_PROGRESSED: 'Not progressed', IN_PROGRESS: 'In progress', DONE: 'Done' };
const leadLabels = { POTENTIAL_BUYER: 'Calon pelanggan', COMMUNITY: 'Aktivitas komunitas', SELLER: 'Penjual / kompetitor', UNCLEAR: 'Belum cukup bukti', IRRELEVANT: 'Kurang relevan' };
const cleanList = (list: string[]) => list.map((value) => value.trim()).filter(Boolean);

function LeadEvidence({ result }: { result: Result }) {
  const analysis = result.assessment;
  return <div className="space-y-3 text-sm leading-6">
    <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-cardi-mint px-3 py-1 text-xs text-cardi-leaf">{leadLabels[result.leadType] || 'Belum dinilai'}</span><span className="text-xs text-cardi-muted">Kecocokan {result.leadScore || 0}/100 · penilaian AI</span></div>
    {analysis ? <>
      <p>{analysis.reason}</p>
      <div className="rounded-lg border-l-2 border-cardi-leaf bg-cardi-canvas p-3"><p className="mb-1 text-xs font-semibold text-cardi-muted">Bukti dari ringkasan sumber</p><p className="whitespace-pre-wrap">{analysis.evidence}</p></div>
      <p className="text-cardi-muted">{analysis.uncertainty || 'Minat beli dan lokasi perlu dikonfirmasi.'}</p>
      <details><summary className="min-h-11 cursor-pointer text-cardi-leaf">Saran pendekatan</summary><p>{analysis.approach}</p></details>
    </> : <p className="text-cardi-muted">Hasil lama belum memiliki penilaian per posting. Jalankan riset ulang untuk memperoleh bukti dan skor.</p>}
  </div>;
}

export function ResearchPage() {
  const { data: objectives, error, reload } = useResource<Objective[]>('research/objectives');
  const [selected, setSelected] = useState(''), [title, setTitle] = useState(''), [failure, setFailure] = useState(''), [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true); setFailure('');
    try { const result = await post<Objective>('research/objectives', { title }); setSelected(result.id); setTitle(''); reload(); }
    catch (e) { setFailure(e instanceof Error ? e.message : 'Gagal membuat objektif.'); }
    finally { setBusy(false); }
  }
  return <div className="space-y-5">
    <div><h2 className="text-xl font-semibold">Market Research</h2><p className="mt-2 max-w-3xl text-sm leading-6 text-cardi-muted">Dari produk dan keyword Anda, AI mencari posting yang menunjukkan kebutuhan calon pelanggan di Instagram, Facebook, dan Threads.</p></div>
    <ErrorNotice text={failure || error} />
    <form className="flex flex-wrap gap-3" onSubmit={(e) => { e.preventDefault(); void create(); }}>
      <label className="sr-only" htmlFor="objective-title">Nama objektif</label><input id="objective-title" className={field + ' max-w-md'} placeholder="Contoh: Pelanggan bola di Jakarta" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} />
      <button className={button} disabled={busy || !title.trim()}><Icon name="plus" />{busy ? 'Membuat…' : 'Buat objektif'}</button>
    </form>
    <div className="flex flex-wrap gap-2">{objectives?.map((item) => <button key={item.id} className={button + (selected === item.id ? ' border-cardi-leaf bg-cardi-mint' : '')} aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>{item.title}<span className="text-xs text-cardi-muted">{item._count?.results || 0}</span></button>)}</div>
    {!objectives && !error && <p role="status" className="text-sm text-cardi-muted">Memuat objektif…</p>}
    {selected ? <ObjectiveEditor key={selected} id={selected} /> : <div className={panel + ' p-10 text-center text-sm text-cardi-muted'}>Buat atau pilih objektif untuk mulai berdiskusi dengan AI.</div>}
  </div>;
}

function ObjectiveEditor({ id }: { id: string }) {
  const { data, error, reload } = useResource<Objective>('research/objectives/' + id);
  const [draft, setDraft] = useState<Objective | null>(null), [message, setMessage] = useState(''), [busy, setBusy] = useState(''), [failure, setFailure] = useState(''), [notice, setNotice] = useState('');
  const [platform, setPlatform] = useState(''), [leadType, setLeadType] = useState(''), [page, setPage] = useState(0);
  const discussion = useRef<HTMLDivElement>(null);
  useEffect(() => { if (data && !draft) setDraft(data); }, [data, draft]);
  useEffect(() => { const element = discussion.current; if (element) element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' }); }, [data?.messages?.length, busy, !!draft]);
  const results = useResource<{ items: Result[]; total: number }>('research/results?' + new URLSearchParams({ objective: id, platform, leadType, skip: String(page * 50) }));
  const running = !!data?.runRequested || !!data?.leaseUntil && new Date(data.leaseUntil) > new Date();
  async function save(run = false) {
    if (!draft) return; setBusy('save'); setFailure(''); setNotice('');
    try {
      await post('research/objectives/' + id, { ...draft, hashtags: cleanList(draft.hashtags), keywords: cleanList(draft.keywords) });
      if (run) await post(`research/objectives/${id}/run`);
      setNotice(run ? 'Riset masuk antrean. Progres dan hasil muncul otomatis.' : 'Objektif tersimpan.'); reload();
    } catch (e) { setFailure(e instanceof Error ? e.message : 'Gagal menyimpan.'); }
    finally { setBusy(''); }
  }
  async function chat() {
    setBusy('chat'); setFailure('');
    try { await post(`research/objectives/${id}/chat`, { text: message }); setMessage(''); reload(); }
    catch (e) { setFailure(e instanceof Error ? e.message : 'AI tidak tersedia.'); }
    finally { setBusy(''); }
  }
  if (!draft) return <><ErrorNotice text={error} /><p role="status">Memuat objektif…</p></>;
  return <div className="space-y-5"><ErrorNotice text={failure || error} />
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
      <section className={panel + ' flex min-h-[520px] min-w-0 flex-col overflow-hidden'}>
        <h3 className="border-b border-cardi-line p-5 font-semibold">Diskusi objektif</h3>
        <div ref={discussion} aria-live="polite" className="min-h-64 max-h-[460px] flex-1 space-y-4 overflow-y-auto p-5">{data?.messages?.map((m) => <div key={m.id} className={'max-w-[94%] rounded-2xl p-4 ' + (m.role === 'user' ? 'ml-auto bg-cardi-mint' : 'bg-cardi-elevated')}><p className="mb-2 text-xs font-semibold text-cardi-muted">{m.role === 'user' ? 'Anda' : 'Asisten riset'}</p><p className="whitespace-pre-wrap break-words text-sm leading-6">{m.text}</p></div>)}{busy === 'chat' && <p role="status" className="rounded-xl bg-cardi-elevated p-3 text-sm text-cardi-muted">AI sedang merumuskan pertanyaan…</p>}</div>
        <form className="flex items-end gap-2 border-t border-cardi-line bg-cardi-panel p-4" onSubmit={(e) => { e.preventDefault(); void chat(); }}><label htmlFor="research-message" className="sr-only">Pesan ke AI</label><textarea id="research-message" className={field + ' min-h-14 resize-y'} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Ceritakan produk dan pelanggan yang ingin dijangkau…" required maxLength={3000} rows={2} /><button className={button + ' h-12 shrink-0'} disabled={!!busy || !message.trim()} aria-label="Kirim ke AI"><Icon name="arrow" /></button></form>
      </section>
      <section className={panel + ' min-w-0 overflow-hidden'}>
        <div className="border-b border-cardi-line p-5"><p className="text-xs font-medium uppercase tracking-wide text-cardi-leaf">Ringkasan riset</p><h3 className="mt-1 text-lg font-semibold">Atur pencarian</h3><p className="mt-1 text-sm leading-5 text-cardi-muted">Lengkapi informasi utama. AI akan memperluas kata kunci dan mencari posting yang relevan.</p></div>
        <div className="space-y-5 p-5">
        <fieldset disabled={running || !!busy} className="space-y-4 disabled:opacity-70">
          <label className="block text-sm font-medium">Nama pencarian<input className={field + ' mt-2'} value={draft.title} maxLength={120} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
          <label className="block text-sm font-medium">Apa yang Anda jual?<textarea className={field + ' mt-2 min-h-24'} value={draft.products || ''} placeholder="Contoh: bola futsal untuk klub amatir dan sekolah; melayani pembelian satuan dan tim." maxLength={2000} onChange={(e) => setDraft({ ...draft, products: e.target.value })} /><span className="mt-1 block text-xs font-normal text-cardi-muted">Sebutkan jenis produk, kisaran pembeli, dan keunggulan bila ada.</span></label>
          <label className="block text-sm font-medium">Kata kunci awal<input className={field + ' mt-2'} value={(draft.keywords || []).join(',')} placeholder="bola futsal, perlengkapan latihan, bola sekolah" onChange={(e) => setDraft({ ...draft, keywords: e.target.value.split(',') })} /><span className="mt-1 block text-xs font-normal text-cardi-muted">Pisahkan dengan koma. AI akan menambah sinonim, kebutuhan, dan aktivitas pembeli.</span></label>
          <label className="block text-sm font-medium">Apa tujuan riset ini?<textarea className={field + ' mt-2 min-h-20'} value={draft.goal} placeholder="Contoh: temukan tim sekolah atau klub yang sedang mencari bola futsal." maxLength={3000} onChange={(e) => setDraft({ ...draft, goal: e.target.value })} /></label>
          <label className="block text-sm font-medium">Wilayah calon pelanggan<input className={field + ' mt-2'} value={draft.region} maxLength={200} placeholder="Jakarta, Indonesia" onChange={(e) => setDraft({ ...draft, region: e.target.value })} /></label>
          <fieldset><legend className="mb-2 text-sm font-medium">Cari di platform</legend><div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{['THREADS', 'INSTAGRAM', 'FACEBOOK'].map((p) => <label key={p} className={'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-xs transition ' + (draft.platforms.includes(p) ? 'border-cardi-leaf/50 bg-cardi-mint text-cardi-ink' : 'border-cardi-line bg-cardi-canvas text-cardi-muted')}><input type="checkbox" className="accent-cardi-leaf" checked={draft.platforms.includes(p)} onChange={(e) => setDraft({ ...draft, platforms: e.target.checked ? [...draft.platforms, p] : draft.platforms.filter((x) => x !== p) })} />{p === 'THREADS' ? 'Threads' : p === 'INSTAGRAM' ? 'Instagram' : 'Facebook'}</label>)}</div></fieldset>
          <details className="rounded-lg border border-cardi-line bg-cardi-canvas px-4"><summary className="flex min-h-12 items-center justify-between text-sm font-medium">Pengaturan lanjutan<span className="text-xs font-normal text-cardi-muted">Hashtag &amp; jadwal</span></summary><div className="space-y-4 border-t border-cardi-line py-4"><label className="block text-sm">Hashtag (opsional)<input className={field + ' mt-2'} value={draft.hashtags.join(',')} placeholder="#bolafutsal, #klubbola" onChange={(e) => setDraft({ ...draft, hashtags: e.target.value.split(',') })} /></label><div className="grid gap-3 sm:grid-cols-2"><label className="block text-sm">Ulangi pencarian<select className={selectField + ' mt-2'} value={draft.intervalHours} onChange={(e) => setDraft({ ...draft, intervalHours: Number(e.target.value) })}>{[1, 3, 6, 12, 24, 48, 72, 168].map((h) => <option key={h} value={h}>{h < 24 ? `${h} jam` : `${h / 24} hari`}</option>)}</select></label><label className="flex min-h-11 items-center gap-2 self-end rounded-lg border border-cardi-line px-3 text-sm"><input type="checkbox" className="accent-cardi-leaf" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />Jadwal aktif</label></div><p className="text-xs leading-5 text-cardi-muted">Jadwal riset berjalan otomatis selama backend aktif.</p></div></details>
        </fieldset>
        <div className="flex flex-wrap gap-2"><button className={button} disabled={!!busy || running} onClick={() => void save()}>Simpan pengaturan</button><button className={button + ' bg-cardi-primary text-cardi-on-primary'} disabled={!!busy || running || !draft.goal.trim() || !draft.region.trim() || !draft.platforms.length} onClick={() => void save(true)}>{running ? 'Sedang mencari…' : 'Mulai riset'}</button></div>
        {notice && <p role="status" className="text-sm text-cardi-leaf">{notice}</p>}
        </div>
      </section>
    </div>
    {(running || data?.runProgress) && <p role="status" aria-live="polite" className="rounded-xl border border-cardi-leaf/20 bg-cardi-mint p-4 text-sm text-cardi-leaf">{data?.runProgress || 'Menunggu giliran riset…'}</p>}
    {data?.searchPlan && <section className={panel + ' space-y-4 p-5'}><h3 className="font-semibold">Strategi keyword AI</h3><p className="text-sm leading-6">{data.searchPlan.productSummary}</p><p className="text-sm text-cardi-muted">Segmen yang dicari: {data.searchPlan.targetCustomers.join(' · ')}</p><div className="flex flex-wrap gap-2">{data.searchPlan.expandedKeywords.map((keyword) => <span key={keyword} className="rounded-full border border-cardi-line px-3 py-1.5 text-xs">{keyword}</span>)}</div><div className="grid gap-3 md:grid-cols-3">{data.searchPlan.searches.map((search, i) => <div key={i} className="rounded-lg bg-cardi-canvas p-4"><h4 className="text-sm font-semibold">{search.angle}</h4><p className="mt-2 text-sm text-cardi-muted">{search.query}</p></div>)}</div><p className="text-xs text-cardi-muted">Segmen dan keyword merupakan hipotesis pencarian; bukti setiap calon pelanggan ditampilkan di hasil.</p></section>}
    <section className={panel + ' space-y-4 p-5'} aria-busy={running}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Posting &amp; potensi pelanggan · {results.data?.total ?? '…'}</h3><button className={button} onClick={() => { window.location.hash = 'blast'; }}>Buka Blast <Icon name="arrow" /></button></div>
      <p className="text-sm leading-6 text-cardi-muted">Diurutkan dari kecocokan tertinggi. Skor adalah penilaian AI, bukan kepastian akan membeli. Sumber publik yang tidak terindeks dan konten privat tidak tercakup.</p>
      <div className="grid gap-3 sm:grid-cols-2"><select aria-label="Filter platform hasil" className={selectField + ' max-w-xs'} value={platform} onChange={(e) => { setPlatform(e.target.value); setPage(0); }}><option value="">Semua platform</option>{['INSTAGRAM','FACEBOOK','THREADS'].map((p) => <option key={p}>{p}</option>)}</select><select aria-label="Filter potensi pelanggan" className={selectField + ' max-w-xs'} value={leadType} onChange={(e) => { setLeadType(e.target.value); setPage(0); }}><option value="">Semua jenis hasil</option>{Object.entries(leadLabels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></div>
      {data?.lastRunAt && <p className="text-xs text-cardi-muted">Terakhir: {new Date(data.lastRunAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB</p>}
      <ErrorNotice text={data?.lastError || results.error} />
      <div className="grid items-start gap-4 xl:grid-cols-2">{results.data?.items.map((r) => <article key={r.id} className="min-w-0 space-y-4 rounded-xl border border-cardi-line p-5"><div><p className="text-xs text-cardi-leaf">{r.platform} · {r.kind}</p><h4 className="mt-2 break-words font-semibold"><a href={r.url} target="_blank" rel="noreferrer" className="hover:underline">{r.title} ↗</a></h4></div><LeadEvidence result={r} /><a href={r.url} target="_blank" rel="noreferrer" className={button}>Buka posting asli ↗</a><p className="break-words text-xs text-cardi-muted">Ditemukan melalui: {r.matchedQuery || 'Pencarian sebelumnya'}</p><p className="text-xs text-cardi-muted">Ditemukan {new Date(r.discoveredAt).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' })} · tanggal posting perlu dicek di sumber</p></article>)}</div>
      {results.data && !results.data.items.length && <p className="rounded-lg bg-cardi-canvas p-6 text-sm leading-6 text-cardi-muted">{running ? 'Pencarian berlangsung. Hasil muncul setelah bukti per posting selesai dinilai.' : 'Belum ada posting sesuai filter. Coba hilangkan filter, perluas keyword atau region, lalu cari lagi.'}</p>}
      {results.data && results.data.total > 50 && <div className="flex gap-3"><button className={button} disabled={!page} onClick={() => setPage(page - 1)}>Sebelumnya</button><button className={button} disabled={results.data.total <= (page + 1) * 50} onClick={() => setPage(page + 1)}>Berikutnya</button></div>}
    </section>
    {!!data?.searchEvidence?.length && <section className={panel + ' space-y-5 p-5'}><h3 className="font-semibold">Jejak pencarian &amp; sumber</h3>{data.searchEvidence.map((entry, i) => <article key={i} className="border-t border-cardi-line pt-4"><p className="mb-2 break-words text-sm font-medium">{entry.platform} · {entry.query || 'Pencarian sebelumnya'}</p><details><summary className="min-h-11 cursor-pointer text-sm text-cardi-muted">Lihat ringkasan dan query yang dijalankan</summary><p className="whitespace-pre-wrap break-words text-sm leading-6">{entry.summary}</p><ul className="mt-3 list-inside list-disc text-xs text-cardi-muted">{entry.queries?.map((query, j) => <li key={j}>{query}</li>)}</ul></details>{entry.searchHtml && <iframe title={`Google Search suggestions ${entry.platform} ${i + 1}`} srcDoc={entry.searchHtml} sandbox="allow-popups allow-popups-to-escape-sandbox" className="mt-3 h-28 w-full rounded-lg bg-white" />}</article>)}</section>}
  </div>;
}
export function BlastPage() {
  const [selected,setSelected]=useState(''),[status,setStatus]=useState(''),[objective,setObjective]=useState(''),[page,setPage]=useState(0);
  const objectives=useResource<Objective[]>('research/objectives');
  const {data,error}=useResource<{items:Result[];total:number}>('research/results?'+new URLSearchParams({status,objective,skip:String(page*50)}));
  if(selected)return <BlastEditor key={selected} id={selected} back={()=>setSelected('')}/>;
  return <div className="space-y-5"><div><h2 className="text-xl font-semibold">Blast</h2><p className="mt-2 text-sm text-cardi-muted">Pilih hasil riset, susun template, lalu tinjau sebelum memposting.</p></div><div className="grid gap-3 sm:grid-cols-2"><select aria-label="Filter objektif" className={selectField+' max-w-xs'} value={objective} onChange={(e)=>{setObjective(e.target.value);setPage(0);}}><option value="">Semua objektif</option>{objectives.data?.map((o)=><option key={o.id} value={o.id}>{o.title}</option>)}</select><select aria-label="Filter progres" className={selectField+' max-w-xs'} value={status} onChange={(e)=>{setStatus(e.target.value);setPage(0);}}><option value="">Semua status</option>{Object.entries(statuses).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></div><ErrorNotice text={error}/>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{data?.items.map((r)=><button key={r.id} className={panel+' p-5 text-left hover:border-cardi-leaf/40'} onClick={()=>setSelected(r.id)}><p className="text-xs text-cardi-muted">{r.objective.title} · {r.platform}</p><h3 className="mt-3 text-base font-semibold">{r.title}</h3><p className="mt-2 text-xs text-cardi-muted">{leadLabels[r.leadType] || r.kind} · Kecocokan {r.leadScore || 0}/100</p><span className="mt-4 inline-block rounded-full bg-cardi-mint px-3 py-1 text-xs text-cardi-leaf">{statuses[r.status]}</span></button>)}</div>{data&&!data.items.length&&<p className={panel+' p-10 text-center text-sm text-cardi-muted'}>Belum ada target. Jalankan Market Research terlebih dahulu.</p>}
    {data&&data.total>50&&<div className="flex gap-3"><button className={button} disabled={!page} onClick={()=>setPage(page-1)}>Sebelumnya</button><button className={button} disabled={data.total<=(page+1)*50} onClick={()=>setPage(page+1)}>Berikutnya</button></div>}
  </div>;
}
function BlastEditor({id,back}:{id:string;back:()=>void}) {
  const {data,error,reload}=useResource<Result>('research/results/'+id);
  const [template,setTemplate]=useState<string|null>(null),[feedback,setFeedback]=useState<string|null>(null),[busy,setBusy]=useState(false),[failure,setFailure]=useState(''),[notice,setNotice]=useState('');
  async function generate(){setBusy(true);setFailure('');try{const r=await post<Result>(`research/results/${id}/template`);setTemplate(r.template);reload();}catch(e){setFailure(e instanceof Error?e.message:'AI gagal.');}finally{setBusy(false);}}
  async function save(status:string){setBusy(true);setFailure('');try{await post(`research/results/${id}`,{template:template??data?.template??'',vendorFeedback:feedback??data?.vendorFeedback??'',status});setNotice(status==='DONE'?'Ditandai selesai. Masukan tersimpan.':'Draft tersimpan.');reload();}catch(e){setFailure(e instanceof Error?e.message:'Gagal menyimpan.');}finally{setBusy(false);}}
  return <div className="mx-auto max-w-4xl space-y-5"><button className={button} onClick={back}>← Kembali ke Blast</button><ErrorNotice text={failure||error}/>{data&&<><div><p className="text-sm text-cardi-muted">{data.objective.title} · {data.platform}</p><h2 className="mt-2 text-2xl font-semibold">{data.title}</h2><a href={data.url} target="_blank" rel="noreferrer" className="mt-3 inline-flex min-h-11 items-center text-sm text-cardi-leaf">Lihat posting / komunitas ↗</a></div><section className={panel+' p-5'}><LeadEvidence result={data}/></section><section className={panel+' space-y-4 p-5'}><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Template posting</h3><button className={button} disabled={busy} onClick={()=>void generate()}>{busy?'Memproses…':'Buat draft dengan AI'}</button></div><label className="block text-sm">Tinjau dan edit template<textarea className={field+' mt-2 min-h-60'} value={template??data.template??''} maxLength={5000} onChange={(e)=>setTemplate(e.target.value)}/></label><div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={()=>void save('IN_PROGRESS')}>Simpan draft</button><button className={button} disabled={!(template??data.template)} onClick={()=>{void navigator.clipboard.writeText(template??data.template??'').then(()=>setNotice('Template disalin. Buka target untuk memposting.')).catch(()=>setFailure('Clipboard tidak tersedia. Salin dari kotak template.'));}}>Salin template</button><a className={button} href={data.url} target="_blank" rel="noreferrer">Buka target ↗</a></div><p className="text-xs text-cardi-muted">Posting dilakukan vendor di platform tujuan. Status selesai merupakan konfirmasi vendor; Cardi tidak mengklaim pengiriman otomatis.</p></section><section className={panel+' space-y-4 p-5'}><h3 className="font-semibold">Masukan vendor</h3><label className="block text-sm">Apa hasilnya atau apa yang perlu diperbaiki?<textarea className={field+' mt-2 min-h-28'} value={feedback??data.vendorFeedback??''} maxLength={2000} onChange={(e)=>setFeedback(e.target.value)}/></label><button className={button} disabled={busy||!(feedback??data.vendorFeedback)?.trim()} onClick={()=>void save('DONE')}>Tandai selesai</button></section>{notice&&<p role="status" className="text-sm text-cardi-leaf">{notice}</p>}</>}</div>;
}
