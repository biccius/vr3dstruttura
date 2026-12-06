# vr3dtest - la Struttura

Una stanza vuota per provare, registrare e guardare in diretta i movimenti
del telefono (360 gradi) e della spada. Nessun nemico: e' il banco di prova e
l'editor da cui far nascere i giochi.

- `play.html` - il **giocatore**: telefono nel cardboard (con o senza spada
  BLE) oppure PC in simulazione.
- `studio.html` - la **regia**, su un altro PC o telefono: diretta, editor
  dell'ambiente e della spada con effetto immediato, registrazioni, timeline.
- `index.html` - ingresso con il nome della stanza.

Giocatore e regia si trovano con lo stesso **nome di stanza** (`?stanza=...`).

## Avvio rapido: PC + telefono

Doppio click su **`avvia.bat`** (oppure `avvia.bat nomestanza`):

1. parte il server su questo PC (http 8794 per il PC, https 8795 per il
   telefono: senza https Chrome non da' i sensori);
2. compare il **QR code** del giocatore, in console e nella pagina della
   regia (pulsante "QR telefono"): inquadrandolo il telefono apre
   `play.html` gia' nella stanza giusta;
3. si apre la **regia** nel browser del PC.

Telefono e PC sulla stessa rete Wi-Fi. Al primo accesso Chrome avvisa del
certificato (Avanzate -> Procedi); per il Bluetooth della spada serve la CA
installata sul telefono (`https://<ip>:8795/ca.crt`). La CA in `dev/certs` e'
copiata da `vr3dtrainer`: se era gia' installata, vale anche qui. Al primo
avvio lo script crea `dev/.venv` con `cryptography` e `qrcode`.

## Allenamento (Forma 1)

Entrando, davanti al giocatore compare il **menu dell'allenamento**: un
percorso di esercizi ispirato alla Forma 1 di LudoSport, comandato solo con
la spada (`js/game/ludo.js`, esercizi in `js/game/ludo-esercizi.js`).

| gesto | effetto |
|---|---|
| toccare una casella con la punta (0,7 s) | sceglie l'esercizio; la lama e' spenta, se ne vede la traccia |
| **roll** della spada sul suo asse (140 gradi) | accende la lama e avvia l'esercizio scelto |
| colpire o toccare un riquadro giallo | risponde alle scelte dentro l'esercizio |
| spada bassa per 10 s | dall'esercizio torna al menu |
| spada puntata a terra per 10 s, nel menu | chiude tutto e torna alla schermata iniziale |

Esercizi: **ATTACCHI** (Prima Croce: fendente, montante, rovescio, laterali;
Seconda Croce: diagonali e levanti), **PARATE** (dalla Prima alla Sesta, con
lama-guida), **LEGATURE** (Prima e Seconda, in attacco o in difesa), **RIN E
OTTO** (rotazioni, 40 s), **VELOCE** (sempre meno tempo, tre errori),
**ASSALTO** (tre assalti col droide: OH = punto, IH = solo vantaggio).

**DUELLO** (casella rossa) e' la modalita' combattimento: cinque avversari
di livello crescente - Novizio, Allievo, Duellante, Campione, Maestro - e
l'ultimo ha il **bastone a due lame**. Ogni incontro e' di tre assalti (in
parita' un assalto decisivo); OH = punto, IH = lui toglie la lama dal centro
per un tempo, DOPPIO = nessun punto. Si puo' colpire quando si vuole:
l'avversario in guardia para con una probabilita' che cresce col livello e,
se para, risponde; quando si apre, il colpo nel verso giusto entra sempre. I
piu' forti fanno finte e raddoppi; il Maestro porta due colpi di fila, uno
per lama. Dopo una sconfitta si puo' ripartire dall'avversario che ha vinto.
I livelli sono la tabella `AVVERSARI` in `ludo-esercizi.js`.

Nomi e struttura vengono dal programma del corso ufficiale della Forma 1; la
**geometria** di tagli e parate (tabella `TEC` in `ludo-esercizi.js`) e' una
ricostruzione, non il metodo ufficiale: va corretta li' da chi conosce la
Forma. Il telefono non misura gli spostamenti: bersagli e avversario stanno
a distanza fissa (`game.dist`). I parametri sono nel gruppo "Allenamento"
della regia (`game.*`); `game.on` = 0 torna alla stanza libera. Ogni scelta,
colpo, parata e risultato finisce nel log come evento `ludo`. La regia vede
il giocatore ma NON caselle, bersagli e avversario: quelli esistono solo
sulla pagina del giocatore.

## Provarlo sul solo PC

    python dev/server.py            (porta 8794)

Poi `http://localhost:8794/studio.html` in una finestra e
`http://localhost:8794/play.html` in un'altra, "SIMULAZIONE (PC)".
Senza server (pagine aperte da un hosting statico) le due pagine si parlano
lo stesso, ma solo fra schede dello stesso browser.

Comandi della simulazione: trascina = testa, Maiusc+trascina o tasto destro =
spada, WASD = cammina, frecce = testa, IJKL = spada, Q/E = rollio, R =
ricentra. I gesti programmati (giro360, fendente, otto...) si lanciano dal
riquadro in alto o dalla regia (scheda MISURE).

## Pubblicare (FTP, cPanel + PHP)

Si carica **tutta la cartella** cosi' com'e', tranne `dev/` e `.git/`.
Nessuna build, nessun processo da tenere acceso.

1. `data/` deve essere scrivibile da PHP (di solito lo e' gia'; altrimenti
   permessi 755 o 775 dal File Manager).
2. In `api/config.php` si puo' impostare `$VT_CHIAVE`: da quel momento le
   pagine vanno aperte con `?k=<chiave>` e nessun altro legge o scrive.
3. Serve **https**: senza, Chrome non da' ne' i sensori ne' il Bluetooth.
4. Controllo: `https://.../vr3dtest/api/relay.php?ping=1` deve rispondere
   `{"ok":1,...,"scrivibile":1}`.

`api/relay.php` NON e' stato provato su un server vero (su questo PC non c'e'
PHP): e' stato scritto in parallelo a `dev/server.py`, che invece e' provato.
Al primo caricamento va verificato il punto 4 e una diretta di prova.

## Come e' fatto

Un solo modello dati attraversa tutto.

- **Documento mondo** (`js/core/world.js`): stanza, spada, giocatore, vista,
  debug, oggetti. Una modifica e' una patch `{p:'saber.len', v:0.9}`.
- **Posa** (`js/core/pose.js`): 18 numeri per fotogramma - testa, occhi,
  spada e mano nella stanza, lama, velocita' angolare, busto.
- **Flusso**: righe JSON (`m` intestazione, `w` mondo, `p` patch, `f` posa,
  `e` evento, `s` statistiche). Le stesse righe vanno alla regia e nel log:
  la registrazione e' la diretta, e viceversa.

```
sensori / spada BLE / simulazione            js/input/
        -> posa (+ modello del braccio)      js/core/pose.js
        -> scena three.js -> stereo          js/core/scene.js, render.js
        -> log (IndexedDB, .jsonl)           js/rec/recorder.js
        -> trasporto 'st'  ----------------> regia: Sessione -> scena, timeline
           trasporto 'ct'  <---------------- regia: patch e comandi
```

Il **trasporto** (`js/net/transport.js`) e' un'interfaccia con due
implementazioni: `locale` (BroadcastChannel) e `http` (`api/relay.php`: un
file in append per canale, lettura in long-poll; il file del canale `st` e'
gia' la registrazione e viene archiviato in `data/rec/` a ogni nuova
sessione). Un WebSocket futuro e' un terzo oggetto con gli stessi metodi.

La **posizione della mano** non arriva dalla spada (che manda solo
l'orientamento): la ricava `VT.Pose.braccio` da come un braccio terrebbe la
spada in quell'assetto. Presa a pugno DIAGONALE (l'elsa attraversa il palmo
dal mignolo, vicino al polso, alla base dell'indice); il polso si piega solo
entro i limiti veri, separati per flessione/estensione e deviazione verso
pollice/mignolo (`player.wristFlex/Ext/Rad/Uln`); oltre, gira l'avambraccio.
Il **gomito** e' una cerniera: spalla e polso fissati, il gomito sta sul
cerchio permesso dalle lunghezze di braccio e avambraccio, con la punta in
fuori, in basso e un po' indietro (in avanti se la mano sale sopra la
spalla), piega al massimo 145 gradi; polso e gomito si aggiustano a vicenda
per qualche passo e il polso resta nei suoi limiti. Un busto ellittico
impedisce a mano e gomito di entrarci: la mano portata dall'altra parte
passa davanti al petto. I numeri sono nel documento (`player.*`) e si
regolano dal vivo.
Il braccio e' un pezzo unico dalla spalla al polso, senza tagli piatti:
tronchi aperti e giunture sferiche. `player.body` = 1 disegna anche spalle
e petto (del colore della manica), cosi' guardando in basso il braccio e'
attaccato a un corpo.

**Mano e braccio** si vedono con `player.hands` = 1 (giocatore e regia); a 0
resta solo la spada nello spazio. La mano e' figlia della spada, quindi la
presa non scivola; braccio e avambraccio uniscono spalla, gomito e polso.

**Riallineamento**: con `player.recenter` = 1, la lama tenuta puntata in
avanti (entro 15 gradi dall'orizzonte, entro 45 dallo sguardo, ferma) per
`player.recenterSec` secondi riallinea la spada allo sguardo. Un anello verde
davanti agli occhi si riempie durante la tenuta. Con la spada vera chiama
`SaberBLE.recenter()`; il gesto interno dei moduli BLE e' sospeso, cosi' il
comando e' uno solo e si regola dalla regia.

**Zero della spada e colpi al contrario**: allo scadere del countdown lo zero
e' affidabile solo con la lama tenuta in mano, orizzontale e puntata avanti.
Con la spada appoggiata o verticale l'avanti puo' venire girato anche di
180 gradi: la lama disegnata finisce dietro e i fendenti si vedono al
contrario (registrazione `prova_20261114_175317`: 175 gradi). In quel caso nel
visore compare **PUNTA LA LAMA AVANTI**: la tenuta e' quella di
`player.recenterSec`, con soglie piu' larghe, e l'avviso sparisce al primo
riallineamento. L'evento `avanti_spada` nel log riporta il metodo dello zero
(`zero`: lama, presa, nessuno).

**Stereo nel cardboard**: come negli altri vr3d*, `view.shift` = -109 px
(allineamento: negativo avvicina le due immagini, separazione dei centri =
larghezza/2 + shift), `view.fov` = 104, `view.ipd` = 0.064 m (profondita',
come `vr_distance_px` 70). Si regolano dal vivo dalla regia, gruppo "Vista".
I documenti salvati prima (shift 0, fov 95) vengono portati ai nuovi valori.

I moduli `js/vendor/saber-ble/` sono **copiati** da `vr3dtrainer_web` senza
modifiche (connessione, calibrazione, fusione, countdown);
`js/vendor/param-schema.js` e `saber_config.txt` sono estratti dallo stesso
progetto. Per riallinearli: ricopiare la cartella e rigenerare lo schema.

## Prestazioni (telefono nel visore)

- stanza in `MeshBasicMaterial`, nessuna luce calcolata per pixel, nessuna
  ombra vera (l'ombra della lama e' un nastro a terra), niente allocazioni
  nel ciclo dei fotogrammi;
- antialias spento sugli schermi ad alta densita', risoluzione adattiva
  (`view.prMax`, `view.prMin`, `view.fpsMin`);
- una patch ricostruisce solo la sezione toccata;
- in rete vanno 30 pose/s (`?hz=`) raggruppate ogni 100 ms; se la rete non
  tiene il passo si perdono pose vecchie, mai patch o eventi. Il log sul
  telefono resta completo (una posa per fotogramma).

Se serve alleggerire: `room.horizon` 0, `saber.glow` 0, `saber.trail` 0,
`view.prMax` 1.

## Parametri dell'indirizzo

| pagina | parametro | |
|---|---|---|
| tutte | `stanza=nome` | unisce giocatore e regia |
| tutte | `net=auto\|http\|locale\|off` | trasporto (auto: server se c'e') |
| tutte | `k=chiave` | se `$VT_CHIAVE` e' impostata |
| play | `hz=30` | pose al secondo in rete |
| play | `mono=1`, `stereo=1` | forza la vista |
| play | `grezzi=1` | alpha/beta/gamma dei sensori nel log |
| play | `auto=sim` | entra subito in simulazione |
| studio | `apri=<sid>` | apre una registrazione di questo browser |
| studio | `rec=<nome>` | apre una registrazione del server |

## Limiti noti

- Con la spada vera e sul telefono vero non e' ancora stato provato: fin qui
  solo simulazione su PC (giocatore + regia, trasporto http e locale).
- La posizione del giocatore nella stanza e' fissa (`player.x/z`) o mossa
  dalla simulazione: il telefono non misura gli spostamenti.
- Il "ritardo" mostrato in regia confronta gli orologi dei due dispositivi:
  per una misura vera usare "misura ritardo" (andata e ritorno).
