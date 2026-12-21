// Capa de datos de la app. Hoy guarda todo en el navegador (localStorage);
// cuando se conecte Supabase, estas mismas funciones leerán y escribirán en la base de datos.
import { nuevoId } from '../utils/id.js';
import { buildSeedLocales, buildSeedReviews, buildSeedVideos } from './seed.js';
import { remoto } from '../services/supabase.js';

// Con Supabase los datos vienen del servidor; lo guardado aquí es solo una copia para abrir más rápido
const STORAGE_KEY = remoto ? 'mg:remoto:v1' : 'mg:v7:data';
const SESSION_KEY = 'mg:v2:session';
const HISTORY_KEY = 'mg:v2:busquedas';

function readJson(key) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

function writeJson(key, value) {
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
        console.warn('No se pudo guardar en el navegador:', err);
    }
}

function freshData() {
    return {
        // En línea no hay datos de ejemplo: todo llega desde Supabase
        locales: remoto ? [] : buildSeedLocales(),
        // Locales que cerraron: se archivan (no se borran) para no perder las reseñas de los usuarios ni el historial.
        // No aparecen en ninguna parte de la app, salvo en las reseñas propias de cada persona ("Local cerrado").
        localesCerrados: [],
        reviews: remoto ? [] : buildSeedReviews(),
        videos: remoto ? [] : buildSeedVideos(),
        reports: [],
        moderation: [],
        // Banco de preguntas de la encuesta a los dueños (se completa en el panel)
        encuesta: null,
        // Distinciones registradas al cerrar cada mes
        cierres: []
    };
}

export const db = readJson(STORAGE_KEY) || freshData();
if (!Array.isArray(db.localesCerrados)) db.localesCerrados = [];

let sincronizar = null;

/** Lo usa data/remoto.js para enviar a Supabase cada cambio guardado */
export function registrarSincronizacion(fns) {
    sincronizar = fns;
}

/** Guarda en el navegador sin enviar nada al servidor (métricas de la demo) */
export function guardarLocal() {
    writeJson(STORAGE_KEY, db);
}

export function persist() {
    writeJson(STORAGE_KEY, db);
    sincronizar?.datos();
}

// Si los datos cambian en otra pestaña (por ejemplo, el panel aprueba una reseña), se avisa a la app.
// Con Supabase esto se reemplaza por las suscripciones en tiempo real.
if (typeof window !== 'undefined' && !remoto) {
    window.addEventListener('storage', e => {
        if (e.key !== STORAGE_KEY || !e.newValue) return;
        try {
            Object.assign(db, JSON.parse(e.newValue));
            window.dispatchEvent(new CustomEvent('mg:data-changed'));
        } catch { /* datos inválidos: se ignoran */ }
    });
}

if (!readJson(STORAGE_KEY)) persist();

export function resetDemoData() {
    if (remoto) return; // en línea nunca se borran los datos reales
    Object.assign(db, freshData());
    persist();
}

// =================== SESIÓN ===================

export function loadSession() {
    // En línea la sesión la maneja Supabase (se recupera al abrir la app)
    return remoto ? null : readJson(SESSION_KEY);
}

export function saveSession(user) {
    if (remoto) {
        if (user) sincronizar?.usuario(user);
        return;
    }
    writeJson(SESSION_KEY, user);
}

// Búsquedas recientes del usuario (en este dispositivo)
export function loadSearchHistory() {
    return readJson(HISTORY_KEY) || [];
}

export function pushSearchHistory(term) {
    const t = String(term || '').trim();
    if (t.length < 2) return;
    const list = loadSearchHistory().filter(x => x.toLowerCase() !== t.toLowerCase());
    list.unshift(t);
    writeJson(HISTORY_KEY, list.slice(0, 8));
}

export function clearSearchHistory() {
    writeJson(HISTORY_KEY, null);
}

// =================== CONSULTAS ===================

/** Busca un local abierto o archivado (las reseñas antiguas necesitan el nombre del local cerrado) */
export function getLocal(id) {
    return db.locales.find(l => l.id === id) || (db.localesCerrados || []).find(l => l.id === id) || null;
}

/** ¿El local está archivado porque cerró? */
export function estaCerrado(localId) {
    return (db.localesCerrados || []).some(l => l.id === localId);
}

export function reviewsOfLocal(localId) {
    return db.reviews.filter(r => r.localId === localId && r.estado !== 'rechazada');
}

/** Reseñas publicadas de locales abiertos (las de locales cerrados solo las ve su autor, en su perfil) */
export function publishedReviews() {
    return db.reviews.filter(r => r.estado === 'publicada' && !estaCerrado(r.localId));
}

// =================== USUARIOS BLOQUEADOS ===================
// Lo que publica alguien que bloqueaste no se te muestra (reseñas, fotos de la carta y videos).
// Las notas de los locales no cambian: se calculan con todas las reseñas publicadas.
let fuenteBloqueados = () => [];
export function setFuenteBloqueados(fn) { fuenteBloqueados = fn; }
export function estaBloqueado(userId) {
    return !!userId && fuenteBloqueados().includes(userId);
}
/** Quita de la lista lo publicado por usuarios bloqueados (reseñas o videos) */
export function sinBloqueados(items) {
    const ids = fuenteBloqueados();
    if (!ids.length) return items;
    return items.filter(x => !ids.includes(x.usuario?.id ?? x.usuarioId));
}

export function approvedVideos() {
    return db.videos.filter(v => v.estado === 'aprobado' && !estaCerrado(v.localId));
}

/** Archiva un local que cerró: deja de aparecer en la app, pero se conservan sus reseñas e historial */
export function cerrarLocal(id, motivo = '') {
    const i = db.locales.findIndex(l => l.id === id);
    if (i < 0) return null;
    const [local] = db.locales.splice(i, 1);
    Object.assign(local, { activo: false, cerradoAt: new Date().toISOString(), motivoCierre: motivo });
    db.localesCerrados.push(local);
    return local;
}

/** Vuelve a mostrar un local archivado (reabrió), con todas sus reseñas */
export function reactivarLocal(id) {
    const i = (db.localesCerrados || []).findIndex(l => l.id === id);
    if (i < 0) return null;
    const [local] = db.localesCerrados.splice(i, 1);
    Object.assign(local, { activo: true, cerradoAt: null, motivoCierre: '' });
    db.locales.push(local);
    db.locales.sort((a, b) => a.id - b.id);
    return local;
}

// Las notas se calculan al mostrar (ver metrics.js); esto solo existe por compatibilidad
export function recomputeLocalScores() {}

export function addReport(report) {
    db.reports.unshift({ id: nuevoId(), fecha: new Date().toISOString(), estado: 'abierto', ...report });
    persist();
}

/**
 * Id para un local nuevo. Cuenta también los locales cerrados (archivados): si no, un local nuevo
 * podía recibir el mismo número que uno archivado y no se guardaba en la base de datos.
 */
export function siguienteIdLocal() {
    return Math.max(0, ...db.locales.map(l => l.id), ...(db.localesCerrados || []).map(l => l.id)) + 1;
}
