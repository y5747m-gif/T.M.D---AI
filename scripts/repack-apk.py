#!/usr/bin/env python3
"""ASO — inject the current web assets into the existing APKs and re-sign (v2).

The phone APKs are plain WebView shells: their whole UI lives in
assets/*. Injecting fresh repo files + same-length binary colour swaps
(gold -> abyss teal in compiled res/arsc) and re-signing with APK
Signature Scheme v2 keeps the apps installable without an Android SDK.

Usage:
  python3 scripts/repack-apk.py [apk ...]     (defaults: Aso-AI.apk Aso-AI-Control.apk)

Key/cert (signing/): regenerate once with scripts/generate-signing-key.py
if missing. Signing always uses RSA PKCS#1 v1.5 + SHA-256 (alg 0x0103).
The script self-verifies digest + signature after writing.
"""
import hashlib
import io
import pathlib
import struct
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
KEY_PATH = ROOT / "signing" / "aso-signing-key.pem"
CERT_PATH = ROOT / "signing" / "aso-signing-cert.der"

# repo file -> assets/ entry inside the APK
INJECTIONS = {
    "floating-assistant.css": "assets/floating-assistant.css",
    "floating-assistant.js": "assets/floating-assistant.js",
    "images/aso-bubble-icon.svg": "assets/aso-bubble-icon.svg",
    "images/aura-bubble-logo.svg": "assets/aura-bubble-logo.svg",
    "android-app/app/src/main/android-web/assistant.html": "assets/assistant.html",
}

# same-length binary colour swaps (AARRGGBB little-endian ints) in compiled
# resources: gold ramp -> abyss teal ramp
COLOR_SWAPS = {
    "#E8C766": "#19F0C3", "#C9A227": "#12A986", "#D9AA4A": "#0E9F7A",
    "#F3D18B": "#7CFFB2", "#DCAE50": "#2BE8D6", "#8A6D1F": "#0B7A6B",
    "#F0D695": "#8FE8D2", "#FFF6DA": "#D8FFF2", "#D9B45C": "#12A986",
    "#B58B4E": "#0E9F7A", "#ECD4A0": "#19F0C3", "#FFF1C9": "#B8FFE4",
    "#D7B67C": "#2BE8D6", "#F6E3AE": "#B8FFE4",
}

SIG_ALG = 0x0103  # RSASSA-PKCS1-v1_5 with SHA-256
V2_PAIR_ID = 0x7109871A
CHUNK = 1024 * 1024


def argb(hexcol):
    return struct.pack("<I", 0xFF000000 | int(hexcol[1:], 16))


def lp(b: bytes) -> bytes:
    return struct.pack("<I", len(b)) + b


def lp_seq(items) -> bytes:
    return lp(b"".join(lp(i) for i in items))


def content_digest(data: bytes) -> bytes:
    chunk_digests = []
    for i in range(0, len(data), CHUNK):
        chunk = data[i:i + CHUNK]
        chunk_digests.append(
            hashlib.sha256(b"\xa5" + struct.pack("<I", len(chunk)) + chunk).digest())
    h = hashlib.sha256()
    h.update(b"\x5a" + struct.pack("<I", len(chunk_digests)))
    for d in chunk_digests:
        h.update(d)
    return h.digest()


def build_unsigned(apk_path: pathlib.Path) -> bytes:
    src = zipfile.ZipFile(apk_path)
    buf = io.BytesIO()
    out = zipfile.ZipFile(buf, "w")
    injected = {v: (ROOT / k).read_bytes() for k, v in INJECTIONS.items()}
    for info in src.infolist():
        data = injected.get(info.filename, src.read(info.filename))
        if info.filename in injected:
            print(f"  injected {info.filename} ({len(data)} bytes)")
        if info.filename.startswith("res/") or info.filename == "resources.arsc":
            for gold, teal in COLOR_SWAPS.items():
                n = data.count(argb(gold))
                if n:
                    data = data.replace(argb(gold), argb(teal))
                    print(f"  recoloured {gold}->{teal} x{n} in {info.filename}")
        zi = zipfile.ZipInfo(info.filename, date_time=info.date_time)
        zi.compress_type = info.compress_type
        zi.external_attr = info.external_attr
        zi.internal_attr = info.internal_attr
        zi.create_system = info.create_system
        out.writestr(zi, data)
    out.close()
    src.close()
    return buf.getvalue()


def sign_v2(unsigned: bytes, private_key, cert_der: bytes) -> bytes:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding

    digest = content_digest(unsigned)
    digests_block = lp_seq([struct.pack("<I", SIG_ALG) + lp(digest)])
    certs_block = lp_seq([cert_der])
    attrs_block = lp(b"")
    signed_data = digests_block + certs_block + attrs_block
    signature = private_key.sign(signed_data, padding.PKCS1v15(), hashes.SHA256())
    signatures_block = lp_seq([struct.pack("<I", SIG_ALG) + lp(signature)])
    pubkeys_block = lp(b"")
    v2_value = lp(signed_data) + lp(signatures_block) + lp(pubkeys_block)
    pair = struct.pack("<Q", len(v2_value) + 4) + struct.pack("<I", V2_PAIR_ID) + v2_value
    size_field = len(pair) + 24
    block = (struct.pack("<Q", size_field) + pair
             + struct.pack("<Q", size_field) + b"APK Sig Block 42")
    return block


def insert_block(unsigned: bytes, block: bytes) -> bytes:
    eocd_pos = unsigned.rfind(b"PK\x05\x06")
    assert eocd_pos > 0, "EOCD not found"
    cd_offset, = struct.unpack_from("<I", unsigned, eocd_pos + 16)
    final = bytearray(unsigned[:cd_offset] + block + unsigned[cd_offset:])
    new_eocd = final.rfind(b"PK\x05\x06")
    struct.pack_into("<I", final, new_eocd + 16, cd_offset + len(block))
    return bytes(final)


def verify(final: bytes) -> None:
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.exceptions import InvalidSignature

    magic = b"APK Sig Block 42"
    magic_pos = final.rfind(magic)
    assert magic_pos > 0, "signing block magic not found"
    block_end = magic_pos + len(magic)
    size2, = struct.unpack_from("<Q", final, magic_pos - 8)
    block_start = block_end - (size2 + 8)
    size1, = struct.unpack_from("<Q", final, block_start)
    assert size1 == size2, "signing block size fields mismatch"
    assert struct.unpack_from("<Q", final, block_start)[0] + 8 == block_end - block_start

    # parse the v2 pair
    pos = block_start + 8
    pair_len, pair_id = struct.unpack_from("<QI", final, pos)
    assert pair_id == V2_PAIR_ID, f"unexpected pair id {pair_id:#x}"
    vpos = pos + 12
    vend = vpos + pair_len - 4

    def read_lp(p):
        n, = struct.unpack_from("<I", final, p)
        return final[p + 4:p + 4 + n], p + 4 + n

    signed_data, vpos = read_lp(vpos)
    signatures_block, vpos = read_lp(vpos)
    _, vpos = read_lp(vpos)
    assert vpos == vend, "v2 value parse overrun"

    def parse_seq(blob):
        # blob is the content of an LP-wrapped sequence: concat of LP items
        items = []
        p = 0
        while p < len(blob):
            n, = struct.unpack_from("<I", blob, p)
            items.append(blob[p + 4:p + 4 + n])
            p += 4 + n
        return items

    # strip block + fix EOCD offset -> unsigned equivalent, recompute digest
    stripped = bytearray(final[:block_start] + final[block_end:])
    eocd_pos = bytes(stripped).rfind(b"PK\x05\x06")
    cd_off, = struct.unpack_from("<I", stripped, eocd_pos + 16)
    struct.pack_into("<I", stripped, eocd_pos + 16, cd_off - (block_end - block_start))
    expected = content_digest(bytes(stripped))

    # digests section
    p = 0

    def blob_lp(bts, p):
        n, = struct.unpack_from("<I", bts, p)
        return bts[p + 4:p + 4 + n], p + 4 + n

    digests_blob, p = blob_lp(signed_data, p)
    certs_blob, p = blob_lp(signed_data, p)
    digest_entries = parse_seq(digests_blob)
    assert len(digest_entries) == 1
    alg_id, = struct.unpack_from("<I", digest_entries[0], 0)
    assert alg_id == SIG_ALG
    stored_digest = digest_entries[0][8:]
    assert stored_digest == expected, "content digest mismatch"

    certs = parse_seq(certs_blob)
    assert len(certs) == 1
    cert = x509.load_der_x509_certificate(certs[0])
    pub = cert.public_key()
    assert pub.public_numbers().n == _load_key().public_key().public_numbers().n, \
        "cert does not match signing key"

    signatures_seq, _ = blob_lp(signatures_block, 0)
    sig_entries = parse_seq(signatures_seq)
    assert len(sig_entries) == 1
    sig_alg, = struct.unpack_from("<I", sig_entries[0], 0)
    assert sig_alg == SIG_ALG
    signature = sig_entries[0][8:]
    try:
        pub.verify(signature, signed_data, padding.PKCS1v15(), hashes.SHA256())
    except InvalidSignature:
        raise AssertionError("RSA signature verification FAILED")
    print("  VERIFY OK: digest + RSA-SHA256 signature + cert/key match")


def _load_key():
    from cryptography.hazmat.primitives import serialization
    return serialization.load_pem_private_key(KEY_PATH.read_bytes(), password=None)


def repack(apk_path: pathlib.Path) -> None:
    print(f"== {apk_path.name}")
    unsigned = build_unsigned(apk_path)
    cert_der = CERT_PATH.read_bytes()
    block = sign_v2(unsigned, _load_key(), cert_der)
    final = insert_block(unsigned, block)
    verify(final)
    apk_path.write_bytes(final)
    print(f"  wrote {apk_path.name}: {len(final)} bytes")
    print(f"  sha256 {hashlib.sha256(final).hexdigest()}")


def main(argv):
    if not KEY_PATH.exists() or not CERT_PATH.exists():
        print("signing key/cert missing — run scripts/generate-signing-key.py first",
              file=sys.stderr)
        return 2
    targets = [pathlib.Path(a) for a in argv[1:]] or [
        ROOT / "Aso-AI.apk", ROOT / "Aso-AI-Control.apk"]
    for t in targets:
        repack(t if t.is_absolute() else ROOT / t)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
