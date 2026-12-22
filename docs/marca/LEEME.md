# Marca Mesa Gourmet: logos e íconos

| Archivo | Para qué sirve |
| --- | --- |
| `isotipo.svg` | El isotipo: la mesa del logo original, calcada con líneas más gruesas para que se lea en tamaño ícono, con las cinco estrellas, sobre fondo vino. Es el ícono de la app en el celular |
| `favicon.svg` | Solo la mesa, más grande, para la pestaña del navegador (16-32 px), donde las estrellas serían puntos |
| `isotipo-transparente.svg` / `isotipo-transparente-1024.png` | El mismo isotipo sin fondo, para poner sobre otros colores |
| `isotipo-maskable.svg` | Versión con margen para Android: el sistema le recorta un círculo, una gota o un cuadrado redondeado |
| `logo-insignia.png` | El logo principal (insignia redonda) con fondo transparente. Se usa en la pantalla de carga y en la ficha de las tiendas |
| `play-store-icono-512.png` | Ícono para Google Play (512 × 512) |
| `play-store-grafico-1024x500.png` | Imagen destacada de Google Play (1024 × 500) |
| `app-store-icono-1024.png` | Ícono para App Store (1024 × 1024, sin transparencia, como pide Apple) |

Los íconos que usa la app instalada están en `public/icons/` y salen del mismo `isotipo.svg`.

Colores: vino `#7C1C1D`, dorado de líneas `#E9B44C`, estrellas `#F7D35A`, crema `#FAF8F3`.

Por qué un isotipo: en la pantalla del celular el ícono mide cerca de 1 cm, y ahí el texto del logo
("Mesa Gourmet", "Recomendaciones y sabor") no se alcanza a leer. La mesa y las estrellas sí se reconocen.

Para cambiar el isotipo (grosor de las líneas, tamaño de las estrellas) se edita `scripts/generar-isotipo.py` y se corre
`python3 scripts/generar-isotipo.py`: rehace los SVG y todos los PNG de aquí y de `public/icons/`. Después hay que subir
`CACHE` en `public/sw.js` para que los celulares que ya instalaron la app tomen el ícono nuevo.

`play-store-grafico-1024x500.png` se rehízo el 22-dic-2026 con la mesa nueva (fuentes Playfair Display y Outfit, las de la app).
