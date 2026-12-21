// Mesa Gourmet en la calle: lo que pasa según dónde estás (solo con la app abierta y si ya diste permiso de ubicación).
//  - Visita: si estás a menos de 500 m de un local que tienes en "Quiero ir", te pregunta si lo estás visitando.
//    Si dices que sí, te recomienda un plato: al azar (puedes pedir otro las veces que quieras) o el más pedido del mes.
//  - Invitación: si pasas cerca (250 m) de un local abierto, de vez en cuando te invita a pasar con un plato al azar.
//  - Local del día: cada 2 días, al abrir la app, te propone un local al azar.
// Lo que eliges ("¡Lo pido!") se guarda para calcular el plato más pedido de cada local (actualizacion-9).
import { state, isLoggedIn } from '../state.js';
import { db, getLocal } from '../data/store.js';
import { cartaLocal } from '../data/metrics.js';
import { registerActions } from '../ui/actions.js';
import { showToast } from '../ui/feedback.js';
import { esc, safeUrl } from '../utils/html.js';
import { normalize } from '../utils/text.js';
import { distanceKm, formatDistance } from '../utils/geo.js';
import { estaAbierto } from '../utils/time.js';
import { remoto, supabase } from '../services/supabase.js';
import { registrarMetrica } from '../services/metricas.js';
import { track } from '../services/analytics.js';

const RADIO_VISITA_KM = 0.5;
const RADIO_INVITACION_KM = 0.25;
const HORA = 3600000;
const DIA = 24 * HORA;
const ESPERA = {
    preguntaVisita: 12 * HORA,   // no volver a preguntar por el mismo local antes de esto
    dijoQueNo: DIA,              // si dijo "No", un día sin preguntar por ese local
    invitacionLocal: 3 * DIA,    // la misma invitación, como máximo cada 3 días
    invitacionCualquiera: 3 * HORA,
    localDelDia: 2 * DIA
};

// Bebidas que no cuentan como "lo más pedido" (gaseosas, aguas, jugos envasados): siempre ganarían y no dicen nada del local
const BEBIDA_COMUN = /\b(bebidas?|gaseosas?|coca|cola|pepsi|sprite|fanta|bilz|pap|kem|ginger|crush|canada dry|agua|aguas|mineral|benedictino|cachantun|vital|nectar|andina|watts|lata|botella|express|redbull|red bull|monster)\b/;
export const esBebidaComun = nombre => BEBIDA_COMUN.test(normalize(nombre));

// =================== ESPERAS (en este dispositivo) ===================

const leer = (clave) => { try { return JSON.parse(localStorage.getItem(`mg:cerca:${clave}`) || 'null'); } catch { return null; } };
const guardar = (clave, valor) => { try { localStorage.setItem(`mg:cerca:${clave}`, JSON.stringify(valor)); } catch { /* sin almacenamiento */ } };
const pasoTiempo = (clave, ms, ahora = Date.now()) => !leer(clave) || ahora - leer(clave) >= ms;

// =================== PLATOS ===================

/** Platos de comida de la carta (sin bebestibles); si el local solo tiene bebestibles, se usan esos */
export function platosRecomendables(local) {
    const carta = cartaLocal(local);
    const comida = carta.filter(c => !c.item.isDrink && !esBebidaComun(c.item.nombre));
    return comida.length ? comida : carta.filter(c => !esBebidaComun(c.item.nombre));
}

function platoAlAzar(local, anterior = null) {
    const opciones = platosRecomendables(local);
    if (!opciones.length) return null;
    const distintas = opciones.length > 1 ? opciones.filter(c => c.item.nombre !== anterior) : opciones;
    return distintas[Math.floor(Math.random() * distintas.length)];
}

/** El plato con más elecciones y pedidos en reseñas este mes (sin gaseosas ni aguas) */
async function masPedidoDelMes(local) {
    let filas = [];
    if (remoto) {
        const { data, error } = await supabase.rpc('platos_mas_pedidos', { p_local: local.id });
        if (!error) filas = data || [];
    } else {
        // Demo: se cuentan los platos de las reseñas del mes en este navegador
        const desde = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
        const cuenta = {};
        db.reviews.filter(r => r.localId === local.id && r.estado === 'publicada' && new Date(r.fecha).getTime() >= desde)
            .forEach(r => (r.productos || []).forEach(p => {
                const m = String(p).match(/^(.*?)\s*\(x(\d+)\)\s*$/);
                const nombre = (m ? m[1] : p).trim();
                cuenta[nombre] = (cuenta[nombre] || 0) + (m ? Number(m[2]) : 1);
            }));
        filas = Object.entries(cuenta).map(([plato, veces]) => ({ plato, veces })).sort((a, b) => b.veces - a.veces);
    }
    const carta = cartaLocal(local);
    for (const f of filas) {
        if (esBebidaComun(f.plato)) continue;
        const enCarta = carta.find(c => normalize(c.item.nombre) === normalize(f.plato));
        // Si el plato ya no está en la carta, no se recomienda
        if (enCarta) return { ...enCarta, veces: Number(f.veces) };
    }
    return null;
}

// =================== CUADRO ===================

function cerrarCuadro() {
    document.getElementById('cercaCuadro')?.remove();
}

function abrirCuadro(html, clase = '') {
    cerrarCuadro();
    const overlay = document.createElement('div');
    overlay.className = 'cerca-overlay';
    overlay.id = 'cercaCuadro';
    overlay.innerHTML = `<div class="cerca-card ${clase}" role="dialog" aria-modal="true">
        <button class="cerca-cerrar" data-action="cerca-cerrar" aria-label="Cerrar">✕</button>
        <div id="cercaContenido">${html}</div>
    </div>`;
    overlay.addEventListener('click', e => { if (e.target === overlay) cerrarCuadro(); });
    document.body.appendChild(overlay);
}
const contenido = html => { const el = document.getElementById('cercaContenido'); if (el) el.innerHTML = html; };

const fotoDe = (local, c) => esc(safeUrl(c?.foto?.url || c?.item?.imagen || local.imagen));
const precio = n => (Number(n) ? `$${Number(n).toLocaleString('es-CL')}` : '');

function tarjetaPlato(local, c, extra = '') {
    return `<div class="cerca-plato">
        <img src="${fotoDe(local, c)}" alt="">
        <div><b>${esc(c.item.nombre)}</b>${c.item.precio ? `<span>${precio(c.item.precio)}</span>` : ''}${extra}</div>
    </div>`;
}

let actual = { localId: null, plato: null, origen: null };

function preguntarVisita(local) {
    guardar(`visita:${local.id}`, Date.now());
    track('cerca_pregunta_visita', { localId: local.id });
    abrirCuadro(`
        <img class="cerca-logo" src="${esc(safeUrl(local.imagen))}" alt="">
        <h2>¿Estás visitando ${esc(local.nombre)}?</h2>
        <p class="cerca-texto">Lo tienes en "Quiero ir". Si estás ahí, te ayudamos a elegir qué pedir.</p>
        <div class="cerca-botones">
            <button class="btn btn-primary" data-action="cerca-visita-si" data-id="${local.id}">Sí, estoy aquí</button>
            <button class="btn btn-outline" data-action="cerca-visita-no" data-id="${local.id}">No</button>
        </div>`);
}

function elegirTipo(local) {
    contenido(`
        <h2>¿Qué te recomendamos en ${esc(local.nombre)}?</h2>
        <div class="cerca-opciones">
            <button class="cerca-opcion" data-action="cerca-azar" data-id="${local.id}"><span>🎲</span><b>Un plato al azar</b><small>Pide otro las veces que quieras</small></button>
            <button class="cerca-opcion" data-action="cerca-mas-pedido" data-id="${local.id}"><span>🏆</span><b>Lo más pedido del mes</b><small>Lo que más eligen quienes vienen</small></button>
        </div>`);
}

function mostrarAzar(local) {
    const c = platoAlAzar(local, actual.plato);
    if (!c) return contenido(`<h2>${esc(local.nombre)} aún no tiene su carta cargada</h2><p class="cerca-texto">Pregunta en el local por su especialidad 😉</p>`);
    actual = { localId: local.id, plato: c.item.nombre, origen: 'azar' };
    contenido(`
        <p class="cerca-etiqueta">🎲 Al azar en ${esc(local.nombre)}</p>
        ${tarjetaPlato(local, c)}
        <div class="cerca-botones">
            <button class="btn btn-primary" data-action="cerca-lo-pido">✅ ¡Lo pido!</button>
            <button class="btn btn-outline" data-action="cerca-azar" data-id="${local.id}">🎲 Otro al azar</button>
        </div>
        <button class="link-btn cerca-volver" data-action="cerca-mas-pedido" data-id="${local.id}">Ver lo más pedido del mes</button>`);
}

async function mostrarMasPedido(local) {
    contenido('<p class="cerca-texto">Buscando lo más pedido…</p>');
    const c = await masPedidoDelMes(local).catch(() => null);
    if (!document.getElementById('cercaCuadro')) return;
    if (!c) {
        return contenido(`
            <p class="cerca-etiqueta">🏆 Lo más pedido del mes</p>
            <p class="cerca-texto">Este mes nadie ha elegido todavía en ${esc(local.nombre)}. ¡Puedes ser el primero!</p>
            <div class="cerca-botones"><button class="btn btn-primary" data-action="cerca-azar" data-id="${local.id}">🎲 Probar al azar</button></div>`);
    }
    actual = { localId: local.id, plato: c.item.nombre, origen: 'mas_pedido' };
    contenido(`
        <p class="cerca-etiqueta">🏆 Lo más pedido del mes en ${esc(local.nombre)}</p>
        ${tarjetaPlato(local, c, `<small>Elegido ${c.veces} ${c.veces === 1 ? 'vez' : 'veces'} este mes</small>`)}
        <div class="cerca-botones">
            <button class="btn btn-primary" data-action="cerca-lo-pido">✅ ¡Lo pido!</button>
            <button class="btn btn-outline" data-action="cerca-azar" data-id="${local.id}">🎲 Mejor al azar</button>
        </div>`);
}

async function guardarEleccion() {
    const { localId, plato, origen } = actual;
    if (!localId || !plato) return;
    track('cerca_lo_pido', { localId, origen });
    if (remoto && isLoggedIn()) {
        await supabase.from('elecciones_platos').insert({ local_id: localId, usuario_id: state.user.id, plato, origen }).then(() => {}, () => {});
    }
}

function invitar(local) {
    const c = platoAlAzar(local);
    if (!c) return;
    guardar(`invitacion:${local.id}`, Date.now());
    guardar('invitacion', Date.now());
    registrarMetrica(local.id, 'invitacion');
    track('cerca_invitacion', { localId: local.id });
    abrirCuadro(`
        <p class="cerca-etiqueta">📍 Estás a ${esc(formatDistance(distanceKm(state.userLocation, local)))} de</p>
        <h2>${esc(local.nombre)}</h2>
        <p class="cerca-texto">Pasa y disfruta de:</p>
        ${tarjetaPlato(local, c)}
        <div class="cerca-botones">
            <button class="btn btn-primary" data-action="open-local" data-id="${local.id}" data-tab="menu" data-cerrar-cerca="1">Ver la carta</button>
        </div>`, 'is-invitacion');
}

export function mostrarLocalDelDia(forzar = false) {
    if (!forzar && !pasoTiempo('localDelDia', ESPERA.localDelDia)) return;
    const abiertos = db.locales.filter(l => l.activo !== false);
    if (!abiertos.length || hayAlgoAbierto()) return;
    const anterior = leer('localDelDiaId');
    const opciones = abiertos.length > 1 ? abiertos.filter(l => l.id !== anterior) : abiertos;
    const local = opciones[Math.floor(Math.random() * opciones.length)];
    guardar('localDelDia', Date.now());
    guardar('localDelDiaId', local.id);
    track('local_del_dia', { localId: local.id });
    const c = platoAlAzar(local);
    abrirCuadro(`
        <p class="cerca-etiqueta">⭐ Tu local del día</p>
        <img class="cerca-logo" src="${esc(safeUrl(local.imagen))}" alt="">
        <h2>${esc(local.nombre)}</h2>
        <p class="cerca-texto">${esc(local.tipo || '')}${state.hasRealLocation ? ` · a ${esc(formatDistance(distanceKm(state.userLocation, local)))}` : ''}</p>
        ${c ? `<p class="cerca-texto">Te proponemos probar:</p>${tarjetaPlato(local, c)}` : ''}
        <div class="cerca-botones">
            <button class="btn btn-primary" data-action="open-local" data-id="${local.id}" data-cerrar-cerca="1">Ver el local</button>
        </div>`, 'is-del-dia');
}

// =================== UBICACIÓN ===================

const hayAlgoAbierto = () => !!document.querySelector('.sheet-overlay, #reviewModal, #cercaCuadro')
    || !document.getElementById('detailView')?.classList.contains('hidden');

const abiertoAhora = l => !Object.keys(l.horariosSemana || {}).length || estaAbierto(l);

/** Revisa dónde estás y, si corresponde, pregunta por la visita o invita a pasar (una cosa a la vez) */
export function revisarCercania(pos = state.userLocation, ahora = Date.now()) {
    if (!state.hasRealLocation || document.visibilityState === 'hidden' || hayAlgoAbierto()) return null;
    const cerca = db.locales
        .filter(l => l.activo !== false && Number.isFinite(l.lat) && Number.isFinite(l.lng))
        .map(l => ({ local: l, km: distanceKm(pos, l) }))
        .sort((a, b) => a.km - b.km);

    if (isLoggedIn()) {
        const quiero = state.user.quieroIr || [];
        const visita = cerca.find(x => x.km <= RADIO_VISITA_KM && quiero.includes(x.local.id) && abiertoAhora(x.local)
            && pasoTiempo(`visita:${x.local.id}`, ESPERA.preguntaVisita, ahora) && pasoTiempo(`no:${x.local.id}`, ESPERA.dijoQueNo, ahora));
        if (visita) { preguntarVisita(visita.local); return { tipo: 'visita', localId: visita.local.id }; }
    }
    if (!pasoTiempo('invitacion', ESPERA.invitacionCualquiera, ahora)) return null;
    const invitacion = cerca.find(x => x.km <= RADIO_INVITACION_KM && abiertoAhora(x.local) && (x.local.menu || []).length
        && pasoTiempo(`invitacion:${x.local.id}`, ESPERA.invitacionLocal, ahora));
    if (invitacion) { invitar(invitacion.local); return { tipo: 'invitacion', localId: invitacion.local.id }; }
    return null;
}

let vigilando = null;
let ultimaRevision = 0;

/** Sigue la ubicación mientras la app está abierta. Solo si la persona ya dio permiso y no lo desactivó */
export async function iniciarCercania() {
    if (vigilando !== null || !navigator.geolocation) return;
    if (isLoggedIn() && state.user.preferencias?.usarUbicacion === false) return;
    try {
        const permiso = await navigator.permissions?.query({ name: 'geolocation' });
        if (permiso && permiso.state !== 'granted') return;
    } catch { /* sin Permissions API: se sigue solo si ya hay ubicación real */ }
    if (!state.hasRealLocation) return;
    vigilando = navigator.geolocation.watchPosition(p => {
        state.userLocation = { lat: p.coords.latitude, lng: p.coords.longitude };
        state.hasRealLocation = true;
        // Como máximo una revisión por minuto (ahorra batería y no interrumpe a cada paso)
        if (Date.now() - ultimaRevision < 60000) return;
        ultimaRevision = Date.now();
        revisarCercania();
    }, () => {}, { enableHighAccuracy: false, maximumAge: 60000, timeout: 20000 });
}

export function detenerCercania() {
    if (vigilando !== null) navigator.geolocation.clearWatch(vigilando);
    vigilando = null;
}

registerActions({
    'cerca-cerrar': () => cerrarCuadro(),
    'cerca-visita-si': el => {
        const local = getLocal(Number(el.dataset.id));
        if (!local) return;
        registrarMetrica(local.id, 'visita');
        track('cerca_visita_confirmada', { localId: local.id });
        elegirTipo(local);
    },
    'cerca-visita-no': el => {
        guardar(`no:${el.dataset.id}`, Date.now());
        cerrarCuadro();
    },
    'cerca-azar': el => {
        const local = getLocal(Number(el.dataset.id));
        if (!local) return;
        registrarMetrica(local.id, 'recomendacion');
        mostrarAzar(local);
    },
    'cerca-mas-pedido': el => {
        const local = getLocal(Number(el.dataset.id));
        if (!local) return;
        registrarMetrica(local.id, 'recomendacion');
        mostrarMasPedido(local);
    },
    'cerca-lo-pido': async () => {
        await guardarEleccion();
        cerrarCuadro();
        showToast('¡Buen provecho! Sácale una foto para tu reseña 📸', 4000);
    }
});

// "Ver la carta" / "Ver el local" desde el cuadro: se cierra el cuadro y se abre la ficha
document.addEventListener('click', e => {
    if (e.target.closest?.('[data-cerrar-cerca]')) cerrarCuadro();
}, true);
