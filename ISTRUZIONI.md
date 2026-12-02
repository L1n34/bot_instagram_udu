# Istruzioni — Instagram Bot UDU

## 1. Download e primo avvio

- **Windows**: scarica `Instagram-Bot-UDU.exe` dalla pagina Releases e avvialo. Se compare
  "Windows ha protetto il PC", premi "Ulteriori informazioni" poi "Esegui comunque".
- **Mac**: scarica lo zip giusto per il tuo chip (Apple Silicon = arm64, Intel = x64), estrailo
  e sposta l'app in Applicazioni. Al primo avvio il sistema la blocca: vai in Impostazioni di
  Sistema → Privacy e sicurezza, scorri in fondo e premi "Apri comunque".

## 2. Scegli i destinatari

Nella sezione "Destinatari" scegli una delle due opzioni:

- **Tutti i follower**: il bot apre il tuo profilo, la lista follower e la scorre tutta.
- **Solo chi mi ha gia' scritto in Direct**: il bot apre l'elenco delle conversazioni Direct e
  scrive solo a chi compare li'.

## 3. Apri il browser e accedi

Premi "Apri browser": si apre una finestra Chrome/Edge/altro dedicata. La prima volta devi fare
il login su Instagram a mano (username, password, eventuale verifica in due passaggi). Le volte
successive il profilo del browser resta salvato e non serve rifare login.

Le due spie ("Browser" e "Instagram") devono diventare verdi prima di poter leggere la lista.

## 4. Leggi la lista

Premi "Leggi lista destinatari": il bot scorre la lista scelta e mostra quanti destinatari ha
trovato. Puo' richiedere qualche secondo se la lista e' lunga.

## 5. Scrivi i messaggi

Nella sezione "Messaggi" scrivi da 1 a 9 testi: se ne scrivi piu' di uno, vengono alternati in
ordine (1, 2, 3, 1, 2...) cosi' non risultano tutti identici.

## 6. Avvia l'invio

- "Prova con 1" manda il messaggio a un solo destinatario, per controllare che funzioni prima di
  partire con tutti.
- "Avvia invio" parte con l'intera lista.
- Lo slider "Ritmo di invio" regola la pausa media tra un invio e l'altro: piu' e' alta, piu' il
  comportamento somiglia a un utilizzo umano.
- "Pausa" ferma l'invio dopo il messaggio in corso; "Stop" lo interrompe del tutto.

**Importante:** mentre il bot lavora non toccare mouse e tastiera nella finestra del browser
dedicato: potrebbe interrompere la digitazione in corso.

## Problemi comuni

- **"Leggi lista destinatari" da errore o non trova nessuno**: la UI di Instagram potrebbe aver
  cambiato struttura. Manda uno screenshot della finestra (incluso il Registro) su Telegram:
  t.me/L1n34
- **L'invio si blocca a meta' messaggio**: stesso discorso, serve vedere l'errore nel Registro
  per capire quale punto della pagina non viene piu' trovato.
- **Il numero/account non si trova nella ricerca Direct**: puo' succedere se l'utente ha
  impostazioni privacy che limitano i messaggi da chi non segue.

## Dati salvati

Il programma tiene su disco (cartella apribile dal tasto "Cartella dati"):
- le impostazioni (fonte scelta, messaggi, ritmo)
- l'elenco di chi ha gia' ricevuto un messaggio (per non scrivere due volte alla stessa persona)
- il profilo del browser dedicato (per restare loggati tra un avvio e l'altro)
