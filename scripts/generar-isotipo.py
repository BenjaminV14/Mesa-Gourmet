"""Genera el isotipo de Mesa Gourmet (la mesa del logo original, calcada con líneas más gruesas, y 5 estrellas).

Uso: python3 scripts/generar-isotipo.py  → escribe los SVG en docs/marca y public/icons.
Los PNG se generan con rsvg-convert (ver al final). Colores de la marca: vino #7C1C1D, dorado #E9B44C, estrellas #F7D35A.
"""
import math, os, subprocess, sys

VINO, CUBIERTA, ORO, ESTRELLA = '#7C1C1D', '#8E2526', '#E9B44C', '#F7D35A'
TRAZO, DETALLE = 32, 20          # grosor de las líneas principales y de los detalles (el original: 22 y 13)
ALTO_CANTO = 56                  # alto del canto de la cubierta (el original: 42)

# Esquinas de la cubierta, igual que el dibujo original: izquierda, frente, derecha, fondo
L, F, R, B = (190, 445), (410, 520), (835, 462), (620, 392)


def y_canto(x):
    """Altura del borde inferior del canto delantero en x (entre el frente y la derecha, o entre la izquierda y el frente)."""
    (x1, y1), (x2, y2) = ((L, F) if x <= F[0] else (F, R))
    return y1 + (y2 - y1) * (x - x1) / (x2 - x1) + ALTO_CANTO


def pata(cx, ancho, abajo, arriba=None):
    """Pata con su anillo cerca del pie, como en el dibujo original."""
    x1, x2 = cx - ancho / 2, cx + ancho / 2
    y0 = (arriba if arriba is not None else y_canto(cx)) + TRAZO / 2 + 2
    curva = ancho * 0.36
    return (f'<path d="M{x1:.0f} {y0:.0f} L{x1:.0f} {abajo} Q{cx:.0f} {abajo + curva:.0f} {x2:.0f} {abajo} L{x2:.0f} {y0:.0f}"/>'
            f'<path d="M{x1:.0f} {abajo - 44} Q{cx:.0f} {abajo - 44 + curva:.0f} {x2:.0f} {abajo - 44}" stroke-width="{DETALLE}"/>')


def estrella(cx, cy, r):
    pts = []
    for i in range(10):
        a = -math.pi / 2 + i * math.pi / 5
        rr = r if i % 2 == 0 else r * 0.42
        pts.append(f'{cx + rr * math.cos(a):.1f},{cy + rr * math.sin(a):.1f}')
    return f'<polygon points="{" ".join(pts)}" fill="{ESTRELLA}"/>'


def dibujo(con_estrellas=True):
    t = ALTO_CANTO
    cubierta = f'M{L[0]},{L[1]} L{F[0]},{F[1]} L{R[0]},{R[1]} L{B[0]},{B[1]} Z'
    canto = f'M{L[0]},{L[1]} L{L[0]},{L[1] + t} L{F[0]},{F[1] + t} L{R[0]},{R[1] + t} L{R[0]},{R[1]}'
    partes = [
        f'<path d="{cubierta}" fill="{CUBIERTA}"/>',
        f'<path d="{canto}"/>',
        f'<path d="M{L[0]},{L[1]} L{F[0]},{F[1]} L{R[0]},{R[1]}"/>',
        f'<path d="M{F[0]},{F[1]} L{F[0]},{F[1] + t}" stroke-width="{DETALLE}"/>',
        # Reflejos de la cubierta
        f'<g stroke-width="{DETALLE}"><path d="M470 452 L630 416"/><path d="M535 468 L695 432"/></g>',
        # Patas: atrás (más corta), izquierda, frente y derecha
        pata(616, 62, 650, arriba=y_canto(616)),
        pata(232, 78, 676),
        pata(410, 86, 790),
        pata(800, 78, 698),
    ]
    mesa = f'<g fill="none" stroke="{ORO}" stroke-width="{TRAZO}" stroke-linecap="round" stroke-linejoin="round">{"".join(partes)}</g>'
    estrellas = ''.join(estrella(512 + (i - 2) * 112, 892, 46) for i in range(5))
    return mesa + (estrellas if con_estrellas else '')


def svg(fondo=True, escala=1.0, mover_y=-128, con_estrellas=True):
    """escala < 1 deja margen (íconos "maskable" de Android, que el sistema recorta en círculo)."""
    dx = 512 * (1 - escala)
    dy = 512 * (1 - escala) + mover_y * escala
    rect = f'<rect width="1024" height="1024" fill="{VINO}"/>' if fondo else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">{rect}'
            f'<g transform="translate({dx:.2f},{dy:.2f}) scale({escala})">{dibujo(con_estrellas)}</g></svg>')


if __name__ == '__main__':
    raiz = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    salida = sys.argv[1] if len(sys.argv) > 1 else None
    archivos = {
        'docs/marca/isotipo.svg': svg(),
        'docs/marca/isotipo-transparente.svg': svg(fondo=False),
        'docs/marca/isotipo-maskable.svg': svg(escala=0.74),
        'public/icons/isotipo.svg': svg(),
        # Favicon (16-32 px): a ese tamaño las estrellas son puntos, así que va solo la mesa, más grande
        'docs/marca/favicon.svg': svg(escala=1.3, mover_y=-30, con_estrellas=False),
    }
    for ruta, contenido in archivos.items():
        destino = os.path.join(salida or raiz, ruta if not salida else os.path.basename(ruta))
        os.makedirs(os.path.dirname(destino), exist_ok=True)
        open(destino, 'w').write(contenido)
        print('escrito', destino)
    if salida:
        sys.exit()
    # PNG para la app instalada y las tiendas (necesita rsvg-convert: apt install librsvg2-bin)
    m, i = os.path.join(raiz, 'docs/marca'), os.path.join(raiz, 'public/icons')
    pngs = [
        (f'{m}/isotipo.svg', f'{m}/app-store-icono-1024.png', 1024),   # Apple: 1024 sin transparencia
        (f'{m}/isotipo.svg', f'{m}/play-store-icono-512.png', 512),
        (f'{m}/isotipo-transparente.svg', f'{m}/isotipo-transparente-1024.png', 1024),
        (f'{m}/isotipo.svg', f'{i}/icon-512.png', 512),
        (f'{m}/isotipo.svg', f'{i}/icon-192.png', 192),
        (f'{m}/isotipo.svg', f'{i}/apple-touch-icon.png', 180),
        (f'{m}/isotipo-maskable.svg', f'{i}/icon-maskable-512.png', 512),
        (f'{m}/favicon.svg', f'{i}/favicon-32.png', 32),
    ]
    for origen, destino, lado in pngs:
        subprocess.run(['rsvg-convert', '-w', str(lado), '-h', str(lado), origen, '-o', destino], check=True)
        print('escrito', destino)
