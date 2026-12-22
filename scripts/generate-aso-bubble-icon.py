#!/usr/bin/env python3
"""Generate the Aso AI floating-bubble icon assets from one geometry:
  - images/aso-bubble-icon.svg          (512 viewBox source)
  - images/aso-bubble-icon-512.png      (512x512, transparent corners)
  - images/aura-bubble-logo.svg         (legacy path, same new artwork)

Geometry (100-unit space, SVG and PNG identical):
  perfect circle, dark fill at 80% opacity, thin gold ring (1 unit,
  55% opacity), centered gold 4-point star with tip-to-tip diameter
  60% of the icon, and a very soft gold halo (max alpha 0.16).
No square plate, no dashed ring, no center dot, no sparkle dots.
"""
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_SVG = ROOT / "images" / "aso-bubble-icon.svg"
LEGACY_SVG = ROOT / "images" / "aura-bubble-logo.svg"
OUT_PNG = ROOT / "images" / "aso-bubble-icon-512.png"

# Star polygon (100-unit space): tips on the axes at r=30 (60% diameter),
# inner vertices on the diagonals at (+-6.5, +-6.5).
STAR = [(50, 20), (56.5, 43.5), (80, 50), (56.5, 56.5),
        (50, 80), (43.5, 56.5), (20, 50), (43.5, 43.5)]
# Facet triangles (subtle light/shade over the gold star).
FACETS = [
    ("255,255,255", "0.28", [(50, 20), (56.5, 43.5), (50, 50)]),
    ("156,122,42", "0.18", [(80, 50), (56.5, 56.5), (50, 50)]),
    ("156,122,42", "0.14", [(50, 80), (43.5, 56.5), (50, 50)]),
    ("255,255,255", "0.12", [(20, 50), (43.5, 43.5), (50, 50)]),
]


def svg(scale=5.12):
    def pts(seq):
        return " ".join(f"{x*scale:.1f},{y*scale:.1f}" for x, y in seq)
    facets = "\n    ".join(
        f'<path d="M{pts(p)} Z" fill="rgb({rgb})" fill-opacity="{a}"/>'.replace(" Z", " Z")
        for rgb, a, p in FACETS)
    # Build path data properly (M ... L ... Z)
    def path(seq):
        return "M" + " L".join(f"{x*scale:.1f} {y*scale:.1f}" for x, y in seq) + " Z"
    facets = "\n    ".join(
        f'<path d="{path(p)}" fill="rgb({rgb})" fill-opacity="{a}"/>'
        for rgb, a, p in FACETS)
    size = 100 * scale
    c = 50 * scale
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size:g} {size:g}" fill="none" role="img" aria-labelledby="asoBubbleTitle asoBubbleDesc">
  <title id="asoBubbleTitle">Aso AI — فقاعة النجمة الذهبية</title>
  <desc id="asoBubbleDesc">أيقونة Aso AI العائمة: دائرة داكنة بشفافية 80% وإطار ذهبي رفيع، ونجمة ذهبية رباعية حادة في المنتصف بقطر 60% من الأيقونة وتوهج ناعم جدًا. خلفية شفافة.</desc>
  <defs>
    <radialGradient id="asoBubblePlate" cx="35%" cy="30%" r="80%">
      <stop offset="0%" stop-color="#23211C"/>
      <stop offset="60%" stop-color="#151412"/>
      <stop offset="100%" stop-color="#0C0B0A"/>
    </radialGradient>
    <linearGradient id="asoBubbleRing" x1="{18*scale:.1f}" y1="{14*scale:.1f}" x2="{82*scale:.1f}" y2="{86*scale:.1f}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#F0D695"/>
      <stop offset="55%" stop-color="#E8C766"/>
      <stop offset="100%" stop-color="#C9A227"/>
    </linearGradient>
    <linearGradient id="asoBubbleStar" x1="{32*scale:.1f}" y1="{22*scale:.1f}" x2="{68*scale:.1f}" y2="{78*scale:.1f}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFF6DA"/>
      <stop offset="45%" stop-color="#EFD284"/>
      <stop offset="100%" stop-color="#D9B45C"/>
    </linearGradient>
    <radialGradient id="asoBubbleHalo" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#E8C766" stop-opacity="0.16"/>
      <stop offset="70%" stop-color="#E8C766" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#E8C766" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <circle cx="{c:g}" cy="{c:g}" r="{49.5*scale:.1f}" fill="url(#asoBubbleHalo)"/>
  <circle cx="{c:g}" cy="{c:g}" r="{48.5*scale:.1f}" fill="url(#asoBubblePlate)" fill-opacity="0.8" stroke="url(#asoBubbleRing)" stroke-opacity="0.55" stroke-width="{1*scale:.2f}"/>
  <path d="{path(STAR)}" fill="url(#asoBubbleStar)"/>
    {facets}
</svg>
"""


def lerp(a, b, t):
    return a + (b - a) * t


def grad(stops, t):
    """stops: [(offset, (r,g,b)), ...] -> (r,g,b) floats"""
    if t <= stops[0][0]:
        return stops[0][1]
    for (o0, c0), (o1, c1) in zip(stops, stops[1:]):
        if t <= o1:
            f = (t - o0) / (o1 - o0) if o1 > o0 else 0.0
            return (lerp(c0[0], c1[0], f), lerp(c0[1], c1[1], f), lerp(c0[2], c1[2], f))
    return stops[-1][1]


PLATE = [(0.0, (0x23, 0x21, 0x1C)), (0.60, (0x15, 0x14, 0x12)), (1.0, (0x0C, 0x0B, 0x0A))]
RING = [(0.0, (0xF0, 0xD6, 0x95)), (0.55, (0xE8, 0xC7, 0x66)), (1.0, (0xC9, 0xA2, 0x27))]
STAR_G = [(0.0, (0xFF, 0xF6, 0xDA)), (0.45, (0xEF, 0xD2, 0x84)), (1.0, (0xD9, 0xB4, 0x5C))]
GOLD = (0xE8, 0xC7, 0x66)


def in_star(u, v):
    # Ray casting against the concave star polygon.
    inside = False
    j = len(STAR) - 1
    for i in range(len(STAR)):
        xi, yi = STAR[i]
        xj, yj = STAR[j]
        if (yi > v) != (yj > v) and u < (xj - xi) * (v - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def in_tri(u, v, tri):
    (x0, y0), (x1, y1), (x2, y2) = tri
    d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
    if d == 0:
        return False
    a = ((y1 - y2) * (u - x2) + (x2 - x1) * (v - y2)) / d
    b = ((y2 - y0) * (u - x2) + (x0 - x2) * (v - y0)) / d
    return a >= 0 and b >= 0 and a + b <= 1


def render_png(size=512, ss=4):
    """Supersampled rasterizer (stdlib only): sharp smooth edges, no pixelation."""
    big = size * ss
    buf = bytearray(big * big * 4)
    for py in range(big):
        v = (py + 0.5) * 100.0 / big
        dy = v - 50.0
        row = py * big * 4
        # Circle horizontal span for this row (halo radius 49.5).
        rem = 49.5 * 49.5 - dy * dy
        if rem < 0:
            continue
        half = rem ** 0.5
        x0 = max(0, int((50.0 - half) * big / 100.0))
        x1 = min(big - 1, int((50.0 + half) * big / 100.0))
        for px in range(x0, x1 + 1):
            u = (px + 0.5) * 100.0 / big
            dx = u - 50.0
            d2 = dx * dx + dy * dy
            # Halo alpha (radial, max 0.16 at center -> 0 at r=49.5)
            t_h = (d2 ** 0.5) / 49.5
            a_halo = 0.16 if t_h < 0.0 else (0.05 + (0.16 - 0.05) * (0.70 - t_h) / 0.70 if t_h < 0.70 else 0.05 * (1.0 - t_h) / 0.30)
            r, g, b = GOLD
            a = a_halo
            if d2 <= 49.0 * 49.0:
                # Plate fill at 80% over the halo.
                t_p = ((u - 35.0) ** 2 + (v - 30.0) ** 2) ** 0.5 / 80.0
                pr, pg, pb = grad(PLATE, min(1.0, t_p))
                r = pr * 0.8 + r * 0.2
                g = pg * 0.8 + g * 0.2
                b = pb * 0.8 + b * 0.2
                a = 0.8 + a * 0.2
                if d2 > 48.0 * 48.0:
                    # Thin gold ring: stroke centered on r=48.5, width 1, alpha .55.
                    t_r = ((u - 18) * 64 + (v - 14) * 72) / (64 * 64 + 72 * 72)
                    rr, rg, rb = grad(RING, min(1.0, max(0.0, t_r)))
                    r = rr * 0.55 + r * 0.45
                    g = rg * 0.55 + g * 0.45
                    b = rb * 0.55 + b * 0.45
                    a = 0.55 + a * 0.45
                elif 20.0 <= u <= 80.0 and 20.0 <= v <= 80.0 and in_star(u, v):
                    t_s = ((u - 32) * 36 + (v - 22) * 56) / (36 * 36 + 56 * 56)
                    sr, sg, sb = grad(STAR_G, min(1.0, max(0.0, t_s)))
                    r, g, b = sr, sg, sb
                    a = 1.0
                    for rgb_s, fa, tri in FACETS:
                        if in_tri(u, v, tri):
                            fa = float(fa)
                            fr, fg, fb = (int(x) for x in rgb_s.split(","))
                            r = fr * fa + r * (1 - fa)
                            g = fg * fa + g * (1 - fa)
                            b = fb * fa + b * (1 - fa)
            i = row + px * 4
            buf[i] = int(min(255, max(0, r)))
            buf[i + 1] = int(min(255, max(0, g)))
            buf[i + 2] = int(min(255, max(0, b)))
            buf[i + 3] = int(min(255, max(0, a * 255)))
    # Box downsample ss x ss -> size.
    out = bytearray(size * size * 4)
    n = ss * ss
    for y in range(size):
        for x in range(size):
            sr = sg = sb = sa = 0
            for oy in range(y * ss, y * ss + ss):
                base = oy * big * 4 + x * ss * 4
                for ox in range(ss):
                    i = base + ox * 4
                    sr += buf[i]; sg += buf[i + 1]; sb += buf[i + 2]; sa += buf[i + 3]
            i = (y * size + x) * 4
            out[i] = sr // n; out[i + 1] = sg // n; out[i + 2] = sb // n; out[i + 3] = sa // n
    return encode_png(out, size)


def encode_png(rgba, size):
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    raw = bytearray()
    stride = size * 4
    for y in range(size):
        raw.append(0)
        raw += rgba[y * stride:(y + 1) * stride]
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    return png


def main():
    text = svg()
    OUT_SVG.write_text(text)
    LEGACY_SVG.write_text(text)
    OUT_PNG.write_bytes(render_png())
    print(f"wrote {OUT_SVG} ({OUT_SVG.stat().st_size} bytes)")
    print(f"wrote {OUT_PNG} ({OUT_PNG.stat().st_size} bytes) 512x512 RGBA")


if __name__ == "__main__":
    main()
