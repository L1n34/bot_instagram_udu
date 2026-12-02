'use strict';
// Logica del bot: prende i destinatari da Instagram (follower del profilo, oppure chi ha
// gia' scritto in Direct) e manda un messaggio a ciascuno tramite Direct.
// Si collega a un browser Chromium gia' aperto (porta di debug) con Instagram gia' loggato.

const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  cdpUrl: 'http://localhost:9222',
  delayMinSec: 15,
  delayMaxSec: 35,
  extraPauseChance: 0.06,
  extraPauseMinSec: 15,
  extraPauseMaxSec: 40,
  longBreakEveryMin: 25,
  longBreakEveryMax: 40,
  longBreakMinMin: 1,
  longBreakMaxMin: 2,
  scrittura: 'umano', // 'umano' = carattere per carattere, 'incolla' = tutto insieme
  typeMinMs: 18,
  typeMaxMs: 50,
  scrollPauseMinMs: 500,
  scrollPauseMaxMs: 1100,
  maxScrollStalli: 6, // quante volte di fila lo scroll puo' non aggiungere nulla prima di fermarsi
};

const rnd = (a, b) => a + Math.random() * (b - a);
const rawSleep = (ms) => new Promise((r) => setTimeout(r, ms));

class StopSignal extends Error {
  constructor() { super('Fermato dall\'utente'); this.name = 'StopSignal'; }
}

// ---------- selettori Instagram ----------
// Instagram non ha attributi semantici stabili come WhatsApp Web (niente data-icon):
// ci si appoggia ad aria-label (piu' stabili) e a pattern di struttura, con piu' varianti
// di lingua (IT/EN) perche' l'account puo' avere l'interfaccia in inglese.
const SEL = {
  composer: 'textarea[placeholder], div[contenteditable="true"][aria-label], div[contenteditable="true"]',
  dialogAny: 'div[role="dialog"]',
  followersLink: 'a[href$="/followers/"], a[href*="/followers/?"]',
  followingLink: 'a[href$="/following/"], a[href*="/following/?"]',
  dmNav: 'a[href="/direct/inbox/"], a[href^="/direct/inbox/"], svg[aria-label="Messenger"], svg[aria-label="Messaggi"]',
  newMessageBtn: '[aria-label="New message"], [aria-label="Nuovo messaggio"]',
  threadLink: 'a[href^="/direct/t/"]',
  userRow: 'div[role="dialog"] a[role="link"][href^="/"]',
};

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

class Bot {
  constructor(opts = {}) {
    this.dataDir = opts.dataDir || process.cwd();
    this.cfg = { ...DEFAULTS, ...(opts.config || {}) };
    this.onLog = opts.onLog || (() => {});
    this.onStats = opts.onStats || (() => {});
    this.onState = opts.onState || (() => {});
    this.state = 'idle';
    this.stats = this._emptyStats();
    this.paused = false;
    this.stopped = false;
    this.browser = null;
    this.context = null;
    this.ig = null;
    this.nextLongBreakAt = 0;
    this.sendTimes = [];
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  _emptyStats() {
    return {
      total: 0, sent: 0, errors: 0,
      skippedGreen: 0, skippedDone: 0, skippedEmpty: 0, skippedInvalid: 0,
      current: '', currentRef: '', messageIdx: 0, messageCount: 0, nextAt: 0, rangeText: '',
      estTotalMs: 0, endAt: 0,
    };
  }

  log(level, text) { this.onLog({ t: Date.now(), level, text }); }
  setState(s) { this.state = s; this.onState(s); }
  setStats(patch) { Object.assign(this.stats, patch); this.onStats({ ...this.stats }); }

  // ----- ritmo di invio -----
  // Lo slider manda la pausa media voluta in secondi: da li' ricavo tutte le attese.
  setPausa(mediaSec) {
    const m = Math.max(3, Number(mediaSec) || 25);
    this.cfg.delayMinSec = Math.max(2, Math.round(m * 0.6));
    this.cfg.delayMaxSec = Math.round(m * 1.4);
    this.cfg.extraPauseMinSec = Math.max(2, Math.round(m * 0.6));
    this.cfg.extraPauseMaxSec = Math.round(m * 1.6);
    this.cfg.longBreakMinMin = Math.max(0.3, +(m / 25).toFixed(2));
    this.cfg.longBreakMaxMin = Math.max(0.6, +(m / 12.5).toFixed(2));
  }

  // ----- stima dei tempi -----
  avgSendMs() {
    if (!this.sendTimes.length) return this.cfg.scrittura === 'incolla' ? 8000 : 14000;
    return this.sendTimes.reduce((a, b) => a + b, 0) / this.sendTimes.length;
  }
  avgPauseMs() {
    const c = this.cfg;
    const base = (c.delayMinSec + c.delayMaxSec) / 2;
    const extra = c.extraPauseChance * ((c.extraPauseMinSec + c.extraPauseMaxSec) / 2);
    const ogni = (c.longBreakEveryMin + c.longBreakEveryMax) / 2;
    const lunga = ogni > 0 ? (((c.longBreakMinMin + c.longBreakMaxMin) / 2) * 60) / ogni : 0;
    return (base + extra + lunga) * 1000;
  }
  estRemainingMs(n) {
    if (n <= 0) return 0;
    return n * this.avgSendMs() + (n - 1) * this.avgPauseMs();
  }

  // ----- controllo -----
  pause() { if (this.state === 'running') { this.paused = true; this.setState('paused'); this.log('info', 'Pausa richiesta: si ferma dopo il messaggio in corso.'); } }
  resume() { if (this.paused) { this.paused = false; this.setState('running'); this.log('info', 'Ripreso.'); } }
  stop() { this.stopped = true; this.paused = false; }
  clearStop() { this.stopped = false; this.paused = false; }

  async sleep(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.stopped) throw new StopSignal();
      await rawSleep(Math.min(200, end - Date.now()));
    }
    if (this.stopped) throw new StopSignal();
  }

  async idle(ms) {
    let end = Date.now() + ms;
    this.setStats({ nextAt: end });
    while (Date.now() < end) {
      if (this.stopped) throw new StopSignal();
      if (this.paused) {
        const t0 = Date.now();
        while (this.paused && !this.stopped) await rawSleep(200);
        end += Date.now() - t0;
        this.setStats({ nextAt: end });
        continue;
      }
      await rawSleep(Math.min(200, end - Date.now()));
    }
    this.setStats({ nextAt: 0 });
  }

  async gate() {
    if (this.stopped) throw new StopSignal();
    if (this.paused) {
      while (this.paused && !this.stopped) await rawSleep(200);
      if (this.stopped) throw new StopSignal();
    }
  }

  // ----- collegamento al browser -----
  async connect(timeout = 2000) {
    if (this.browser && this.browser.isConnected()) return true;
    try {
      this.browser = await chromium.connectOverCDP(this.cfg.cdpUrl, { timeout });
    } catch {
      this.browser = null;
      return false;
    }
    this.browser.on('disconnected', () => {
      this.browser = null; this.context = null; this.ig = null;
    });
    this.context = this.browser.contexts()[0];
    return true;
  }

  async status() {
    const s = { browser: false, ig: false };
    if (!this.browser || !this.browser.isConnected()) return s;
    s.browser = true;
    try {
      this.ig = this.context.pages().find((p) => /instagram\.com/.test(p.url())) || null;
      if (this.ig) {
        // loggato se trovo la nav principale (icona Home / Profilo) e non la pagina di login
        const haLogin = (await this.ig.locator('input[name="username"], input[name="password"]').count()) > 0;
        const haNav = (await this.ig.locator('svg[aria-label="Home"], svg[aria-label="Profilo"], svg[aria-label="Profile"], nav').count()) > 0;
        s.ig = haNav && !haLogin;
      }
    } catch { /* pagina in caricamento */ }
    return s;
  }

  async disconnect() {
    try { if (this.browser) await this.browser.close(); } catch { /* gia' chiuso */ }
    this.browser = null; this.context = null; this.ig = null;
  }

  // ----- lettura destinatari -----
  loadDone() {
    try { return new Set(JSON.parse(fs.readFileSync(path.join(this.dataDir, 'fatti.json'), 'utf8'))); }
    catch { return new Set(); }
  }
  saveDone(set) { fs.writeFileSync(path.join(this.dataDir, 'fatti.json'), JSON.stringify([...set], null, 2)); }

  // scrolla un contenitore con una lista (dialog follower, oppure inbox direct) raccogliendo
  // via via gli username/href incontrati, finche' lo scroll non produce piu' niente di nuovo
  // o viene raggiunto un limite di sicurezza.
  // scrollLocator puo' essere un Locator oppure una funzione async che lo risolve al volo
  // (utile quando il contenitore giusto si sa solo dopo il primo giro di estrazione).
  async _scrollRaccogli(scrollLocator, estraiFn, limite = 20000) {
    const visti = new Map(); // key -> {username, ref}
    let stalli = 0;
    let giri = 0;
    while (stalli < this.cfg.maxScrollStalli && visti.size < limite) {
      await this.gate();
      giri++;
      const trovati = await estraiFn();
      let nuovi = 0;
      for (const item of trovati) {
        if (!item || !item.username) continue;
        if (!visti.has(item.username)) { visti.set(item.username, item); nuovi++; }
      }
      if (nuovi === 0) stalli++; else stalli = 0;
      if (giri === 1) this.log('info', `Primo giro: trovati ${trovati.length} elementi (${nuovi} nuovi).`);
      try {
        const box = typeof scrollLocator === 'function' ? await scrollLocator() : scrollLocator;
        await box.evaluate((el) => { el.scrollTop = el.scrollTop + el.clientHeight * 0.9; });
      } catch (e) {
        this.log('warn', 'Scroll interrotto: contenitore non trovato (' + e.message + ').');
        break; // il contenitore non esiste piu' (dialog chiuso, pagina cambiata)
      }
      await this.sleep(rnd(this.cfg.scrollPauseMinMs, this.cfg.scrollPauseMaxMs));
      if (giri > 400) break; // margine di sicurezza anti-loop
    }
    if (!visti.size) this.log('warn', `Lettura conclusa dopo ${giri} giri senza trovare nessun elemento: i selettori potrebbero non corrispondere piu' alla pagina di Instagram.`);
    return [...visti.values()];
  }

  // Follower: apre il profilo proprio e il dialog "Follower", scrolla e raccoglie gli username.
  async _raccogliFollower() {
    const ig = this.ig;
    this.log('info', 'Apro il profilo per leggere i follower...');

    // La pagina "Modifica profilo" espone sempre lo username dell'account loggato nell'URL
    // dopo il redirect: da li' costruisco il link diretto al profilo, piu' affidabile di un click
    // su un'icona che cambia aria-label/posizione tra una versione e l'altra di Instagram.
    let username = '';
    try {
      await ig.goto('https://www.instagram.com/accounts/edit/', { waitUntil: 'domcontentloaded', timeout: 15000 });
      await this.sleep(rnd(700, 1200));
      username = await ig.locator('input[name="username"]').first().inputValue({ timeout: 4000 }).catch(() => '');
    } catch (e) {
      this.log('warn', 'Non sono riuscito ad aprire "Modifica profilo": ' + e.message);
    }

    if (username) {
      await ig.goto(`https://www.instagram.com/${username}/`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    } else {
      // fallback: clic sull'icona Profilo nella nav
      const profileLink = ig.locator('a[href^="/"][role="link"]').filter({ has: ig.locator('svg[aria-label="Profilo"], svg[aria-label="Profile"]') }).first();
      try {
        await profileLink.click({ timeout: 4000 });
      } catch {
        await ig.locator('svg[aria-label="Profilo"], svg[aria-label="Profile"]').first().click({ timeout: 4000 }).catch(() => {});
      }
    }
    await this.sleep(rnd(900, 1500));

    const followersLink = ig.locator(SEL.followersLink).first();
    const linkVisibile = await followersLink.isVisible({ timeout: 6000 }).catch(() => false);
    if (!linkVisibile) throw new Error('non trovo il link "Follower" nella pagina profilo (struttura della pagina cambiata?)');
    await followersLink.click({ timeout: 8000 });
    await this.sleep(rnd(700, 1300));

    const dialogVisibile = await ig.locator(SEL.dialogAny).last().isVisible({ timeout: 4000 }).catch(() => false);
    if (!dialogVisibile) throw new Error('la finestra "Follower" non si e\' aperta (pagina profilo non trovata o struttura cambiata)');
    const dialog = ig.locator(SEL.dialogAny).last();

    // risolve ogni volta il contenitore su cui scrollare: il div con piu' righe utente dentro al dialog,
    // altrimenti il dialog stesso (Instagram a volte mette lo scroll direttamente li').
    const risolviScrollBox = async () => {
      const candidati = dialog.locator('div').filter({ has: ig.locator(SEL.userRow) });
      const n = await candidati.count().catch(() => 0);
      if (n > 0) return candidati.last();
      return dialog;
    };

    const estrai = async () => dialog.locator(SEL.userRow).evaluateAll((els) =>
      els.map((a) => {
        const href = a.getAttribute('href') || '';
        const m = href.match(/^\/([^/]+)\/?$/);
        if (!m) return null;
        const username = m[1];
        if (['explore', 'direct', 'reels', 'accounts'].includes(username)) return null;
        return { username, ref: '@' + username };
      }).filter(Boolean)
    ).catch(() => []);

    const risultato = await this._scrollRaccogli(risolviScrollBox, estrai);
    try { await ig.keyboard.press('Escape'); } catch {}
    return risultato;
  }

  // Chi ha gia' scritto in Direct: apre l'elenco chat e raccoglie i nomi delle conversazioni.
  async _raccogliDM() {
    const ig = this.ig;
    this.log('info', 'Apro Direct per leggere le conversazioni...');
    await ig.goto('https://www.instagram.com/direct/inbox/', { waitUntil: 'domcontentloaded', timeout: 15000 });
    await this.sleep(rnd(900, 1500));

    const linkChat = SEL.threadLink;
    const almenoUnaChat = await ig.locator(linkChat).first().isVisible({ timeout: 8000 }).catch(() => false);
    if (!almenoUnaChat) throw new Error('non trovo nessuna conversazione in Direct (inbox vuota o struttura della pagina cambiata)');

    // risolve ogni volta il contenitore giusto da scrollare: il piu' piccolo div che contiene
    // tutte le righe-chat trovate finora. Se non riesco a isolarlo scrollo la pagina intera.
    const risolviScrollBox = async () => {
      const candidati = ig.locator('div').filter({ has: ig.locator(linkChat) });
      const n = await candidati.count().catch(() => 0);
      if (n > 0) return candidati.last();
      return ig.locator('body');
    };

    const estrai = async () => ig.locator(linkChat).evaluateAll((els) =>
      els.map((a) => {
        const href = a.getAttribute('href') || '';
        if (!href) return null;
        const nome = (a.textContent || '').trim() || href;
        return { username: href, ref: nome, href };
      }).filter(Boolean)
    ).catch(() => []);

    const risultato = await this._scrollRaccogli(risolviScrollBox, estrai);
    return risultato;
  }

  // Legge i destinatari in base alla fonte scelta: 'follower' oppure 'dm'.
  async readTargets(fonte) {
    this.setState('reading');
    if (!this.ig) throw new Error('Pagina Instagram non trovata.');
    const done = this.loadDone();
    let grezzi = [];
    try {
      grezzi = fonte === 'dm' ? await this._raccogliDM() : await this._raccogliFollower();
    } catch (e) {
      if (e instanceof StopSignal) throw e;
      this.log('error', 'Lettura lista fallita: ' + e.message);
      grezzi = [];
    }

    const todo = [];
    const c = { skippedGreen: 0, skippedDone: 0, skippedEmpty: 0, skippedInvalid: 0 };
    const visti = new Set();
    grezzi.forEach((item) => {
      if (!item.username) { c.skippedInvalid++; return; }
      if (visti.has(item.username)) { c.skippedGreen++; return; }
      visti.add(item.username);
      const key = fonte + ':' + item.username;
      if (done.has(key)) { c.skippedDone++; return; }
      todo.push({ ref: item.ref || item.username, number: item.username, key, href: item.href || null, fonte });
    });

    this.log('info', `Trovati ${grezzi.length} (${fonte === 'dm' ? 'conversazioni' : 'follower'}): da inviare ${todo.length}, gia' fatti ${c.skippedDone}, doppioni ${c.skippedGreen}`);
    this.setStats({
      ...this._emptyStats(), ...c, total: todo.length,
      rangeText: (fonte === 'dm' ? 'Chi scrive in DM' : 'Follower'), estTotalMs: this.estRemainingMs(todo.length),
    });
    this.setState('ready');
    return todo;
  }

  // ----- composer Direct -----
  async composerVisible(ms) {
    try { await this.ig.locator(SEL.composer).last().waitFor({ state: 'visible', timeout: ms }); return true; }
    catch { return false; }
  }

  setScrittura(v) { this.cfg.scrittura = v === 'incolla' ? 'incolla' : 'umano'; }

  async typeLines(lines) {
    const ig = this.ig;
    const composer = ig.locator(SEL.composer).last();
    await composer.click({ timeout: 4000 }).catch(() => {});
    await this.sleep(rnd(250, 700));

    if (this.cfg.scrittura === 'incolla') {
      for (let i = 0; i < lines.length; i++) {
        if (i > 0) {
          await ig.keyboard.press('Shift+Enter');
          await this.sleep(rnd(120, 300));
        }
        await ig.keyboard.insertText(lines[i]);
        await this.sleep(rnd(80, 200));
      }
      await this.sleep(rnd(250, 600));
      return;
    }

    for (let i = 0; i < lines.length; i++) {
      if (i > 0) {
        await ig.keyboard.press('Shift+Enter');
        await this.sleep(rnd(300, 900));
      }
      let n = 0;
      for (const ch of Array.from(lines[i])) {
        if (/^[\x20-\x7e]$/.test(ch)) await ig.keyboard.type(ch);
        else await ig.keyboard.insertText(ch);
        await this.sleep(rnd(this.cfg.typeMinMs, this.cfg.typeMaxMs));
        n++;
        if (n % Math.floor(rnd(10, 24)) === 0) await this.sleep(rnd(120, 350));
        else if (ch === ' ' && Math.random() < 0.06) await this.sleep(rnd(150, 350));
      }
    }
    await this.sleep(rnd(250, 600));
  }

  // Apre la chat Direct con l'utente indicato. Se href e' gia' noto (fonte 'dm') ci va
  // direttamente; altrimenti (fonte 'follower') apre "Nuovo messaggio" e cerca lo username.
  async _apriChatPer(target) {
    const ig = this.ig;
    if (target.href) {
      await ig.goto('https://www.instagram.com' + target.href, { waitUntil: 'domcontentloaded' });
      const opened = await this.composerVisible(6000);
      if (!opened) throw new Error('chat non aperta (conversazione non trovata)');
      return;
    }

    await ig.goto('https://www.instagram.com/direct/new/', { waitUntil: 'domcontentloaded' });
    await this.sleep(rnd(600, 1100));
    const ricerca = ig.locator('input[placeholder], input[name="queryBox"]').first();
    await ricerca.click({ timeout: 5000 });
    for (const ch of target.number) {
      await ig.keyboard.type(ch);
      await this.sleep(rnd(25, 70));
    }
    await this.sleep(rnd(900, 1500));

    const riga = ig.locator(SEL.userRow).filter({ hasText: target.number }).first();
    const trovato = await riga.isVisible({ timeout: 4000 }).catch(() => false);
    if (!trovato) throw new Error('utente non trovato nella ricerca (potrebbe aver cambiato nome o bloccato i DM)');
    await riga.click({ timeout: 4000 });
    await this.sleep(rnd(400, 800));

    const nextBtn = ig.getByRole('button', { name: /^(Avanti|Next|Chat)$/i }).first();
    if (await nextBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await nextBtn.click({ timeout: 3000 });
      await this.sleep(rnd(500, 900));
    }

    const opened = await this.composerVisible(6000);
    if (!opened) throw new Error('chat non aperta (composer non trovato)');
  }

  async sendInstagram(target, lines) {
    const ig = this.ig;
    await ig.bringToFront();
    await ig.keyboard.press('Escape').catch(() => {});
    await this.sleep(300);

    await this._apriChatPer(target);
    await this.typeLines(lines);

    const pieno = await ig
      .evaluate(() => {
        const nodi = document.querySelectorAll('textarea, div[contenteditable="true"]');
        const c = nodi[nodi.length - 1];
        return !!c && (c.value || c.innerText || '').replace(/[​\s]/g, '') !== '';
      })
      .catch(() => true);
    if (!pieno) throw new Error('il testo non e\' finito nella casella del messaggio');

    const before = await ig.locator('div[role="row"], div[role="gridcell"]').count().catch(() => 0);
    await ig.keyboard.press('Enter');

    const partito = await ig
      .waitForFunction(
        () => {
          const nodi = document.querySelectorAll('textarea, div[contenteditable="true"]');
          const c = nodi[nodi.length - 1];
          return !!c && (c.value || c.innerText || '').replace(/[​\s]/g, '') === '';
        },
        null,
        { timeout: 20000 }
      )
      .then(() => true)
      .catch(() => false);
    if (!partito) throw new Error('il messaggio non risulta inviato: la casella e\' ancora piena');
    void before;
  }

  // ----- pause "umane" -----
  async humanPause(sentCount) {
    const c = this.cfg;
    if (!this.nextLongBreakAt) this.nextLongBreakAt = Math.floor(rnd(c.longBreakEveryMin, c.longBreakEveryMax + 1));
    let s = rnd(c.delayMinSec, c.delayMaxSec);
    if (Math.random() < c.extraPauseChance) s += rnd(c.extraPauseMinSec, c.extraPauseMaxSec);
    if (sentCount >= this.nextLongBreakAt) {
      s += rnd(c.longBreakMinMin, c.longBreakMaxMin) * 60;
      this.nextLongBreakAt = sentCount + Math.floor(rnd(c.longBreakEveryMin, c.longBreakEveryMax + 1));
    }
    this.log('info', `Pausa di ${Math.round(s)} secondi prima del prossimo`);
    await this.idle(s * 1000);
  }

  async cleanupAfterRun() {
    this.stopped = false;
    this.paused = false;
    try {
      await this.ig.bringToFront();
      await this.ig.keyboard.press('Escape');
    } catch (_) {}
  }

  // ----- invio -----
  // todo: elenco da readTargets(); messages: array di testi (piu' messaggi = alternati); limit: max invii
  async run(todo, messages, limit = Infinity) {
    const msgs = messages.map((m) => String(m).replace(/\s+$/, '')).filter((m) => m.trim()).map((m) => m.split(/\r?\n/));
    if (!msgs.length) throw new Error('Scrivi almeno un messaggio.');
    if (!this.ig) throw new Error('Pagina Instagram non trovata.');

    this.stopped = false;
    this.paused = false;
    this.nextLongBreakAt = 0;
    this.setStats({ messageCount: msgs.length });
    this.setState('running');

    const done = this.loadDone();
    let sent = 0;
    const errLog = path.join(this.dataDir, 'errori.log');

    try {
      for (let i = 0; i < todo.length && sent < limit; i++) {
        await this.gate();
        const { ref, number, key } = todo[i];
        const msgIdx = i % msgs.length;
        const left = Math.max(0, Math.min(todo.length - i, limit === Infinity ? Infinity : limit - sent));
        const restaMs = this.estRemainingMs(left);
        this.setStats({
          current: ref, currentRef: ref, messageIdx: msgIdx + 1,
          estTotalMs: restaMs, endAt: Date.now() + restaMs,
        });
        this.log('info', `${ref}: invio (messaggio ${msgIdx + 1}/${msgs.length})`);

        let ok = false;
        const tInvio = Date.now();
        try {
          await this.sendInstagram(todo[i], msgs[msgIdx]);
          done.add(key);
          this.saveDone(done);
          sent++;
          ok = true;
          this.setStats({ sent });
        } catch (e) {
          if (e instanceof StopSignal) throw e;
          this.log('error', `${ref}: ERRORE - ${e.message}`);
          fs.appendFileSync(errLog, `${new Date().toISOString()} ${ref} ${number} ${e.message}\n`);
          this.setStats({ errors: this.stats.errors + 1 });
          await this.ig.keyboard.press('Escape').catch(() => {});
        }
        this.sendTimes.push(Date.now() - tInvio);
        if (this.sendTimes.length > 20) this.sendTimes.shift();

        const last = i === todo.length - 1 || sent >= limit;
        if (!last) await this.humanPause(sent);
      }
      await this.cleanupAfterRun();
      this.log('ok', `Finito. Messaggi inviati: ${sent}`);
      this.setStats({ current: '', currentRef: '', nextAt: 0, endAt: 0, estTotalMs: 0 });
      this.setState('finished');
    } catch (e) {
      await this.cleanupAfterRun();
      if (e instanceof StopSignal) {
        this.log('warn', `Fermato. Messaggi inviati: ${sent}`);
        this.setStats({ current: '', currentRef: '', nextAt: 0, endAt: 0 });
        this.setState('stopped');
        return;
      }
      this.setState('ready');
      throw e;
    }
  }
}

module.exports = {
  Bot, StopSignal, DEFAULTS,
  _test: { decodeEntities },
};
