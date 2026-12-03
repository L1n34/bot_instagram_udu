Corretto un altro bug trovato verificando dal vivo su "Tutti i follower": dopo il fix della 1.3.0
il link "N follower" veniva trovato correttamente, ma il click automatico non apriva piu' il
dialog (il link e' gestito via React e il click "fisico" simulato da Playwright, con tanto di
movimento del mouse, non veniva intercettato correttamente). Ora si usa il click nativo del
browser invocato direttamente sull'elemento, che funziona in modo affidabile.

Include anche il fix della 1.3.0: il link "N follower" non ha piu' un indirizzo (href) utilizzabile
(Instagram l'ha reso un bottone gestito via JavaScript, con href="#"), quindi va trovato leggendo
il suo testo invece che il link.

Include anche il fix della 1.2.0 per "Chi mi ha scritto in Direct" (0 destinatari): l'ancoraggio
usato per trovare la lista chat individuava per primo il titolo nascosto della pagina del browser
invece dell'intestazione vera visibile. Ora la lettura si basa sulle singole righe cliccabili
della lista (piu' stabile) e scarta correttamente le voci di navigazione.

Nota: se hai piu' schede di Instagram aperte nello stesso browser quando premi "Leggi lista
destinatari", usa quella su cui hai effettivamente navigato poco prima (chiudi le altre schede
Instagram se non sei sicuro): una scheda rimasta inattiva in background puo' rispondere troppo
lentamente e far fallire la lettura.

Scarica qui sotto, sotto **Assets**, il file per il tuo computer.

| Sistema | File |
|---|---|
| Windows 64 bit | `Instagram-Bot-UDU.exe` |
| Mac con chip Apple (M1, M2, M3, M4) | `Instagram-Bot-UDU-mac-arm64.zip` |
| Mac con processore Intel | `Instagram-Bot-UDU-mac-x64.zip` |

### Cosa c'e'

- Due fonti per i destinatari: tutti i follower del profilo, oppure solo chi ha gia' scritto in Direct
- Slider del ritmo: da 5 a 180 secondi di pausa media tra un invio e l'altro
- Tempo stimato e ora di fine prevista
- Da 1 a 9 messaggi alternati a rotazione
- Pausa, Stop e ripartenza senza chiudere il programma
- Avviso automatico quando esce una versione nuova

### Note

Su Windows, alla schermata "Windows ha protetto il PC": Ulteriori informazioni, poi Esegui comunque.

Su Mac, dopo aver spostato l'app in Applicazioni, al primo avvio il sistema la blocca: apri
Impostazioni di Sistema, Privacy e sicurezza, scorri in fondo e premi "Apri comunque".

Istruzioni complete: [ISTRUZIONI.md](../../blob/main/ISTRUZIONI.md)
