<?php
/* ==========================================================================
   relay.php - il ponte fra giocatore e regia, senza processi persistenti.

   Ogni canale e' un file di testo in append (una riga JSON per messaggio):
     data/live/<stanza>.st.jsonl   stato: giocatore -> regia
     data/live/<stanza>.ct.jsonl   comandi: regia -> giocatore
   Chi scrive fa POST di una o piu' righe; chi legge fa GET con la posizione
   (in byte) a cui e' arrivato e resta in attesa finche' il file non cresce
   (long-poll, al massimo `w` secondi). Il file del canale 'st' E' gia' la
   registrazione della sessione: a ogni nuova sessione viene spostato in
   data/rec/.

   GET  ?ping=1                         -> {"ok":1}
   POST ?r=<stanza>&c=<st|ct>           corpo = righe            -> dimensione
   POST ?r=<stanza>&c=<st|ct>&nuova=1   archivia e ricomincia    -> {"s":id}
   GET  ?r=<stanza>&c=<st|ct>&o=<byte>&w=<sec>
        prima riga {"o":<nuova posizione>,"s":<id sessione>}, poi le righe.
        o=-1 = parti dalla fine (solo i messaggi nuovi).
   GET  ?elenco=1                       -> registrazioni in data/rec
   GET  ?rec=<nome>                     -> una registrazione
   POST ?canc=<nome>                    cancella una registrazione
   Stesso protocollo di dev/server.py (sviluppo in locale).
   ========================================================================== */
require __DIR__ . '/config.php';

header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');
header('X-Accel-Buffering: no');
header('X-Robots-Tag: noindex');

function esci($codice, $msg) { http_response_code($codice); echo $msg; exit; }

if ($VT_CHIAVE !== '' && (!isset($_GET['k']) || !hash_equals($VT_CHIAVE, (string)$_GET['k']))) esci(403, 'chiave');

$live = $VT_DATA . '/live';
$rec  = $VT_DATA . '/rec';
if (!is_dir($live)) @mkdir($live, 0775, true);
if (!is_dir($rec))  @mkdir($rec, 0775, true);

$post = ($_SERVER['REQUEST_METHOD'] === 'POST');

if (isset($_GET['ping'])) {
  echo json_encode(array('ok' => 1, 't' => round(microtime(true) * 1000), 'scrivibile' => is_writable($live) ? 1 : 0));
  exit;
}

function nomeRec($n) { return preg_match('/^[A-Za-z0-9_-]{1,80}\.jsonl$/', $n) ? $n : null; }

if (isset($_GET['elenco'])) {
  $out = array();
  foreach (glob($rec . '/*.jsonl') as $f) {
    $out[] = array('n' => basename($f), 'b' => filesize($f), 't' => filemtime($f));
  }
  usort($out, function ($a, $b) { return $b['t'] - $a['t']; });
  header('Content-Type: application/json; charset=utf-8');
  echo json_encode($out);
  exit;
}

if (isset($_GET['rec'])) {
  $n = nomeRec((string)$_GET['rec']);
  if ($n === null || !is_file($rec . '/' . $n)) esci(404, 'registrazione non trovata');
  header('Content-Length: ' . filesize($rec . '/' . $n));
  readfile($rec . '/' . $n);
  exit;
}

if (isset($_GET['canc'])) {
  if (!$post) esci(405, 'serve POST');
  $n = nomeRec((string)$_GET['canc']);
  if ($n === null || !is_file($rec . '/' . $n)) esci(404, 'registrazione non trovata');
  unlink($rec . '/' . $n);
  echo 'ok';
  exit;
}

$r = isset($_GET['r']) ? (string)$_GET['r'] : '';
$c = isset($_GET['c']) ? (string)$_GET['c'] : '';
if (!preg_match('/^[a-z0-9_-]{1,32}$/', $r)) esci(400, 'stanza non valida');
if ($c !== 'st' && $c !== 'ct') esci(400, 'canale non valido');

$file = $live . '/' . $r . '.' . $c . '.jsonl';
$idf  = $live . '/' . $r . '.' . $c . '.id';

function idSessione($idf) { $s = @file_get_contents($idf); return $s === false ? '' : trim($s); }

/* ------------------------------------------------------------------ scrivere */
if ($post) {
  if (isset($_GET['nuova'])) {
    if (is_file($file)) {
      if ($c === 'st' && filesize($file) > 0) {
        @rename($file, $rec . '/' . $r . '_' . date('Ymd_His') . '.jsonl');
        $vecchi = glob($rec . '/*.jsonl');
        if (count($vecchi) > $VT_MAX_REC) {
          usort($vecchi, function ($a, $b) { return filemtime($a) - filemtime($b); });
          foreach (array_slice($vecchi, 0, count($vecchi) - $VT_MAX_REC) as $f) @unlink($f);
        }
      } else {
        @unlink($file);
      }
    }
    $id = uniqid();
    file_put_contents($idf, $id, LOCK_EX);
    file_put_contents($file, '', LOCK_EX);
    echo json_encode(array('s' => $id));
    exit;
  }

  $corpo = file_get_contents('php://input', false, null, 0, $VT_MAX_POST + 1);
  if ($corpo === false || $corpo === '') esci(400, 'corpo vuoto');
  if (strlen($corpo) > $VT_MAX_POST) esci(413, 'troppo grande');
  clearstatcache(true, $file);
  if (is_file($file) && filesize($file) > $VT_MAX_FILE) esci(507, 'canale pieno: avvia una nuova sessione');
  if (substr($corpo, -1) !== "\n") $corpo .= "\n";
  if (file_put_contents($file, $corpo, FILE_APPEND | LOCK_EX) === false) esci(500, 'scrittura fallita');
  echo strlen($corpo);
  exit;
}

/* ------------------------------------------------------------------- leggere */
$o = isset($_GET['o']) ? (int)$_GET['o'] : -1;
$w = isset($_GET['w']) ? max(0, min(25, (int)$_GET['w'])) : 15;
@set_time_limit($w + 10);
ignore_user_abort(false);
/* la risposta deve partire appena c'e' un dato: niente compressione a blocchi */
if (function_exists('apache_setenv')) @apache_setenv('no-gzip', '1');
@ini_set('zlib.output_compression', '0');

$fine = microtime(true) + $w;
$MAX_RISPOSTA = 2 * 1024 * 1024;

while (true) {
  clearstatcache(true, $file);
  $dim = is_file($file) ? filesize($file) : 0;
  if ($o < 0) $o = $dim;            /* dalla fine */
  if ($o > $dim) $o = 0;            /* il file e' ricominciato: nuova sessione */

  if ($dim > $o) {
    $dati = '';
    $fp = @fopen($file, 'rb');
    if ($fp) {
      flock($fp, LOCK_SH);
      fseek($fp, $o);
      $dati = (string)fread($fp, min($dim - $o, $MAX_RISPOSTA));
      flock($fp, LOCK_UN);
      fclose($fp);
    }
    /* solo righe intere: un'eventuale riga a meta' arriva al giro dopo */
    $ultimo = strrpos($dati, "\n");
    if ($ultimo !== false) {
      $dati = substr($dati, 0, $ultimo + 1);
      echo json_encode(array('o' => $o + strlen($dati), 's' => idSessione($idf))), "\n", $dati;
      exit;
    }
  }

  if (microtime(true) >= $fine || connection_aborted()) {
    echo json_encode(array('o' => $o, 's' => idSessione($idf))), "\n";
    exit;
  }
  usleep(40000);
}
