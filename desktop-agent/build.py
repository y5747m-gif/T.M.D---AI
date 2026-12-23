"""Build the package the website serves: python build.py [--check]

The wheel stands next to the Android packages in the repository root. It is built from fixed times, so the same source
always gives the same file, and --check (used in CI) fails when the committed file is older than the source."""

import os
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent


def contents(path: Path) -> dict:
    with ZipFile(path) as wheel:  # line endings depend on the checkout, not on the source
        return {name: wheel.read(name).replace(b"\r\n", b"\n") for name in wheel.namelist() if name.startswith("aso_desktop/")}


def main() -> int:
    with tempfile.TemporaryDirectory() as folder:
        subprocess.run([sys.executable, "-m", "pip", "wheel", "--quiet", "--no-deps", "--disable-pip-version-check", "--wheel-dir", folder, str(HERE)],
                       check=True, env={**os.environ, "SOURCE_DATE_EPOCH": "1767225600"})
        built = next(Path(folder).glob("*.whl"))
        served = HERE.parent / built.name
        if "--check" in sys.argv:
            if not served.exists() or contents(served) != contents(built):
                print(f"{served.name} is older than the source. Run: python desktop-agent/build.py")
                return 1
            print(f"{served.name} matches the source.")
            return 0
        for old in HERE.parent.glob("aso_desktop-*.whl"):
            old.unlink()
        served.write_bytes(built.read_bytes())
        print(f"{served} ({served.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
