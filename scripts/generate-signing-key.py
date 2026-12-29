#!/usr/bin/env python3
"""Generate the ASO APK signing key + self-signed certificate (once).

Writes signing/aso-signing-key.pem and signing/aso-signing-cert.{pem,der}.
Run only if signing/ is missing — never regenerate casually: every
installed APK must keep being signed with THIS key so updates install
over previous ones. Losing it forces a one-time uninstall/reinstall.
"""
import datetime
import pathlib

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "signing"


def main():
    OUT.mkdir(exist_ok=True)
    key_path = OUT / "aso-signing-key.pem"
    if key_path.exists():
        # REUSE the existing key: updates must keep one signature identity.
        key = serialization.load_pem_private_key(key_path.read_bytes(), password=None)
        print("reusing existing signing key")
    else:
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([
        x509.NameAttribute(NameOID.COUNTRY_NAME, "FR"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "ASO Octopus Arms"),
        x509.NameAttribute(NameOID.COMMON_NAME, "ASO Octopus Arms"),
    ])
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(datetime.datetime(2020, 1, 1, tzinfo=datetime.timezone.utc))
        .not_valid_after(datetime.datetime(2045, 1, 1, tzinfo=datetime.timezone.utc))
        .sign(key, hashes.SHA256())
    )
    key_pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    (OUT / "aso-signing-key.pem").write_bytes(key_pem)
    (OUT / "aso-signing-cert.pem").write_bytes(
        cert.public_bytes(serialization.Encoding.PEM))
    (OUT / "aso-signing-cert.der").write_bytes(
        cert.public_bytes(serialization.Encoding.DER))
    print("wrote signing/aso-signing-key.pem")
    print("wrote signing/aso-signing-cert.pem")
    print("wrote signing/aso-signing-cert.der")


if __name__ == "__main__":
    main()
