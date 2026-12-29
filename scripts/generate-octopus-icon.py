#!/usr/bin/env python3
"""ASO — professional octopus icon generator (v3).

Clean geometric octopus: a bell-shaped mantle over eight separated,
tapered arms flowing downward with gently flicking tips — no cartoon
face, no converging tassel. Abyss dark-green palette, flat tones by
arm depth (back darker, front lighter), gradient dome.

Geometry is defined once in a 512-space and reused for PNG (Pillow,
supersampled) and SVG (computed path data) so every surface matches:
  - PNG: icon-512, icon-512-maskable, icon-192, apple-touch-icon,
    favicon-32, aso-bubble-512 (transparent)
  - SVG: images/octopus-mark.svg, favicon.svg, images/logo-mark.svg,
    images/aso-bubble-icon.svg, images/aura-bubble-logo.svg
  - patches octopus-boot.js MARK_SVG and floating-assistant.js
    asoLogoSVG to the same mark.

Run: python3 scripts/generate-octopus-icon.py
"""
import math
import pathlib
import re

from PIL import Image, ImageDraw, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent

# ---------------- palette (abyss dark green, deepened) ----------------
BG_TOP = (12, 51, 43)        # #0C332B
BG_BOT = (4, 16, 13)         # #04100D
GRAD_TOP = (37, 211, 172)    # #25D3AC
GRAD_MID = (16, 150, 118)    # #109676
GRAD_BOT = (11, 122, 107)    # #0B7A6B
ARM_BACK = (9, 92, 80)       # #095C50
ARM_MID = (13, 130, 102)     # #0D8266
ARM_FRONT = (18, 174, 136)   # #12AE88
GLOW = (16, 150, 118)

# ---------------- geometry (512-space) ----------------
CX, CY = 256.0, 208.0
RX, RY = 112.0, 80.0

# (attach_x, attach_y, length_factor, shade) — shade: back | mid | front
ARM_SPECS = [
    (170, 272, 0.88, "back"),
    (196, 284, 1.04, "mid"),
    (222, 290, 1.14, "front"),
    (244, 290, 0.96, "front"),
    (268, 290, 1.10, "front"),
    (290, 290, 1.18, "front"),
    (316, 284, 1.00, "mid"),
    (342, 272, 0.86, "back"),
]


def _cubic(p0, p1, p2, p3, t):
    mt = 1.0 - t
    return (
        mt ** 3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t ** 3 * p3[0],
        mt ** 3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t ** 3 * p3[1],
    )


def arm_geometry(spec, samples):
    x, y, lf, shade = spec
    out = 1.0 if x >= CX else -1.0
    f = max(0.3, min(1.0, abs(x - CX) / 86.0))
    length = 148.0 * lf
    p0 = (x, y)
    p1 = (x + out * 12 * f, y + length * 0.36)
    p2 = (x + out * 38 * f, y + length * 0.72)
    p3 = (x + out * 10 * f, y + length * 0.99)  # tip hooks back inward
    centers = [_cubic(p0, p1, p2, p3, i / samples) for i in range(samples + 1)]
    w0 = {"back": 26.0, "mid": 29.0, "front": 33.0}[shade]
    w1 = 6.0
    left, right = [], []
    for i, c in enumerate(centers):
        if i == 0:
            dx, dy = centers[1][0] - c[0], centers[1][1] - c[1]
        elif i == samples:
            dx, dy = c[0] - centers[-2][0], c[1] - centers[-2][1]
        else:
            dx, dy = (centers[i + 1][0] - centers[i - 1][0],
                      centers[i + 1][1] - centers[i - 1][1])
        length_n = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / length_n, dx / length_n
        t = i / samples
        w = w0 * (1 - t) ** 0.8 + w1 * t
        left.append((c[0] + nx * w / 2, c[1] + ny * w / 2))
        right.append((c[0] - nx * w / 2, c[1] - ny * w / 2))
    return left + right[::-1], centers


def dome_points(samples=48):
    pts = []
    for i in range(samples + 1):
        a = math.pi + math.pi * i / samples  # pi..2pi (top arc, y-down)
        pts.append((CX + RX * math.cos(a), CY + RY * math.sin(a)))
    pts.append((CX + RX + 2, CY + 48))
    pts.append((CX + RX - 16, CY + 74))
    pts.append((CX + 40, CY + 84))
    pts.append((CX, CY + 88))
    pts.append((CX - 40, CY + 84))
    pts.append((CX - RX + 16, CY + 74))
    pts.append((CX - RX - 2, CY + 48))
    return pts


def octopus_bbox():
    pts = dome_points(48)
    for spec in ARM_SPECS:
        poly, _ = arm_geometry(spec, 24)
        pts.extend(poly)
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


def center_transform(box=100, fit=0.84):
    x0, y0, x1, y1 = octopus_bbox()
    w, h = x1 - x0, y1 - y0
    s = min(box * fit / w, box * fit / h)
    tx = box / 2 - s * (x0 + x1) / 2
    ty = box / 2 - s * (y0 + y1) / 2
    return tx, ty, s


# ---------------- raster helpers ----------------
def lerp_color(c1, c2, t):
    return tuple(round(c1[i] + (c2[i] - c1[i]) * t) for i in range(3))


def vgrad_rgb(size, stops):
    col = Image.new("RGBA", (1, size))
    for y in range(size):
        t = y / max(size - 1, 1)
        if t <= stops[0][0]:
            rgb = stops[0][1]
        elif t >= stops[-1][0]:
            rgb = stops[-1][1]
        else:
            rgb = stops[-1][1]
            for k in range(len(stops) - 1):
                p0, c0 = stops[k]
                p1, c1 = stops[k + 1]
                if p0 <= t <= p1:
                    local = 0 if p1 == p0 else (t - p0) / (p1 - p0)
                    rgb = lerp_color(c0, c1, local)
                    break
        col.putpixel((0, y), rgb + (255,))
    return col.resize((size, size))


def vgrad_rgba(size, stops):
    col = Image.new("RGBA", (1, size))
    for y in range(size):
        t = y / max(size - 1, 1)
        if t <= stops[0][0]:
            rgba = stops[0][1]
        elif t >= stops[-1][0]:
            rgba = stops[-1][1]
        else:
            rgba = stops[-1][1]
            for k in range(len(stops) - 1):
                p0, c0 = stops[k]
                p1, c1 = stops[k + 1]
                if p0 <= t <= p1:
                    local = 0 if p1 == p0 else (t - p0) / (p1 - p0)
                    rgba = tuple(round(c0[i] + (c1[i] - c0[i]) * local) for i in range(4))
                    break
        col.putpixel((0, y), rgba)
    return col.resize((size, size))


def scale_pt(p, u, cx, cy):
    return (cx + (p[0] - 256) * u, cy + (p[1] - 256) * u)


def render_octopus(size, scale=1.0, ss=4):
    """Render the octopus alone (transparent) at `size` px, centered."""
    S = size * ss
    u = (S / 512.0) * scale
    cx, cy = S / 2, S / 2

    def scaled(points):
        return [scale_pt(p, u, cx, cy) for p in points]

    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # full silhouette mask (glow + dome gradient positioning)
    mask_all = Image.new("L", (S, S), 0)
    md = ImageDraw.Draw(mask_all)
    md.polygon(scaled(dome_points(72)), fill=255)
    for spec in ARM_SPECS:
        poly, _ = arm_geometry(spec, 36)
        md.polygon(scaled(poly), fill=255)

    # very soft glow
    glow_alpha = mask_all.filter(ImageFilter.GaussianBlur(S * 0.022))
    glow_color = Image.new("RGBA", (S, S), GLOW + (0,))
    glow_color.putalpha(glow_alpha.point(lambda v: int(v * 0.18)))
    out.alpha_composite(glow_color)

    # back + mid arms first (flat depth tones, outer to inner)
    arms_layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ad = ImageDraw.Draw(arms_layer)
    shade_fill = {"back": ARM_BACK, "mid": ARM_MID, "front": ARM_FRONT}
    for spec in sorted(ARM_SPECS, key=lambda sp: -abs(sp[0] - CX)):
        if spec[3] == "front":
            continue
        poly, _ = arm_geometry(spec, 36)
        ad.polygon(scaled(poly), fill=shade_fill[spec[3]] + (255,))
    out.alpha_composite(arms_layer)

    # dome + front arms: one continuous vertical gradient column
    main_mask = Image.new("L", (S, S), 0)
    mmd = ImageDraw.Draw(main_mask)
    mmd.polygon(scaled(dome_points(72)), fill=255)
    for spec in ARM_SPECS:
        if spec[3] == "front":
            poly, _ = arm_geometry(spec, 36)
            mmd.polygon(scaled(poly), fill=255)
    top_y, mid_y, bot_y = CY - RY, CY + 88, 472
    f_top = (cy + (top_y - 256) * u) / S
    f_mid = (cy + (mid_y - 256) * u) / S
    f_bot = (cy + (bot_y - 256) * u) / S
    grad = vgrad_rgb(S, [(f_top, GRAD_TOP), (f_mid, GRAD_MID), (f_bot, GRAD_BOT)])
    main_layer = Image.composite(grad, Image.new("RGBA", (S, S), (0, 0, 0, 0)), main_mask)
    out.alpha_composite(main_layer)

    return out.resize((size, size), Image.LANCZOS)


def render_variant(size, rounded=True, scale=0.94):
    S = size
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bg = vgrad_rgb(S, [(0.0, BG_TOP), (1.0, BG_BOT)])
    mask = None
    if rounded:
        mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.225), fill=255)
        bg.putalpha(mask)
    img.alpha_composite(bg)
    # faint radial glow behind the mark
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    r = S * 0.42
    gd.ellipse([S / 2 - r, S / 2 - r * 0.9, S / 2 + r, S / 2 + r * 0.9], fill=GLOW + (26,))
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.06))
    if rounded:
        glow.putalpha(Image.composite(glow.getchannel("A"), Image.new("L", (S, S), 0), mask))
    img.alpha_composite(glow)
    img.alpha_composite(render_octopus(S, scale=scale))
    return img


# ---------------- SVG generation ----------------
def path_from_points(points, digits=1):
    fmt = "{:.%df}" % digits
    parts = []
    for i, (x, y) in enumerate(points):
        parts.append(("M" if i == 0 else "L") + fmt.format(x) + " " + fmt.format(y))
    return " ".join(parts) + " Z"


def octopus_svg_group(dome_fill, front_fill="#12AE88", samples=16):
    out = []
    shade_hex = {"back": "#0A6B5C", "mid": "#0E8A6E", "front": front_fill}
    for spec in sorted(ARM_SPECS, key=lambda sp: -abs(sp[0] - CX)):
        poly, _ = arm_geometry(spec, samples)
        out.append('<path d="%s" fill="%s"/>' % (path_from_points(poly), shade_hex[spec[3]]))
    out.append('<path d="%s" fill="%s"/>' % (path_from_points(dome_points(40)), dome_fill))
    return "".join(out)


def centered_g(dome_fill, front_fill, box, samples=16):
    tx, ty, s = center_transform(box)
    return '<g transform="translate(%.2f,%.2f) scale(%.5f)">%s</g>' % (
        tx, ty, s, octopus_svg_group(dome_fill, front_fill, samples=samples))


RXSQ = 'x="2" y="2" width="96" height="96" rx="24"'


def svg_mark(title, desc):
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" role="img" aria-labelledby="asoMarkTitle asoMarkDesc">\n'
        '  <title id="asoMarkTitle">' + title + '</title>\n'
        '  <desc id="asoMarkDesc">' + desc + '</desc>\n'
        '  <defs>\n'
        '    <linearGradient id="bgGrad" x1="50" y1="0" x2="50" y2="100" gradientUnits="userSpaceOnUse">'
        '<stop offset="0" stop-color="#0C332B"/><stop offset="1" stop-color="#04100D"/></linearGradient>\n'
        '    <linearGradient id="domeGrad" x1="256" y1="118" x2="256" y2="472" gradientUnits="userSpaceOnUse">'
        '<stop offset="0" stop-color="#25D3AC"/><stop offset="0.5" stop-color="#109676"/><stop offset="1" stop-color="#0B7A6B"/></linearGradient>\n'
        '  </defs>\n'
        '  <rect ' + RXSQ + ' fill="url(#bgGrad)"/>\n'
        '  <rect ' + RXSQ + ' fill="none" stroke="#19F0C3" stroke-opacity="0.35"/>\n'
        '  ' + centered_g("url(#domeGrad)", "url(#domeGrad)", 100) + '\n'
        '</svg>\n'
    )


def svg_bubble():
    x0, y0, x1, y1 = octopus_bbox()
    s = min(400.0 / (x1 - x0), 410.0 / (y1 - y0))
    tx = 256 - s * (x0 + x1) / 2
    ty = 256 - s * (y0 + y1) / 2
    inner = octopus_svg_group("url(#asoBubbleOcto)", "url(#asoBubbleOcto)", samples=18)
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none" role="img" aria-labelledby="asoBubbleTitle asoBubbleDesc">\n'
        '  <title id="asoBubbleTitle">ASO Octopus Arms — Bubble Mark</title>\n'
        '  <desc id="asoBubbleDesc">شعار فقاعة ASO: أخطبوط هندسي بلون أعماق أخضر داخل قرص داكن بإطار متدرج. بلا حروف أو نص.</desc>\n'
        '  <defs>\n'
        '    <radialGradient id="asoBubblePlate" cx="35%" cy="30%" r="80%">'
        '<stop offset="0%" stop-color="#0C332B"/><stop offset="60%" stop-color="#061A16"/><stop offset="100%" stop-color="#04100D"/></radialGradient>\n'
        '    <linearGradient id="asoBubbleRing" x1="92" y1="72" x2="420" y2="440" gradientUnits="userSpaceOnUse">'
        '<stop offset="0%" stop-color="#7CFFB2"/><stop offset="55%" stop-color="#19F0C3"/><stop offset="100%" stop-color="#0E9F7A"/></linearGradient>\n'
        '    <linearGradient id="asoBubbleOcto" x1="256" y1="120" x2="256" y2="472" gradientUnits="userSpaceOnUse">'
        '<stop offset="0%" stop-color="#25D3AC"/><stop offset="50%" stop-color="#109676"/><stop offset="1" stop-color="#0B7A6B"/></linearGradient>\n'
        '  </defs>\n'
        '  <circle cx="256" cy="256" r="248.3" fill="url(#asoBubblePlate)" fill-opacity="0.8" stroke="url(#asoBubbleRing)" stroke-opacity="0.55" stroke-width="3"/>\n'
        '  <g transform="translate(' + format(tx, ".1f") + "," + format(ty, ".1f") + ') scale(' + format(s, ".4f") + ')">' + inner + '</g>\n'
        '</svg>\n'
    )


def boot_mark_svg():
    return (
        '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
        '<defs>'
        '<radialGradient id="obPlate" cx="38%" cy="28%" r="85%"><stop offset="0" stop-color="#0C332B"/><stop offset="50%" stop-color="#061A16"/><stop offset="100%" stop-color="#04100D"/></radialGradient>'
        '<linearGradient id="obArm" x1="256" y1="118" x2="256" y2="472" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#25D3AC"/><stop offset="50%" stop-color="#109676"/><stop offset="1" stop-color="#0B7A6B"/></linearGradient>'
        '</defs>'
        '<rect x="2" y="2" width="96" height="96" rx="26" fill="url(#obPlate)" stroke="#19F0C3" stroke-width="1.4" stroke-opacity="0.55"/>'
        + centered_g("url(#obArm)", "url(#obArm)", 100, samples=14) +
        '</svg>'
    )


def floating_logo_function():
    inner = octopus_svg_group("url(#OCTOID)", "url(#OCTOID)", samples=12)
    _segs = inner.split("url(#OCTOID)")

    def _js_single(t):
        return "'" + t.replace("\\", "\\\\").replace("'", "\\'") + "'"

    _parts = []
    for _i, _seg in enumerate(_segs):
        if _i == 0:
            _parts.append(_js_single(_seg + "url(#"))
        elif _i == len(_segs) - 1:
            _parts.append(_js_single(")" + _seg))
        else:
            _parts.append(_js_single(")" + _seg + "url(#"))
    octo_expr = " + octoId + ".join(_parts)
    tx, ty, s = center_transform(100)
    g_open = '<g transform="translate(%.2f,%.2f) scale(%.5f)">' % (tx, ty, s)
    return (
        "  function asoLogoSVG(className) {\n"
        "    logoCounter += 1;\n"
        "    const ringId = \"tmdAsoRing_\" + logoCounter;\n"
        "    const octoId = \"tmdAsoOcto_\" + logoCounter;\n"
        "    const haloId = \"tmdAsoHalo_\" + logoCounter;\n"
        "    const plateId = \"tmdAsoPlate_\" + logoCounter;\n"
        "    return (\n"
        "      '<svg class=\"' + (className || \"tmd-aso-logo tmd-aura-logo\") + '\" viewBox=\"0 0 100 100\" fill=\"none\" aria-hidden=\"true\" focusable=\"false\">' +\n"
        "      \"<defs>\" +\n"
        "      '<radialGradient id=\"' + plateId + '\" cx=\"35%\" cy=\"30%\" r=\"80%\">' +\n"
        "      '<stop offset=\"0%\" stop-color=\"#0C332B\"/>' +\n"
        "      '<stop offset=\"60%\" stop-color=\"#061A16\"/>' +\n"
        "      '<stop offset=\"100%\" stop-color=\"#04100D\"/>' +\n"
        "      \"</radialGradient>\" +\n"
        "      '<linearGradient id=\"' + ringId + '\" x1=\"18\" y1=\"14\" x2=\"82\" y2=\"86\" gradientUnits=\"userSpaceOnUse\">' +\n"
        "      '<stop offset=\"0%\" stop-color=\"#7CFFB2\"/>' +\n"
        "      '<stop offset=\"55%\" stop-color=\"#19F0C3\"/>' +\n"
        "      '<stop offset=\"100%\" stop-color=\"#0E9F7A\"/>' +\n"
        "      \"</linearGradient>\" +\n"
        "      '<linearGradient id=\"' + octoId + '\" x1=\"256\" y1=\"118\" x2=\"256\" y2=\"472\" gradientUnits=\"userSpaceOnUse\">' +\n"
        "      '<stop offset=\"0%\" stop-color=\"#25D3AC\"/>' +\n"
        "      '<stop offset=\"50%\" stop-color=\"#109676\"/>' +\n"
        "      '<stop offset=\"100%\" stop-color=\"#0B7A6B\"/>' +\n"
        "      \"</linearGradient>\" +\n"
        "      '<radialGradient id=\"' + haloId + '\" cx=\"50%\" cy=\"50%\" r=\"50%\">' +\n"
        "      '<stop offset=\"0%\" stop-color=\"#7CFFB2\" stop-opacity=\"0.16\"/>' +\n"
        "      '<stop offset=\"70%\" stop-color=\"#7CFFB2\" stop-opacity=\"0.05\"/>' +\n"
        "      '<stop offset=\"100%\" stop-color=\"#7CFFB2\" stop-opacity=\"0\"/>' +\n"
        "      \"</radialGradient>\" +\n"
        "      \"</defs>\" +\n"
        "      '<circle cx=\"50\" cy=\"50\" r=\"49\" fill=\"url(#' + haloId + ')\"/>' +\n"
        "      '<circle cx=\"50\" cy=\"50\" r=\"48.5\" fill=\"url(#' + plateId + ')\" fill-opacity=\"0.8\" stroke=\"url(#' + ringId + ')\" stroke-opacity=\"0.55\" stroke-width=\"1\"/>' +\n"
        "      '" + g_open + "' + " + octo_expr + " + '</g>' +\n"
        "      \"</svg>\"\n"
        "    );\n"
        "  }"
    )


def patch_js_files():
    boot_path = ROOT / "octopus-boot.js"
    boot = boot_path.read_text()
    js_expr = "'" + boot_mark_svg().replace("'", "\\'") + "'"
    pattern = r"var MARK_SVG =\n.*?;\n"
    m = re.search(pattern, boot, flags=re.DOTALL)
    assert m, "MARK_SVG assignment not found"
    boot = boot[:m.start()] + "var MARK_SVG =\n    " + js_expr + ";\n" + boot[m.end():]
    boot_path.write_text(boot)
    print("patched octopus-boot.js MARK_SVG")

    float_path = ROOT / "floating-assistant.js"
    src = float_path.read_text()
    pattern2 = r"  function asoLogoSVG\(className\) \{.*?^  \}\n"
    m2 = re.search(pattern2, src, flags=re.DOTALL | re.MULTILINE)
    assert m2, "asoLogoSVG function not found"
    src = src[:m2.start()] + floating_logo_function() + "\n" + src[m2.end():]
    float_path.write_text(src)
    print("patched floating-assistant.js asoLogoSVG")


def main():
    img = ROOT / "images"
    img.mkdir(exist_ok=True)

    render_variant(512, rounded=True, scale=1.02).save(img / "icon-512.png")
    print("icon-512.png")
    render_variant(512, rounded=False, scale=0.82).save(img / "icon-512-maskable.png")
    print("icon-512-maskable.png")
    render_variant(192, rounded=True, scale=1.02).save(img / "icon-192.png")
    print("icon-192.png")
    render_variant(180, rounded=True, scale=1.02).save(img / "apple-touch-icon.png")
    print("apple-touch-icon.png")
    render_variant(32, rounded=True, scale=1.02).save(img / "favicon-32.png")
    print("favicon-32.png")
    _bubble_png = render_octopus(512, scale=1.30)
    _bubble_png.save(img / "aso-bubble-512.png")
    _bubble_png.save(img / "aso-bubble-icon-512.png")
    print("aso-bubble-512.png")

    mark = svg_mark(
        "Octopus Mark — ASO Octopus Arms",
        "شعار ASO Octopus Arms: أخطبوط هندسي أنيق — قبّة وثمانية أذرع طويلة متموّجة بلون أعماق أخضر متدرج على خلفية داكنة. بلا حروف أو نص.",
    )
    (img / "octopus-mark.svg").write_text(mark)
    (ROOT / "favicon.svg").write_text(mark)
    (img / "logo-mark.svg").write_text(svg_mark(
        "ASO Octopus Arms — Octopus Mark",
        "شعار ASO Octopus Arms: أخطبوط هندسي أنيق بلون أعماق أخضر متدرج على خلفية داكنة. بلا حروف أو نص.",
    ))
    bubble = svg_bubble()
    (img / "aso-bubble-icon.svg").write_text(bubble)
    (img / "aura-bubble-logo.svg").write_text(bubble)
    print("svgs written")

    patch_js_files()
    print("DONE")


if __name__ == "__main__":
    main()
