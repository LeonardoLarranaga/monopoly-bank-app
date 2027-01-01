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
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${y4m}`,'--autoplay-policy=user-gesture-required'] });
  const errors = [], external = [];
  async function phone(label, locale = 'en-US', colorScheme = 'light') {
    const ctx = await browser.newContext({ locale, colorScheme, viewport:{width:390,height:844}, deviceScaleFactor:2, permissions:['camera'] });
    const p = await ctx.newPage();
    // note every sound the app starts, whether the camera was off by then, and what else could disturb music
    await p.addInitScript(() => {
      Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' } }); // as on an iPhone
      const Context = window.AudioContext;
      window.contexts = [];
      window.AudioContext = class extends Context { constructor() { super(); window.contexts.push(this); } };
      window.mediaSounds = 0;
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (this.tagName !== 'VIDEO' || !this.muted) window.mediaSounds++;
        return play.apply(this, arguments);
      };
      const start = AudioBufferSourceNode.prototype.start;
      window.plays = [];
      AudioBufferSourceNode.prototype.start = function (...args) {
        const video = document.querySelector('#video');
        window.plays.push({ seconds: this.buffer.duration, state: this.context.state, cameraOff: !video || !video.srcObject });
        return start.apply(this, args);
      };
    });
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

  // same as act(), for any bank phone
  async function act2(p, button, name, amount) { await click(p,'nav [data-tab=home]'); await click(p, button); await pick(p, name); await key(p, amount); await click(p,'#amountSubmit'); }

  let soundBank; // the bank in the sound section
  async function code2(button, name, amount) {
    const p = soundBank; if (await visible(p) === 'code') await click(p,'#codeDone');
    await act2(p, button, name, amount); return snap(p);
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
  // ---- English and Spanish
  {
    const bk = await phone('es-bank'), eva = await phone('eva', 'es-MX'), leo = await phone('leo');
    const words = p => p.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('[aria-label],[placeholder]')]
      .filter(n => !n.closest('.lang') && n.offsetParent).map(n => (n.getAttribute('aria-label') || '') + ' ' + (n.placeholder || '')).join(' '));
    const english = /\b(Bank(?! )|Player|Players|Scan|Pay|Charge|Back|Cancel|Balance|History|Recent|Join|Home|Ledger|Amount|Clear|Done|Add|Name|Leave|Close|your|the)\b/;
    async function spanish(p, where) {
      const text = (await words(p)).replace(/Monopoly Bank/gi, '');
      const hit = text.match(new RegExp(english.source, 'i'));
      check('no English left: ' + where, !hit, hit && hit[0] + ' in ' + text.slice(Math.max(0, hit.index - 40), hit.index + 40));
    }
    check('Spanish phone starts in Spanish', (await eva.textContent('#chooseBank')).trim()==='Banco' && await eva.getAttribute('html','lang')==='es' && await eva.getAttribute('[data-lang=es]','aria-pressed')==='true');
    check('English phone starts in English', (await bk.textContent('#chooseBank')).trim()==='Bank');
    await spanish(eva, 'start');
    await click(bk,'[data-lang=es]');
    check('switch changes the language', (await bk.textContent('#chooseBank')).trim()==='Banco');
    await bk.reload(); check('choice survives reload', (await bk.textContent('#chooseBank')).trim()==='Banco');
    await click(bk,'#chooseBank'); await spanish(bk, 'new bank'); await click(bk,'#startGame');
    await add(bk,'Eva'); await add(bk,'Leo'); await add(bk,'eva');
    check('error in Spanish', await bk.textContent('#nameError')==='eva ya está en la lista.');
    await spanish(bk, 'player list');
    await click(bk,'[data-lang=en]'); check('list redraws on switch', (await bk.textContent('#rosterHint')).startsWith('Add 2 to 8') && await bk.locator('#rosterList li').count()===2);
    await click(bk,'#rosterJoin'); const j = await snap(bk);
    await click(bk,'[data-lang=es]');
    check('join code redraws on switch', await bk.textContent('#codeTitle')==='Código de entrada' && await bk.isVisible('#qr canvas'));
    await spanish(bk, 'join code');
    await click(bk,'[data-lang=en]'); await click(bk,'#codeDone');

    await click(eva,'#choosePlayer'); await spanish(eva, 'join intro');
    await photo(eva, j, '#scanJoin'); await spanish(eva, 'name picker');
    await eva.locator('#pickList button', { hasText:'Eva' }).click();
    check('confirm in Spanish', await eva.textContent('#dialogTitle')==='¿Eres Eva?' && await eva.textContent('#dialogOk')==='Soy yo');
    await click(eva,'#dialogOk'); await joinAs(leo, j, 'Leo');

    await act2(bk,'#bankPay','Eva',200); const forEva = await snap(bk);
    await photo(leo, forEva); check('cheater, English', await text(leo)==='This payment is for Eva.'); await ok(leo);
    await photo(eva, forEva);
    check('English code read by Spanish phone', await bal(eva)===1700 && await eva.textContent('#toastTitle')==='Recibiste M200');
    await shot(eva,'es-player'); await spanish(eva, 'player home');
    await click(bk,'#codeDone'); await act2(bk,'#bankPay','Leo',50); const forLeo = await snap(bk);
    await photo(eva, forLeo);
    check('cheater, Spanish', await eva.textContent('#dialogTitle')==='¡No hagas trampa!' && await text(eva)==='Este pago es para Leo.' && await bal(eva)===1700);
    await shot(eva,'es-cheater'); await ok(eva);

    await click(eva,'#payPlayer'); await spanish(eva, 'who to pay'); await pick(eva,'Leo'); await spanish(eva, 'keypad');
    await key(eva,300); check('keypad button in Spanish', await eva.textContent('#amountSubmit')==='Pagar a Leo M300');
    await shot(eva,'es-keypad'); await click(eva,'#amountSubmit'); await snap(eva); await spanish(eva, 'payment code');
    await click(eva,'[data-lang=en]'); check('payment code redraws', await eva.textContent('#codeTitle')==='Pay Leo M300' && await bal(eva)===1400);
    await click(eva,'[data-lang=es]'); await click(eva,'#codeLater'); await spanish(eva, 'pending reminder');
    await click(eva,'nav [data-tab=ledger]'); await spanish(eva, 'ledger');
    await click(eva,'[data-lang=en]');
    check('old history redraws in the new language', (await eva.textContent('#ledgerList')).includes('Paid Leo') && (await eva.textContent('#ledgerList')).includes('From the bank'));
    await click(eva,'[data-lang=es]'); await click(eva,'nav [data-tab=home]');
    await click(eva,'#scanCode'); await eva.waitForFunction(()=>document.querySelector('#scanStatus').textContent.startsWith('Apunta'));
    await spanish(eva, 'camera');
    await click(eva,'[data-lang=en]'); check('camera message switches, camera stays on', await eva.textContent('#scanStatus')==='Point the camera at the code.' && await eva.evaluate(()=>!!document.querySelector('#video').srcObject));
    await click(eva,'[data-lang=es]'); await click(eva,'[data-view=scan] [data-home]');
    await click(eva,'#leaveButton'); await spanish(eva, 'leave question'); await click(eva,'#dialogOk');
    check('language survives leaving the game', (await eva.textContent('#chooseBank')).trim()==='Banco');

    await click(bk,'#codeDone'); await click(bk,'[data-lang=es]'); await spanish(bk, 'bank home'); await shot(bk,'es-bank');
    await click(bk,'#playToo'); await spanish(bk, 'seat picker'); await pick(bk,'Eva'); await spanish(bk, 'banker money');
    await click(bk,'nav [data-tab=home]');
    for (const w of [320, 360, 390]) {
      await bk.setViewportSize({ width: w, height: 640 });
      for (const l of ['es','en']) {
        await click(bk,`[data-lang=${l}]`);
        const fits = await bk.evaluate(() => { const h = document.querySelector('header'), r = document.querySelector('#leaveButton').getBoundingClientRect(), t = document.querySelector('.brand h1').getBoundingClientRect(), g = document.querySelector('.tools').getBoundingClientRect();
          return h.scrollWidth <= h.clientWidth && r.right <= innerWidth && t.right <= g.left && t.height < 30 && document.querySelector('#rolePill').getBoundingClientRect().height <= 17 && [...document.querySelectorAll('main,nav')].every(e => e.scrollWidth <= e.clientWidth); });
        check(`${w} wide ${l}: banner and screen fit`, fits);
        await shot(bk, `fit-${w}-${l}`);
      }
    }
  }

  // ---- choosing the starting balance
  {
    const bk = await phone('start-bank'), amy = await phone('amy');
    await click(bk,'#chooseBank'); await click(bk,'#startGame');
    check('starting balance is asked, M1,500 filled in', await bk.isVisible('#startInput') && await bk.inputValue('#startInput')==='1,500');
    await bk.fill('#startInput','2000');
    await add(bk,'Amy'); await add(bk,'Bo');
    check('typed amount stays while adding names', await bk.inputValue('#startInput')==='2,000');
    await bk.reload();
    check('typed amount survives reload', await bk.inputValue('#startInput')==='2,000');
    for (const bad of ['', '0', '1.5', '-5', 'abc', '1000001']) {
      await bk.fill('#startInput', bad); await click(bk,'#rosterJoin');
      check(`starting balance "${bad}" refused`, await visible(bk)==='roster' && (await bk.textContent('#startError')).length>0 && !(await state(bk)).started);
    }
    await bk.fill('#startInput','2.500'); await bk.locator('#rosterList li', { hasText:'Bo' }).locator('text=That\'s me').click();
    await shot(bk,'start-field');
    await click(bk,'#rosterJoin');
    const j = await snap(bk);
    check('banker starts with the chosen amount', await bal(bk)===2500);
    await joinAs(amy, j, 'Amy');
    check('player starts with the chosen amount', await bal(amy)===2500 && await amy.textContent('#balance')==='M2,500');
    await click(bk,'#codeDone'); await click(bk,'#editPlayers');
    check('fixed once the game starts', !(await bk.isVisible('#startInput')) && await bk.textContent('#startShown')==='Starting balance: M2,500');
    await click(bk,'[data-lang=es]');
    check('shown in Spanish', await bk.textContent('#startShown')==='Saldo inicial: M2,500');
    await add(bk,'Cy'); await click(bk,'#rosterJoin'); const j2 = await snap(bk);
    const cy = await phone('cy'); await joinAs(cy, j2, 'Cy');
    check('late player gets the same amount', await bal(cy)===2500);
  }

  // ---- light and dark
  for (const scheme of ['light', 'dark']) {
    const bk = await phone(scheme + '-bank', 'en-US', scheme), gil = await phone(scheme + '-gil', 'en-US', scheme);
    // Lowest text contrast on screen, measured against whatever is actually behind each piece of text.
    const contrast = async (p, where) => {
      await p.waitForTimeout(400);
      const worst = await p.evaluate(() => {
        const rgba = c => { const n = c.match(/[\d.]+/g).map(Number); return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1]; };
        const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
        const behind = el => { const chain = []; for (; el; el = el.parentElement) chain.unshift(el);
          return chain.reduce((bg, n) => over(rgba(getComputedStyle(n).backgroundColor), bg), [255, 255, 255, 1]); };
        const lum = c => { const v = c.slice(0, 3).map(x => (x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
        let worst = { ratio: 99 };
        // the topmost pop-up if one is open, otherwise the screen
        const root = [...document.querySelectorAll('.scrim')].find(n => !n.hidden) || document.querySelector('#app');
        for (const el of root.querySelectorAll('*')) {
          const words = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
          if (!words || !el.getClientRects().length || el.closest(':disabled, #toast')) continue;
          const bg = behind(el), a = lum(over(rgba(getComputedStyle(el).color), bg)), b = lum(bg);
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < worst.ratio) worst = { ratio, words };
        }
        return worst;
      });
      // 2.5 allows the prototype's white on bright green; dark text on dark, or light on light, is near 1.
      check(`${scheme}: readable ${where}`, worst.ratio >= 2.5, `"${worst.words}" ${worst.ratio.toFixed(2)}`);
    };
    const see = async (p, n, where) => { await contrast(p, where); await shot(p, `${scheme}-${n}`); };

    await see(bk, 'start', 'start');
    await click(bk,'#chooseBank'); await click(bk,'#startGame'); await add(bk,'Gil'); await add(bk,'Hana');
    await see(bk, 'setup', 'setup');
    await click(bk,'#rosterJoin'); const j = await snap(bk); await see(bk, 'join', 'join code');
    await joinAs(gil, j, 'Gil'); await click(bk,'#codeDone');
    await see(bk, 'bank', 'bank home');
    await click(bk,'#bankPay'); await see(bk, 'picker', 'picker'); await pick(bk,'Hana'); await key(bk,50); await see(bk, 'keypad', 'keypad');
    await click(bk,'#amountSubmit'); const forHana = await snap(bk);
    await photo(gil, forHana); await see(gil, 'cheater', 'cheater pop-up'); await ok(gil);
    await click(gil,'#payPlayer'); await pick(gil,'Hana'); await key(gil,75); await click(gil,'#amountSubmit'); await snap(gil); await click(gil,'#codeLater');
    await see(gil, 'player', 'player home with reminder');
    await click(gil,'nav [data-tab=ledger]'); await see(gil, 'ledger', 'ledger');

    const [r, g, b] = (await bk.evaluate(() => getComputedStyle(document.body).backgroundColor)).match(/\d+/g).map(Number);
    if (scheme === 'dark') check('dark background is neutral, not green', Math.max(r, g, b) - Math.min(r, g, b) <= 4 && g < 40, [r, g, b].join());
    else check('light background unchanged', [r, g, b].join() === '205,230,208');
  }

  // ---- paying everyone, and the GO amount
  {
    const bk = await phone('all-bank'), ida = await phone('ida'), jo = await phone('jo');
    const amountErr = p => p.textContent('#amountError');
    await click(bk,'#chooseBank'); await click(bk,'#startGame');
    check('GO amount filled in with M200', await bk.inputValue('#goInput')==='200');
    await add(bk,'Ida'); await add(bk,'Jo'); await add(bk,'Kim');
    await bk.locator('#rosterList li', { hasText:'Kim' }).locator('text=That\'s me').click();
    for (const bad of ['', '0', 'abc', '1.5']) {
      await bk.fill('#goInput', bad); await click(bk,'#rosterJoin');
      check(`GO amount "${bad}" refused`, await visible(bk)==='roster' && !(await state(bk)).started);
    }
    await bk.fill('#goInput','300'); await bk.reload();
    check('GO amount survives reload', await bk.inputValue('#goInput')==='300');
    await click(bk,'#rosterJoin'); const j = await snap(bk);
    await joinAs(ida, j, 'Ida'); await joinAs(jo, j, 'Jo'); await click(bk,'#codeDone');
    check('Pass GO button shows the amount', await bk.textContent('#goBadge')==='+M300');
    await click(bk,'#passGo');
    check('no "Everyone" for Pass GO', await bk.locator('#pickerList .all').count()===0);
    await pick(bk,'Ida'); await photo(ida, await snap(bk)); await ok(ida);
    check('Pass GO pays the chosen amount', await bal(ida)===1800);
    await click(bk,'#codeDone'); await click(bk,'#passGo'); await pick(bk,'Kim (me)');
    check("banker's own GO uses it too", await bal(bk)===1800);

    await click(bk,'#editPlayers');
    check('GO can be changed mid-game', await bk.isVisible('#goInput') && await bk.inputValue('#goInput')==='300');
    await bk.fill('#goInput',''); await click(bk,'#rosterBack');
    check('empty GO is not saved', await visible(bk)==='roster' && (await state(bk)).go===300);
    await bk.fill('#goInput','400'); await click(bk,'#rosterBack');
    check('new GO amount applies', await bk.textContent('#goBadge')==='+M400' && (await state(bk)).go===400);

    // bank pays everyone, banker included
    await click(bk,'#bankCharge'); check('no "Everyone" for Charge', await bk.locator('#pickerList .all').count()===0); await click(bk,'#pickerClose');
    await click(bk,'#bankPay'); await shot(bk,'all-picker'); await click(bk,'#pickerList .all'); await key(bk,50);
    check('total shown to the bank', (await bk.textContent('#amountHint'))==='M50 each to 3 players: M150 in total.');
    await click(bk,'#amountSubmit'); const bankAll = await snap(bk); await shot(bk,'all-code');
    check('banker is paid at once', await bal(bk)===1850 && await bk.textContent('#codeTitle')==='Everyone gets M50' && (await bk.textContent('#codeHint')).startsWith('For Ida, Jo.'));
    await photo(ida, bankAll); await ok(ida); await photo(jo, bankAll); await ok(jo);
    check('each player is paid from one code', await bal(ida)===1850 && await bal(jo)===1550);
    await photo(ida, bankAll);
    check('only once each', await title(ida)==='Already scanned' && await bal(ida)===1850); await ok(ida);
    await click(bk,'#codeDone'); await click(bk,'nav [data-tab=wallet]');
    await photo(bk, bankAll);
    check('banker cannot scan it for a second payment', await bal(bk)===1850); await ok(bk);

    // a player pays everyone
    await click(ida,'#payPlayer'); await click(ida,'#pickerList .all'); await key(ida,1000);
    await click(ida,'#amountSubmit');
    check('the total has to be affordable, not just one share', (await amountErr(ida)).startsWith('Not enough') && await bal(ida)===1850);
    await key(ida,100);
    check('total shown to the player', (await ida.textContent('#amountHint')).endsWith('M100 each to 2 players: M200 in total.') && await ida.textContent('#amountSubmit')==='Pay everyone M100');
    await shot(ida,'all-keypad');
    await click(ida,'#amountSubmit'); const idaAll = await snap(ida);
    check('payer is charged the total', await bal(ida)===1650);
    await click(ida,'#codeLater');
    check('reminder for a payment to everyone', (await ida.textContent('#pending')).includes('Has everyone scanned your M100 payment?'));
    check('history shows it', (await ida.textContent('#playerRecent')).includes('Paid everyone M100 each'));
    await photo(ida, idaAll); check('payer cannot scan it', await title(ida)==='Your own code' && await bal(ida)===1650); await ok(ida);
    await photo(jo, idaAll); await ok(jo); await photo(bk, idaAll); await ok(bk);
    check('everyone else receives one share', await bal(jo)===1650 && await bal(bk)===1950);
    await photo(jo, idaAll); check('once only', await title(jo)==='Already scanned' && await bal(jo)===1650); await ok(jo);

    // someone added afterwards wasn't part of it
    await click(bk,'nav [data-tab=home]'); await click(bk,'#editPlayers'); await add(bk,'Lu'); await click(bk,'#rosterJoin');
    const j2 = await snap(bk); await click(bk,'#codeDone');
    const lu = await phone('lu'); await joinAs(lu, j2, 'Lu');
    await photo(lu, idaAll);
    check('latecomer is not paid by an earlier code', await title(lu)==="Don't be a cheater!" && await text(lu)==='This payment is for Jo, Kim.' && await bal(lu)===1500); await ok(lu);

    await click(jo,'[data-lang=es]'); await click(jo,'#payPlayer');
    check('Everyone in Spanish', await jo.textContent('#pickerList .all')==='Todos'); await click(jo,'#pickerList .all'); await key(jo,10);
    check('keypad in Spanish', await jo.textContent('#amountSubmit')==='Pagar a todos M10' && (await jo.textContent('#amountHint')).includes('en total'));
    await click(jo,'#amountSubmit'); await snap(jo);
    check('code screen in Spanish', await jo.textContent('#codeTitle')==='Cada uno recibe M10' && await jo.textContent('#codeDone')==='Todos lo escanearon');

    // with two players, "Everyone" would just be the other one
    const duo = await phone('duo'), mo = await phone('mo');
    await click(duo,'#chooseBank'); await click(duo,'#startGame'); await add(duo,'Mo'); await add(duo,'Ned'); await click(duo,'#rosterJoin');
    await joinAs(mo, await snap(duo), 'Mo'); await click(mo,'#payPlayer');
    check('no "Everyone" for a two-player game', await mo.locator('#pickerList .all').count()===0);
  }

  // ---- the sound for money arriving
  {
    const bk = soundBank = await phone('snd-bank'), pat = await phone('pat'), quin = await phone('quin');
    const heard = p => p.evaluate(() => window.plays.at(-1));
    const count = async p => (await p.waitForTimeout(450), p.evaluate(() => window.plays.length));
    await click(bk,'#chooseBank'); await click(bk,'#startGame');
    await add(bk,'Pat'); await add(bk,'Quin'); await add(bk,'Rae');
    await bk.locator('#rosterList li', { hasText:'Rae' }).locator('text=That\'s me').click();
    await click(bk,'#rosterJoin'); const j = await snap(bk);
    await joinAs(pat, j, 'Pat'); await joinAs(quin, j, 'Quin'); await click(bk,'#codeDone');
    check('no sound for joining', await count(pat)===0);

    const pay = await code2('#bankPay','Pat',200);
    await photo(quin, pay); await ok(quin);
    check('no sound on the wrong phone', await count(quin)===0);
    await photo(pat, pay);
    check('receiving from the bank plays it', await count(pat)===1);
    const h = await heard(pat);
    check('the whole clip, on an unlocked player', h.state==='running' && h.seconds>1.3 && h.seconds<1.6, JSON.stringify(h));
    check('set to mix with other apps\' music', await pat.evaluate(() => navigator.audioSession.type)==='ambient');
    await photo(pat, pay); await ok(pat);
    check('no sound for a repeat scan', await count(pat)===1);
    check('no sound on the paying bank', await count(bk)===0);
    await photo(pat, await code2('#bankCharge','Pat',10)); await ok(pat);
    await photo(pat, await code2('#bankSet','Pat',900)); await ok(pat);
    check('no sound for charges or balance changes', await count(pat)===1);

    await click(pat,'#payPlayer'); await pick(pat,'Quin'); await key(pat,20); await click(pat,'#amountSubmit');
    const t3 = await snap(pat); await click(pat,'#codeLater');
    check('no sound for paying', await count(pat)===1);
    await photo(quin, t3); await ok(quin);
    check('receiving from a player plays it', await count(quin)===1);

    // scanned by the camera, with no tap at the moment the code is read
    const pay2 = await code2('#bankPay','Quin',30);
    const url64 = 'data:image/png;base64,' + pay2.toString('base64');
    const y2 = await bk.evaluate(async src => { const img = new Image(); img.src = src; await img.decode(); const c=document.createElement('canvas'); c.width=c.height=640; const g=c.getContext('2d');
      g.fillStyle='#fff'; g.fillRect(0,0,640,640); g.imageSmoothingEnabled=false; g.drawImage(img,40,40,560,560);
      const d=g.getImageData(0,0,640,640).data; const y=[]; for(let i=0;i<d.length;i+=4) y.push(d[i]); return y; }, url64);
    fs.writeFileSync(y4m, Buffer.concat([Buffer.from('YUV4MPEG2 W640 H640 F10:1 Ip A1:1 C420jpeg\nFRAME\n'), Buffer.from(y2), Buffer.alloc(640*640/2,128)]));
    await click(quin,'#scanCode'); await quin.waitForFunction(() => window.plays.length === 2, null, { timeout: 15000 });
    blankCam();
    const live = await heard(quin);
    check('live camera scan plays it, with no tap at that moment', live.state==='running', JSON.stringify(live));
    check('it starts once the camera is off', live.cameraOff);

    // the phone has paused sound by the time the money arrives
    await click(bk,'#codeDone'); const pay3 = await code2('#bankPay','Quin',5);
    await quin.evaluate(() => window.contexts.at(-1).suspend());
    await photo(quin, pay3);
    check('paused sound is resumed and played', await count(quin)===3 && (await heard(quin)).state==='running');
    await ok(quin);

    // after a visit to another app, the next tap makes a fresh player
    const players = await quin.evaluate(() => window.contexts.length);
    await quin.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await click(bk,'#codeDone'); const pay4 = await code2('#bankPay','Quin',5);
    await click(quin,'nav [data-tab=home]');
    await photo(quin, pay4); await ok(quin);
    check('a new player after being in the background', await quin.evaluate(() => window.contexts.length)===players+1 && await count(quin)===4 && (await heard(quin)).state==='running');
    check('no audio element is ever used, so music keeps its controls', await quin.evaluate(() => window.mediaSounds)===0 && await bk.evaluate(() => window.mediaSounds)===0);

    await click(bk,'#codeDone'); await click(bk,'#passGo'); await pick(bk,'Rae (me)');
    check("banker's own GO plays it", await count(bk)===1);
    await click(bk,'#bankCharge'); await pick(bk,'Rae (me)'); await key(bk,5); await click(bk,'#amountSubmit');
    check("banker's own charge is silent", await count(bk)===1);
    await click(bk,'#bankPay'); await click(bk,'#pickerList .all'); await key(bk,5); await click(bk,'#amountSubmit');
    check('paying everyone plays it for the playing banker', await count(bk)===2);
  }

  // ---- cancelling a code made by mistake
  {
    const bk = soundBank = await phone('cx-bank'), uma = await phone('uma'), vic = await phone('vic');
    await click(bk,'#chooseBank'); await click(bk,'#startGame'); await add(bk,'Uma'); await add(bk,'Vic'); await add(bk,'Wes');
    await bk.locator('#rosterList li', { hasText:'Wes' }).locator('text=That\'s me').click();
    await click(bk,'#rosterJoin'); const j = await snap(bk);
    check('the join code cannot be cancelled', !(await bk.isVisible('#codeCancel')));
    await joinAs(uma, j, 'Uma'); await joinAs(vic, j, 'Vic');

    await code2('#bankPay','Uma',200);
    await click(bk,'#codeCancel');
    check('asks first, naming the player', await bk.textContent('#dialogText')==="Only cancel if Uma hasn't scanned it. This phone can't tell.");
    await shot(bk,'cancel-ask');
    await click(bk,'#dialogCancel');
    check('"Keep it" keeps the code', await visible(bk)==='code' && await bk.isVisible('#qr canvas') && !!(await state(bk)).issued.at(-1).code);
    await click(bk,'#codeCancel'); await click(bk,'#dialogOk');
    const gone = (await state(bk)).issued.at(-1);
    check('bank code cancelled', await visible(bk)==='bank' && gone.cancelled && !gone.code);
    check('listed as cancelled with no code button', (await bk.textContent('#bankRecent li:first-child')).includes('Pay · Uma · Cancelled') && await bk.locator('#bankRecent li:first-child button').count()===0);

    // player's payment to the wrong person
    await click(uma,'#payPlayer'); await pick(uma,'Vic'); await key(uma,300); await click(uma,'#amountSubmit');
    check('money has left', await bal(uma)===1200);
    await click(uma,'#codeCancel');
    check('says the money comes back', (await uma.textContent('#dialogText')).endsWith('M300 goes back to your balance.'));
    await click(uma,'#dialogOk');
    let st = await state(uma);
    check('payer refunded', st.balance===1500 && st.history.at(-1).cancelled && !st.history.at(-1).code && !st.history.at(-1).pending);
    check('no reminder left', !(await uma.isVisible('#pending .notice')));
    await shot(uma,'cancel-done');
    await uma.reload();
    check('stays refunded after reload', await bal(uma)===1500);

    // once confirmed as scanned, it can't be taken back
    await click(uma,'#payPlayer'); await pick(uma,'Vic'); await key(uma,50); await click(uma,'#amountSubmit');
    const t4 = await snap(uma); await click(uma,'#codeDone'); await photo(vic, t4); await ok(vic);
    await click(uma,'#playerRecent li:first-child button');
    check('no cancel after "They scanned it"', !(await uma.isVisible('#codeCancel')) && await bal(uma)===1450);
    await click(uma,'#codeDone');

    // cancel from the pending reminder, payment to everyone
    await click(uma,'#payPlayer'); await click(uma,'#pickerList .all'); await key(uma,100); await click(uma,'#amountSubmit'); await click(uma,'#codeLater');
    await click(uma,'#pending button:has-text("Show code")'); await click(uma,'#codeCancel');
    check('everyone: warns about all of them', (await uma.textContent('#dialogText')).startsWith('Only cancel if nobody'));
    await click(uma,'#dialogOk');
    check('whole total refunded', await bal(uma)===1450);

    // banker pays everyone, then cancels: own share is taken back
    await click(bk,'nav [data-tab=home]'); await click(bk,'#bankPay'); await click(bk,'#pickerList .all'); await key(bk,40); await click(bk,'#amountSubmit');
    const before = await bal(bk);
    await click(bk,'#codeCancel');
    check('says the own share is taken back', (await bk.textContent('#dialogText')).endsWith('Your own M40 is taken back.'));
    await click(bk,'#dialogOk');
    st = await state(bk);
    check('own share removed', st.balance===before-40 && st.history.at(-1).cancelled && st.issued.at(-1).cancelled);

    await click(bk,'[data-lang=es]'); await click(bk,'#passGo'); await pick(bk,'Vic'); await click(bk,'#codeCancel');
    check('cancel in Spanish', await bk.textContent('#dialogTitle')==='¿Cancelar este código?' && await bk.textContent('#dialogOk')==='Cancelarlo' && await bk.textContent('#dialogCancel')==='Conservarlo');
    await click(bk,'#dialogOk');
    check('Pass GO cancelled', (await state(bk)).issued.at(-1).cancelled);
  }

  // ---- the logo
  {
    const p = await phone('logo');
    const box = await p.locator('header .logo').boundingBox();
    check('logo shown in the banner', box && box.width===33 && box.height===33, JSON.stringify(box));
    const icon = await p.evaluate(async () => { const img = new Image(); img.src = document.querySelector('link[rel=icon]').href; await img.decode(); return img.naturalWidth; });
    check('tab icon is a readable SVG', icon > 0);
    check('home screen icon file is there', fs.existsSync(path.join(__dirname, '..', 'apple-touch-icon.png')));
    await shot(p, 'logo');
  }

  // ---- typing more digits onto a filled-in amount
  {
    const bk = await phone('typing');
    await click(bk,'#chooseBank'); await click(bk,'#startGame');
    const end = id => bk.locator(id).evaluate(e => { e.focus(); e.setSelectionRange(e.value.length, e.value.length); });
    const value = id => bk.inputValue(id);
    await end('#startInput'); await bk.keyboard.type('00');
    check('adding zeros to 1,500 gives 150,000', await value('#startInput')==='150,000', await value('#startInput'));
    await bk.keyboard.press('Backspace'); await bk.keyboard.press('Backspace');
    check('deleting them goes back to 1,500', await value('#startInput')==='1,500', await value('#startInput'));
    // typing in the middle keeps the cursor where it was
    await bk.locator('#startInput').evaluate(e => e.setSelectionRange(1, 1)); await bk.keyboard.type('23');
    check('typing in the middle stays in place', await value('#startInput')==='123,500', await value('#startInput'));
    await bk.fill('#startInput',''); await bk.keyboard.type('150000');
    check('typing from empty adds commas', await value('#startInput')==='150,000');
    await end('#goInput'); await bk.keyboard.type('00');
    check('GO amount too', await value('#goInput')==='20,000', await value('#goInput'));
    await add(bk,'Ana'); await add(bk,'Ben'); await click(bk,'#rosterJoin');
    const st = await state(bk);
    check('the game starts with those amounts', await visible(bk)==='code' && st.start===150000 && st.go===20000, JSON.stringify([st.start, st.go]));
    await shot(bk,'typing');
  }

  check('no page errors', errors.length===0, errors.join('; '));
  check('no outside requests', external.length===0, external.join(' '));
  console.log(fails ? fails+' FAILED' : 'ALL PASSED');
  process.exitCode = fails ? 1 : 0;
  await browser.close(); server.close();
})().catch(e => { console.error(e); process.exit(1); });
