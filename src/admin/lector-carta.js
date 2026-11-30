// Lector de cartas en texto (lo pegado a mano o lo que se saca de un PDF), sin IA.
// Une cada plato con su precio, su descripción y su sección aunque vengan en líneas distintas:
//
//   ROLLS                         -> sección
//   California kanikama           -> plato (el precio viene en la línea de abajo)
//   $5.990                        -> precio del plato de arriba
//   palta, queso crema, sésamo    -> descripción del plato de arriba
//   Mix 1 (10 nori, 5 sésamo) 6.490 -> plato "Mix 1" con su descripción entre paréntesis
//   Schop Royal 3.500  Schop Kunstmann 4.000 -> dos platos (carta a dos columnas)
//   Pizza napolitana  Mediana 7.990  Familiar 11.990 -> un plato por tamaño

const PRECIO = String.raw`\$?\s*(\d{1,3}(?:[.,]\d{3})+|\d{4,6})(?![\d.,]*\s*(?:cc|ml|gr?s?|kg|lt?s?|cm|unidades|unid|u|piezas?|pzs?|personas?|°)\b)`;
const RE_PRECIO_SOLO = new RegExp(`^${PRECIO}\\s*$`, 'i');
const RE_PRECIOS = new RegExp(PRECIO, 'gi');
const TAMANOS = /^(chic[oa]|mediano|mediana|grande|familiar|personal|individual|simple|doble|triple|xl|l|m|s|1\/2|media|entera|vaso|copa|botella|jarra|schop|lata|porci[oó]n|\d+\s*(?:cc|ml|piezas?|unid(?:ades)?|u|cortes|personas?))$/i;

const precioNum = t => Number(String(t).replace(/[.,]/g, ''));
const limpiar = t => String(t).replace(/^[\s.\-–—:|•·*]+|[\s.\-–—:|•·*$]+$/g, '').replace(/\s{2,}/g, ' ').trim();
const capital = t => t.charAt(0).toUpperCase() + t.slice(1);

// Líneas que no son de la carta: redes, teléfonos, direcciones, horarios, números de página
function esRuido(linea) {
    return /(@\w|www\.|https?:|\.cl\b|\.com\b)/i.test(linea)
        || /(\+?56\s?9|\bfono\b|\btel[eé]fono\b|whats?app)/i.test(linea)
        || /^(p[aá]g(ina)?\.?\s*)?\d{1,2}$/i.test(linea)
        || /^(horario|abierto|lunes a|de lunes)/i.test(linea)
        || /(precios? incluyen|propina|imagen(es)? referencial|sujeto a stock)/i.test(linea);
}

// ¿Parece un título de sección? Corto, sin precio, sin comas, sin empezar con minúscula
function esSeccion(linea) {
    if (linea.length > 45 || /\d{3,}/.test(linea) || /,/.test(linea)) return false;
    if (/^[a-záéíóúñ(]/.test(linea)) return false;
    const letras = linea.replace(/[^\p{L}]/gu, '');
    if (letras.length < 3) return false;
    return linea === linea.toUpperCase() || /:$/.test(linea) || linea.split(/\s+/).length <= 4;
}

// Título claro: en mayúsculas o terminado en ":"
const esTitulo = linea => /:$/.test(linea) || (linea === linea.toUpperCase() && /\p{L}{3}/u.test(linea));

// ¿Parece descripción (ingredientes) y no un plato o una sección?
function esDescripcion(linea) {
    return /^[a-záéíóúñ(]/.test(linea) || /,/.test(linea) || /^(con|de|en|y|a la|al)\s/i.test(linea)
        || /\b(acompañad[oa]|incluye|servid[oa]|preparad[oa]|ba[ñn]ad[oa])\b/i.test(linea) || linea.length > 60;
}

/** "Mix 1 (10 nori salmón, 5 sésamo...)" -> nombre "Mix 1" y la descripción aparte */
function separarDescripcion(nombre) {
    const m = nombre.match(/^(.{2,60}?)\s*[(\[]\s*(.{12,})\s*[)\]]\s*$/);
    if (m) return { nombre: limpiar(m[1]), descripcion: limpiar(m[2]) };
    const guion = nombre.match(/^(.{3,45}?)\s+[–—-]\s+(.{12,})$/);
    if (guion && /,/.test(guion[2])) return { nombre: limpiar(guion[1]), descripcion: limpiar(guion[2]) };
    return { nombre: limpiar(nombre), descripcion: '' };
}

/**
 * Lee el texto de una carta. Devuelve [{ nombre, categoria, precio, descripcion }].
 */
export function parseMenuText(text) {
    let categoria = 'Otros';
    const items = [];
    let pendiente = null; // nombre de un plato cuyo precio viene en la línea siguiente
    let ultimo = null; // último plato agregado (para pegarle su descripción)
    let deLaLinea = []; // platos de la última línea con precios (los tamaños comparten descripción)
    const describir = texto => {
        for (const it of deLaLinea.length ? deLaLinea : [ultimo]) it.descripcion = limpiar([it.descripcion, texto].filter(Boolean).join(', '));
    };

    const agregar = (nombreCrudo, precio, extra = '') => {
        const { nombre, descripcion } = separarDescripcion(nombreCrudo);
        if (nombre.length < 2 || !precio) return;
        const item = { nombre: capital(nombre), categoria, precio, descripcion: limpiar([descripcion, extra].filter(Boolean).join('. ')) };
        items.push(item);
        ultimo = item;
        deLaLinea.push(item);
    };

    for (const raw of String(text).split(/\r?\n/)) {
        const linea = raw.replace(/\s+/g, ' ').trim();
        if (!linea || esRuido(linea)) continue;

        // Solo un precio: es del plato de la línea anterior
        if (RE_PRECIO_SOLO.test(linea)) {
            const precio = precioNum(linea.match(RE_PRECIO_SOLO)[1]);
            if (pendiente) { agregar(pendiente.nombre, precio, pendiente.descripcion); pendiente = null; }
            continue;
        }

        const precios = [...linea.matchAll(RE_PRECIOS)];
        if (precios.length) {
            deLaLinea = [];
            if (pendiente) {
                const antes = limpiar(linea.slice(0, precios[0].index));
                // "California kanikama" + "palta, queso crema 5.990": el plato de arriba con su descripción y precio
                if (precios.length === 1 && antes && /^[a-záéíóúñ(]/.test(antes) && !esTitulo(pendiente.nombre)) {
                    agregar(pendiente.nombre, precioNum(precios[0][1]), [pendiente.descripcion, antes].filter(Boolean).join(', '));
                    pendiente = null;
                    RE_PRECIOS.lastIndex = 0;
                    continue;
                }
                // Si no, el plato de arriba no tenía precio: su línea era una sección
                if (esSeccion(pendiente.nombre)) categoria = capital(limpiar(pendiente.nombre).toLowerCase());
                pendiente = null;
            }
            // Cada precio cierra un tramo de texto: "A 3.500 B 4.000" son dos platos
            let desde = 0;
            const tramos = precios.map(m => {
                const t = { texto: linea.slice(desde, m.index), precio: precioNum(m[1]) };
                desde = m.index + m[0].length;
                return t;
            });
            const cola = limpiar(linea.slice(desde));
            const base = limpiar(tramos[0].texto);
            // Varios precios con tamaños ("Pizza Mediana 7.990 Familiar 11.990"): un plato por tamaño
            const tamanos = tramos.slice(1).every(t => TAMANOS.test(limpiar(t.texto)));
            if (tramos.length > 1 && tamanos) {
                const partes = base.split(/\s+/);
                const primerTam = TAMANOS.test(partes[partes.length - 1]) ? partes.pop() : '';
                const nombre = partes.join(' ') || base;
                tramos.forEach((t, i) => {
                    const tam = i === 0 ? primerTam : limpiar(t.texto);
                    agregar(tam ? `${nombre} ${tam.toLowerCase()}` : nombre, t.precio);
                });
            } else {
                tramos.forEach(t => {
                    const nombre = limpiar(t.texto);
                    if (nombre) agregar(nombre, t.precio);
                    else if (ultimo && !ultimo.precio) ultimo.precio = t.precio;
                });
            }
            // Texto después del último precio: descripción del plato
            if (cola && ultimo && !RE_PRECIOS.test(cola)) describir(cola);
            RE_PRECIOS.lastIndex = 0;
            continue;
        }

        // Sin precio: puede ser una sección, la descripción del plato anterior o un plato con el precio abajo
        if (/:$/.test(linea) && linea.length <= 45) {
            categoria = capital(limpiar(linea).toLowerCase());
            pendiente = null;
            ultimo = null;
            deLaLinea = [];
        } else if (pendiente && esDescripcion(linea)) {
            pendiente.descripcion = limpiar([pendiente.descripcion, linea].filter(Boolean).join(', '));
        } else if (ultimo && !pendiente && esDescripcion(linea)) {
            describir(linea);
        } else {
            if (pendiente && esSeccion(pendiente.nombre)) {
                categoria = capital(limpiar(pendiente.nombre).toLowerCase());
                ultimo = null;
            }
            pendiente = { nombre: linea, descripcion: '' };
            deLaLinea = [];
        }
    }
    return items;
}
