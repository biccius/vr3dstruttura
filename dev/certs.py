#!/usr/bin/env python3
"""
certs.py - CA locale + certificato server, con la sola libreria `cryptography`.

PERCHE' UNA CA E NON UN SOLO CERTIFICATO AUTOFIRMATO
Il server del Trainer genera un certificato autofirmato con openssl, e per
l'allenamento basta: si accetta l'avviso di Chrome ("Avanzate, Procedi") e da
li' in poi i sensori del telefono rispondono.

Web Bluetooth e' piu' schizzinoso. Con un certificato semplicemente ACCETTATO
a mano l'origine resta marcata come non sicura, e su alcune versioni di Chrome
su Android navigator.bluetooth non compare affatto oppure requestDevice()
fallisce subito. Installando invece la CA fra le credenziali del telefono,
l'origine diventa sicura per davvero e il problema sparisce.

Da qui le due parti:
  - una CA, creata una volta sola, che si scarica da /ca.crt e si installa sul
    telefono (Android: Impostazioni -> Sicurezza -> Crittografia e credenziali
    -> Installa certificato -> Certificato CA);
  - un certificato SERVER firmato da quella CA, rifatto ogni volta che gli
    indirizzi IP di questo PC cambiano - cosa che il router fa da solo, e che
    altrimenti si manifesta come un errore di Chrome che non dice perche'.

Niente openssl: `cryptography` e' una libreria Python e la installa il
launcher dentro il suo virtualenv, quindi non dipende da cosa c'e' nel PATH.
"""

import datetime
import ipaddress
import socket
from pathlib import Path

CA_GIORNI = 3650        # la CA la si installa una volta e si vuole scordarsela
SRV_GIORNI = 397        # il massimo che i browser accettano per un certificato server


def _cryptography():
    """Import ritardato, cosi' il messaggio d'errore e' utile."""
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.x509.oid import NameOID
        return x509, hashes, serialization, rsa, NameOID
    except ImportError:
        raise SystemExit(
            "[server] manca la libreria 'cryptography'.\n"
            "[server]   Di norma la installa launcher.bat nel suo virtualenv.\n"
            "[server]   A mano:  pip install cryptography\n"
            "[server]   Oppure lavora in chiaro:  launcher.bat 8000 http"
        )


def indirizzi_lan() -> list:
    """Tutti gli IPv4 con cui questo PC si affaccia sulla rete.

    Due fonti, perche' nessuna delle due basta da sola:
      - la socket UDP verso l'esterno da' la scheda che il sistema userebbe
        davvero, ed e' l'unica che sceglie giusto quando ce ne sono piu' d'una
        (VMware, Docker e WSL ne aggiungono ognuna la sua);
      - gethostbyname_ex() le elenca tutte, comprese quelle che la prima non
        vede, e serve perche' il telefono potrebbe passare da una di quelle.
    """
    trovati = []

    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        trovati.append(s.getsockname()[0])
    except OSError:
        pass
    finally:
        s.close()

    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ip not in trovati:
                trovati.append(ip)
    except OSError:
        pass

    # Gli indirizzi di loopback nel SAN ci vanno comunque, ma non vanno
    # mostrati come "apri questo dal telefono".
    utili = [ip for ip in trovati if not ip.startswith("127.")]
    return utili or ["127.0.0.1"]


def _scrivi(path: Path, dati: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(dati)


def _crea_ca(dir_certs: Path):
    x509, hashes, serialization, rsa, NameOID = _cryptography()

    chiave = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    nome = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "Lightsaber VR local CA"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Lightsaber VR"),
    ])
    ora = datetime.datetime.utcnow()
    cert = (
        x509.CertificateBuilder()
        .subject_name(nome)
        .issuer_name(nome)
        .public_key(chiave.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(ora - datetime.timedelta(days=1))
        .not_valid_after(ora + datetime.timedelta(days=CA_GIORNI))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(
            x509.KeyUsage(digital_signature=True, key_cert_sign=True, crl_sign=True,
                          content_commitment=False, key_encipherment=False,
                          data_encipherment=False, key_agreement=False,
                          encipher_only=False, decipher_only=False),
            critical=True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(chiave.public_key()),
                       critical=False)
        .sign(chiave, hashes.SHA256())
    )

    _scrivi(dir_certs / "ca.key.pem",
            chiave.private_bytes(serialization.Encoding.PEM,
                                 serialization.PrivateFormat.TraditionalOpenSSL,
                                 serialization.NoEncryption()))
    _scrivi(dir_certs / "ca.crt.pem", cert.public_bytes(serialization.Encoding.PEM))
    return cert, chiave


def _carica_ca(dir_certs: Path):
    x509, hashes, serialization, rsa, NameOID = _cryptography()
    cert = x509.load_pem_x509_certificate((dir_certs / "ca.crt.pem").read_bytes())
    chiave = serialization.load_pem_private_key((dir_certs / "ca.key.pem").read_bytes(),
                                                password=None)
    return cert, chiave


def _crea_server(dir_certs: Path, ca_cert, ca_key, nomi: list, ip_list: list):
    x509, hashes, serialization, rsa, NameOID = _cryptography()

    chiave = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    principale = ip_list[0] if ip_list else "127.0.0.1"

    san = [x509.DNSName(n) for n in nomi]
    for ip in ip_list:
        try:
            san.append(x509.IPAddress(ipaddress.ip_address(ip)))
        except ValueError:
            pass

    ora = datetime.datetime.utcnow()
    cert = (
        x509.CertificateBuilder()
        .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, principale)]))
        .issuer_name(ca_cert.subject)
        .public_key(chiave.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(ora - datetime.timedelta(days=1))
        .not_valid_after(ora + datetime.timedelta(days=SRV_GIORNI))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.SubjectAlternativeName(san), critical=False)
        .add_extension(
            x509.ExtendedKeyUsage([x509.ObjectIdentifier("1.3.6.1.5.5.7.3.1")]),
            critical=False)
        .sign(ca_key, hashes.SHA256())
    )

    _scrivi(dir_certs / "server.key.pem",
            chiave.private_bytes(serialization.Encoding.PEM,
                                 serialization.PrivateFormat.TraditionalOpenSSL,
                                 serialization.NoEncryption()))
    _scrivi(dir_certs / "server.crt.pem", cert.public_bytes(serialization.Encoding.PEM))
    return cert


def prepara(dir_certs: Path, stampa=print):
    """Garantisce CA + certificato server validi per gli IP di ADESSO.

    Ritorna (percorso_cert_server, percorso_chiave_server, percorso_ca).
    """
    dir_certs.mkdir(parents=True, exist_ok=True)
    ca_crt = dir_certs / "ca.crt.pem"
    ca_key = dir_certs / "ca.key.pem"
    srv_crt = dir_certs / "server.crt.pem"
    srv_key = dir_certs / "server.key.pem"
    impronta = dir_certs / "server.san.txt"

    if ca_crt.exists() and ca_key.exists():
        ca, chiave_ca = _carica_ca(dir_certs)
    else:
        stampa("[server] creo la CA locale (una volta sola)...")
        ca, chiave_ca = _crea_ca(dir_certs)
        stampa(f"[server]   {ca_crt.name} - installala sul telefono per avere Web Bluetooth")

    host = socket.gethostname()
    nomi = ["localhost", host]
    if "." not in host:
        nomi.append(host + ".local")
    ips = indirizzi_lan() + ["127.0.0.1"]

    atteso = ",".join(nomi + ips)
    vecchio = ""
    if impronta.exists():
        try:
            vecchio = impronta.read_text(encoding="utf-8-sig").strip()
        except OSError:
            vecchio = ""

    if not (srv_crt.exists() and srv_key.exists()) or vecchio != atteso:
        if vecchio and vecchio != atteso:
            # L'indirizzo lo assegna il router e cambia da solo. Un certificato
            # fatto per il vecchio IP dal telefono viene rifiutato, e l'errore
            # di Chrome non dice perche': tanto vale rifarlo qui, subito.
            stampa("[server] gli indirizzi di questo PC sono cambiati: rifaccio il certificato server")
            stampa(f"[server]   prima: {vecchio}")
            stampa(f"[server]   ora:   {atteso}")
        else:
            stampa("[server] creo il certificato server firmato dalla CA...")
        _crea_server(dir_certs, ca, chiave_ca, nomi, ips)
        impronta.write_text(atteso, encoding="utf-8")
        stampa(f"[server]   valido per: {atteso}")

    return srv_crt, srv_key, ca_crt
