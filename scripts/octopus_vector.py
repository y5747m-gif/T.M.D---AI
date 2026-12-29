#!/usr/bin/env python3
"""ASO — green-octopus Android launcher vectors, generated from the mark.

The website icon (``favicon.svg`` == ``images/octopus-mark.svg``) is the
single source of truth for the octopus geometry. This module reads its
polylines, maps them into an Android vector viewport, and emits correct
compiled binary-XML drawables (the exact chunk layout AAPT2 produces:
UTF-8 string pool + resource map + namespace/element chunks) for the
phone APKs, plus the equivalent *text* XML drawables used as sources in
``android-app/`` for real Gradle builds.

Why generation instead of byte patches: the shipped APKs are repacked by
``scripts/repack-apk.py`` without an Android SDK. The old same-length
string patch left the gold star's other paths (ring, triangles, yellow
gradient stops) drawn on top of a crude zig-zag "octopus", which is what
users saw as a sun-over-mountains icon. Regenerating the three vector
files (launcher foreground 108, app logo 72, notification 24) and the
three gradient drawables they reference yields the real website mark:
dome + eight tapered arms, abyss-teal gradient dome, flat depth tones
for the arms, on the deep-green backdrop gradient.

Layer order and palette mirror ``scripts/generate-octopus-icon.py``:
back arms #0A6B5C, mid arms #0E8A6E, front arms #12AE88, dome gradient
#25D3AC -> #109676 -> #0B7A6B, backdrop #0C332B -> #04100D.
"""
import pathlib
import re
import struct

ROOT = pathlib.Path(__file__).resolve().parent.parent

ANDROID_URI = "http://schemas.android.com/apk/res/android"
AAPT_URI = "http://schemas.android.com/aapt"
NO_INDEX = 0xFFFFFFFF

# android.R.attr ids, as emitted by AAPT2 into the resource-map chunk.
ATTR_IDS = {
    "height": 0x01010155,
    "width": 0x01010159,
    "viewportWidth": 0x01010402,
    "viewportHeight": 0x01010403,
    "fillColor": 0x01010404,
    "pathData": 0x01010405,
    "strokeColor": 0x01010406,
    "strokeWidth": 0x01010407,
    "angle": 0x010101A0,
    "type": 0x010101A1,
    "color": 0x010101A5,
    "startX": 0x01010510,
    "startY": 0x01010511,
    "endX": 0x01010512,
    "endY": 0x01010513,
    "offset": 0x01010514,
}
VECTOR_ATTRS = ["height", "width", "viewportWidth", "viewportHeight",
                "fillColor", "pathData", "strokeColor", "strokeWidth"]
GRADIENT_ATTRS = ["angle", "type", "color", "startX", "startY",
                  "endX", "endY", "offset"]

# Palette (generate-octopus-icon.py / website mark).
COLOR_BACK = 0xFF0A6B5C
COLOR_MID = 0xFF0E8A6E
COLOR_FRONT = 0xFF12AE88
COLOR_WHITE = 0xFFFFFFFF
GRAD_TOP = 0xFF25D3AC
GRAD_MID = 0xFF109676
GRAD_BOT = 0xFF0B7A6B
DOME_STOPS = [(0.0, GRAD_TOP), (0.5, GRAD_MID), (1.0, GRAD_BOT)]
BG_TOP = 0xFF0C332B
BG_BOT = 0xFF04100D
BG_STOPS = [(0.0, BG_TOP), (1.0, BG_BOT)]

SHADE_COLORS = {"back": COLOR_BACK, "mid": COLOR_MID, "front": COLOR_FRONT}


# ------------------------- website mark geometry -------------------------
def load_website_paths():
    """Return [(shade, [(x, y), ...]), ...] in the 100x100 website box.

    Shade is one of back|mid|front|dome, in paint order (back arms first,
    dome last — exactly as the SVG group is authored).
    """
    svg = (ROOT / "favicon.svg").read_text(encoding="utf-8")
    group = re.search(
        r'<g transform="translate\(([-\d.]+),([-\d.]+)\) scale\(([-\d.]+)\)">'
        r"(.*?)</g>", svg, re.DOTALL)
    assert group, "octopus <g> not found in favicon.svg"
    tx, ty, scale = (float(group.group(i)) for i in (1, 2, 3))
    found = re.findall(r'<path d="([^"]+)" fill="([^"]+)"/>', group.group(4))
    assert len(found) == 9, f"expected dome + 8 arms in favicon.svg, got {len(found)}"
    out = []
    for i, (d, fill) in enumerate(found):
        pts = [(float(x) * scale + tx, float(y) * scale + ty)
               for x, y in re.findall(r"[ML]([-\d.]+) ([-\d.]+)", d)]
        if i == len(found) - 1:
            shade = "dome"
        elif fill == "#0A6B5C":
            shade = "back"
        elif fill == "#0E8A6E":
            shade = "mid"
        else:  # url(#domeGrad) front arms
            shade = "front"
        out.append((shade, pts))
    return out


def _num(value):
    text = f"{value:.1f}"
    return text[:-2] if text.endswith(".0") else text


def _format_path(points):
    parts = []
    for i, (x, y) in enumerate(points):
        parts.append(f"{'M' if i == 0 else 'L'}{_num(x)},{_num(y)}")
    return "".join(parts) + "Z"


def octopus_paths(viewport, factor=0.94):
    """Map the website mark into a square vector viewport.

    ``factor`` shrinks the mark inside the viewport (the website box is
    100 units; adaptive-icon safe zone leaves room around the glyph).

    Returns (paths, bbox) where paths is [(pathData, shade), ...] in
    paint order and bbox is (min_x, min_y, max_x, max_y) over all points.
    """
    centre = viewport / 2.0
    k = (viewport / 100.0) * factor
    paths = []
    xs, ys = [], []
    for shade, pts in load_website_paths():
        mapped = [(centre + (x - 50.0) * k, centre + (y - 50.0) * k)
                  for x, y in pts]
        xs.extend(p[0] for p in mapped)
        ys.extend(p[1] for p in mapped)
        paths.append((_format_path(mapped), shade))
    return paths, (min(xs), min(ys), max(xs), max(ys))


# ------------------------- binary XML encoder -------------------------
def _utf8_len(n):
    return bytes([n]) if n < 0x80 else bytes([0x80 | (n >> 8), n & 0xFF])


def _pad4(blob):
    return blob + b"\x00" * (-len(blob) % 4)


def _string_pool(strings):
    encoded = []
    offsets = []
    pos = 0
    for s in strings:
        raw = s.encode("utf-8")
        entry = _utf8_len(len(s)) + _utf8_len(len(raw)) + raw + b"\x00"
        offsets.append(pos)
        encoded.append(entry)
        pos += len(entry)
    strings_start = 28 + 4 * len(strings)
    body = b"".join(encoded)
    chunk = struct.pack(
        "<HHIIIIII", 0x0001, 28, strings_start + len(body) + (-(strings_start + len(body)) % 4),
        len(strings), 0, 0x100, strings_start, 0)
    chunk += b"".join(struct.pack("<I", o) for o in offsets) + body
    return _pad4(chunk)


def _resource_map(ids):
    chunk = struct.pack("<HHI", 0x0180, 8, 8 + 4 * len(ids))
    chunk += b"".join(struct.pack("<I", i) for i in ids)
    return _pad4(chunk)


def _typed(dtype, data):
    return struct.pack("<HBBI", 8, 0, dtype, data & 0xFFFFFFFF)


def _dim(dp):
    return _typed(0x05, (dp << 8) | 0x01)


def _float(value):
    return _typed(0x04, struct.unpack("<I", struct.pack("<f", value))[0])


def _color(argb):
    return _typed(0x1C, argb)


def _ref(res_id):
    return _typed(0x01, res_id)


def _int(value):
    return _typed(0x10, value)


def _string_typed(pool_index):
    return _typed(0x03, pool_index)


def _node_chunk(ctype, payload):
    """ResXMLTree_node: chunk header + lineNumber + comment + payload."""
    size = 16 + len(payload)
    return struct.pack("<HHIII", ctype, 16, size, 1, NO_INDEX) + payload


def _start_element(name_idx, attrs):
    """attrs: [(ns_idx, name_idx, raw_value, typed_bytes), ...]"""
    ext = struct.pack("<IIHHHHHH", NO_INDEX, name_idx, 20, 20,
                      len(attrs), 0, 0, 0)
    body = ext
    for ns_idx, name_idx_a, raw, typed in attrs:
        body += struct.pack("<III", ns_idx, name_idx_a, raw) + typed
    return _node_chunk(0x0102, body)


def _end_element(name_idx):
    return _node_chunk(0x0103, struct.pack("<II", NO_INDEX, name_idx))


def _namespace_chunk(ctype, prefix_idx, uri_idx):
    return _node_chunk(ctype, struct.pack("<II", prefix_idx, uri_idx))


def _encode(pool, resmap_ids, namespaces, root):
    """root: (tag, [(attr, typed_kind, value)...], [children...]) recursively.

    typed_kind is one of dim|float|color|ref|int|string; for "string" the
    value is the string itself (looked up in the pool). Attributes are
    always in the android namespace, matching AAPT2 output for vectors.
    """
    index = {s: i for i, s in enumerate(pool)}
    android_idx = index[ANDROID_URI]

    def attrs_of(spec_attrs):
        out = []
        for name, kind, value in spec_attrs:
            if kind == "string":
                out.append((android_idx, index[name], index[value],
                            _string_typed(index[value])))
            elif kind == "dim":
                out.append((android_idx, index[name], NO_INDEX, _dim(value)))
            elif kind == "float":
                out.append((android_idx, index[name], NO_INDEX, _float(value)))
            elif kind == "color":
                out.append((android_idx, index[name], NO_INDEX, _color(value)))
            elif kind == "ref":
                out.append((android_idx, index[name], NO_INDEX, _ref(value)))
            elif kind == "int":
                out.append((android_idx, index[name], NO_INDEX, _int(value)))
            else:
                raise ValueError(kind)
        return out

    def emit(spec):
        tag, spec_attrs, children = spec
        blob = _start_element(index[tag], attrs_of(spec_attrs))
        for child in children:
            blob += emit(child)
        blob += _end_element(index[tag])
        return blob

    chunks = [_string_pool(pool), _resource_map(resmap_ids)]
    for prefix, uri in namespaces:
        chunks.append(_namespace_chunk(0x0100, index[prefix], index[uri]))
    chunks.append(emit(root))
    for prefix, uri in reversed(namespaces):
        chunks.append(_namespace_chunk(0x0101, index[prefix], index[uri]))
    body = b"".join(chunks)
    return struct.pack("<HHI", 0x0003, 8, 8 + len(body)) + body


def _vector_pool(path_datas, with_aapt):
    pool = list(VECTOR_ATTRS) + list(path_datas)
    if with_aapt:
        pool += ["aapt", "android", AAPT_URI, ANDROID_URI]
    else:
        pool += ["android", ANDROID_URI]
    pool += ["path", "vector"]
    return pool


def _vector_resmap():
    return [ATTR_IDS[name] for name in VECTOR_ATTRS]


def build_launcher_foreground(viewport, gradient_res, factor=0.94):
    """Binary vector: octopus arms (solid) + gradient dome. No ring/star."""
    paths, _bbox = octopus_paths(viewport, factor=factor)
    datas = [data for data, _shade in paths]
    pool = _vector_pool(datas, with_aapt=True)
    children = []
    for data, shade in paths:
        if shade == "dome":
            fill = ("fillColor", "ref", gradient_res)
        else:
            fill = ("fillColor", "color", SHADE_COLORS[shade])
        children.append(("path", [fill, ("pathData", "string", data)], []))
    root = ("vector", [
        ("height", "dim", viewport),
        ("width", "dim", viewport),
        ("viewportWidth", "float", float(viewport)),
        ("viewportHeight", "float", float(viewport)),
    ], children)
    return _encode(pool, _vector_resmap(),
                   [("android", ANDROID_URI), ("aapt", AAPT_URI)], root)


def build_notification_icon(factor=0.96):
    """Binary vector (24dp): white octopus silhouette for the status bar."""
    paths, _bbox = octopus_paths(24, factor=factor)
    merged = "".join(data for data, _shade in paths)
    pool = _vector_pool([merged], with_aapt=False)
    root = ("vector", [
        ("height", "dim", 24),
        ("width", "dim", 24),
        ("viewportWidth", "float", 24.0),
        ("viewportHeight", "float", 24.0),
    ], [("path", [("fillColor", "color", COLOR_WHITE),
                  ("pathData", "string", merged)], [])])
    return _encode(pool, _vector_resmap(), [("android", ANDROID_URI)], root)


def build_gradient(stops, start, end):
    """Binary <gradient> drawable (linear, item stops) as AAPT2 emits it."""
    pool = (list(GRADIENT_ATTRS)
            + ["aapt", "android", AAPT_URI, ANDROID_URI, "gradient", "item"])
    resmap = [ATTR_IDS[name] for name in GRADIENT_ATTRS]
    items = [("item", [("color", "color", color), ("offset", "float", off)], [])
             for off, color in stops]
    root = ("gradient", [
        ("angle", "float", 0.0),
        ("type", "int", 0),
        ("startX", "float", float(start[0])),
        ("startY", "float", float(start[1])),
        ("endX", "float", float(end[0])),
        ("endY", "float", float(end[1])),
    ], items)
    return _encode(pool, resmap,
                   [("android", ANDROID_URI), ("aapt", AAPT_URI)], root)


def dome_gradient_coords(viewport, factor=0.94):
    """Vertical gradient endpoints covering the whole octopus glyph."""
    _paths, bbox = octopus_paths(viewport, factor=factor)
    centre_x = (bbox[0] + bbox[2]) / 2.0
    return (round(centre_x, 1), round(bbox[1], 1)), (round(centre_x, 1), round(bbox[3], 1))


# ------------------------- reading existing files -------------------------
def find_fill_reference(data):
    """First REFERENCE-typed fillColor value in a binary XML drawable."""
    pool = _pool_strings(data)
    off = 8
    while off + 8 <= len(data):
        ctype, _hsize, size = struct.unpack_from("<HHI", data, off)
        if ctype == 0x0102:
            astart, asize, acount = struct.unpack_from("<HHH", data, off + 24)
            abase = off + 16 + astart
            for i in range(acount):
                ao = abase + i * asize
                _ns, nm, _raw = struct.unpack_from("<III", data, ao)
                _ts, _res0, dtype, tdata = struct.unpack_from("<HBBI", data, ao + 12)
                if (nm < len(pool) and pool[nm] == "fillColor"
                        and dtype == 0x01):
                    return tdata
        if size == 0:
            break
        off += size
    raise ValueError("no gradient fillColor reference found")


def _pool_strings(data):
    off = 8
    while off + 8 <= len(data):
        ctype, _hsize, size = struct.unpack_from("<HHI", data, off)
        if ctype == 1 and size >= 28:
            scount, _sc, flags, sstart, _ss = struct.unpack_from(
                "<IIIII", data, off + 8)
            utf8 = bool(flags & 0x100)
            offsets = [struct.unpack_from("<I", data, off + 28 + 4 * i)[0]
                       for i in range(scount)]
            base = off + sstart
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
            return out
        if size == 0:
            break
        off += size
    return []


# ------------------------- text XML sources -------------------------
def _hex(argb):
    return "#%08X" % argb


def _gradient_xml(stops, start, end, indent):
    lines = [
        f'{indent}<gradient',
        f'{indent}    android:type="linear"',
        f'{indent}    android:startX="{_num(start[0])}"',
        f'{indent}    android:startY="{_num(start[1])}"',
        f'{indent}    android:endX="{_num(end[0])}"',
        f'{indent}    android:endY="{_num(end[1])}">',
    ]
    for off, color in stops:
        lines.append(
            f'{indent}    <item android:offset="{_num(off)}" '
            f'android:color="{_hex(color)}"/>')
    lines.append(f"{indent}</gradient>")
    return "\n".join(lines)


def launcher_foreground_xml(viewport=108, factor=0.94):
    """Text vector source mirroring build_launcher_foreground()."""
    paths, _bbox = octopus_paths(viewport, factor=factor)
    start, end = dome_gradient_coords(viewport, factor=factor)
    parts = [
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"',
        '    xmlns:aapt="http://schemas.android.com/aapt"',
        f'    android:width="{viewport}dp"',
        f'    android:height="{viewport}dp"',
        f'    android:viewportWidth="{viewport}"',
        f'    android:viewportHeight="{viewport}">',
        "    <!-- ASO green octopus (website mark): dome + eight arms,",
        "         abyss-teal gradient dome over flat depth-tone arms. -->",
    ]
    shade_comment = {"back": "back arms (darkest)", "mid": "mid arms",
                     "front": "front arms", "dome": "dome (vertical gradient)"}
    last_shade = None
    for data, shade in paths:
        if shade != last_shade:
            parts.append(f"    <!-- {shade_comment[shade]} -->")
            last_shade = shade
        if shade == "dome":
            parts.append(f'    <path android:pathData="{data}">')
            parts.append('        <aapt:attr name="android:fillColor">')
            parts.append(_gradient_xml(DOME_STOPS, start, end, "            "))
            parts.append("        </aapt:attr>")
            parts.append("    </path>")
        else:
            parts.append(
                f'    <path android:fillColor="{_hex(SHADE_COLORS[shade])}"')
            parts.append(f'        android:pathData="{data}" />')
    parts.append("</vector>")
    parts.append("")
    return "\n".join(parts)


def launcher_background_xml(viewport=108):
    """Text vector source: deep-green vertical backdrop gradient."""
    return "\n".join([
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"',
        '    xmlns:aapt="http://schemas.android.com/aapt"',
        f'    android:width="{viewport}dp"',
        f'    android:height="{viewport}dp"',
        f'    android:viewportWidth="{viewport}"',
        f'    android:viewportHeight="{viewport}">',
        "    <!-- ASO backdrop: deep abyss-green vertical gradient. -->",
        f'    <path android:pathData="M0,0h{viewport}v{viewport}h-{viewport}z">',
        '        <aapt:attr name="android:fillColor">',
        _gradient_xml(BG_STOPS, (0, 0), (0, viewport), "            "),
        "        </aapt:attr>",
        "    </path>",
        "</vector>",
        "",
    ])


def notification_icon_xml(factor=0.96):
    """Text vector source mirroring build_notification_icon()."""
    paths, _bbox = octopus_paths(24, factor=factor)
    merged = "".join(data for data, _shade in paths)
    return "\n".join([
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"',
        '    android:width="24dp"',
        '    android:height="24dp"',
        '    android:viewportWidth="24"',
        '    android:viewportHeight="24">',
        "    <!-- ASO octopus silhouette (status-bar monochrome). -->",
        '    <path',
        '        android:fillColor="#FFFFFFFF"',
        f'        android:pathData="{merged}" />',
        "</vector>",
        "",
    ])
