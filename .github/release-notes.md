Corretto il bug per cui entrambe le fonti ("Tutti i follower" e "Chi mi ha scritto in Direct")
trovavano 0 destinatari dopo la 1.1.2. Verificando dal vivo e' emerso che il punto di ancoraggio
usato per leggere la lista chat di Direct ("Messaggi") trovava per primo il titolo nascosto della
pagina del browser invece dell'intestazione vera visibile, quindi la lettura partiva dal punto
sbagliato della pagina. Ora la lettura si basa sulle singole righe cliccabili della lista chat
(piu' stabile) e scarta correttamente le voci di navigazione (es. "Nuovo messaggio") e le
intestazioni di sezione.

Include anche i fix precedenti: lettura follower che si bloccava su "Modifica profilo" (1.1.2) e
lettura Direct che non trovava le conversazioni per via dei link non standard (1.1.1).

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
