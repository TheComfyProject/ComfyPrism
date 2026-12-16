#!/usr/bin/env python3
"""ComfyPrism logo set: hand-drawn SVG + PIL-rendered PNGs (same geometry).

Official logo (chosen by Tsuchiya, formerly alt B; geometry rebalanced
2026-12-16): black rounded tile, prism centred on x=256, white beam in from
the left frame, continuous spectrum wedge out to the right frame, amber dot
seated at the prism apex with a dark separation ring. A subtle dark outline keeps the tile edge visible on dark
backgrounds. Small sizes use a simplified variant (thicker strokes, larger
prism, fewer spectrum stripes). Alt A: deep-cobalt tile, discrete spectrum
bands, amber entry dot. Alt C: open-C arc around a prism with spectrum dots.
"""
import math, os
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.expanduser('~/workspace/your_files/comfyprism-logo')
os.makedirs(OUT, exist_ok=True)

COBALT = '#1E3A7A'; COBALT_LIGHT = '#2A4C96'; CREAM = '#FFF6E9'
AMBER = '#FFB040'; INK = '#1C2440'; BLACK = '#0A0A12'
SPECTRUM = ['#FF5A5A', '#FF9F43', '#FFD23F', '#4CC96F', '#3FA7FF', '#8B6FF0']

def hx(c, a=255):
    c = c.lstrip('#')
    return tuple(int(c[i:i+2], 16) for i in (0, 2, 4)) + (a,)

# ---------- shared geometry (512 canvas) ----------
PRISM = [(252, 118), (138, 382), (366, 382)]
BEAM = ((64, 230), (200, 254))
ENTRY = (197, 253)
EXIT = (330, 298)
BAND_ENDS = [(488, 322), (488, 354), (488, 386), (488, 418), (488, 450), (488, 482)]

# ---------- SVG ----------
def bands_svg(width=19, ends=BAND_ENDS, origin=EXIT, colors=SPECTRUM):
    return ''.join(
        f'<line x1="{origin[0]}" y1="{origin[1]}" x2="{x}" y2="{y}" '
        f'stroke="{c}" stroke-width="{width}" stroke-linecap="round"/>'
        for (x, y), c in zip(ends, colors))

def prism_svg(stroke=CREAM, width=30, fill=COBALT_LIGHT, fill_op=0.55, pts=PRISM):
    p = ' '.join(f'{x},{y}' for x, y in pts)
    return (f'<polygon points="{p}" fill="{fill}" fill-opacity="{fill_op}" '
            f'stroke="{stroke}" stroke-width="{width}" stroke-linejoin="round"/>')

def alt_a_svg(tile=COBALT, prism_fill=COBALT_LIGHT, mono=None):
    if mono:
        beam_c = prism_c = dot_c = mono
        bands = bands_svg(colors=[mono] * 6)
        fill, fill_op = mono, 0.12
    else:
        beam_c = prism_c = CREAM; dot_c = AMBER
        bands = bands_svg(); fill, fill_op = prism_fill, 0.55
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><title>ComfyPrism</title>
<defs><clipPath id="tile"><rect width="512" height="512" rx="112"/></clipPath></defs>
<rect width="512" height="512" rx="112" fill="{tile}"/>
<g clip-path="url(#tile)">
{bands}
<line x1="{BEAM[0][0]}" y1="{BEAM[0][1]}" x2="{BEAM[1][0]}" y2="{BEAM[1][1]}" stroke="{beam_c}" stroke-opacity="0.35" stroke-width="42" stroke-linecap="round"/>
<line x1="{BEAM[0][0]}" y1="{BEAM[0][1]}" x2="{BEAM[1][0]}" y2="{BEAM[1][1]}" stroke="{beam_c}" stroke-width="20" stroke-linecap="round"/>
{prism_svg(prism_c, 30, fill, fill_op)}
<circle cx="{ENTRY[0]}" cy="{ENTRY[1]}" r="21" fill="{dot_c}" stroke="{beam_c}" stroke-width="6"/>
</g></svg>
'''

# ---------- official logo B geometry ----------
B_PRISM = [(256, 132), (146, 388), (366, 388)]
B_BEAM = ((9, 236), (201, 260))
B_EXIT = (321, 284)
# simplified small-size geometry: larger prism, thicker strokes, same balance
B_PRISM_S = [(256, 96), (112, 400), (400, 400)]
B_BEAM_S = ((9, 224), (183, 248))
B_EXIT_S = (347, 288)
TILE_EDGE = '#3A3A3A'

def wedge_svg(origin=B_EXIT, x_end=503, y0=300, step=16, colors=SPECTRUM):
    return ''.join(
        f'<polygon points="{origin[0]},{origin[1]} {x_end},{y0+i*step} '
        f'{x_end},{y0+(i+1)*step}" fill="{c}"/>'
        for i, c in enumerate(colors))

def primary_b_svg(simple=False, ui=False, mono=None):
    """Official B. simple=True: favicon/small sizes. ui=True: in-app small
    display (sidebar/avatar), same geometry with legible stroke weights."""
    if simple:
        pts, beam, exit_pt = B_PRISM_S, B_BEAM_S, B_EXIT_S
        wedge = wedge_svg(exit_pt, 503, 304, 24, SPECTRUM[::2] + [SPECTRUM[-1]])
        beam_w, glow_w, prism_w, dot_r = 26, 0, 34, 24
    elif ui:
        pts, beam, exit_pt = B_PRISM, B_BEAM, B_EXIT
        wedge = wedge_svg()
        beam_w, glow_w, prism_w, dot_r = 17, 0, 22, 17
    else:
        pts, beam, exit_pt = B_PRISM, B_BEAM, B_EXIT
        wedge = wedge_svg()
        beam_w, glow_w, prism_w, dot_r = 12, 0, 14, 13
    if mono:
        beam_c = prism_c = dot_c = mono
        wedge = wedge_svg(exit_pt, 503, 300 if not simple else 304,
                          16 if not simple else 24, [mono] * (6 if not simple else 4))
        fill, fill_op = mono, 0.10
    else:
        beam_c = prism_c = CREAM; dot_c = AMBER
        fill, fill_op = '#FFFFFF', 0.08
    glow = (f'<line x1="{beam[0][0]}" y1="{beam[0][1]}" x2="{beam[1][0]}" '
            f'y2="{beam[1][1]}" stroke="{beam_c}" stroke-opacity="0.3" '
            f'stroke-width="{glow_w}" stroke-linecap="round"/>\n') if glow_w else ''
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><title>ComfyPrism</title>
<defs><clipPath id="tile"><rect width="512" height="512" rx="112"/></clipPath></defs>
<rect width="512" height="512" rx="112" fill="{BLACK}"/>
<g clip-path="url(#tile)">
{wedge}
{glow}<line x1="{beam[0][0]}" y1="{beam[0][1]}" x2="{beam[1][0]}" y2="{beam[1][1]}" stroke="{beam_c}" stroke-width="{beam_w}"/>
{prism_svg(prism_c, prism_w, fill, fill_op, pts)}
<circle cx="{pts[0][0]}" cy="{pts[0][1]}" r="{dot_r}" fill="{dot_c}" stroke="{BLACK}" stroke-width="7"/>
</g>
<rect x="3" y="3" width="506" height="506" rx="109" fill="none" stroke="{TILE_EDGE}" stroke-width="6"/>
</svg>
'''

def mark_svg(prism_c=INK, beam_c=INK, ring='#FFFFFF'):
    """Transparent mark in the official B geometry (for light backgrounds;
    pass CREAM for dark backgrounds)."""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><title>ComfyPrism</title>
{wedge_svg(B_EXIT, 503)}
<line x1="{B_BEAM[0][0]}" y1="{B_BEAM[0][1]}" x2="{B_BEAM[1][0]}" y2="{B_BEAM[1][1]}" stroke="{beam_c}" stroke-width="14" stroke-linecap="round"/>
{prism_svg(prism_c, 18, prism_c, 0.06, B_PRISM)}
<circle cx="256" cy="132" r="15" fill="{AMBER}" stroke="{ring}" stroke-width="7"/>
</svg>
'''

def arc_path(cx, cy, r, a1, a2):
    # PIL-style angles: degrees, 0 = east, clockwise (y down)
    x1, y1 = cx + r * math.cos(math.radians(a1)), cy + r * math.sin(math.radians(a1))
    x2, y2 = cx + r * math.cos(math.radians(a2)), cy + r * math.sin(math.radians(a2))
    return f'M {x1:.1f} {y1:.1f} A {r} {r} 0 1 1 {x2:.1f} {y2:.1f}'

def alt_c_svg():
    pts = [(256, 150), (168, 350), (344, 350)]
    dots = ''.join(
        f'<circle cx="{336+i*34}" cy="{306+i*26}" r="16" fill="{c}"/>'
        for i, c in enumerate(SPECTRUM[:5]))
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><title>ComfyPrism (alt C)</title>
<path d="{arc_path(256, 256, 196, 40, 320)}" fill="none" stroke="{COBALT}" stroke-width="54" stroke-linecap="round"/>
<line x1="140" y1="238" x2="206" y2="258" stroke="{COBALT}" stroke-width="18" stroke-linecap="round"/>
{prism_svg(COBALT, 24, COBALT, 0.10, pts)}
{dots}
<circle cx="206" cy="258" r="18" fill="{AMBER}" stroke="{COBALT}" stroke-width="5"/>
</svg>
'''

def lockup_svg(dark=False):
    text_c = CREAM if dark else INK
    sub_c = '#A3A3A3' if dark else '#6B7290'
    inner = primary_b_svg().split('\n', 1)[1].rsplit('</svg>', 1)[0]
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1560 512"><title>ComfyPrism</title>
<g>{inner}</g>
<text x="584" y="288" font-family="'Segoe UI', 'Helvetica Neue', Arial, sans-serif" font-size="148" font-weight="700" letter-spacing="-2" fill="{text_c}">ComfyPrism</text>
<text x="590" y="372" font-family="'Segoe UI', 'Helvetica Neue', Arial, sans-serif" font-size="42" font-weight="600" letter-spacing="10" fill="{sub_c}">OFFLINE COGNITIVE SYSTEM</text>
</svg>
'''

# ---------- PIL rendering (supersampled) ----------
SS = 4
def line(d, p1, p2, fill, width):
    d.line([p1, p2], fill=fill, width=width)
    r = width / 2
    for x, y in (p1, p2):
        d.ellipse([x-r, y-r, x+r, y+r], fill=fill)

def scaled(pts, s):
    return [(x*s, y*s) for x, y in pts]

def draw_alt_a(size, tile=COBALT, prism_fill=COBALT_LIGHT, mono=None, simple=False):
    S = size * SS; s = S / 512
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, 'RGBA')
    d.rounded_rectangle([0, 0, S-1, S-1], radius=112*s, fill=hx(tile))
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer, 'RGBA')
    beam_c = prism_c = mono or CREAM
    dot_c = mono or AMBER
    if simple:
        ends = BAND_ENDS[::2] if not mono else BAND_ENDS[::2]
        colors = (SPECTRUM[::2] if not mono else [mono]*3)
        for (x, y), c in zip(ends, colors):
            line(ld, (EXIT[0]*s, EXIT[1]*s), (x*s, y*s), hx(c), int(40*s))
        line(ld, scaled([BEAM[0]], s)[0], scaled([BEAM[1]], s)[0], hx(beam_c), int(36*s))
        ld.polygon(scaled(PRISM, s), fill=hx(mono or prism_fill, 140))
        for a, b in zip(PRISM, PRISM[1:] + PRISM[:1]):
            line(ld, (a[0]*s, a[1]*s), (b[0]*s, b[1]*s), hx(prism_c), int(46*s))
        r = 32*s
        ld.ellipse([ENTRY[0]*s-r, ENTRY[1]*s-r, ENTRY[0]*s+r, ENTRY[1]*s+r],
                   fill=hx(dot_c), outline=hx(beam_c), width=max(1, int(8*s)))
    else:
        for (x, y), c in zip(BAND_ENDS, SPECTRUM if not mono else [mono]*6):
            line(ld, (EXIT[0]*s, EXIT[1]*s), (x*s, y*s), hx(c), int(19*s))
        line(ld, scaled([BEAM[0]], s)[0], scaled([BEAM[1]], s)[0],
             hx(beam_c, 90), int(42*s))
        line(ld, scaled([BEAM[0]], s)[0], scaled([BEAM[1]], s)[0],
             hx(beam_c), int(20*s))
        ld.polygon(scaled(PRISM, s), fill=hx(mono or prism_fill, 140))
        for a, b in zip(PRISM, PRISM[1:] + PRISM[:1]):
            line(ld, (a[0]*s, a[1]*s), (b[0]*s, b[1]*s), hx(prism_c), int(30*s))
        r = 21*s
        ld.ellipse([ENTRY[0]*s-r, ENTRY[1]*s-r, ENTRY[0]*s+r, ENTRY[1]*s+r],
                   fill=hx(dot_c), outline=hx(beam_c), width=max(1, int(6*s)))
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S-1, S-1], radius=112*s, fill=255)
    la = layer.getchannel('A')
    layer.putalpha(Image.composite(la, Image.new('L', (S, S), 0), mask))
    img.alpha_composite(layer)
    return img.resize((size, size), Image.LANCZOS)

def draw_mark(size, prism_c=INK, ring='#FFFFFF'):
    S = size * SS; s = S / 512
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, 'RGBA')
    for i, c in enumerate(SPECTRUM):
        d.polygon(scaled([B_EXIT, (503, 300+i*16), (503, 316+i*16)], s), fill=hx(c))
    line(d, (B_BEAM[0][0]*s, B_BEAM[0][1]*s), (B_BEAM[1][0]*s, B_BEAM[1][1]*s),
         hx(prism_c), int(14*s))
    d.polygon(scaled(B_PRISM, s), fill=hx(prism_c, 15))
    for a, b in zip(B_PRISM, B_PRISM[1:] + B_PRISM[:1]):
        line(d, (a[0]*s, a[1]*s), (b[0]*s, b[1]*s), hx(prism_c), int(18*s))
    for rr, col in ((18.5*s, hx(ring)), (15*s, hx(AMBER))):
        d.ellipse([256*s-rr, 132*s-rr, 256*s+rr, 132*s+rr], fill=col)
    return img.resize((size, size), Image.LANCZOS)

def draw_primary_b(size, simple=False, mono=None):
    S = size * SS; s = S / 512
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, 'RGBA')
    d.rounded_rectangle([0, 0, S-1, S-1], radius=112*s, fill=hx(BLACK))
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer, 'RGBA')
    beam_c = prism_c = mono or CREAM
    dot_c = mono or AMBER
    if simple:
        pts, beam, exit_pt = B_PRISM_S, B_BEAM_S, B_EXIT_S
        colors = [mono] * 4 if mono else SPECTRUM[::2] + [SPECTRUM[-1]]
        for i, c in enumerate(colors):
            ld.polygon(scaled([exit_pt, (503, 304+i*24), (503, 328+i*24)], s), fill=hx(c))
        line(ld, (beam[0][0]*s, beam[0][1]*s), (beam[1][0]*s, beam[1][1]*s),
             hx(beam_c), int(26*s))
        beam_w, prism_w, dot_r = 26, 34, 24
    else:
        pts, beam, exit_pt = B_PRISM, B_BEAM, B_EXIT
        colors = [mono] * 6 if mono else SPECTRUM
        for i, c in enumerate(colors):
            ld.polygon(scaled([exit_pt, (503, 300+i*16), (503, 316+i*16)], s), fill=hx(c))
        line(ld, (beam[0][0]*s, beam[0][1]*s), (beam[1][0]*s, beam[1][1]*s),
             hx(beam_c), int(12*s))
        prism_w, dot_r = 14, 13
    ld.polygon(scaled(pts, s), fill=hx(mono, 26) if mono else (255, 255, 255, 20))
    for a, b in zip(pts, pts[1:] + pts[:1]):
        line(ld, (a[0]*s, a[1]*s), (b[0]*s, b[1]*s), hx(prism_c), int(prism_w*s))
    for rr, col in (((dot_r+3.5)*s, hx(BLACK)), (dot_r*s, hx(dot_c))):
        ld.ellipse([pts[0][0]*s-rr, pts[0][1]*s-rr, pts[0][0]*s+rr, pts[0][1]*s+rr],
                   fill=col)
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S-1, S-1], radius=112*s, fill=255)
    la = layer.getchannel('A')
    layer.putalpha(Image.composite(la, Image.new('L', (S, S), 0), mask))
    img.alpha_composite(layer)
    # subtle tile edge so the black tile stays visible on dark backgrounds
    d = ImageDraw.Draw(img, 'RGBA')
    d.rounded_rectangle([3*s, 3*s, S-3*s-1, S-3*s-1], radius=109*s,
                        outline=hx(TILE_EDGE), width=max(1, int(6*s)))
    return img.resize((size, size), Image.LANCZOS)

def draw_alt_c(size):
    S = size * SS; s = S / 512
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, 'RGBA')
    d.arc([60*s, 60*s, 452*s, 452*s], start=40, end=320, fill=hx(COBALT), width=int(54*s))
    for ang in (40, 320):
        x = 256 + 196*math.cos(math.radians(ang)); y = 256 + 196*math.sin(math.radians(ang))
        r = 27*s
        d.ellipse([x*s-r, y*s-r, x*s+r, y*s+r], fill=hx(COBALT))
    line(d, (140*s, 238*s), (206*s, 258*s), hx(COBALT), int(18*s))
    pts = [(256, 150), (168, 350), (344, 350)]
    d.polygon(scaled(pts, s), fill=hx(COBALT, 26))
    for a, b in zip(pts, pts[1:] + pts[:1]):
        line(d, (a[0]*s, a[1]*s), (b[0]*s, b[1]*s), hx(COBALT), int(24*s))
    for i, c in enumerate(SPECTRUM[:5]):
        x, y, r = (336+i*34)*s, (306+i*26)*s, 16*s
        d.ellipse([x-r, y-r, x+r, y+r], fill=hx(c))
    r = 18*s
    d.ellipse([206*s-r, 258*s-r, 206*s+r, 258*s+r], fill=hx(AMBER),
              outline=hx(COBALT), width=max(1, int(5*s)))
    return img.resize((size, size), Image.LANCZOS)

FONT_BOLD = '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'
FONT_REG = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf'
FONT_JP = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
FONT_JP_R = '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'

def draw_lockup(dark=False, scale=1):
    W, H = 1560*scale, 512*scale
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    img.paste(draw_primary_b(512*scale), (0, 0))
    d = ImageDraw.Draw(img)
    f1 = ImageFont.truetype(FONT_BOLD, 148*scale)
    f2 = ImageFont.truetype(FONT_BOLD, 40*scale)
    d.text((584*scale, 150*scale), 'ComfyPrism', font=f1,
           fill=hx(CREAM if dark else INK))
    # letter-spaced tagline
    x = 590*scale
    for ch in 'OFFLINE COGNITIVE SYSTEM':
        d.text((x, 330*scale), ch, font=f2, fill=hx('#A3A3A3' if dark else '#6B7290'))
        x += d.textlength(ch, font=f2) + 10*scale
    return img

def save(img, name):
    img.save(os.path.join(OUT, name))
    print(name, img.size)

def write(name, text):
    with open(os.path.join(OUT, name), 'w', encoding='utf-8') as f:
        f.write(text)
    print(name, len(text.encode()))

# ---------- emit (official B; A/C kept as alternates) ----------
write('comfyprism-logo.svg', primary_b_svg())
write('comfyprism-logo-ui.svg', primary_b_svg(ui=True))
write('comfyprism-favicon.svg', primary_b_svg(simple=True))
write('comfyprism-logo-dark.svg', primary_b_svg())
write('comfyprism-mark.svg', mark_svg())
write('comfyprism-mark-light.svg', mark_svg(prism_c=CREAM, beam_c=CREAM, ring=BLACK))
write('comfyprism-logo-mono.svg', primary_b_svg(mono='#FFFFFF'))
write('comfyprism-mark-mono.svg', mark_svg(prism_c='#111111', beam_c='#111111'))
write('comfyprism-alt-a.svg', alt_a_svg())
write('comfyprism-alt-c.svg', alt_c_svg())
write('comfyprism-lockup.svg', lockup_svg())
write('comfyprism-lockup-dark.svg', lockup_svg(dark=True))
for stale in ('comfyprism-alt-b.svg', 'comfyprism-alt-b-512.png'):
    p = os.path.join(OUT, stale)
    if os.path.exists(p):
        os.remove(p); print('removed', stale)

for size in (512, 256, 128, 64):
    save(draw_primary_b(size), f'comfyprism-logo-{size}.png')
save(draw_primary_b(32, simple=True), 'comfyprism-logo-32.png')
save(draw_primary_b(16, simple=True), 'comfyprism-logo-16.png')
save(draw_primary_b(512), 'comfyprism-logo-dark-512.png')
save(draw_mark(512), 'comfyprism-mark-512.png')
save(draw_mark(512, prism_c=CREAM, ring=BLACK), 'comfyprism-mark-light-512.png')
save(draw_primary_b(512, mono='#FFFFFF'), 'comfyprism-logo-mono-512.png')
save(draw_alt_a(512), 'comfyprism-alt-a-512.png')
save(draw_alt_c(512), 'comfyprism-alt-c-512.png')
save(draw_lockup(), 'comfyprism-lockup.png')
save(draw_lockup(dark=True), 'comfyprism-lockup-dark.png')
save(draw_primary_b(180), 'apple-touch-icon.png')

ico = draw_primary_b(256, simple=True)
ico.save(os.path.join(OUT, 'favicon.ico'),
         sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
print('favicon.ico')

# ---------- comparison sheet ----------
W, H = 1800, 1330
sheet = Image.new('RGB', (W, H), hx('#FAF3E3')[:3])
d = ImageDraw.Draw(sheet)
ft = ImageFont.truetype(FONT_JP, 52)
fh = ImageFont.truetype(FONT_JP, 34)
fb = ImageFont.truetype(FONT_JP_R, 27)
fs = ImageFont.truetype(FONT_JP_R, 23)
d.text((70, 48), 'ComfyPrism ロゴ確定版', font=ft, fill=hx(INK)[:3])
d.text((70, 118), 'Bを正式ロゴとしてアプリに組み込み済み。A・Cは代替案として保存。', font=fb, fill=hx('#6B7290')[:3])
cards = [
    ('B 正式ロゴ', '黒タイル＋中心に置いたプリズム\n枠まで届く光とスペクトル＋頂点の琥珀の点', draw_primary_b(420)),
    ('A 代替', '深コバルトタイル＋クリーム\n離散スペクトル帯＋琥珀の光点', draw_alt_a(420)),
    ('C 代替', '開いたC＋プリズム\nスペクトルのドット列', draw_alt_c(420)),
]
for i, (title, desc, img) in enumerate(cards):
    x = 70 + i * 565
    d.rounded_rectangle([x, 185, x+525, 855], radius=28, fill=(255, 255, 255),
                        outline=hx('#E3DCC8')[:3], width=2)
    if i == 2:
        d.rounded_rectangle([x+52, 225, x+472, 645], radius=24, fill=hx('#FFFDF8')[:3])
    sheet.paste(img, (x+52, 225), img)
    d.text((x+40, 672), title, font=fh, fill=hx(COBALT)[:3])
    d.multiline_text((x+40, 726), desc, font=fb, fill=hx(INK)[:3], spacing=8)
# small-size row: actual pixels + magnified
d.text((70, 905), '小サイズ確認（正式ロゴB、32px以下は簡略版）', font=fh, fill=hx(COBALT)[:3])
x = 70
for size in (64, 32, 16):
    for bg, label in (('#FFFDF8', 'light'), ('#0E1428', 'dark')):
        box = 150
        d.rounded_rectangle([x, 965, x+box, 965+box], radius=16, fill=hx(bg)[:3],
                            outline=hx('#E3DCC8')[:3], width=2)
        icon = draw_primary_b(size, simple=(size <= 32))
        sheet.paste(icon, (x + (box-size)//2, 965 + (box-size)//2), icon)
        d.text((x+8, 965+box+10), f'{size}px {label}', font=fs, fill=hx(INK)[:3])
        x += box + 26
# magnified 16px
d.text((x+10, 965), '16px ×8', font=fs, fill=hx(INK)[:3])
mag = draw_primary_b(16, simple=True).resize((128, 128), Image.NEAREST)
sheet.paste(mag, (x+10, 1000), mag)
sheet.save(os.path.join(OUT, 'comfyprism-logo-compare.png'))
sheet.save(os.path.join(OUT, 'comfyprism-logo-final.png'))
print('comfyprism-logo-compare.png / comfyprism-logo-final.png', sheet.size)
