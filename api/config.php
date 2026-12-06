<?php
/* Configurazione del relay. Si modifica QUI, prima di caricare sul server. */

/* Chiave condivisa: se non e' vuota, le pagine vanno aperte con ?k=<chiave>
   e chi non la conosce non puo' ne' leggere ne' scrivere. */
$VT_CHIAVE = '';

/* Cartella dei dati (dirette in corso e registrazioni). Deve essere
   scrivibile da PHP. data/.htaccess ne vieta la lettura diretta dal web. */
$VT_DATA = __DIR__ . '/../data';

/* Oltre questa dimensione un canale non accetta piu' righe (protezione del
   disco): 64 MB sono circa 4 ore di diretta a 30 pose al secondo. */
$VT_MAX_FILE = 64 * 1024 * 1024;

/* Massimo per una singola richiesta di scrittura. */
$VT_MAX_POST = 512 * 1024;

/* Quante registrazioni tenere in data/rec: le piu' vecchie vengono cancellate. */
$VT_MAX_REC = 40;
