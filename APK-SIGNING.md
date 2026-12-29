# ASO APK signing — how the phone APKs are built & signed

`Aso-AI.apk` (standard) and `Aso-AI-Control.apk` (control) are pre-built
WebView shells. We never rebuild them with Gradle; instead we inject the
current web assets into the existing APK files and re-sign with
**APK Signature Scheme v2** (RSA PKCS#1 v1.5 + SHA-256, alg `0x0103`).

## Signing key (current)

| File | Purpose |
|---|---|
| `signing/aso-signing-key.pem` | RSA private key (PKCS#8 PEM) |
| `signing/aso-signing-cert.pem` | Self-signed certificate (PEM) |
| `signing/aso-signing-cert.der` | Same certificate (DER, embedded in the APK) |

Certificate: `CN=ASO Octopus Arms`, valid 2020-01-01 → 2045-01-01 (deliberately wide so no device clock ever rejects it as not-yet-valid).

> **Keep this key safe.** It is committed under `signing/` so it survives
> sandbox resets. Download a private backup copy. If it is ever lost,
> users must uninstall the old app once before installing APKs signed
> with a replacement key (Android rejects signature changes in-place).
> Regenerate only when lost: `python3 scripts/generate-signing-key.py`.

## What the repacker patches besides assets

`scripts/repack-apk.py` also keeps the binary package fully consistent
(a stale internal versionCode can make Android reject updates):

- **Manifest version bump** — `versionCode`/`versionName` inside the
  binary `AndroidManifest.xml` are raised to the constants at the top of
  the script (currently 13 / 2.5.4), matching `android-update.json` and
  `build.gradle.kts`. The previous versionName string is replaced in place.
- **Launcher icon vectors (regenerated)** — `res/Qr.xml` (adaptive-icon
  foreground), `res/NQ.xml` (app logo) and `res/vO.xml` (notification
  icon), plus the gradient drawables they reference (`res/Fd.xml`,
  `res/71.xml`, `res/RV.xml`), are regenerated as proper compiled
  binary-XML vectors by `scripts/octopus_vector.py`. The geometry is
  read from the website mark itself (`favicon.svg`: gradient dome +
  eight tapered arms), so the home-screen icon is the same green
  octopus as on the site. (An earlier same-length string patch left the
  gold star's ring/triangles/yellow gradient drawn over a zig-zag —
  users saw a "sun over mountains" icon; do not reintroduce it.)
- **Gold colour ints** — compiled `res/*.xml` + `resources.arsc` gold
  ARGB values are swapped to the abyss-teal ramp.
- **Zip alignment** — stored entries (`resources.arsc`) are padded to a
  4-byte boundary in the local header (extra field `0xD935`), exactly
  like `zipalign`. Python's `zipfile` rebuild otherwise drops AGP's
  alignment padding; the misaligned `resources.arsc` in the control APK
  (data offset ≡ 3 mod 4) made strict devices reject the install with
  "App not installed as the package appears to be invalid" even though
  the v2 signature verified. The repacker now asserts alignment.

The APKs are **dual-signed** exactly like apksigner output: v1 JAR
signing (`META-INF/MANIFEST.MF` + `CERT.SF` + `CERT.RSA` PKCS#7) over
the final entry contents, plus a spec-shaped v2 block
(`value = lp(signers)`, `signers = lp(signerBlock)`,
`signerBlock = lp(signedData) + lp(signatures) + lp(SPKI)`, signedData
with its trailing empty element — mirroring apksig's
`V2SchemeSigner`). Re-running is safe (the
PKCS#7 embeds signing time, so bytes may differ run to run, like real
apksigner output). The script self-verifies after writing: independent
AOSP-style check of the v2 content digest over the three sections
(prefix / central directory / EOCD tail), the RSA-SHA256 signature,
the cert↔key match, and stored entry alignment. CI additionally
verifies the shipped APKs with the real SDK tools
(`.github/workflows/verify-apk.yml`: `apksigner verify`, `zipalign -c`,
`aapt dump badging/xmltree`) and fails if they are not installable.

## Repack + resign (after any web UI change)

```bash
python3 scripts/repack-apk.py            # both APKs
python3 scripts/repack-apk.py Aso-AI.apk # just one
```

The script:

1. Rebuilds each APK zip, injecting fresh repo assets
   (`floating-assistant.css/js`, bubble SVGs, `assistant.html`).
2. Regenerates the octopus icon drawables and recolours any remaining
   gold ints in compiled resources to the abyss-teal ramp.
3. Zipaligns stored entries, adds v1 JAR signatures, signs with scheme
   v2 and self-verifies (content digest, RSA signature, cert/key
   match, alignment) before writing.
4. Prints the new size + SHA-256 — then refresh `android-update.json`
   with `scripts/android-update-manifest.py` (see its `--help`).

## Root cause of the original install failure (for the record)

Pre-2.5.4 APKs carried a **malformed v2 signer block**: the hand-rolled
signer emitted a bare signer block without the signers-sequence
wrapping (`lp(lp(signerBlock))`), with an empty public-key element,
and computed the content digest by chunking the whole file as one
stream instead of per segment (prefix / CD / EOCD, as apksig does).
Every other check passed (zip CRCs, alignment after the zipalign fix,
resources, dex), and the in-repo verifier repeated the same wrong
assumption, so it kept reporting OK — while `apksigner verify` on a
device rejects it with "Malformed signer block", surfacing to users as
"App not installed as the package appears to be invalid". The v2
construction and the self-verifier now follow apksig's
`V2SchemeSigner`/`V2SchemeVerifier` exactly, and CI proves it with the
real `apksigner` (`.github/workflows/verify-apk.yml`).

## Installing a newly-signed build

A signature change cannot install over the previous key. The first
build signed with a new key requires uninstalling the old app once;
after that, updates signed with the same key install over normally.
`android-update.json` notes say this out loud for users.
