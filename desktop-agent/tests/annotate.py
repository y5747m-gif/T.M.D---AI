"""Turn a pytest report into GitHub annotations, so failures are readable on the run's page: python tests/annotate.py report.txt"""

import re
import sys

LIMIT, SIZE = 9, 3800


def main() -> None:
    text = open(sys.argv[1], encoding="utf-8", errors="replace").read()
    start = re.search(r"^=+ (FAILURES|ERRORS) =+$", text, re.M)
    lines = [line[:260] for line in text[start.start() if start else 0:].splitlines() if not re.match(r"^\s*$|^\s*File .*(socketserver|http.server)|^\s+self\.|^-+$", line)]
    parts, part = [], ""
    for line in lines:
        if len(part) + len(line) > SIZE:
            parts.append(part)
            part = ""
        part += line + "\n"
    parts.append(part)
    shown = parts if len(parts) <= LIMIT else [*parts[: LIMIT - 1], parts[-1]]
    for number, part in enumerate(shown, 1):
        print(f"::error title=Report {number} of {len(shown)}::" + part.replace("%", "%25").replace("\r", "").replace("\n", "%0A"))


if __name__ == "__main__":
    main()
