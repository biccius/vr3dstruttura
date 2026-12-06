#!/usr/bin/env python3
"""Server di SVILUPPO per vr3dtest: file statici + lo stesso protocollo di
api/relay.php, per provare la diretta sul PC senza PHP.

    python dev/server.py [porta]          (default 8794, solo http)
    python dev/server.py 8794 --https 8795 --apri prova
        in piu': https sulla 8795 per il telefono (sensori e Bluetooth
        vogliono un contesto sicuro: http://192.168.x.x non lo e'), QR code
        dell'indirizzo del giocatore, e la regia aperta su questo PC.
        Di solito lo lancia avvia.bat.

Il PC usa http://localhost (gia' sicuro, nessun avviso); il telefono usa
https://<ip>:<porta https> con il certificato firmato dalla CA locale di
dev/certs (la stessa di vr3dtrainer, se c'era: chi l'ha gia' installata sul
telefono non deve rifare niente). La CA si scarica da /ca.crt.

Non serve sul server vero: li' risponde api/relay.php. Le due implementazioni
devono restare allineate (stessi parametri, stesse risposte).
"""
import json, os, re, sys, threading, time, uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

RADICE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIVE = os.path.join(RADICE, 'data', 'live')
REC = os.path.join(RADICE, 'data', 'rec')
MAX_FILE = 64 * 1024 * 1024
MAX_POST = 512 * 1024
MAX_REC = 40
MAX_RISPOSTA = 2 * 1024 * 1024
lucchetto = threading.Lock()

CERTS = os.path.join(RADICE, 'dev', 'certs')
INFO = {'https': 0, 'ip': []}          # riempito da main()


def url_telefono(stanza):
    """L'indirizzo da aprire sul telefono, o '' se non c'e' l'https."""
    if not INFO['https'] or not INFO['ip']:
        return ''
    return 'https://%s:%d/play.html?stanza=%s' % (INFO['ip'][0], INFO['https'], stanza)


def qr_svg(testo):
    import qrcode
    from qrcode.image.svg import SvgPathImage
    img = qrcode.make(testo, image_factory=SvgPathImage, border=2, box_size=10)
    return img.to_string()


def qr_console(testo):
    try:
        import qrcode
    except ImportError:
        print('[DEV] (pacchetto qrcode non installato: niente QR)', flush=True)
        return
    q = qrcode.QRCode(border=1)
    q.add_data(testo)
    q.make(fit=True)
    q.print_ascii(invert=True)
    sys.stdout.flush()


RE_STANZA = re.compile(r'^[a-z0-9_-]{1,32}$')
RE_REC = re.compile(r'^[A-Za-z0-9_-]{1,80}\.jsonl$')


class Gestore(SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def __init__(self, *a, **k):
        super().__init__(*a, directory=RADICE, **k)

    def log_message(self, fmt, *args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def testo(self, codice, corpo, tipo='text/plain; charset=utf-8'):
        if isinstance(corpo, str):
            corpo = corpo.encode('utf-8')
        self.send_response(codice)
        self.send_header('Content-Type', tipo)
        self.send_header('Content-Length', str(len(corpo)))
        self.end_headers()
        try:
            self.wfile.write(corpo)
        except OSError:
            pass

    def do_GET(self):
        u = urlparse(self.path)
        if u.path.endswith('/api/relay.php'):
            return self.relay(u, False)
        if u.path.startswith('/data/') or u.path.startswith('/dev/certs') or u.path.startswith('/dev/.venv'):
            return self.testo(403, 'vietato')
        if u.path == '/ca.crt':
            return self.manda_ca()
        if u.path in ('/dev/info', '/dev/qr.svg'):
            stanza = parse_qs(u.query).get('stanza', ['prova'])[0]
            if not RE_STANZA.match(stanza):
                return self.testo(400, 'stanza non valida')
            url = url_telefono(stanza)
            if u.path == '/dev/info':
                return self.testo(200, json.dumps({'url': url, 'ip': INFO['ip'], 'https': INFO['https']}),
                                  'application/json; charset=utf-8')
            if not url:
                return self.testo(404, 'nessun https')
            try:
                return self.testo(200, qr_svg(url), 'image/svg+xml')
            except ImportError:
                return self.testo(404, 'pacchetto qrcode non installato')
        return super().do_GET()

    def manda_ca(self):
        p = os.path.join(CERTS, 'ca.crt.pem')
        if not os.path.isfile(p):
            return self.testo(404, 'nessuna CA: il server e partito senza https')
        with open(p, 'rb') as f:
            dati = f.read()
        # questo tipo fa aprire ad Android l'installazione del certificato
        self.send_response(200)
        self.send_header('Content-Type', 'application/x-x509-ca-cert')
        self.send_header('Content-Disposition', 'attachment; filename="lightsaber-ca.crt"')
        self.send_header('Content-Length', str(len(dati)))
        self.end_headers()
        self.wfile.write(dati)

    def do_POST(self):
        u = urlparse(self.path)
        if u.path.endswith('/api/relay.php'):
            return self.relay(u, True)
        self.testo(404, 'non trovato')

    def relay(self, u, post):
        q = {k: v[0] for k, v in parse_qs(u.query, keep_blank_values=True).items()}
        corpo = b''
        if post:
            n = int(self.headers.get('Content-Length') or 0)
            if n > MAX_POST:
                return self.testo(413, 'troppo grande')
            corpo = self.rfile.read(n) if n else b''
        os.makedirs(LIVE, exist_ok=True)
        os.makedirs(REC, exist_ok=True)

        if 'ping' in q:
            return self.testo(200, json.dumps({'ok': 1, 't': round(time.time() * 1000), 'scrivibile': 1}))
        if 'elenco' in q:
            out = []
            for n in os.listdir(REC):
                if n.endswith('.jsonl'):
                    p = os.path.join(REC, n)
                    out.append({'n': n, 'b': os.path.getsize(p), 't': int(os.path.getmtime(p))})
            out.sort(key=lambda x: -x['t'])
            return self.testo(200, json.dumps(out), 'application/json; charset=utf-8')
        if 'rec' in q:
            p = os.path.join(REC, q['rec'])
            if not RE_REC.match(q['rec']) or not os.path.isfile(p):
                return self.testo(404, 'registrazione non trovata')
            with open(p, 'rb') as f:
                return self.testo(200, f.read())
        if 'canc' in q:
            p = os.path.join(REC, q['canc'])
            if not post:
                return self.testo(405, 'serve POST')
            if not RE_REC.match(q['canc']) or not os.path.isfile(p):
                return self.testo(404, 'registrazione non trovata')
            os.remove(p)
            return self.testo(200, 'ok')

        r, c = q.get('r', ''), q.get('c', '')
        if not RE_STANZA.match(r):
            return self.testo(400, 'stanza non valida')
        if c not in ('st', 'ct'):
            return self.testo(400, 'canale non valido')
        file = os.path.join(LIVE, '%s.%s.jsonl' % (r, c))
        idf = os.path.join(LIVE, '%s.%s.id' % (r, c))

        def sessione():
            try:
                with open(idf, 'r') as f:
                    return f.read().strip()
            except OSError:
                return ''

        if post:
            with lucchetto:
                if 'nuova' in q:
                    if os.path.isfile(file):
                        if c == 'st' and os.path.getsize(file) > 0:
                            os.replace(file, os.path.join(REC, '%s_%s.jsonl' % (r, time.strftime('%Y%m%d_%H%M%S'))))
                            vecchi = sorted((os.path.join(REC, n) for n in os.listdir(REC) if n.endswith('.jsonl')),
                                            key=os.path.getmtime)
                            for p in vecchi[:max(0, len(vecchi) - MAX_REC)]:
                                os.remove(p)
                        else:
                            os.remove(file)
                    ident = uuid.uuid4().hex[:13]
                    with open(idf, 'w') as f:
                        f.write(ident)
                    open(file, 'wb').close()
                    return self.testo(200, json.dumps({'s': ident}))
                if not corpo:
                    return self.testo(400, 'corpo vuoto')
                if os.path.isfile(file) and os.path.getsize(file) > MAX_FILE:
                    return self.testo(507, 'canale pieno: avvia una nuova sessione')
                if not corpo.endswith(b'\n'):
                    corpo += b'\n'
                with open(file, 'ab') as f:
                    f.write(corpo)
                return self.testo(200, str(len(corpo)))

        try:
            o = int(q.get('o', '-1'))
            w = max(0, min(25, int(q.get('w', '15'))))
        except ValueError:
            return self.testo(400, 'parametri non validi')
        fine = time.time() + w
        while True:
            dim = os.path.getsize(file) if os.path.isfile(file) else 0
            if o < 0:
                o = dim
            if o > dim:
                o = 0
            if dim > o:
                with lucchetto:
                    with open(file, 'rb') as f:
                        f.seek(o)
                        dati = f.read(min(dim - o, MAX_RISPOSTA))
                ultimo = dati.rfind(b'\n')
                if ultimo >= 0:
                    dati = dati[:ultimo + 1]
                    testa = json.dumps({'o': o + len(dati), 's': sessione()}).encode() + b'\n'
                    return self.testo(200, testa + dati)
            if time.time() >= fine:
                return self.testo(200, json.dumps({'o': o, 's': sessione()}) + '\n')
            time.sleep(0.02)


def main():
    arg = sys.argv[1:]
    porta, https, apri = 8794, 0, None
    i = 0
    while i < len(arg):
        if arg[i] == '--https':
            https = int(arg[i + 1]); i += 2
        elif arg[i] == '--apri':
            apri = arg[i + 1]; i += 2
        else:
            porta = int(arg[i]); i += 1
    if apri is not None and not RE_STANZA.match(apri):
        sys.exit('[ERROR] stanza non valida: solo minuscole, cifre, - e _ (max 32)')

    srv = ThreadingHTTPServer(('0.0.0.0', porta), Gestore)
    srv.daemon_threads = True
    print('[DEV] vr3dtest su http://localhost:%d/  (relay: /api/relay.php)' % porta, flush=True)

    if https:
        import ssl
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import certs as certs_mod
        from pathlib import Path
        crt, key, _ca = certs_mod.prepara(Path(CERTS), stampa=lambda m: print(m.replace('[server]', '[DEV]'), flush=True))
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(str(crt), str(key))
        srv2 = ThreadingHTTPServer(('0.0.0.0', https), Gestore)
        srv2.daemon_threads = True
        srv2.socket = ctx.wrap_socket(srv2.socket, server_side=True)
        threading.Thread(target=srv2.serve_forever, daemon=True).start()
        INFO['https'] = https
        INFO['ip'] = certs_mod.indirizzi_lan()

        stanza = apri or 'prova'
        print('[DEV] --- dal telefono (stessa rete Wi-Fi) ---', flush=True)
        for ip in INFO['ip']:
            print('[DEV]   https://%s:%d/play.html?stanza=%s' % (ip, https, stanza), flush=True)
        print('[DEV] Al primo accesso Chrome avvisa del certificato: Avanzate -> Procedi.', flush=True)
        print('[DEV]   Per il Bluetooth della spada serve la CA installata: https://%s:%d/ca.crt' % (INFO['ip'][0], https), flush=True)
        print('[DEV] Se Windows chiede il permesso del firewall, concedilo per la rete PRIVATA.', flush=True)
        print('[DEV] Inquadra col telefono (lo stesso codice sta nella pagina della regia):', flush=True)
        qr_console(url_telefono(stanza))

    if apri is not None:
        import webbrowser
        url = 'http://localhost:%d/studio.html?stanza=%s' % (porta, apri)
        print('[DEV] apro la regia: ' + url, flush=True)
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    print('[DEV] Ctrl+C per fermare.', flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
