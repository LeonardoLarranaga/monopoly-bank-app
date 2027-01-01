const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const APP = path.join(__dirname, '..', 'index.html');
const out = fs.mkdtempSync(path.join(require('os').tmpdir(), 'monopoly-test-')); // screenshots and fake camera feed
let fails = 0;
const check = (name, ok, extra='') => { console.log((ok?'PASS ':'FAIL ')+name+(ok?'':' '+extra)); if(!ok) fails++; };

(async () => {
  const server = http.createServer((q, r) => { r.setHeader('content-type','text/html; charset=utf-8'); r.end(fs.readFileSync(APP)); }).listen(0);
  const url = `http://localhost:${server.address().port}/`;
  const y4m = path.join(out, 'cam.y4m');
  const blankCam = () => { const w=640,h=640; fs.writeFileSync(y4m, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420jpeg\nFRAME\n`), Buffer.alloc(w*h,128), Buffer.alloc(w*h/2,128)])); };
  blankCam();
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${y4m}`] });
  const errors = [], external = [];
  async function phone(label) {
    const ctx = await browser.newContext({ viewport:{width:390,height:844}, deviceScaleFactor:2, permissions:['camera'] });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(label+': '+e.message));
    p.on('console', m => m.type()==='error' && errors.push(label+': '+m.text()));
    p.on('request', r => { if (!r.url().startsWith(url) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) external.push(r.url()); });
    p.on('dialog', d => d.accept());
    await p.goto(url);
    return p;
  }
  const bank = await phone('bank'), ann = await phone('ann'), ben = await phone('ben');
  const state = p => p.evaluate(() => JSON.parse(localStorage.getItem('monopolyBank.v2')));
  const bal = async p => (await state(p)).balance;
  const visible = p => p.evaluate(() => document.querySelector('[data-view]:not([hidden])').dataset.view);
  const title = async p => (await p.isVisible('#dialog')) ? p.textContent('#dialogTitle') : p.textContent('#toastTitle');
  const text = p => p.textContent('#dialogText');
  const click = (p, sel) => p.click(sel);
  const ok = async p => { if (await p.isVisible('#dialog')) await p.click('#dialogOk'); };
  const shot = (p, n) => p.screenshot({ animations:'disabled', path: `${out}/${n}.png` });
  const snap = async p => { await p.waitForTimeout(350); return p.locator('#qr canvas').screenshot(); };
  async function key(p, v) { await click(p,'[data-key=clear]'); for (const d of String(v)) await click(p,`[data-key="${d}"]`); }
  const pick = (p, name) => p.locator('#pickerList button', { hasText: name }).click();
  const names = (p, sel) => p.locator(sel+' button span:last-child').allTextContents();
  async function add(p, name) { await p.fill('#nameInput', name); await click(p,'#addForm button'); }
  async function photo(p, png, button='#scanCode') {
    await click(p, button);
    await p.evaluate(() => { document.querySelector('#toastTitle').textContent=''; });
    await p.setInputFiles('#photoInput', { name:'code.png', mimeType:'image/png', buffer: png });
    await p.waitForFunction(() => document.querySelector('#toastTitle').textContent || !document.querySelector('#dialog').hidden || document.querySelector('[data-view=pick]:not([hidden])'));
  }
  // bank: pick an action, a player, then (unless Pass GO) an amount
  async function act(button, name, amount) {
    if (await visible(bank) === 'code') await click(bank,'#codeDone');
    await click(bank,'nav [data-tab=home]');
    await click(bank, button); await pick(bank, name);
    if (amount !== undefined) { await key(bank, amount); await click(bank,'#amountSubmit'); }
  }
  async function code(button, name, amount) { await act(button, name, amount); return snap(bank); }
  async function send(p, to, amount) {
    await click(p,'#payPlayer'); await pick(p, to); await key(p, amount); await click(p,'#amountSubmit');
    const png = await snap(p); await click(p,'#codeDone'); return png;
  }
  async function joinAs(p, png, name) {
    await click(p,'#choosePlayer'); await photo(p, png, '#scanJoin');
    await p.locator('#pickList button', { hasText: name }).click(); await click(p,'#dialogOk');
  }

  // ---- setting up the list
  await shot(bank,'r-start');
  await click(bank,'#chooseBank'); await click(bank,'#startGame');
  check('starts on the player list', await visible(bank)==='roster' && await bank.isDisabled('#rosterJoin'));
  await add(bank,'Ann'); check('one name is not enough', await bank.isDisabled('#rosterJoin'));
  await add(bank,'ann'); check('duplicate refused', (await bank.textContent('#nameError')).includes('already') && (await state(bank)).players.length===1);
  await add(bank,'   '); check('blank refused', (await state(bank)).players.length===1);
  await add(bank,'Ben'); await add(bank,'Oops'); await add(bank,'Dee');
  await click(bank,'[aria-label="Remove Oops"]');
  await bank.locator('#rosterList li', { hasText:'Dee' }).locator('text=That\'s me').click();
  await bank.reload();
  let st = await state(bank);
  check('list survives reload', await visible(bank)==='roster' && st.players.map(p=>p.name).join()==='Ann,Ben,Dee' && st.me===st.players[2].id);
  await shot(bank,'r-roster');
  await click(bank,'#rosterJoin');
  const join = await snap(bank);
  st = await state(bank);
  check('banker gets M1,500', st.started && st.balance===1500);

  // Ann joins through the LIVE camera path
  const y = await bank.evaluate(() => { const c=document.createElement('canvas'); c.width=c.height=640; const g=c.getContext('2d');
    g.fillStyle='#fff'; g.fillRect(0,0,640,640); g.imageSmoothingEnabled=false; g.drawImage(document.querySelector('#qr canvas'),40,40,560,560);
    const d=g.getImageData(0,0,640,640).data; const y=[]; for(let i=0;i<d.length;i+=4) y.push(d[i]); return y; });
  fs.writeFileSync(y4m, Buffer.concat([Buffer.from('YUV4MPEG2 W640 H640 F10:1 Ip A1:1 C420jpeg\nFRAME\n'), Buffer.from(y), Buffer.alloc(640*640/2,128)]));
  await click(ann,'#choosePlayer'); await click(ann,'#scanJoin');
  await ann.waitForSelector('#pickList button', { state:'visible', timeout: 15000 });
  blankCam();
  check('live camera reads join code', true);
  check("banker's name can't be taken", (await names(ann,'#pickList')).join()==='Ann,Ben');
  await shot(ann,'r-pick');
  await ann.locator('#pickList button', { hasText:'Ben' }).click(); await click(ann,'#dialogCancel');
  check('can back out of a wrong name', await visible(ann)==='pick' && !(await state(ann))?.me);
  await ann.locator('#pickList button', { hasText:'Ann' }).click(); await click(ann,'#dialogOk');
  check('Ann joins at M1,500', await ann.textContent('#playerName')==='Ann' && await bal(ann)===1500);
  await joinAs(ben, join, 'Ben');
  check('Ben joins by photo', await bal(ben)===1500 && await ben.textContent('#playerName')==='Ben');
  await click(bank,'#codeDone');

  // ---- addressed codes
  await act('#bankPay','Ann'); await key(bank,200); await shot(bank,'r-amount'); await click(bank,'#amountSubmit');
  const pay = await snap(bank); await shot(bank,'r-code');
  await photo(ben, pay);
  check('wrong player: cheater message', await title(ben)==="Don't be a cheater!" && await text(ben)==='This payment is for Ann.' && await bal(ben)===1500);
  await shot(ben,'r-cheater'); await ok(ben);
  check('cheat attempt does not use the code up', (await state(ben)).used.length===0);
  await photo(ann, pay); await ok(ann);
  check('right player gets paid', await bal(ann)===1700);
  await photo(ann, pay);
  check('second scan rejected', await title(ann)==='Already scanned' && await bal(ann)===1700); await ok(ann);

  const big = await code('#bankCharge','Ann',5000);
  await photo(ann, big); check('overdrawn charge blocked', await title(ann)==='Not enough money' && await bal(ann)===1700); await ok(ann);
  await photo(ben, big); check("someone else's charge refused", await title(ben)==="Don't be a cheater!"); await ok(ben);
  await photo(ann, await code('#bankCharge','Ann',100)); await ok(ann);
  check('charge subtracts', await bal(ann)===1600);

  // ---- player to player
  await click(ann,'#payPlayer');
  check('payer can pick others, not self', (await names(ann,'#pickerList')).join()==='Ben,Dee');
  await shot(ann,'r-picker');
  await pick(ann,'Ben'); await key(ann,1601); await click(ann,'#amountSubmit');
  check('overdrawn transfer blocked', (await ann.textContent('#amountError')).startsWith('Not enough') && await bal(ann)===1600);
  await key(ann,0); await click(ann,'#amountSubmit'); check('zero refused', await ann.isVisible('#sheet') && await bal(ann)===1600);
  await key(ann,300); check('button names the receiver', await ann.textContent('#amountSubmit')==='Pay Ben M300');
  await click(ann,'#amountSubmit');
  check('money leaves payer', await bal(ann)===1300);
  await ann.reload();
  check('pending payment survives reload', (await ann.textContent('#pending')).includes('Has Ben scanned'));
  await click(ann,'#pending button:has-text("Show code")');
  const t = await snap(ann); await click(ann,'#codeLater');
  await photo(ann, t); check('payer cannot scan own code', await title(ann)==='Your own code' && await bal(ann)===1300); await ok(ann);
  await click(bank,'#codeDone');
  await click(bank,'nav [data-tab=wallet]');
  await photo(bank, t); check('banker is also blocked from it', await title(bank)==="Don't be a cheater!" && await text(bank)==='This payment is for Ben.' && await bal(bank)===1500); await ok(bank);
  await photo(ben, t); await ok(ben);
  check('receiver gets money', await bal(ben)===1800 && (await state(ben)).history.at(-1).who==='Ann');
  await photo(ben, t); check('transfer not reusable', await title(ben)==='Already scanned' && await bal(ben)===1800); await ok(ben);
  await click(ann,'#pending button:has-text("Yes, scanned")');
  check('pending cleared', !(await ann.isVisible('#pending .notice')));

  // ---- Pass GO and set balance
  await photo(ben, await code('#passGo','Ben')); await ok(ben);
  check('Pass GO adds M200', await bal(ben)===2000);
  const set = await code('#bankSet','Ben',0);
  await photo(ann, set); check('set-balance is personal too', await text(ann)==='This balance change is for Ben.' && await bal(ann)===1300); await ok(ann);
  await photo(ben, set); await ok(ben); check('set balance to 0', await bal(ben)===0);

  // ---- the banker's own money
  await act('#passGo','Dee (me)');
  check('Pass GO to self needs no code', await visible(bank)==='bank' && await bal(bank)===1700);
  await act('#bankCharge','Dee (me)',5000);
  check('self charge over balance blocked', (await bank.textContent('#amountError')).startsWith('Not enough') && await bal(bank)===1700);
  await click(bank,'#sheetClose');
  await act('#bankCharge','Dee (me)',100); check('self charge', await bal(bank)===1600);
  await act('#bankSet','Dee (me)',900); check('self set balance', await bal(bank)===900);
  await click(bank,'nav [data-tab=wallet]');
  await photo(ann, await send(bank,'Ann',300)); await ok(ann);
  check('banker pays a player', await bal(bank)===600 && await bal(ann)===1600);
  await photo(bank, await send(ann,'Dee',75)); await ok(bank);
  check('player pays the banker', await bal(bank)===675 && await bal(ann)===1525);
  await shot(bank,'r-wallet');
  await click(bank,'nav [data-tab=ledger]'); await shot(bank,'r-ledger');
  await click(bank,'nav [data-tab=home]'); await shot(bank,'r-bank');

  // ---- adding someone mid-game
  await click(bank,'#editPlayers');
  check('no removing after start', await bank.locator('[aria-label^=Remove]').count()===0);
  await add(bank,'Cat'); await click(bank,'#rosterJoin');
  const join2 = await snap(bank); await click(bank,'#codeDone');
  await photo(ann, join2);
  check('rescan updates list, keeps money', await title(ann)==='Player list updated' && await bal(ann)===1525 && (await state(ann)).players.length===4);
  await photo(ann, join2); check('rescan again says already in', await title(ann)==="You're already in"); await ok(ann);
  const cat = await phone('cat'); await joinAs(cat, join2, 'Cat');
  await photo(ben, await send(cat,'Ben',40)); await ok(ben);
  check('phone with old list can still be paid by newcomer', await bal(ben)===40);

  // ---- persistence, other games, leaving
  await bank.reload(); await ann.reload();
  check('survives reload', await visible(bank)==='bank' && await bal(bank)===675 && await bal(ann)===1525);
  await photo(ann, join); check('older join code of same game keeps money', await bal(ann)===1525); await ok(ann);
  await click(bank,'#leaveButton'); await click(bank,'#dialogOk'); await click(bank,'#chooseBank'); await click(bank,'#startGame');
  await add(bank,'Ann'); await add(bank,'Ben'); await click(bank,'#rosterJoin'); await click(bank,'#codeDone');
  check('bank not playing has no wallet', !(await bank.isVisible('#walletTab')) && await bank.isVisible('#playToo'));
  await photo(ann, await code('#bankPay','Ann',10));
  check('other game rejected', await title(ann)==='Wrong game'); await ok(ann);
  await click(bank,'#codeDone'); await click(bank,'#playToo'); await pick(bank,'Ben');
  check('can take a seat later', await bal(bank)===1500 && await bank.isVisible('#walletTab'));
  await click(ann,'#leaveButton'); await click(ann,'#dialogOk'); await joinAs(ann, join, 'Ann');
  await photo(ann, pay);
  check('used code stays used after rejoin', await title(ann)==='Already scanned' && await bal(ann)===1500); await ok(ann);

  await click(ann,'#scanCode'); await ann.waitForFunction(()=>document.querySelector('#video').srcObject);
  await ann.evaluate(()=>window._t=document.querySelector('#video').srcObject.getTracks()[0]);
  await click(ann,'[data-view=scan] [data-home]');
  check('camera stopped on cancel', await ann.evaluate(()=>window._t.readyState==='ended'));

  // ---- 8 long names on a small phone
  const small = await phone('small'); await small.setViewportSize({width:320,height:568});
  await click(small,'#chooseBank'); await click(small,'#startGame');
  for (const n of ['Maximiliano Ruiz','Bartholomew Wong','Cat','Dee','Eve','Fay','Gus','Hal']) await add(small,n);
  const fitsWide = () => small.evaluate(()=>[...document.querySelectorAll('main,.sheet-body,body,nav')].every(e=>e.scrollWidth<=e.clientWidth));
  check('8 is the maximum', !(await small.isVisible('#addForm')));
  check('setup fits 320 wide', await fitsWide()); await shot(small,'r-small-roster');
  await click(small,'#rosterJoin'); await snap(small);
  await click(small,'#codeDone'); await click(small,'#passGo');
  check('picker fits 320 wide', await fitsWide()); await shot(small,'r-small-picker');
  await click(small,'#pickerClose'); await click(small,'#leaveButton'); await click(small,'#dialogOk');
  await click(small,'#chooseBank'); await click(small,'#startGame'); await add(small,'Zed'); await click(small,'#leaveButton');
  check('setup can be cancelled', await small.textContent('#dialogTitle')==='Cancel setup?'); await click(small,'#dialogOk');
  check('cancel returns to start', await visible(small)==='start');

  check('fonts load from the file', await ann.evaluate(async()=>{ await document.fonts.ready; return document.fonts.check('700 16px Oswald'); }));
  check('no page errors', errors.length===0, errors.join('; '));
  check('no outside requests', external.length===0, external.join(' '));
  console.log(fails ? fails+' FAILED' : 'ALL PASSED');
  process.exitCode = fails ? 1 : 0;
  await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
