# Instagram Bot UDU

App desktop (Windows e Mac) per inviare messaggi su Instagram Direct a:
- **tutti i follower** del proprio profilo, oppure
- **solo chi ha gia' scritto in Direct** (conversazioni esistenti)

Stesso principio del progetto gemello per WhatsApp (`bot_wha_sheet` / `bot_wha_list`): nessuna
API ufficiale, nessuna libreria headless. Il programma apre un vero browser Chromium con il tuo
profilo gia' loggato su Instagram e lo guida con [Playwright](https://playwright.dev/) via
Chrome DevTools Protocol, simulando un utilizzo umano (digitazione carattere per carattere,
pause variabili, pause lunghe periodiche).

> **Stato: pre-release / beta.** La UI di Instagram cambia spesso e non ha marcatori stabili
> come WhatsApp Web (niente `data-icon`): i selettori usati in `bot-core.js` sono scritti sui
> pattern noti (aria-label, href, struttura dialog) ma vanno verificati contro l'account reale.
> Se "Leggi lista destinatari" o l'invio non funzionano, il Registro nell'app mostra l'errore
> esatto: serve per sistemare il selettore giusto.

## Installazione

Scarica l'ultima release dalla pagina [Releases](../../releases) di questo repository.

## Sviluppo locale

```bash
npm install
npm start
```

## Build

```bash
npm run dist          # Windows, portable .exe
npx electron-builder --mac dir --arm64 --x64   # Mac, vedi workflow per la firma locale
```

La build e la pubblicazione della release avvengono automaticamente tramite GitHub Actions
quando si pubblica un tag `v*` o `beta-*` (vedi `.github/workflows/build.yml`).

## Come funziona

- `main.js` — processo principale Electron: finestra, impostazioni, avvio/collegamento browser
- `bot-core.js` — logica Playwright: lettura follower/DM, digitazione, invio, ritmo "umano"
- `preload.js` — ponte sicuro tra finestra e processo principale
- `renderer/` — interfaccia (HTML/CSS/JS puro, nessun framework)
