// Browser smoke checks against the running app, with a disposable vendor.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {randomBytes} = require('node:crypto');
Object.assign(process.env, { ...require('node:util').parseEnv(fs.readFileSync('backend/.env','utf8')), ...process.env });
const {PrismaClient}=require('@prisma/client');
const {chromium}=require(process.env.CARDI_PLAYWRIGHT_MODULE || 'playwright');
const db=new PrismaClient();
const username='ui_check_'+randomBytes(4).toString('hex');
let browser;
(async()=>{
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error' && /hydration|hydrated|uncaught/i.test(m.text()))errors.push(m.text());});
  await page.goto('http://localhost:3000');
  await page.getByRole('button',{name:'Daftar vendor',exact:true}).click();
  await page.getByLabel('Nama bisnis').fill('UI Bola POC');
  await page.getByLabel('Username',{exact:true}).fill(username);
  await page.getByLabel('Password',{exact:true}).fill(randomBytes(16).toString('hex'));
  await page.getByLabel('Jualannya apa?').fill('Bola futsal dan sepak bola untuk klub dan sekolah.');
  await page.getByLabel('Alamat',{exact:true}).fill('Jakarta');
  await page.getByLabel('Email',{exact:true}).fill('poc@example.test');
  await page.getByRole('button',{name:'Lanjut ke Onboard'}).click();
  await page.getByRole('button',{name:'Hubungkan nanti'}).waitFor();
  for(const name of ['WhatsApp','Instagram','Shopee']) {
    const section=page.locator('section').filter({has:page.getByRole('heading',{name,exact:true})});
    await section.getByRole('button',{name:'Hubungkan demo'}).click();
    await section.getByRole('button',{name:'Terhubung',exact:true}).waitFor();
  }
  await page.getByRole('button',{name:'Lanjut ke Dashboard'}).click();
  await page.getByRole('button',{name:/Semua percakapan/}).waitFor();
  await page.getByText('Belum ada chat pada kategori ini. Hubungkan kanal atau coba Simulasi.',{exact:true}).waitFor();
  fs.mkdirSync('/tmp/cardi-ui-review',{recursive:true});
  await page.screenshot({path:'/tmp/cardi-ui-review/dashboard-desktop.png',fullPage:true});
  console.log('PASS browser registration, three webhook onboarding buttons, default Dashboard.');
  for(const name of ['Chat','Market Research','Blast','Summary','Absensi','Integrasi','Simulasi']) {
    await page.locator('nav:visible').getByRole('button',{name,exact:true}).click();
    await page.waitForTimeout(800);
    assert.deepEqual((await page.getByRole('alert').allTextContents()).filter(text=>text.trim()),[],name+' alerts');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+2),false,name+' horizontal overflow');
  }
  await page.getByRole('textbox',{name:'Nama kontak'}).fill('Dina UI');
  await page.getByRole('textbox',{name:'Pesan pelanggan'}).fill('Berapa harga bola futsal?');
  await page.getByRole('button',{name:'Jalankan simulasi dan kirim'}).click();
  await page.getByText('Pembaruan langsung terhubung',{exact:true}).waitFor();
  const vertexResult = await Promise.race([
    page.getByText('Balasan Vertex AI tersimpan.',{exact:true}).waitFor({timeout:120000}).then(()=> 'replied'),
    page.getByText(/Balasan gagal:/).waitFor({timeout:120000}).then(()=> 'failed'),
  ]);
  if(vertexResult==='failed') assert.match(await page.getByText(/Balasan gagal:/).textContent(),/Vertex AI (sedang sibuk|belum dapat)/);
  await page.locator('nav:visible').getByRole('button',{name:'Dashboard',exact:true}).click();
  const proposal = page.getByRole('region',{name:'Penawaran',exact:true});
  await page.getByRole('article',{name:/Kartu pipeline Dina UI/}).dragTo(proposal);
  await proposal.getByRole('article',{name:/Kartu pipeline Dina UI/}).waitFor();
  await proposal.getByRole('button',{name:'Pindahkan Dina UI ke tahap berikutnya'}).click();
  await page.getByRole('region',{name:'Negosiasi',exact:true}).getByRole('article',{name:/Kartu pipeline Dina UI/}).waitFor();
  await page.getByRole('button',{name:'Tutup sidebar',exact:true}).click();
  await page.locator('nav:visible').getByRole('button',{name:'Summary',exact:true}).click();
  await page.getByRole('button',{name:'Buka sidebar',exact:true}).click();
  console.log('PASS pipeline drag/tap movement and collapsed sidebar navigation.');
  await page.locator('nav:visible').getByRole('button',{name:'Chat',exact:true}).click();
  await page.getByRole('button').filter({hasText:'Dina UI'}).click();
  await page.getByRole('button',{name:'Ambil alih',exact:true}).click();
  await page.getByLabel('Balasan admin',{exact:true}).fill('Halo, saya admin.');
  await page.getByRole('button',{name:'Kirim',exact:true}).click();
  await page.getByText('Halo, saya admin.',{exact:true}).waitFor();
  await page.screenshot({path:'/tmp/cardi-ui-review/omnichat-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Selesaikan',exact:true}).click();
  await page.getByRole('button',{name:'Kembalikan ke bot',exact:true}).click();
  await page.locator('nav:visible').getByRole('button',{name:'Integrasi',exact:true}).click();
  await page.getByRole('button',{name:'Gunakan koneksi Meta asli',exact:true}).click();
  await page.getByText('Buat grup WhatsApp',{exact:true}).click();
  await page.getByLabel('Nama grup',{exact:true}).fill('UI demo attendance');
  await page.getByLabel('Gunakan grup untuk absensi').check();
  const createdGroup = page.waitForResponse(r=>r.url().endsWith('/api/simulation/groups') && r.request().method()==='POST');
  await page.getByRole('button',{name:'Buat grup',exact:true}).click();
  const group = await (await createdGroup).json(); assert.ok(group.inviteUrl);
  await page.locator('nav:visible').getByRole('button',{name:'Absensi',exact:true}).click();
  const guest = await browser.newPage();
  await guest.goto('http://localhost:3000' + new URL(group.inviteUrl).pathname);
  await guest.getByLabel('Nama lengkap').fill('Demo Join UI');
  await guest.getByLabel('Nomor WhatsApp').fill('6280000000999');
  await guest.getByRole('checkbox').check();
  await guest.getByRole('button',{name:'Setuju dan gabung',exact:true}).click();
  await guest.getByRole('heading',{name:'Pendaftaran berhasil',exact:true}).waitFor();
  await page.getByText('Demo Join UI',{exact:true}).waitFor();
  await guest.close();
  console.log('PASS demo group creation and public enrollment updating attendance without reload.');
  await page.locator('nav:visible').getByRole('button',{name:'Market Research',exact:true}).click();
  await page.getByRole('textbox',{name:'Nama objektif',exact:true}).fill('Sekolah dan klub futsal');
  await page.getByRole('button',{name:'Buat objektif',exact:true}).click();
  await page.getByLabel('Apa yang Anda jual?').fill('Bola futsal untuk klub dan sekolah.');
  await page.getByLabel('Kata kunci awal').fill('futsal, bola sekolah');
  await page.getByLabel('Apa tujuan riset ini?').fill('Temukan calon pelanggan klub futsal.');
  await page.getByLabel('Wilayah calon pelanggan').fill('Jakarta');
  await page.getByRole('group',{name:'Cari di platform'}).getByLabel('Instagram').check();
  await page.getByRole('button',{name:'Simpan pengaturan',exact:true}).click();
  await page.getByText('Objektif tersimpan.',{exact:true}).waitFor();
  await page.locator('details').filter({has:page.locator('summary').getByText('Pengaturan lanjutan')}).locator('summary').click();
  assert.ok(await page.getByLabel('Ulangi pencarian').evaluate(el=>parseFloat(getComputedStyle(el).paddingRight)>=40));
  await page.screenshot({path:'/tmp/cardi-ui-review/research-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.waitForTimeout(300);
  await page.screenshot({path:'/tmp/cardi-ui-review/research-mobile.png',fullPage:true});
  for(const name of ['Dashboard','Chat','Market Research','Blast','Summary','Absensi','Integrasi','Simulasi']) {
    await page.locator('nav:visible').getByRole('button',{name,exact:true}).click();
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+2),false,name+' mobile overflow');
  }
  assert.deepEqual(errors,[]);
  console.log(`PASS all eight tabs on desktop/mobile, live chat ${vertexResult === 'replied' ? 'Vertex reply' : 'actionable Vertex failure'}, admin reply/status controls, research editor, no hydration/page errors or page overflow.`);
})().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(async()=>{
  if(browser)await browser.close();
  const user=await db.user.findUnique({where:{username},select:{vendorId:true}});
  if(user)await db.vendor.delete({where:{id:user.vendorId}});await db.$disconnect();
});
