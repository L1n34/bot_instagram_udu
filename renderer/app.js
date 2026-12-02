'use strict';

const $ = (id) => document.getElementById(id);
const MAX_MSG = 9;
const PAUSA_DEFAULT = 25;

const els = {
  fonteRow: $('fonteRow'), contaNumeri: $('contaNumeri'), browserSel: $('browserSel'), pickBtn: $('pickBtn'), openBtn: $('openBtn'),
  leggiBtn: $('leggiBtn'),
  chipBrowser: $('chipBrowser'), chipIg: $('chipIg'),
  msgList: $('msgList'), addMsg: $('addMsg'),
  cTotal: $('cTotal'), cSent: $('cSent'), cErr: $('cErr'), cGreen: $('cGreen'), cDone: $('cDone'),
  barFill: $('barFill'), barText: $('barText'), rangeText: $('rangeText'),
  nowText: $('nowText'), countdown: $('countdown'),
  pausaSlider: $('pausaSlider'), pausaHint: $('pausaHint'), pausaDefault: $('pausaDefault'),
  scritturaSel: $('scritturaSel'), scritturaHint: $('scritturaHint'),
  expMsg: $('expMsg'), impMsg: $('impMsg'),
  updBox: $('updBox'), updTesto: $('updTesto'), updNote: $('updNote'), updDopo: $('updDopo'), updVai: $('updVai'), etaText: $('etaText'), endText: $('endText'),
  startBtn: $('startBtn'), testBtn: $('testBtn'), pauseBtn: $('pauseBtn'), stopBtn: $('stopBtn'),
  log: $('log'), clearLog: $('clearLog'), dataBtn: $('dataBtn'), statePill: $('statePill'),
};

let state = 'idle';
let status = { browser: false, ig: false };
let stats = { nextAt: 0 };
let browsers = [];
let customBrowser = ''; // percorso scelto a mano
let browserOpening = false;
let listaLetta = false;  // true dopo "Leggi lista destinatari" riuscita
let leggendo = false;
let saveTimer = null;
let tutorialVisto = false;

const STATE_LABEL = {
  idle: ['In attesa', 'pill-idle'],
  ready: ['Pronto', 'pill-ready'],
  reading: ['Lettura lista…', 'pill-ready'],
  running: ['Invio in corso', 'pill-running'],
  paused: ['In pausa', 'pill-paused'],
  finished: ['Completato', 'pill-done'],
  stopped: ['Fermato', 'pill-stop'],
};

// ---------- fonte destinatari ----------
function fonteSelezionata() {
  const r = els.fonteRow.querySelector('input[name="fonte"]:checked');
  return r ? r.value : 'follower';
}
function renderFonteSel() {
  els.fonteRow.querySelectorAll('.fonte-opt').forEach((lab) => {
    lab.classList.toggle('sel', lab.dataset.val === fonteSelezionata());
  });
}
els.fonteRow.querySelectorAll('input[name="fonte"]').forEach((r) => {
  r.addEventListener('change', () => {
    renderFonteSel();
    listaLetta = false;
    els.contaNumeri.textContent = 'Lista non ancora letta.';
    scheduleSave();
    refresh();
  });
});

// ---------- messaggi ----------
function messageValues() {
  return [...els.msgList.querySelectorAll('textarea')].map((t) => t.value);
}
function renderMessages(values) {
  els.msgList.innerHTML = '';
  values.forEach((v, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'msg';
    const head = document.createElement('div');
    head.className = 'mh';
    const lab = document.createElement('span');
    lab.textContent = 'Messaggio ' + (i + 1);
    head.appendChild(lab);
    if (values.length > 1) {
      const rm = document.createElement('button');
      rm.className = 'rm'; rm.type = 'button'; rm.textContent = 'Rimuovi';
      rm.addEventListener('click', () => {
        const vals = messageValues(); vals.splice(i, 1); renderMessages(vals); scheduleSave(); refresh();
      });
      head.appendChild(rm);
    }
    const ta = document.createElement('textarea');
    ta.value = v;
    ta.placeholder = 'Scrivi qui il messaggio…';
    ta.addEventListener('input', () => { scheduleSave(); refresh(); });
    wrap.appendChild(head); wrap.appendChild(ta);
    els.msgList.appendChild(wrap);
  });
  els.addMsg.style.display = values.length >= MAX_MSG ? 'none' : '';
}
els.addMsg.addEventListener('click', () => {
  const vals = messageValues(); vals.push(''); renderMessages(vals); scheduleSave(); refresh();
  const tas = els.msgList.querySelectorAll('textarea'); tas[tas.length - 1].focus();
});

// ---------- impostazioni ----------
function currentBrowserPath() {
  const v = els.browserSel.value;
  if (v === '__custom__') return customBrowser;
  return v; // '' = automatico oppure percorso
}
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    window.api.saveSettings({
      fonte: fonteSelezionata(),
      browserPath: currentBrowserPath(),
      pausa: Number(els.pausaSlider.value),
      scrittura: els.scritturaSel.value,
      messages: messageValues(),
      tutorialVisto,
    });
  }, 400);
}
els.browserSel.addEventListener('change', scheduleSave);

function fillBrowsers(selectedPath) {
  els.browserSel.innerHTML = '';
  const auto = document.createElement('option');
  auto.value = ''; auto.textContent = browsers.length ? 'Automatico (' + browsers[0].name + ')' : 'Automatico';
  els.browserSel.appendChild(auto);
  browsers.forEach((b) => {
    const o = document.createElement('option'); o.value = b.path; o.textContent = b.name; els.browserSel.appendChild(o);
  });
  if (selectedPath && !browsers.some((b) => b.path === selectedPath)) {
    customBrowser = selectedPath;
    const o = document.createElement('option'); o.value = '__custom__'; o.textContent = selectedPath; els.browserSel.appendChild(o);
    els.browserSel.value = '__custom__';
  } else {
    els.browserSel.value = selectedPath || '';
  }
}
els.pickBtn.addEventListener('click', async () => {
  const p = await window.api.pickBrowser();
  if (!p) return;
  customBrowser = p;
  let opt = [...els.browserSel.options].find((o) => o.value === '__custom__');
  if (!opt) { opt = document.createElement('option'); opt.value = '__custom__'; els.browserSel.appendChild(opt); }
  opt.textContent = p;
  els.browserSel.value = '__custom__';
  scheduleSave();
});

// ---------- log ----------
function addLog({ t, level, text }) {
  const d = new Date(t);
  const hh = d.toLocaleTimeString('it-IT');
  const ln = document.createElement('div');
  ln.className = 'ln ' + (level || 'info');
  const ts = document.createElement('span'); ts.className = 't'; ts.textContent = hh;
  ln.appendChild(ts);
  ln.appendChild(document.createTextNode(text));
  els.log.appendChild(ln);
  while (els.log.childNodes.length > 800) els.log.removeChild(els.log.firstChild);
  els.log.scrollTop = els.log.scrollHeight;
}
function sysLog(level, text) { addLog({ t: Date.now(), level, text }); }
els.clearLog.addEventListener('click', () => { els.log.innerHTML = ''; });
els.dataBtn.addEventListener('click', () => window.api.openData());

// ---------- stato / contatori ----------
function setChip(el, on) { el.classList.toggle('on', !!on); }

function renderStats() {
  els.cTotal.textContent = stats.total || 0;
  els.cSent.textContent = stats.sent || 0;
  els.cErr.textContent = stats.errors || 0;
  els.cGreen.textContent = stats.skippedGreen || 0;
  els.cDone.textContent = stats.skippedDone || 0;
  const total = stats.total || 0;
  const progressed = (stats.sent || 0) + (stats.errors || 0);
  els.barFill.style.width = total ? Math.min(100, (progressed / total) * 100) + '%' : '0';
  els.barText.textContent = progressed + ' / ' + total;
  els.rangeText.textContent = stats.rangeText ? stats.rangeText : '';
  renderEta();
  els.nowText.textContent = stats.current
    ? stats.current + ' · msg ' + stats.messageIdx + '/' + stats.messageCount
    : '—';
}

function dur(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m >= 60) return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  return m + 'm';
}
const hhmm = (t) => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });

function renderEta() {
  if (state === 'paused') { els.etaText.textContent = 'Tempo stimato: in pausa'; els.endText.textContent = ''; return; }
  if (state === 'running' && stats.endAt > Date.now()) {
    els.etaText.textContent = 'Tempo stimato: ' + dur(stats.endAt - Date.now());
    els.endText.textContent = 'Fine prevista ' + hhmm(stats.endAt);
    return;
  }
  if (stats.estTotalMs) {
    els.etaText.textContent = 'Tempo stimato: ' + dur(stats.estTotalMs);
    els.endText.textContent = 'Fine prevista ' + hhmm(Date.now() + stats.estTotalMs);
    return;
  }
  els.etaText.textContent = 'Tempo stimato: —';
  els.endText.textContent = '';
}

function fmt(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
setInterval(() => {
  renderEta();
  if (state === 'paused' && stats.nextAt) { els.countdown.textContent = 'in pausa'; return; }
  els.countdown.textContent = stats.nextAt && stats.nextAt > Date.now() ? fmt(stats.nextAt - Date.now()) : '—';
}, 250);

// Stessa formula del bot: dalla pausa media ricavo quanto dura in media un contatto.
function stimaPerNumero(m) {
  const delayAvg = (m * 0.6 + m * 1.4) / 2;
  const extraAvg = 0.06 * ((m * 0.6 + m * 1.6) / 2);
  const lungaAvg = (((m / 25 + m / 12.5) / 2) * 60) / 32.5;
  return Math.round(14 + delayAvg + extraAvg + lungaAvg);
}
function renderPausa() {
  const m = Number(els.pausaSlider.value);
  els.pausaHint.textContent = `Pausa media ${m} s tra un messaggio e l'altro — circa ${stimaPerNumero(m)} s a invio`
    + (m === PAUSA_DEFAULT ? ' (valore consigliato)' : '');
}
els.pausaSlider.addEventListener('input', () => { renderPausa(); scheduleSave(); });
els.pausaDefault.addEventListener('click', () => {
  els.pausaSlider.value = PAUSA_DEFAULT;
  renderPausa();
  scheduleSave();
});

function renderScrittura() {
  els.scritturaHint.textContent = els.scritturaSel.value === 'incolla'
    ? 'Il messaggio compare tutto in una volta: circa 8 secondi a invio invece di 14.'
    : 'Il messaggio viene battuto una lettera alla volta, con qualche esitazione.';
}
els.scritturaSel.addEventListener('change', () => { renderScrittura(); scheduleSave(); });

// salva i messaggi in un file di testo, e li rilegge
els.expMsg.addEventListener('click', async () => {
  const msgs = messageValues().filter((m) => m.trim());
  if (!msgs.length) { sysLog('warn', 'Non c\'e\' niente da esportare: scrivi almeno un messaggio.'); return; }
  const r = await window.api.esportaMessaggi(msgs);
  if (r.annullato) return;
  if (r.ok) sysLog('ok', `Esportati ${r.quanti} messaggi in ${r.percorso}`);
  else sysLog('error', 'Esportazione fallita: ' + r.error);
});
els.impMsg.addEventListener('click', async () => {
  const r = await window.api.importaMessaggi();
  if (r.annullato) return;
  if (!r.ok) { sysLog('error', 'Importazione fallita: ' + r.error); return; }
  renderMessages(r.messaggi);
  scheduleSave();
  refresh();
  sysLog('ok', `Importati ${r.messaggi.length} messaggi` + (r.quanti > 9 ? ` (nel file ce n'erano ${r.quanti}, tenuti i primi 9)` : ''));
});

// finestrella della nuova versione
let urlAggiornamento = '';
window.api.onAggiornamento(({ versione, url, note, attuale }) => {
  urlAggiornamento = url || '';
  els.updTesto.textContent = `Hai la versione ${attuale}. L'ultima disponibile è la ${versione}.`;
  if (note && note.trim()) { els.updNote.textContent = note.trim(); els.updNote.hidden = false; }
  els.updBox.hidden = false;
  sysLog('info', `Nuova versione disponibile: ${versione}`);
});
els.updDopo.addEventListener('click', () => { els.updBox.hidden = true; });

// finestrella aiuto e contatti
$('helpBtn').addEventListener('click', () => { $('helpBox').hidden = false; });
$('helpChiudi').addEventListener('click', () => { $('helpBox').hidden = true; });
$('helpVai').addEventListener('click', () => { window.api.apriLink('https://t.me/L1n34'); $('helpBox').hidden = true; });
$('helpTutorial').addEventListener('click', () => { $('helpBox').hidden = true; tutApri(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('tutBox').hidden) { tutChiudi(); return; }
  $('helpBox').hidden = true;
  $('updBox').hidden = true;
});
els.updVai.addEventListener('click', () => { if (urlAggiornamento) window.api.apriLink(urlAggiornamento); els.updBox.hidden = true; });

// ---------- tutorial a blocchi evidenziati ----------
const TUTORIAL = [
  {
    sel: '#cardNumeri',
    titolo: '1 · Destinatari',
    testo: 'Scegli se scrivere a tutti i follower del tuo profilo oppure solo a chi ti ha già scritto in Direct. Poi scegli il browser e premi «Apri browser»: si apre una finestra separata dove fai accesso a Instagram, solo la prima volta.',
  },
  {
    sel: '#chipsRow',
    titolo: 'Le due spie',
    testo: 'Diventano verdi quando il browser è collegato e Instagram è aperto e loggato. Finché una resta spenta, «Leggi lista destinatari» rimane bloccato.',
  },
  {
    sel: '#leggiBtn',
    titolo: 'Leggi lista destinatari',
    testo: 'Scorre la lista scelta (follower oppure conversazioni Direct) e la prepara per l’invio. Può richiedere qualche secondo se la lista è lunga.',
  },
  {
    sel: '#cardMsg',
    titolo: '2 · Messaggi',
    testo: 'Qui scrivi il testo da mandare. Se ne scrivi più di uno vengono usati a turno (1, 2, 3, 1, 2…), così non sono tutti identici. «Esporta» e «Importa» salvano e rileggono i messaggi da un file di testo.',
  },
  {
    sel: '#statoInvio',
    titolo: '3 · Invio: come va',
    testo: 'Quanti destinatari ci sono da fare, quanti sono andati, quanti hanno dato errore, quanti erano doppioni e quanti erano già stati fatti prima. Sotto trovi la barra di avanzamento, il tempo stimato e il conto alla rovescia del prossimo invio.',
  },
  {
    sel: '#ritmoBlock',
    titolo: 'Velocità e ritmo',
    testo: '«Come scrive il messaggio» sceglie se il testo viene battuto lettera per lettera (più lento, sembra una persona) o incollato tutto insieme (più veloce). Lo slider è la pausa media tra un invio e l\'altro: più è alta, meno rischi di essere limitato da Instagram. «Default» rimette il valore consigliato.',
  },
  {
    sel: '#sendActions',
    titolo: 'I pulsanti',
    testo: '«Prova con 1» manda a un solo destinatario, per controllare prima di partire davvero. «Pausa» si ferma dopo il messaggio in corso, «Stop» interrompe tutto. Mentre il bot lavora non toccare mouse e tastiera nella finestra del browser.',
  },
  {
    sel: '#cardLog',
    titolo: 'Registro',
    testo: 'La cronologia di quello che succede, riga per riga: verde se è andata bene, rossa se c\'è stato un errore. «Cartella dati» apre la cartella dove il programma tiene impostazioni, destinatari già fatti e profilo del browser.',
  },
  {
    sel: '#helpBtn',
    titolo: 'Il tasto ?',
    testo: 'Da qui trovi i contatti per segnalare un problema e il tasto per rivedere questo tutorial quando vuoi.',
    pad: 6, tondo: true,
  },
];
let tutIdx = 0;

function tutPosiziona() {
  const p = TUTORIAL[tutIdx];
  const el = document.querySelector(p.sel);
  const hole = $('tutHole');
  const card = $('tutCard');
  if (!el) return;
  try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) {}
  const doc = document.scrollingElement;
  if (doc) { doc.scrollTop = 0; doc.scrollLeft = 0; }
  const r = el.getBoundingClientRect();
  const pad = p.pad == null ? 8 : p.pad;
  const top = Math.max(6, r.top - pad);
  const left = Math.max(6, r.left - pad);
  const w = Math.max(10, Math.min(window.innerWidth - left - 6, r.width + pad * 2));
  const h = Math.max(10, Math.min(window.innerHeight - top - 6, r.height + pad * 2));
  hole.style.top = top + 'px';
  hole.style.left = left + 'px';
  hole.style.width = w + 'px';
  hole.style.height = h + 'px';
  hole.style.borderRadius = (p.tondo ? 999 : 14) + 'px';

  const cw = card.offsetWidth;
  const ch = card.offsetHeight;
  let cl = left + w / 2 - cw / 2;
  let ct = top + h + 12;
  if (ct + ch > window.innerHeight - 10) ct = top - ch - 12;
  if (ct < 10) {
    ct = top;
    cl = left + w + 12;
    if (cl + cw > window.innerWidth - 10) cl = left - cw - 12;
  }
  card.style.left = Math.min(Math.max(10, cl), window.innerWidth - cw - 10) + 'px';
  card.style.top = Math.min(Math.max(10, ct), window.innerHeight - ch - 10) + 'px';
}

function tutMostra(i) {
  tutIdx = Math.max(0, Math.min(TUTORIAL.length - 1, i));
  const p = TUTORIAL[tutIdx];
  $('tutStep').textContent = (tutIdx + 1) + ' / ' + TUTORIAL.length;
  $('tutTitolo').textContent = p.titolo;
  $('tutTesto').textContent = p.testo;
  $('tutIndietro').disabled = tutIdx === 0;
  $('tutAvanti').textContent = tutIdx === TUTORIAL.length - 1 ? 'Fine' : 'Avanti';
  $('tutBox').hidden = false;
  requestAnimationFrame(tutPosiziona);
}
function tutApri() { tutMostra(0); }
function tutChiudi() {
  $('tutBox').hidden = true;
  if (!tutorialVisto) { tutorialVisto = true; scheduleSave(); }
}
$('tutAvanti').addEventListener('click', () => {
  if (tutIdx >= TUTORIAL.length - 1) tutChiudi();
  else tutMostra(tutIdx + 1);
});
$('tutIndietro').addEventListener('click', () => tutMostra(tutIdx - 1));
$('tutSalta').addEventListener('click', tutChiudi);
window.addEventListener('resize', () => { if (!$('tutBox').hidden) tutPosiziona(); });

function refresh() {
  const [label, cls] = STATE_LABEL[state] || STATE_LABEL.idle;
  els.statePill.textContent = label;
  els.statePill.className = 'pill ' + cls;

  const active = state === 'running' || state === 'paused' || state === 'reading';
  const hasMsg = messageValues().some((m) => m.trim());
  const allReady = status.browser && status.ig;

  setChip(els.chipBrowser, status.browser);
  setChip(els.chipIg, status.ig);

  els.browserSel.disabled = active || browserOpening;
  els.pickBtn.disabled = active || browserOpening;
  els.openBtn.disabled = active || browserOpening;
  els.openBtn.textContent = browserOpening ? 'Apertura…' : (status.browser ? 'Riapri / ricollega browser' : 'Apri browser');
  els.fonteRow.querySelectorAll('input[name="fonte"]').forEach((r) => { r.disabled = active || leggendo; });

  els.leggiBtn.disabled = active || leggendo || !allReady;
  els.leggiBtn.textContent = leggendo ? 'Lettura in corso…' : 'Leggi lista destinatari';

  els.startBtn.disabled = active || !allReady || !hasMsg || !listaLetta;
  els.testBtn.disabled = active || !allReady || !hasMsg || !listaLetta;
  els.pauseBtn.disabled = !(state === 'running' || state === 'paused');
  els.pauseBtn.textContent = state === 'paused' ? 'Riprendi' : 'Pausa';
  els.stopBtn.disabled = !(state === 'running' || state === 'paused');
  els.msgList.querySelectorAll('textarea, .rm').forEach((e) => { e.disabled = active; });
  els.addMsg.disabled = active;
  els.expMsg.disabled = active;
  els.impMsg.disabled = active;
  els.pausaSlider.disabled = active;
  els.pausaDefault.disabled = active;
  els.scritturaSel.disabled = active;

  renderFonteSel();
}

// ---------- azioni ----------
els.openBtn.addEventListener('click', async () => {
  browserOpening = true; refresh();
  sysLog('info', 'Apro il browser…');
  const r = await window.api.openBrowser({ browserPath: currentBrowserPath() });
  browserOpening = false;
  if (!r.ok) sysLog('error', r.error);
  else sysLog('ok', 'Browser pronto: accedi a Instagram, poi premi «Leggi lista destinatari».');
  refresh();
});

els.leggiBtn.addEventListener('click', async () => {
  leggendo = true; listaLetta = false; refresh();
  sysLog('info', 'Leggo la lista (' + (fonteSelezionata() === 'dm' ? 'chi scrive in DM' : 'follower') + ')…');
  const r = await window.api.leggiLista({ fonte: fonteSelezionata() });
  leggendo = false;
  if (!r.ok) { sysLog('error', r.error); els.contaNumeri.textContent = 'Lista non letta: ' + r.error; refresh(); return; }
  listaLetta = true;
  els.contaNumeri.textContent = r.total + (r.total === 1 ? ' destinatario trovato.' : ' destinatari trovati.');
  sysLog('ok', 'Lista letta: ' + r.total + ' destinatari pronti.');
  refresh();
});

async function start(test) {
  const r = await window.api.start({ messages: messageValues(), fonte: fonteSelezionata(), pausa: Number(els.pausaSlider.value), scrittura: els.scritturaSel.value, test });
  if (!r.ok) sysLog('error', r.error);
}
els.startBtn.addEventListener('click', () => start(false));
els.testBtn.addEventListener('click', () => start(true));
els.pauseBtn.addEventListener('click', () => (state === 'paused' ? window.api.resume() : window.api.pause()));
els.stopBtn.addEventListener('click', () => window.api.stop());

window.api.onLog(addLog);
window.api.onStats((s) => { stats = s; renderStats(); });
window.api.onState((s) => { state = s; refresh(); });
window.api.onStatus((s) => { status = s; refresh(); });

// ---------- avvio ----------
(async () => {
  const init = await window.api.init();
  browsers = init.browsers;
  if (init.version) document.title = 'Instagram Bot UDU ' + init.version;
  const fonteRadio = els.fonteRow.querySelector(`input[name="fonte"][value="${init.settings.fonte || 'follower'}"]`);
  if (fonteRadio) fonteRadio.checked = true;
  els.pausaSlider.value = init.settings.pausa || PAUSA_DEFAULT;
  renderPausa();
  els.scritturaSel.value = init.settings.scrittura || 'umano';
  renderScrittura();
  fillBrowsers(init.settings.browserPath);
  renderMessages(init.settings.messages);
  renderStats();
  refresh();
  sysLog('info', 'Pronto. Dati salvati in: ' + init.dataDir);
  tutorialVisto = !!init.settings.tutorialVisto;
  if (!tutorialVisto) setTimeout(tutApri, 700);
})();
