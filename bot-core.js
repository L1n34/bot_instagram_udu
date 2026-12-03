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
// Instagram non ha attributi semantici stabili come WhatsApp Web (niente data-icon) e buona
// parte della UI (in particolare le righe della lista chat in Direct) non usa nemmeno <a href>
// per i click, ma div con gestione React/JS e classi generate senza senso (tipo "x1lliihq").
// Verificato live (dicembre 2026) che invece FUNZIONANO come selettori CSS stabili:
// - i link nel dialog "Follower" del profilo (sono <a href="/username/" role="link"> veri)
// - il composer dei messaggi (textarea o contenteditable)
// Per tutto il resto (lista chat Direct, apertura di una chat esistente) non esiste un
// selettore CSS affidabile: si procede per TESTO (vedi _raccogliDM / _apriChatPer), come farebbe
// una persona che legge i nomi e ci clicca sopra.
const SEL = {
  composer: 'textarea[placeholder], div[contenteditable="true"][aria-label], div[contenteditable="true"]',
  dialogAny: 'div[role="dialog"]',
  newMessageBtn: '[aria-label="New message"], [aria-label="Nuovo messaggio"]',
  userRow: 'div[role="dialog"] a[role="link"][href^="/"]',
};
// Il link "N follower" nella pagina profilo NON ha piu' un href utile (e' diventato "#", gestito
// via click JS/React, come gran parte della UI di Instagram): va individuato per TESTO (numero
// seguito da "follower"/"followers"), non per href. Verificato dal vivo, dicembre 2026.
const RE_FOLLOWER_LINK = /\d[\d.,\s]*\s*(follower|followers)\b/i;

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

    // Lo username dell'account loggato si legge dal link al proprio profilo in alto a sinistra
    // (es. "/_l1n34/"): e' un <a href> reale, verificato dal vivo. La pagina "Modifica profilo"
    // (/accounts/edit/) NON espone piu' un campo input con lo username (Instagram l'ha
    // ridisegnata), quindi non viene piu' usata.
    let username = '';
    try {
      if (!/instagram\.com/.test(ig.url())) {
        await ig.goto('https://www.instagram.com/direct/inbox/', { waitUntil: 'domcontentloaded', timeout: 15000 });
        await this.sleep(rnd(700, 1200));
      }
      const linkProfilo = ig.locator('a[href^="/"][role="link"]').filter({ hasNot: ig.locator('svg') }).first();
      await linkProfilo.waitFor({ state: 'attached', timeout: 4000 }).catch(() => {});
      const link = await linkProfilo.getAttribute('href').catch(() => null);
      const m = link && link.match(/^\/([^/]+)\/?$/);
      username = m ? m[1] : '';
    } catch (e) {
      this.log('warn', 'Non sono riuscito a leggere lo username dell\'account: ' + e.message);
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

    const followersLink = ig.locator('a').filter({ hasText: RE_FOLLOWER_LINK }).first();
    const linkVisibile = await followersLink.isVisible({ timeout: 6000 }).catch(() => false);
    if (!linkVisibile) throw new Error('non trovo il link "Follower" nella pagina profilo (struttura della pagina cambiata?)');
    // Il link e' un <a href="#"> con il click gestito via React: il click "fisico" standard di
    // Playwright (simula mouse reale + attende eventuali navigazioni) non apre il dialog, mentre
    // il metodo .click() nativo del DOM invocato direttamente sull'elemento si' (verificato dal
    // vivo, dicembre 2026). Si usa quindi evaluate() invece del click standard.
    await followersLink.evaluate((el) => el.click());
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
  // Instagram non usa <a href> per le righe della lista chat (sono div con click gestito via
  // JS/React, classi generate senza senso tipo "x1lliihq"): non esiste un selettore CSS stabile.
  // Si procede quindi per TESTO, come farebbe una persona che legge i nomi in lista: si individua
  // il blocco "Messaggi" e si leggono i nomi delle righe sotto, poi per aprire la chat si clicca
  // sul testo del nome stesso (vedi _apriChatPer).
  async _raccogliDM() {
    const ig = this.ig;
    this.log('info', 'Apro Direct per leggere le conversazioni...');
    await ig.goto('https://www.instagram.com/direct/inbox/', { waitUntil: 'domcontentloaded', timeout: 15000 });
    await this.sleep(rnd(900, 1500));

    // Il blocco "Messaggi" (intestazione H1 sopra la lista chat) e' il punto di ancoraggio piu'
    // stabile per VERIFICARE di essere sulla pagina giusta.
    // NB: il testo "Messaggi" compare anche nel <title> della pagina (invisibile, nell'<head>):
    // va escluso esplicitamente (si usa <h1>), altrimenti e' il primo match e si rischia di
    // lavorare nel punto sbagliato dell'albero (verificato dal vivo, dicembre 2026).
    const haIntestazione = await ig.locator('h1').filter({ hasText: /^Messaggi$|^Messages$/ }).first().isVisible({ timeout: 8000 }).catch(() => false);
    if (!haIntestazione) throw new Error('non trovo la lista delle conversazioni in Direct (struttura della pagina cambiata?)');

    // Ogni riga della lista chat e' un div[role="button"][tabindex="0"] (verificato dal vivo,
    // dicembre 2026): e' il selettore piu' stabile trovato finora, molto piu' affidabile che
    // risalire per livelli dall'intestazione "Messaggi" (fragile: il numero di livelli cambia
    // facilmente col minimo ridisegno di Instagram). Dentro ogni riga il NOME e' sempre il primo
    // nodo di testo "foglia": il resto (anteprima ultimo messaggio, timestamp, stato) viene dopo,
    // tutto concatenato senza spazi nello stesso elemento padre.
    const risolviScrollBox = async () => {
      // contenitore scrollabile: risale dalla prima riga-chat trovata fino a un antenato con overflow.
      const handle = await ig.locator('div[role="button"][tabindex="0"]').last().evaluateHandle((el) => {
        let p = el;
        for (let i = 0; i < 10 && p; i++) {
          p = p.parentElement;
          if (p && p.scrollHeight > p.clientHeight + 20) return p;
        }
        return el.parentElement;
      }).catch(() => null);
      return handle; // ElementHandle: supporta comunque .asElement().evaluate(...)
    };

    const estrai = async () => {
      // righe di navigazione fisse che compaiono anch'esse come div[role="button"] ma non sono
      // chat (sempre in cima alla lista, prima di quelle vere): si scartano per testo esatto/noto,
      // oltre al proprio username (riga "vai al tuo profilo", sempre la prima della lista).
      return ig.evaluate(() => {
        const NAV_ESCLUSA = new Set(['Nuovo messaggio', 'New message', 'Condividi una canzone…', 'Share a song…']);
        const ROTTE_SISTEMA = new Set(['/explore/', '/reels/', '/direct/']);
        // il link al proprio profilo e' un a[role="link"] con href tipo "/username/": si esclude
        // esplicitamente la home ("/") e le rotte di sistema, altrimenti il primo link trovato
        // (spesso il logo/home) viene scambiato per il proprio username (verificato dal vivo).
        const linkProfilo = [...document.querySelectorAll('a[role="link"]')].find((a) => {
          const h = a.getAttribute('href');
          return h && /^\/[^/]+\/?$/.test(h) && !ROTTE_SISTEMA.has(h);
        });
        const mioUsername = linkProfilo ? linkProfilo.getAttribute('href').replace(/\//g, '') : '';
        const righe = [...document.querySelectorAll('div[role="button"][tabindex="0"]')];
        const nomi = [];
        for (const r of righe) {
          const primaFoglia = [...r.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim());
          const t = primaFoglia ? primaFoglia.textContent.trim() : '';
          if (!t || t.length > 60) continue;
          if (NAV_ESCLUSA.has(t) || t === mioUsername) continue;
          if (/^Persone\b/i.test(t) || /^People\b/i.test(t)) continue; // intestazione di sezione ("Persone che stanno su...")
          nomi.push(t);
        }
        return nomi;
      }).catch(() => []);
    };

    const visti = new Map();
    let stalli = 0;
    let giri = 0;
    while (stalli < this.cfg.maxScrollStalli && giri < 400) {
      await this.gate();
      giri++;
      const nomi = await estrai();
      let nuovi = 0;
      for (const nome of nomi) {
        if (!visti.has(nome)) { visti.set(nome, { username: nome, ref: nome }); nuovi++; }
      }
      if (nuovi === 0) stalli++; else stalli = 0;
      if (giri === 1) this.log('info', `Primo giro: trovati ${nomi.length} nomi (${nuovi} nuovi).`);
      try {
        const box = await risolviScrollBox();
        if (!box) throw new Error('contenitore lista non trovato');
        await box.asElement().evaluate((el) => { el.scrollTop = el.scrollTop + el.clientHeight * 0.9; });
      } catch (e) {
        this.log('warn', 'Scroll interrotto: ' + e.message);
        break;
      }
      await this.sleep(rnd(this.cfg.scrollPauseMinMs, this.cfg.scrollPauseMaxMs));
    }
    if (!visti.size) this.log('warn', `Lettura conclusa dopo ${giri} giri senza trovare nessuna conversazione: la struttura della pagina Direct potrebbe essere cambiata.`);
    return [...visti.values()];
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
      todo.push({ ref: item.ref || item.username, number: item.username, key, fonte });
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

  // Apre la chat Direct con il destinatario indicato.
  // fonte 'dm': le righe della lista chat non hanno un link diretto (Instagram le gestisce via
  // JS, non con <a href>), quindi si apre l'inbox e si clicca sul testo del nome, esattamente
  // come farebbe una persona che scorre la lista e ci clicca sopra.
  // fonte 'follower': si apre "Nuovo messaggio" e si cerca lo username (li' la ricerca restituisce
  // righe con link reali, verificato).
  async _apriChatPer(target) {
    const ig = this.ig;
    if (target.fonte === 'dm') {
      const haIntestazione = await ig.locator('h1').filter({ hasText: /^Messaggi$|^Messages$/ }).first().isVisible({ timeout: 4000 }).catch(() => false);
      if (!haIntestazione) {
        await ig.goto('https://www.instagram.com/direct/inbox/', { waitUntil: 'domcontentloaded', timeout: 15000 });
        await this.sleep(rnd(700, 1200));
      }
      const riga = ig.getByText(target.number, { exact: true }).first();
      const trovato = await riga.isVisible({ timeout: 5000 }).catch(() => false);
      if (!trovato) throw new Error('conversazione non trovata in lista (nome cambiato o fuori dallo scroll corrente)');
      await riga.click({ timeout: 4000 });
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
