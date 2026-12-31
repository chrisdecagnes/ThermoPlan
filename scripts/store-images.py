#!/usr/bin/env python3
"""Génère les images du store (app, driver, aperçus du widget) avec rsvg-convert.

python3 scripts/store-images.py   (nécessite rsvg-convert : librsvg)
Aucun texte dans les images, fonds transparents pour le driver et le widget.
"""
import os
import subprocess
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# ------------------------------------------------------------------ App (1000 x 700)
flakes = ''.join(
    f'<circle cx="{x}" cy="{y}" r="{r}" fill="#fff" opacity=".9"/>'
    for x, y, r in [(60, 90, 6), (150, 60, 4), (110, 190, 5), (210, 140, 7), (40, 300, 5), (180, 260, 4),
                    (90, 400, 6), (230, 360, 5), (300, 80, 4), (250, 220, 3), (30, 470, 4), (150, 470, 5)])
APP = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 700" width="1000" height="700">
 <defs>
  <linearGradient id="sky" x1="0" y1="0" x2="1" y2="0">
   <stop offset="0" stop-color="#8FB8E8"/><stop offset=".42" stop-color="#C9DFF6"/>
   <stop offset=".58" stop-color="#FFE3A6"/><stop offset="1" stop-color="#FFC25C"/></linearGradient>
  <linearGradient id="warm" x1="0" y1="0" x2="0" y2="1">
   <stop offset="0" stop-color="#FFE2BF"/><stop offset="1" stop-color="#FFB46B"/></linearGradient>
  <linearGradient id="cool" x1="0" y1="0" x2="0" y2="1">
   <stop offset="0" stop-color="#E3F2FF"/><stop offset="1" stop-color="#9CCFFA"/></linearGradient>
  <radialGradient id="sun"><stop offset="0" stop-color="#FFD43B"/><stop offset=".55" stop-color="#FFB000"/>
   <stop offset=".56" stop-color="#FFB000" stop-opacity=".35"/><stop offset="1" stop-color="#FFB000" stop-opacity="0"/></radialGradient>
  <radialGradient id="glow"><stop offset="0" stop-color="#FFF3BF" stop-opacity=".9"/><stop offset="1" stop-color="#FFF3BF" stop-opacity="0"/></radialGradient>
 </defs>
 <rect width="1000" height="700" fill="url(#sky)"/>
 {flakes}
 <g fill="#fff" opacity=".95"><circle cx="120" cy="120" r="38"/><circle cx="165" cy="105" r="48"/><circle cx="215" cy="125" r="34"/><rect x="85" y="120" width="165" height="38" rx="19"/></g>
 <circle cx="865" cy="135" r="120" fill="url(#sun)"/>
 <g fill="#fff" opacity=".8"><circle cx="760" cy="250" r="22"/><circle cx="790" cy="240" r="30"/><circle cx="825" cy="252" r="20"/><rect x="740" y="250" width="105" height="22" rx="11"/></g>
 <!-- sol : neige à gauche, prairie à droite -->
 <path d="M0 585 C180 545 330 560 500 590 L500 700 L0 700Z" fill="#F4F8FD"/>
 <path d="M500 590 C680 555 840 540 1000 570 L1000 700 L500 700Z" fill="#7CC36A"/>
 <path d="M500 640 C700 610 860 605 1000 625 L1000 700 L500 700Z" fill="#5FAE52"/>
 <path d="M0 640 C160 615 330 620 500 645 L500 700 L0 700Z" fill="#E3EDF8"/>
 <!-- sapin enneigé et arbre d'été -->
 <g transform="translate(95 470)"><rect x="-8" y="80" width="16" height="35" fill="#6D4C41"/>
  <path d="M0 -40 L55 85 L-55 85Z" fill="#2F7D5B"/><path d="M0 -40 L28 25 L10 18 L0 30 L-12 18 L-28 25Z" fill="#fff"/></g>
 <g transform="translate(900 470)"><rect x="-9" y="50" width="18" height="70" fill="#7B5A3C"/>
  <circle cx="0" cy="20" r="55" fill="#3E9B4F"/><circle cx="-30" cy="45" r="35" fill="#4CAF50"/><circle cx="32" cy="42" r="38" fill="#43A047"/></g>
 <ellipse cx="500" cy="618" rx="300" ry="22" fill="#000" opacity=".12"/>
 <!-- maison en coupe -->
 <rect x="345" y="170" width="44" height="90" fill="#4A5868"/><rect x="338" y="160" width="58" height="16" rx="4" fill="#3B4A5A"/>
 <path d="M367 150 C350 120 385 110 370 80 C360 60 380 45 372 25" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" opacity=".75"/>
 <rect x="275" y="300" width="450" height="305" fill="#3B4A5A"/>
 <rect x="289" y="314" width="204" height="279" fill="url(#warm)"/>
 <rect x="507" y="314" width="204" height="279" fill="url(#cool)"/>
 <path d="M228 318 L500 132 L772 318" fill="none" stroke="#3B4A5A" stroke-width="30" stroke-linejoin="round" stroke-linecap="round"/>
 <path d="M300 300 L500 163 L700 300Z" fill="#E9DCCB"/>
 <path d="M228 318 L500 132 L500 150 L248 322Z" fill="#fff" opacity=".9"/>
 <rect x="275" y="583" width="450" height="22" fill="#8D6E63"/>
 <!-- pièce chauffée : lampe, fauteuil, radiateur, chaleur -->
 <circle cx="390" cy="420" r="95" fill="url(#glow)"/>
 <g fill="#fff" stroke="#C4581A" stroke-width="4"><rect x="318" y="500" width="120" height="78" rx="12"/></g>
 <g fill="#F08C3A"><rect x="332" y="512" width="14" height="56" rx="7"/><rect x="356" y="512" width="14" height="56" rx="7"/>
  <rect x="380" y="512" width="14" height="56" rx="7"/><rect x="404" y="512" width="14" height="56" rx="7"/></g>
 <g fill="none" stroke="#E8590C" stroke-width="8" stroke-linecap="round" opacity=".85">
  <path d="M340 485 c-12 -18 12 -30 0 -50"/><path d="M378 485 c-12 -18 12 -30 0 -50"/><path d="M416 485 c-12 -18 12 -30 0 -50"/></g>
 <rect x="320" y="350" width="70" height="58" rx="6" fill="#D6E8FA" stroke="#3B4A5A" stroke-width="6"/>
 <path d="M355 350 V408 M320 379 H390" stroke="#3B4A5A" stroke-width="5"/>
 <g fill="#fff"><circle cx="338" cy="364" r="3"/><circle cx="372" cy="392" r="3"/><circle cx="377" cy="362" r="2.5"/></g>
 <!-- pièce rafraîchie : climatiseur, air frais, plante -->
 <rect x="560" y="340" width="130" height="46" rx="12" fill="#fff" stroke="#1C6FB8" stroke-width="4"/>
 <rect x="576" y="370" width="98" height="6" rx="3" fill="#9AB3C9"/><circle cx="672" cy="352" r="5" fill="#40C057"/>
 <g fill="none" stroke="#1C7ED6" stroke-width="7" stroke-linecap="round" opacity=".8">
  <path d="M585 400 c0 25 -18 35 -18 60"/><path d="M625 400 c0 25 -18 35 -18 60"/><path d="M665 400 c0 25 -18 35 -18 60"/></g>
 <g transform="translate(655 520)"><path d="M-22 18 L22 18 L16 60 L-16 60Z" fill="#E8590C"/>
  <path d="M0 18 C-30 0 -35 -30 -20 -45 C-10 -20 -5 0 0 18Z" fill="#2F9E44"/><path d="M0 18 C25 -5 35 -25 22 -48 C8 -25 3 -5 0 18Z" fill="#37B24D"/>
  <path d="M0 18 C-4 -10 0 -40 4 -60 C8 -35 6 -10 0 18Z" fill="#2B8A3E"/></g>
 <!-- cloison avec thermostat -->
 <rect x="493" y="314" width="14" height="279" fill="#3B4A5A"/>
 <circle cx="500" cy="450" r="34" fill="#fff" stroke="#3B4A5A" stroke-width="6"/>
 <path d="M478 466 A27 27 0 0 1 500 423" fill="none" stroke="#E8590C" stroke-width="8" stroke-linecap="round"/>
 <path d="M500 423 A27 27 0 0 1 522 466" fill="none" stroke="#1C7ED6" stroke-width="8" stroke-linecap="round"/>
 <circle cx="500" cy="450" r="8" fill="#3B4A5A"/>
</svg>'''

# ------------------------------------------------------------------ Thermostat en 3D (vue de 3/4 depuis la droite)
# Boîtier extrudé (profondeur D), tourné de THETA autour de l'axe vertical puis mis en perspective.
import math

W, H, D, RX = 520, 680, 120, 80
THETA, F = math.radians(28), 2600


def proj(x, y, z=0.0):
    """Point du boîtier (z <= 0 vers le mur) projeté à l'écran."""
    xr = x * math.cos(THETA) - z * math.sin(THETA)
    zr = x * math.sin(THETA) + z * math.cos(THETA)
    k = F / (F - zr)
    return (W / 2 + (xr - W / 2) * k, H / 2 + (y - H / 2) * k)


def arc(cx, cy, r, a0, a1, n=48):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def rrect(x, y, w, h, r):
    return (arc(x + w - r, y + r, r, -90, 0, 12) + arc(x + w - r, y + h - r, r, 0, 90, 12)
            + arc(x + r, y + h - r, r, 90, 180, 12) + arc(x + r, y + r, r, 180, 270, 12))


def hull(pts):
    pts = sorted(set(pts))
    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    return lo[:-1] + up[:-1]


THERMO = (arc(260, 235, 28, 180, 360, 16) + arc(260, 356.4, 50, -55.9, 235.9, 40))
BODY = rrect(0, 0, W, H, RX)


def device(size, margin, depth=D):
    """Renvoie (fonction de chemin, hull) mis à l'échelle pour un canevas carré."""
    front = [proj(x, y) for x, y in BODY]
    back = [proj(x, y, -depth) for x, y in BODY]
    allp = front + back
    x0 = min(p[0] for p in allp); x1 = max(p[0] for p in allp)
    y0 = min(p[1] for p in allp); y1 = max(p[1] for p in allp)
    sc = (size - 2 * margin) / max(x1 - x0, y1 - y0)
    ox = (size - (x1 - x0) * sc) / 2 - x0 * sc
    oy = (size - (y1 - y0) * sc) / 2 - y0 * sc

    def path(pts, z=0.0, close=True, local=True):
        q = [proj(x, y, z) for x, y in pts] if local else pts
        d = 'M' + ' L'.join(f'{x * sc + ox:.1f} {y * sc + oy:.1f}' for x, y in q)
        return d + ('Z' if close else '')
    return path, hull(allp), sc


def driver_image():
    path, hl, sc = device(1000, 90)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000">
 <defs>
  <linearGradient id="face" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#E1E6EC"/></linearGradient>
  <linearGradient id="side" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#C2C9D2"/><stop offset="1" stop-color="#8F9AA8"/></linearGradient>
  <radialGradient id="screen" cx=".4" cy=".35"><stop offset="0" stop-color="#2D3642"/><stop offset="1" stop-color="#10151B"/></radialGradient>
 </defs>
 <path d="{path(hl, local=False)}" fill="url(#side)"/>
 <path d="{path(BODY)}" fill="url(#face)" stroke="#AAB3BE" stroke-width="5"/>
 <path d="{path(arc(260, 270, 200, 0, 360, 96))}" fill="#D3D9E0"/>
 <path d="{path(arc(260, 270, 180, 0, 360, 96))}" fill="url(#screen)"/>
 <path d="{path(arc(260, 270, 152, 135, 270), close=False)}" fill="none" stroke="#FF7A1A" stroke-width="{28 * sc:.1f}" stroke-linecap="round"/>
 <path d="{path(arc(260, 270, 152, 270, 405), close=False)}" fill="none" stroke="#339AF0" stroke-width="{28 * sc:.1f}" stroke-linecap="round"/>
 <path d="{path(THERMO)}" fill="none" stroke="#fff" stroke-width="{15 * sc:.1f}" stroke-linejoin="round"/>
 <path d="{path(arc(260, 356, 24, 0, 360, 32))}" fill="#fff"/>
 <path d="{path(rrect(252, 262, 16, 90, 8))}" fill="#fff"/>
 <path d="{path(arc(175, 570, 40, 0, 360, 48))}" fill="#fff" stroke="#AAB3BE" stroke-width="5"/>
 <path d="{path(arc(345, 570, 40, 0, 360, 48))}" fill="#fff" stroke="#AAB3BE" stroke-width="5"/>
 <path d="{path([(158, 570), (192, 570)], close=False)}" stroke="#1C7ED6" stroke-width="{10 * sc:.1f}" stroke-linecap="round"/>
 <path d="{path([(328, 570), (362, 570)], close=False)} {path([(345, 553), (345, 587)], close=False)}" stroke="#E8590C" stroke-width="{10 * sc:.1f}" stroke-linecap="round"/>
 <path d="{path(arc(455, 70, 12, 0, 360, 24))}" fill="#40C057"/>
</svg>'''


def driver_icon():
    path, hl, sc = device(960, 140, depth=190)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 960">
  <g fill="none" stroke="#000" stroke-width="32" stroke-linecap="round" stroke-linejoin="round">
    <path d="{path(hl, local=False)}"/>
    <path d="{path(BODY)}"/>
    <path d="{path(arc(260, 270, 175, 0, 360, 72))}"/>
    <path d="{path([(260, 190), (260, 300)], close=False)}"/>
    <path d="{path(arc(175, 570, 36, 0, 360, 32))}"/>
    <path d="{path(arc(345, 570, 36, 0, 360, 32))}"/>
  </g>
  <path d="{path(arc(260, 340, 40, 0, 360, 32))}" fill="#000"/>
</svg>
'''


DRV = driver_image()
ICON = driver_icon()


# ------------------------------------------------------------------ Aperçus du widget (formes seulement)
def widget(card, fill, fill2, accent):
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
 <rect x="172" y="142" width="680" height="740" rx="44" fill="{card}"/>
 <rect x="208" y="176" width="420" height="58" rx="29" fill="{fill}"/>
 <rect x="208" y="254" width="420" height="48" rx="24" fill="{fill}"/>
 <rect x="652" y="254" width="164" height="48" rx="24" fill="{fill}"/>
 <rect x="208" y="330" width="608" height="430" rx="26" fill="none" stroke="{fill2}" stroke-width="4"/>
 <rect x="208" y="330" width="12" height="430" rx="6" fill="{accent}"/>
 <circle cx="282" cy="392" r="34" fill="{accent}"/>
 <rect x="334" y="364" width="150" height="22" rx="11" fill="{fill2}"/>
 <rect x="334" y="400" width="200" height="18" rx="9" fill="{fill}"/>
 <rect x="630" y="370" width="80" height="40" rx="12" fill="{fill2}"/>
 <rect x="724" y="364" width="74" height="50" rx="25" fill="{accent}"/>
 <circle cx="773" cy="389" r="19" fill="{card}"/>
 <rect x="238" y="446" width="560" height="24" rx="12" fill="{fill}"/>
 <rect x="430" y="446" width="368" height="24" rx="12" fill="{accent}"/>
 <path d="M270 530 H380 V552 H560 V530 H610 V552 H790" fill="none" stroke="{accent}" stroke-width="8" stroke-linejoin="round"/>
 <path d="M270 595 C380 610 440 660 520 655 S690 590 790 598" fill="none" stroke="{fill2}" stroke-width="6"/>
 <rect x="238" y="690" width="150" height="48" rx="24" fill="{accent}" opacity=".25"/>
 <rect x="402" y="690" width="170" height="48" rx="24" fill="{fill}"/>
 <rect x="290" y="790" width="444" height="18" rx="9" fill="{fill}"/>
 <rect x="330" y="828" width="364" height="18" rx="9" fill="{fill}"/>
</svg>'''


def render(svg, out, w, h):
    with tempfile.NamedTemporaryFile('w', suffix='.svg', delete=False, encoding='utf-8') as f:
        f.write(svg)
    subprocess.run(['rsvg-convert', '-w', str(w), '-h', str(h), '-o', os.path.join(ROOT, out), f.name], check=True)
    os.unlink(f.name)


for w, h, n in [(250, 175, 'small'), (500, 350, 'large'), (1000, 700, 'xlarge')]:
    render(APP, f'assets/images/{n}.png', w, h)
for s, n in [(75, 'small'), (500, 'large'), (1000, 'xlarge')]:
    render(DRV, f'drivers/virtual-thermostat/assets/images/{n}.png', s, s)
with open(os.path.join(ROOT, 'drivers/virtual-thermostat/assets/icon.svg'), 'w', encoding='utf-8') as f:
    f.write(ICON)
render(widget('#FFFFFF', '#EEF0F3', '#D9DDE3', '#E8590C'), 'widgets/thermoplan/preview-light.png', 1024, 1024)
render(widget('#1E2024', '#2C2F35', '#3B3F47', '#E8590C'), 'widgets/thermoplan/preview-dark.png', 1024, 1024)
print('images générées')
