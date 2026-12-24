#!/usr/bin/env python3
"""يبني android-update.json الذي يقرأه تطبيق Android لمعرفة آخر إصدار.

يُستدعى من GitHub Actions بعد بناء APK، ويمكن تشغيله يدويًا:

    python3 scripts/android-update-manifest.py \
        --version-code 8 --version-name 2.4.0 \
        --control Aso-AI-Control.apk --standard Aso-AI.apk \
        --output android-update.json

البيان لا يحتوي أي بيانات مستخدم، ويعتمد على HTTPS + SHA-256 + توقيع APK
قبل أن يسمح التطبيق بفتح مثبّت Android.
"""

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_BASE_URL = "https://t-m-d-ai.vercel.app"
DEFAULT_NOTES = [
    "تحسينات وإصلاحات في تطبيق Aso AI.",
    "التحديث يُثبَّت فوق النسخة الحالية دون حذف التطبيق أو فقدان المحادثات والإعدادات.",
]


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def apk_entry(base_url, name, path):
    if not os.path.isfile(path):
        raise SystemExit(f"missing APK: {path}")
    size = os.path.getsize(path)
    if size <= 0:
        raise SystemExit(f"empty APK: {path}")
    return {
        "url": f"{base_url.rstrip('/')}/{name}",
        "sha256": sha256(path),
        "size": size,
    }


def main():
    parser = argparse.ArgumentParser(description="build android-update.json")
    parser.add_argument("--version-code", type=int, required=True)
    parser.add_argument("--version-name", required=True)
    parser.add_argument("--control", default=os.path.join(ROOT, "Aso-AI-Control.apk"))
    parser.add_argument("--standard", default=os.path.join(ROOT, "Aso-AI.apk"))
    parser.add_argument("--output", default=os.path.join(ROOT, "android-update.json"))
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL)
    parser.add_argument("--note", action="append", default=[])
    args = parser.parse_args()

    if args.version_code <= 0:
        raise SystemExit("version-code must be positive")
    if not args.base_url.startswith("https://"):
        raise SystemExit("base-url must be https")

    notes = args.note or DEFAULT_NOTES
    manifest = {
        "schema": 1,
        "versionCode": args.version_code,
        "versionName": args.version_name.strip(),
        "publishedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "notes": notes,
        "apk": {
            "control": apk_entry(args.base_url, "Aso-AI-Control.apk", args.control),
            "standard": apk_entry(args.base_url, "Aso-AI.apk", args.standard),
        },
    }

    output = os.path.abspath(args.output)
    os.makedirs(os.path.dirname(output), exist_ok=True)
    temporary = output + ".tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    os.replace(temporary, output)

    print(
        "✓ android-update.json: "
        f"v{manifest['versionName']} (code {manifest['versionCode']}), "
        f"control={manifest['apk']['control']['size']}B, "
        f"standard={manifest['apk']['standard']['size']}B"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
