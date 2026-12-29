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

Certificate: `CN=ASO Octopus Arms`, valid 2026-01-01 → 2056-01-01.

> **Keep this key safe.** It is committed under `signing/` so it survives
> sandbox resets. Download a private backup copy. If it is ever lost,
> users must uninstall the old app once before installing APKs signed
> with a replacement key (Android rejects signature changes in-place).
> Regenerate only when lost: `python3 scripts/generate-signing-key.py`.

## Repack + resign (after any web UI change)

```bash
python3 scripts/repack-apk.py            # both APKs
python3 scripts/repack-apk.py Aso-AI.apk # just one
```

The script:

1. Rebuilds each APK zip, injecting fresh repo assets
   (`floating-assistant.css/js`, bubble SVGs, `assistant.html`).
2. Recolours compiled resources (`res/*.xml`, `resources.arsc`) with
   same-length binary swaps: gold ramp → abyss teal ramp.
3. Signs with scheme v2 and self-verifies (content digest over the
   stripped file, RSA signature, cert/key match) before writing.
4. Prints the new size + SHA-256 — paste them into
   `android-update.json` (and bump `versionCode`/`versionName`).

## Installing a newly-signed build

A signature change cannot install over the previous key. The first
build signed with a new key requires uninstalling the old app once;
after that, updates signed with the same key install over normally.
`android-update.json` notes say this out loud for users.
