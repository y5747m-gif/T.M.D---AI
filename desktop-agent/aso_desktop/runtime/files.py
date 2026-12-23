"""Folders and documents. Everything stays inside the user's own folders, and nothing written here can run."""

from __future__ import annotations

import csv
import io
import os
import re
import shutil
import time
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

from ..config import data_dir, documents_dir
from ..text import has_arabic, normalize

WRITABLE = {".txt", ".md", ".csv", ".json", ".docx", ".html"}
_RESERVED = {"con", "prn", "aux", "nul", *(f"com{n}" for n in range(1, 10)), *(f"lpt{n}" for n in range(1, 10))}
_PLACES = {
    "desktop": ("desktop", "سطح المكتب"), "documents": ("documents", "my documents", "المستندات", "مستنداتي", "الوثائق"),
    "downloads": ("downloads", "التنزيلات", "التحميلات"), "pictures": ("pictures", "الصور", "صوري"),
    "music": ("music", "الموسيقي"), "videos": ("videos", "الفيديو", "الفيديوهات"),
}


class PathError(ValueError):
    def __init__(self, message: str, code: str = "path") -> None:
        super().__init__(message)
        self.code = code


def place(name: str) -> Path:
    """Desktop, Documents and friends, where this system really keeps them."""
    if os.name == "nt":
        try:
            import winreg

            keys = {"desktop": "Desktop", "documents": "Personal", "downloads": "{374DE290-123F-4565-9164-39C4925E467B}", "pictures": "My Pictures", "music": "My Music", "videos": "My Video"}
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as key:
                return Path(os.path.expandvars(winreg.QueryValueEx(key, keys[name])[0]))
        except OSError:
            pass
    else:
        try:
            config = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "user-dirs.dirs"
            variable = {"downloads": "DOWNLOAD"}.get(name, name.upper())
            found = re.search(rf'^XDG_{variable}_DIR="(.+)"', config.read_text(), re.M)
            if found:
                return Path(found.group(1).replace("$HOME", str(Path.home())))
        except OSError:
            pass
    return Path.home() / name.capitalize()


def resolve(value: str, writing: bool = True) -> Path:
    """A real path for what the user or the model wrote: 'Desktop/Projects', 'report.docx', '~/x'."""
    text = str(value or "").strip().strip("\"'")
    if not text or "\x00" in text:
        raise PathError("The path is empty.")
    text = os.path.expandvars(text) if os.name == "nt" else text
    parts = [part for part in re.split(r"[\\/]+", text) if part]
    if text.startswith("~"):
        path = Path(text).expanduser()
    elif Path(text).is_absolute():
        path = Path(text)
    else:
        known = next((key for key, names in _PLACES.items() if parts and normalize(parts[0]) in names), None)
        base = place(known) if known else (place("desktop") if writing and len(parts) == 1 and not Path(text).suffix else documents_dir())
        path = base.joinpath(*(parts[1:] if known else parts))
    path = Path(os.path.realpath(path))

    home = Path(os.path.realpath(Path.home()))
    roots = [home, Path(os.path.realpath(documents_dir())), *(Path(os.path.realpath(place(name))) for name in _PLACES)]
    if not any(path == root or root in path.parents for root in roots):
        raise PathError("The path is outside the user's own folders.")
    if Path(os.path.realpath(data_dir())) in (path, *path.parents):
        raise PathError("ASO's own settings are not part of any task.")
    base = max((root for root in roots if path == root or root in path.parents), key=lambda root: len(root.parts))
    inner = path.relative_to(base).parts
    if any(part.startswith(".") for part in inner) or any(re.fullmatch(r"AppData|Library", part, re.I) for part in inner[:1]):
        raise PathError("Hidden and system folders are off limits.")
    if writing:
        for part in inner:
            if re.search(r'[<>:"|?*\x00-\x1f]', part) or part.split(".")[0].lower() in _RESERVED or part != part.rstrip(" ."):
                raise PathError("The name has characters that are not allowed in a file name.")
    return path


def create_folder(value: str) -> tuple[Path, bool]:
    path = resolve(value)
    if path.is_dir():
        return path, False
    if path.exists():
        raise PathError("A file with this name is already there.")
    path.mkdir(parents=True)
    return path, True


def write_file(value: str, content: str) -> Path:
    path = resolve(value)
    if not path.suffix:
        path = path.with_suffix(".docx")
    if path.suffix.lower() not in WRITABLE:
        raise PathError("Only documents can be written: txt, md, csv, json, docx or html.", "type")
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():  # the old version is kept, so an approved replacement can still be undone
        backups = data_dir() / "backups"
        backups.mkdir(exist_ok=True)
        shutil.copy2(path, backups / f"{int(time.time())}-{path.name}")
    suffix = path.suffix.lower()
    temporary = path.with_name(f".{path.name}.part")
    try:
        if suffix == ".docx":
            _write_docx(temporary, content)
        elif suffix == ".html":
            temporary.write_text(_html(path.stem, content), encoding="utf-8")
        elif suffix == ".csv":
            temporary.write_text(_plain_csv(content), encoding="utf-8-sig", newline="")
        else:
            temporary.write_text(content, encoding="utf-8")
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    return path


def read_back(path: Path) -> str:
    """The text that is really in the file, for verification."""
    if path.suffix.lower() == ".docx":
        with zipfile.ZipFile(path) as package:
            document = package.read("word/document.xml").decode("utf-8")
        import html

        return html.unescape(re.sub(r"<[^>]+>", " ", document))
    return path.read_text(encoding="utf-8-sig", errors="replace")


def _plain_csv(content: str) -> str:
    """A cell that starts like a formula would run in a spreadsheet; it is written as text."""
    out = io.StringIO()
    writer = csv.writer(out)
    for row in csv.reader(io.StringIO(content)):
        writer.writerow(["'" + cell if re.match(r"^\s*[=@]|^\s*[+-](?![\d.])", cell) else cell for cell in row])
    return out.getvalue()


def _inline(text: str) -> list[tuple[str, bool]]:
    text = re.sub(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", r"\1 (\2)", text)
    return [(part, index % 2 == 1) for index, part in enumerate(re.split(r"\*\*(.+?)\*\*", text)) if part]


def _blocks(content: str) -> list[tuple[str, object]]:
    """Simple Markdown: headings, bullet and numbered lines, tables, paragraphs."""
    blocks: list[tuple[str, object]] = []
    for line in content.replace("\r\n", "\n").split("\n"):
        line = line.rstrip()
        heading = re.match(r"^(#{1,3})\s+(.*)", line)
        bullet = re.match(r"^\s*(?:[-*•]|(\d+)[.)])\s+(.*)", line)
        if not line.strip():
            continue
        if heading:
            blocks.append((f"h{len(heading.group(1))}", heading.group(2)))
        elif line.lstrip().startswith("|") and line.rstrip().endswith("|"):
            cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
            if all(re.fullmatch(r":?-{2,}:?", cell) for cell in cells):
                continue
            if blocks and blocks[-1][0] == "table":
                blocks[-1][1].append(cells)
            else:
                blocks.append(("table", [cells]))
        elif bullet:
            blocks.append(("li", f"{bullet.group(1)}. {bullet.group(2)}" if bullet.group(1) else f"• {bullet.group(2)}"))
        else:
            blocks.append(("p", line.strip()))
    return blocks


def _paragraph(text: str, style: str = "") -> str:
    rtl = has_arabic(text)
    clean = lambda value: escape(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", value))
    size = {"h1": 36, "h2": 28, "h3": 24}.get(style, 22)
    runs = "".join(
        f'<w:r><w:rPr>{"<w:b/><w:bCs/>" if bold or style.startswith("h") else ""}<w:sz w:val="{size}"/><w:szCs w:val="{size}"/>{"<w:rtl/>" if rtl else ""}</w:rPr>'
        f'<w:t xml:space="preserve">{clean(part)}</w:t></w:r>' for part, bold in _inline(text))
    indent = '<w:ind w:left="360"/>' if style == "li" else ""
    return f'<w:p><w:pPr>{"<w:bidi/>" if rtl else ""}<w:spacing w:before="{160 if style.startswith("h") else 0}" w:after="120"/>{indent}</w:pPr>{runs}</w:p>'


def _write_docx(path: Path, content: str) -> None:
    body = []
    for kind, value in _blocks(content):
        if kind != "table":
            body.append(_paragraph(value, kind))
            continue
        columns = max(len(row) for row in value)
        rtl = has_arabic(" ".join(value[0]))
        rows = "".join("<w:tr>" + "".join(
            f'<w:tc><w:tcPr><w:tcW w:w="{9000 // columns}" w:type="dxa"/></w:tcPr>{_paragraph(f"**{cell}**" if index == 0 and cell else cell)}</w:tc>'
            for cell in [*row, *[""] * (columns - len(row))]) + "</w:tr>" for index, row in enumerate(value))
        grid = f'<w:gridCol w:w="{9000 // columns}"/>' * columns
        border = "".join(f'<w:{side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>' for side in ("top", "left", "bottom", "right", "insideH", "insideV"))
        body.append(f'<w:tbl><w:tblPr>{"<w:bidiVisual/>" if rtl else ""}<w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>{border}</w:tblBorders></w:tblPr>'
                    f'<w:tblGrid>{grid}</w:tblGrid>{rows}</w:tbl><w:p/>')
    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as package:
        package.writestr("[Content_Types].xml", f'{head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        package.writestr("_rels/.rels", f'{head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        package.writestr("word/document.xml", f'{head}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{"".join(body)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1300" w:bottom="1300" w:left="1300" w:header="700" w:footer="700" w:gutter="0"/></w:sectPr></w:body></w:document>')


def _html(title: str, content: str) -> str:
    """Built from escaped text, so nothing copied from a page can run."""
    inline = lambda text: "".join(f"<strong>{escape(part)}</strong>" if bold else escape(part) for part, bold in _inline(text))
    body = []
    for kind, value in _blocks(content):
        if kind == "table":
            rows = "".join("<tr>" + "".join(f"<{'th' if i == 0 else 'td'}>{inline(cell)}</{'th' if i == 0 else 'td'}>" for cell in row) + "</tr>" for i, row in enumerate(value))
            body.append(f"<table>{rows}</table>")
        else:
            tag = "p" if kind == "li" else kind
            body.append(f'<{tag} dir="auto">{inline(value)}</{tag}>')
    direction, language = ("rtl", "ar") if has_arabic(content[:400]) else ("ltr", "en")
    return (f'<!doctype html><html lang="{language}" dir="{direction}"><meta charset="utf-8"><title>{escape(title)}</title><style>body{{font:16px/1.7 system-ui,sans-serif;max-width:46rem;margin:3rem auto;padding:0 1rem}}'
            f'table{{border-collapse:collapse;width:100%}}th,td{{border:1px solid #999;padding:.4rem .6rem;text-align:start}}</style><body>{"".join(body)}</body></html>')
