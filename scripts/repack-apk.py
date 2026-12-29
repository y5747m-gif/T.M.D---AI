#!/usr/bin/env python3
"""ASO — inject the current web assets into the existing APKs and re-sign (v2).

The phone APKs are plain WebView shells: their whole UI lives in
assets/*. Injecting fresh repo files + binary patches (gold -> abyss
teal colours, manifest version bump), regenerating the launcher icon
drawables as real octopus vectors (scripts/octopus_vector.py, geometry
taken from the website mark in favicon.svg), zipaligning stored
entries (resources.arsc must sit on a 4-byte boundary or Android
rejects the package as invalid), and re-signing with APK Signature
Scheme v2 keeps the apps installable without an Android SDK.

Usage:
  python3 scripts/repack-apk.py [apk ...]     (defaults: Aso-AI.apk Aso-AI-Control.apk)

Key/cert (signing/): regenerate once with scripts/generate-signing-key.py
if missing (it reuses an existing key). Signing uses RSA PKCS#1 v1.5 +
SHA-256 (alg 0x103). The script self-verifies digest + signature after
writing, using an independent section-streaming verifier.
"""
import base64
import hashlib
import io
import pathlib
import struct
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
KEY_PATH = ROOT / "signing" / "aso-signing-key.pem"
CERT_PATH = ROOT / "signing" / "aso-signing-cert.der"

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import octopus_vector  # noqa: E402

VERSION_CODE = 13
VERSION_NAME = "2.5.4"
OLD_VERSION_NAME = "2.5.3"

# repo file -> assets/ entry inside the APK
INJECTIONS = {
    "floating-assistant.css": "assets/floating-assistant.css",
    "floating-assistant.js": "assets/floating-assistant.js",
    "images/aso-bubble-icon.svg": "assets/aso-bubble-icon.svg",
    "images/aura-bubble-logo.svg": "assets/aura-bubble-logo.svg",
    "android-app/app/src/main/android-web/assistant.html": "assets/assistant.html",
}

# same-length binary colour swaps (AARRGGBB little-endian ints) in compiled
# resources: gold ramp -> abyss teal ramp (belt-and-braces for any entry
# not regenerated below; includes the old gradient mid-stop #EFD284 that
# the previous table missed, which left a yellow stop in the launcher icon)
COLOR_SWAPS = {
    "#E8C766": "#19F0C3", "#C9A227": "#12A986", "#D9AA4A": "#0E9F7A",
    "#F3D18B": "#7CFFB2", "#DCAE50": "#2BE8D6", "#8A6D1F": "#0B7A6B",
    "#F0D695": "#8FE8D2", "#FFF6DA": "#D8FFF2", "#D9B45C": "#12A986",
    "#B58B4E": "#0E9F7A", "#ECD4A0": "#19F0C3", "#FFF1C9": "#B8FFE4",
    "#D7B67C": "#2BE8D6", "#F6E3AE": "#B8FFE4", "#EFD284": "#109676",
}

# Launcher/notification drawables are regenerated from the website
# octopus mark (scripts/octopus_vector.py) instead of byte-patched:
#   res/Qr.xml  adaptive-icon foreground (108dp), dome = gradient res
#               referenced by the original file (read back dynamically)
#   res/NQ.xml  app-logo drawable (72dp), same treatment
#   res/vO.xml  notification icon (24dp), white silhouette
#   res/Fd.xml  dome gradient for Qr, res/71.xml dome gradient for NQ
#   res/RV.xml  backdrop gradient referenced by res/0w.xml (untouched)
GENERATED_GRADIENTS = ("res/Fd.xml", "res/71.xml", "res/RV.xml")

SIG_ALG = 0x0103  # RSASSA-PKCS1-v1_5 with SHA-256
V2_PAIR_ID = 0x7109871A
CHUNK = 1024 * 1024


def argb(hexcol):
    return struct.pack("<I", 0xFF000000 | int(hexcol[1:], 16))


def lp(b: bytes) -> bytes:
    return struct.pack("<I", len(b)) + b


def lp_seq(items) -> bytes:
    return lp(b"".join(lp(i) for i in items))


# ---------------- binary manifest patching ----------------
def _pool_strings(data):
    """Return (strings, utf8_flag) of the first string-pool chunk."""
    off = 8
    while off + 8 <= len(data):
        ctype, _hsize, size = struct.unpack_from("<HHI", data, off)
        if ctype == 1 and size >= 28:
            scount, _sc, flags, strings_start, _ss = struct.unpack_from(
                "<IIIII", data, off + 8)
            utf8 = bool(flags & 0x100)
            offsets = [struct.unpack_from("<I", data, off + 28 + 4 * i)[0]
                       for i in range(scount)]
            base = off + strings_start
            out = []
            for so in offsets:
                p = base + so
                if utf8:
                    def u8(p):
                        n = data[p]
                        return (n, p + 1) if n < 0x80 else (((n & 0x7F) << 8) | data[p + 1], p + 2)
                    _, p = u8(p)
                    blen, p = u8(p)
                    out.append(data[p:p + blen].decode("utf-8", "ignore"))
                else:
                    n = struct.unpack_from("<H", data, p)[0]
                    p += 2
                    if n & 0x8000:
                        n = ((n & 0x7FFF) << 16) | struct.unpack_from("<H", data, p)[0]
                        p += 2
                    out.append(data[p:p + 2 * n].decode("utf-16-le", "ignore"))
            return out, utf8
        if size == 0:
            break
        off += size
    return [], True


def patch_manifest(data: bytes) -> bytes:
    """Bump versionCode/versionName in the binary manifest (same length)."""
    pool, _utf8 = _pool_strings(data)
    assert "versionCode" in pool and "manifest" in pool, "manifest pool unexpected"

    out = bytearray(data)
    patched_code = False
    off = 8
    while off + 8 <= len(data):
        ctype, _hsize, size = struct.unpack_from("<HHI", data, off)
        if ctype == 258:  # RES_XML_START_ELEMENT_TYPE
            name_idx, = struct.unpack_from("<I", data, off + 20)
            attr_start, attr_size, attr_count = struct.unpack_from("<HHH", data, off + 24)
            if pool[name_idx] == "manifest":
                abase = off + 16 + attr_start
                for i in range(attr_count):
                    aoff = abase + i * attr_size
                    _ns, nm = struct.unpack_from("<II", data, aoff)
                    if pool[nm] == "versionCode":
                        _ts, _r0, dtype = struct.unpack_from("<HBB", data, aoff + 12)
                        assert dtype == 0x10, "versionCode is not a typed int"
                        struct.pack_into("<I", out, aoff + 16, VERSION_CODE)
                        patched_code = True
        if size == 0:
            break
        off += size
    assert patched_code, "versionCode attribute not patched"

    hits = 0
    for enc in ("utf-8", "utf-16-le"):
        old = OLD_VERSION_NAME.encode(enc)
        new = VERSION_NAME.encode(enc)
        if len(old) != len(new):
            continue
        c = bytes(out).count(old)
        if c:
            out = bytearray(bytes(out).replace(old, new))
            hits += c
        else:
            # already bumped by an earlier run: re-running must stay safe
            hits += bytes(out).count(new)
    assert hits == 1, f"versionName replacements: {hits}"
    print(f"  manifest bumped -> versionCode {VERSION_CODE}, versionName {VERSION_NAME}")
    return bytes(out)


def generated_icon(entry_name: str, original: bytes) -> bytes:
    """Regenerate one launcher drawable from the website octopus mark."""
    if entry_name == "res/Qr.xml":
        ref = octopus_vector.find_fill_reference(original)
        print(f"  launcher foreground -> green octopus (108, dome gradient {ref:#x})")
        return octopus_vector.build_launcher_foreground(108, ref)
    if entry_name == "res/NQ.xml":
        ref = octopus_vector.find_fill_reference(original)
        print(f"  app logo -> green octopus (72, dome gradient {ref:#x})")
        return octopus_vector.build_launcher_foreground(72, ref)
    if entry_name == "res/vO.xml":
        print("  notification icon -> white octopus silhouette (24)")
        return octopus_vector.build_notification_icon()
    if entry_name == "res/Fd.xml":
        start, end = octopus_vector.dome_gradient_coords(108)
        print("  dome gradient (108) -> abyss teal ramp")
        return octopus_vector.build_gradient(octopus_vector.DOME_STOPS, start, end)
    if entry_name == "res/71.xml":
        start, end = octopus_vector.dome_gradient_coords(72)
        print("  dome gradient (72) -> abyss teal ramp")
        return octopus_vector.build_gradient(octopus_vector.DOME_STOPS, start, end)
    if entry_name == "res/RV.xml":
        print("  backdrop gradient -> deep abyss green")
        return octopus_vector.build_gradient(
            octopus_vector.BG_STOPS, (0, 0), (0, 108))
    raise KeyError(entry_name)


GENERATED_ICONS = {"res/Qr.xml", "res/NQ.xml", "res/vO.xml"} | set(GENERATED_GRADIENTS)

# zipalign: stored entries (resources.arsc) must start on a 4-byte
# boundary inside the zip. Python's writestr drops the alignment extra
# field AGP originally wrote, which left Aso-AI-Control.apk's
# resources.arsc at offset %4 == 3 — Android then rejects the package
# ("App not installed as the package appears to be invalid").
ALIGN_EXTRA_TAG = 0xD935


def _alignment_extra(data_offset: int) -> bytes:
    pad = (-data_offset) % 4
    if pad == 0:
        return b""
    extra_len = pad + 4  # 4-byte extra-field header + at least 1 data byte
    return struct.pack("<HH", ALIGN_EXTRA_TAG, extra_len - 4) + b"\x00" * (extra_len - 4)


# ---------------- v1 (JAR) signing ----------------
# Dual-signing like AGP/apksigner defaults: v1 (META-INF/MANIFEST.MF +
# CERT.SF + CERT.RSA PKCS#7) alongside the v2 block, so every verifier
# generation (and strict OEM installers) accepts the package.
V1_SIG_FILES = ("META-INF/MANIFEST.MF", "META-INF/CERT.SF", "META-INF/CERT.RSA")


def _fold(line: bytes) -> bytes:
    """JAR manifest line folding: max 72 bytes/line, continuation = CRLF+SP."""
    out = b""
    while len(line) > 72:
        out += line[:72] + b"\r\n"
        line = b" " + line[72:]
    return out + line + b"\r\n"


def _sha256_b64(data: bytes) -> str:
    return base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")


def v1_signature_files(items, cert, private_key):
    """items: [(name, data), ...] final entry contents (sig files excluded).

    Returns [(name, bytes)] for MANIFEST.MF / CERT.SF / CERT.RSA.
    SF per-entry digests cover the manifest section bytes exactly as
    written (attribute lines, without the blank separator line).
    """
    manifest = _fold(b"Manifest-Version: 1.0") + _fold(b"Created-By: ASO repack") + b"\r\n"
    sections = {}
    for name, data in items:
        section = (_fold(f"Name: {name}".encode("utf-8"))
                   + _fold(f"SHA256-Digest: {_sha256_b64(data)}".encode("ascii")))
        sections[name] = section
        manifest += section + b"\r\n"
    sf = (_fold(b"Signature-Version: 1.0")
          + _fold(b"Created-By: ASO repack")
          + _fold(f"SHA256-Digest-Manifest: {_sha256_b64(manifest)}".encode("ascii"))
          + _fold(b"X-Digest-Algorithms: SHA256")
          + b"\r\n")
    for name, section in sections.items():
        sf += (_fold(f"Name: {name}".encode("utf-8"))
               + _fold(f"SHA256-Digest: {_sha256_b64(section)}".encode("ascii"))
               + b"\r\n")
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.serialization import pkcs7

    signature = (pkcs7.PKCS7SignatureBuilder()
                 .set_data(sf)
                 .add_signer(cert, private_key, hashes.SHA256())
                 .sign(serialization.Encoding.DER,
                       [pkcs7.PKCS7Options.Binary,
                        pkcs7.PKCS7Options.DetachedSignature]))
    return [("META-INF/MANIFEST.MF", manifest),
            ("META-INF/CERT.SF", sf),
            ("META-INF/CERT.RSA", signature)]


def _load_cert():
    from cryptography import x509
    return x509.load_der_x509_certificate(CERT_PATH.read_bytes())


# ---------------- zip rebuild ----------------
def build_unsigned(apk_path: pathlib.Path) -> bytes:
    src = zipfile.ZipFile(apk_path)
    transformed = []  # (source ZipInfo, final bytes)
    injected = {v: (ROOT / k).read_bytes() for k, v in INJECTIONS.items()}
    for info in src.infolist():
        if info.filename in V1_SIG_FILES:
            continue  # regenerated below from the final entry contents
        data = injected.get(info.filename, src.read(info.filename))
        if info.filename in injected:
            print(f"  injected {info.filename} ({len(data)} bytes)")
        if info.filename == "AndroidManifest.xml":
            data = patch_manifest(data)
        if info.filename in GENERATED_ICONS:
            data = generated_icon(info.filename, data)
        if info.filename.startswith("res/") or info.filename == "resources.arsc":
            for gold, teal in COLOR_SWAPS.items():
                n = data.count(argb(gold))
                if n:
                    data = data.replace(argb(gold), argb(teal))
                    print(f"  recoloured {gold}->{teal} x{n} in {info.filename}")
        transformed.append((info, data))
    src.close()

    sig_items = v1_signature_files(
        [(info.filename, data) for info, data in transformed],
        _load_cert(), _load_key())
    print(f"  v1 signature files regenerated ({len(sig_items)} entries)")
    first_date = transformed[0][0].date_time
    sig_entries = []
    for name, data in sig_items:
        zi = zipfile.ZipInfo(name, date_time=first_date)
        zi.compress_type = zipfile.ZIP_DEFLATED
        sig_entries.append((zi, data))
    # AGP order: signature files right after the other META-INF entries.
    insert_at = 0
    while (insert_at < len(transformed)
           and transformed[insert_at][0].filename.startswith("META-INF/")):
        insert_at += 1
    transformed[insert_at:insert_at] = sig_entries

    buf = io.BytesIO()
    out = zipfile.ZipFile(buf, "w")
    for info, data in transformed:
        zi = zipfile.ZipInfo(info.filename, date_time=info.date_time)
        zi.compress_type = info.compress_type
        zi.external_attr = info.external_attr
        zi.internal_attr = info.internal_attr
        zi.create_system = info.create_system
        zi.create_version = info.create_version
        zi.extract_version = info.extract_version
        zi.comment = info.comment
        if zi.compress_type == zipfile.ZIP_STORED:
            # local header: 30 bytes + filename + extra; data must follow
            # on a 4-byte boundary (zipalign rule for stored entries).
            data_offset = (buf.tell() + 30
                           + len(info.filename.encode("utf-8"))
                           + len(zi.extra))
            zi.extra = _alignment_extra(data_offset)
            if zi.extra:
                print(f"  zipaligned {info.filename} (extra {len(zi.extra)}B)")
        out.writestr(zi, data)
    out.close()
    return buf.getvalue()


# ---------------- v2 signing ----------------
def content_digest_streaming(segments) -> bytes:
    """Content digest exactly as apksig computes it
    (ApkSigningBlockUtils.computeOneMbChunkContentDigests):

    each *segment* is split into consecutive 1 MiB chunks (the chunking
    resets at segment boundaries; empty segments produce no chunks);
    each chunk digest is SHA-256(0xA5 || uint32le(len) || chunk); the
    result is SHA-256(0x5A || uint32le(chunkCount) || chunkDigests...).
    The three segments are: contents before the signing block, the
    central directory, and the EOCD record with its CD offset pointing
    at the start of the (absent) signing block.
    """
    chunk_digests = []
    for seg in segments:
        for off in range(0, len(seg), CHUNK):
            chunk = seg[off:off + CHUNK]
            chunk_digests.append(hashlib.sha256(
                b"\xa5" + struct.pack("<I", len(chunk)) + chunk).digest())
    h = hashlib.sha256()
    h.update(b"\x5a" + struct.pack("<I", len(chunk_digests)))
    for d in chunk_digests:
        h.update(d)
    return h.digest()


def _unsigned_sections(data: bytes):
    """Split an unsigned APK into the three verifier segments."""
    eocd_pos = data.rfind(b"PK\x05\x06")
    assert eocd_pos > 0, "EOCD not found"
    cd_size, cd_off = struct.unpack_from("<II", data, eocd_pos + 12)
    return [data[:cd_off], data[cd_off:cd_off + cd_size], data[eocd_pos:]]


def content_digest(data: bytes) -> bytes:
    return content_digest_streaming(_unsigned_sections(data))


def sign_v2(unsigned: bytes, private_key, cert_der: bytes) -> bytes:
    """Build the APK Signature Scheme v2 signing block, byte-compatible
    with apksig's V2SchemeSigner:

        pair value = lp(signers)
        signers    = lp(signerBlock)
        signerBlock = lp(signedData) + lp(signatures) + lp(publicKey)
        signedData  = lp(digests) + lp(certificates)
                      + lp(additionalAttributes) + lp("")

    where each sequence is concatenated length-prefixed entries and
    lp(x) is a little-endian uint32 length prefix. (An earlier version
    of this script omitted the signers wrapping and shipped an empty
    public-key element — apksigner rejects that as "Malformed signer
    block", which is exactly the on-device install failure.)
    """
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    digest = content_digest(unsigned)
    spki = (x509.load_der_x509_certificate(cert_der)
            .public_key()
            .public_bytes(serialization.Encoding.DER,
                          serialization.PublicFormat.SubjectPublicKeyInfo))
    digests_seq = lp(struct.pack("<I", SIG_ALG) + lp(digest))
    certs_seq = lp(cert_der)
    signed_data = lp(digests_seq) + lp(certs_seq) + lp(b"") + lp(b"")
    signature = private_key.sign(signed_data, padding.PKCS1v15(), hashes.SHA256())
    signatures_seq = lp(struct.pack("<I", SIG_ALG) + lp(signature))
    signer_block = lp(signed_data) + lp(signatures_seq) + lp(spki)
    v2_value = lp(lp(signer_block))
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


# ---------------- independent verification (AOSP-style) ----------------
def verify(final: bytes) -> None:
    from cryptography import x509
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding

    eocd_pos = final.rfind(b"PK\x05\x06")
    assert eocd_pos > 0, "EOCD not found"
    cd_size, = struct.unpack_from("<I", final, eocd_pos + 12)
    cd_offset, = struct.unpack_from("<I", final, eocd_pos + 16)

    magic_pos = cd_offset - 16
    assert final[magic_pos:magic_pos + 16] == b"APK Sig Block 42", "signing magic missing"
    size2, = struct.unpack_from("<Q", final, magic_pos - 8)
    block_size = size2 + 8
    block_start = cd_offset - block_size
    size1, = struct.unpack_from("<Q", final, block_start)
    assert size1 == size2, "signing block size fields mismatch"

    # --- content digest over sections (prefix + CD + patched EOCD tail) ---
    eocd = bytearray(final[eocd_pos:])
    struct.pack_into("<I", eocd, 16, cd_offset - block_size)
    expected = content_digest_streaming([
        final[:block_start],
        final[cd_offset:cd_offset + cd_size],
        bytes(eocd),
    ])

    # --- parse pairs ---
    pos = block_start + 8
    pairs_end = magic_pos - 8
    v2_value = None
    while pos < pairs_end:
        pair_len, pair_id = struct.unpack_from("<QI", final, pos)
        if pair_id == V2_PAIR_ID:
            v2_value = final[pos + 12:pos + 8 + pair_len]
        pos += 8 + pair_len
    assert v2_value is not None, "v2 pair not found"

    def read_lp(blob, p):
        n, = struct.unpack_from("<I", blob, p)
        return blob[p + 4:p + 4 + n], p + 4 + n

    def parse_seq(blob):
        items, q = [], 0
        while q < len(blob):
            n, = struct.unpack_from("<I", blob, q)
            items.append(blob[q + 4:q + 4 + n])
            q += 4 + n
        return items

    # Correct apksig layout: value = lp(signers), signers = lp(signerBlock),
    # signerBlock = lp(signedData) + lp(signatures) + lp(publicKey).
    signers_seq, vp = read_lp(v2_value, 0)
    assert vp == len(v2_value), "v2 value parse overrun"
    signer_block, sp2 = read_lp(signers_seq, 0)
    assert sp2 == len(signers_seq), "expected exactly one signer"
    signed_data, hp = read_lp(signer_block, 0)
    signatures_blob, hp = read_lp(signer_block, hp)
    spki, hp = read_lp(signer_block, hp)
    assert hp == len(signer_block), "signer block parse overrun"

    digests_blob, sp = read_lp(signed_data, 0)
    certs_blob, sp = read_lp(signed_data, sp)
    attrs_blob, sp = read_lp(signed_data, sp)
    trailing, sp = read_lp(signed_data, sp)
    assert sp == len(signed_data), "signed-data parse overrun"
    assert attrs_blob == b"" and trailing == b"", "unexpected signed-data attributes"

    digest_entries = parse_seq(digests_blob)
    assert len(digest_entries) == 1
    alg_id, = struct.unpack_from("<I", digest_entries[0], 0)
    assert alg_id == SIG_ALG, f"digest alg {alg_id:#x}"
    stored_digest, = struct.unpack_from("<I", digest_entries[0], 4)
    assert struct.unpack_from("<I", digest_entries[0], 4)[0] == len(expected)
    assert digest_entries[0][8:] == expected, "content digest mismatch"

    certs = parse_seq(certs_blob)
    assert len(certs) == 1
    cert = x509.load_der_x509_certificate(certs[0])
    pub = cert.public_key()
    key = _load_key()
    assert pub.public_numbers().n == key.public_key().public_numbers().n, \
        "cert does not match signing key"

    from cryptography.hazmat.primitives import serialization
    expected_spki = pub.public_bytes(
        serialization.Encoding.DER,
        serialization.PublicFormat.SubjectPublicKeyInfo)
    assert spki == expected_spki, "public key mismatch between certificate and signer block"
    sig_entries = parse_seq(signatures_blob)
    assert len(sig_entries) == 1
    sig_alg, = struct.unpack_from("<I", sig_entries[0], 0)
    assert sig_alg == SIG_ALG, f"signature alg {sig_alg:#x}"
    signature = sig_entries[0][8:]
    try:
        pub.verify(signature, signed_data, padding.PKCS1v15(), hashes.SHA256())
    except InvalidSignature:
        raise AssertionError("RSA signature verification FAILED")
    print(f"  VERIFY OK: digest + RSA-SHA256 signature + cert/key match "
          f"(cert {cert.not_valid_before_utc.date()} -> {cert.not_valid_after_utc.date()})")


def verify_alignment(final: bytes) -> None:
    """Stored entries (resources.arsc) must be 4-byte aligned in the zip.

    This is the zipalign rule AGP/apksigner enforce; a misaligned
    resources.arsc makes PackageManager reject the install with
    "package appears to be invalid" on strict devices.
    """
    zf = zipfile.ZipFile(io.BytesIO(final))
    for info in zf.infolist():
        if info.compress_type != zipfile.ZIP_STORED:
            continue
        lh = info.header_offset
        assert final[lh:lh + 4] == b"PK\x03\x04", f"{info.filename}: bad local header"
        nlen, elen = struct.unpack_from("<HH", final, lh + 26)
        data_offset = lh + 30 + nlen + elen
        assert data_offset % 4 == 0, (
            f"{info.filename}: stored data at offset {data_offset} "
            f"is not 4-byte aligned")
    print("  VERIFY OK: stored entries are 4-byte aligned (zipalign)")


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
    verify_alignment(final)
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
