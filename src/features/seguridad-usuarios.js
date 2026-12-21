// Reportar, bloquear y borrar lo propio.
// Google Play y App Store exigen, en apps donde la gente publica contenido, poder reportar ese contenido,
// bloquear a quien molesta y borrar lo que uno publicó. Todo parte del botón "⋯" de cada reseña, video o perfil.
import { state, isLoggedIn } from '../state.js';
import { db, persist, addReport, saveSession } from '../data/store.js';
import { registerActions } from '../ui/actions.js';
import { openSheet, closeSheet, showToast } from '../ui/feedback.js';
import { esc } from '../utils/html.js';
import { requireAccount } from './auth.js';
import { track } from '../services/analytics.js';
import { remoto, mensajeError } from '../services/supabase.js';
import { borrarMiContenido, confirmarGuardado } from '../data/remoto.js';

const MOTIVOS = {
    resena: ['Es falsa o no es de una visita real', 'Es ofensiva o tiene insultos', 'Contenido sexual o violento', 'Spam o publicidad', 'Tiene datos personales de otra persona', 'Otro motivo'],
    video: ['Contenido sexual o violento', 'Es ofensivo o tiene insultos', 'No es suyo (copiado de otra persona)', 'Spam o publicidad', 'Otro motivo'],
    usuario: ['Nombre, @usuario o foto ofensivos', 'Se hace pasar por otra persona o por un local', 'Acoso o amenazas', 'Spam o cuenta falsa', 'Otro motivo']
};
const NOMBRE = { resena: 'reseña', video: 'video', usuario: 'perfil' };

/** Botón "⋯" para una reseña, un video o un perfil */
export function botonOpciones({ tipo, id, autorId, autorNombre = '', autorUsername = '' }, clase = 'more-btn') {
    return `<button class="${clase}" data-action="content-options" data-tipo="${esc(tipo)}" data-id="${esc(id)}" data-user="${esc(autorId || '')}" data-nombre="${esc(autorNombre)}" data-username="${esc(autorUsername)}" aria-label="Más opciones">⋯</button>`;
}

const datosDe = el => ({
    tipo: el.dataset.tipo, id: el.dataset.id, autorId: el.dataset.user,
    nombre: el.dataset.nombre || 'este usuario', username: el.dataset.username || ''
});
const dataAttrs = d => ({ tipo: d.tipo, id: d.id, user: d.autorId, nombre: d.nombre, username: d.username });

// La pantalla que esté a la vista se vuelve a dibujar después de bloquear, desbloquear o borrar (lo define main.js)
let refrescar = () => {};
export function setRefrescarVistas(fn) { refrescar = fn; }
function refrescarVistas() {
    closeSheet('publicProfile');
    refrescar();
}

function abrirOpciones(d) {
    const propio = isLoggedIn() && d.autorId === state.user.id;
    const bloqueado = isLoggedIn() && state.user.bloqueados.includes(d.autorId);
    const acciones = propio
        ? (d.tipo === 'usuario' ? [] : [{ label: `🗑️ Eliminar mi ${NOMBRE[d.tipo]}`, action: 'own-delete', data: dataAttrs(d), variant: 'danger' }])
        : [
            { label: `⚑ Reportar ${d.tipo === 'usuario' ? 'este perfil' : `esta ${d.tipo === 'video' ? 'publicación' : 'reseña'}`}`, action: 'content-report', data: dataAttrs(d) },
            ...(d.autorId ? [bloqueado
                ? { label: `Desbloquear a ${d.nombre}`, action: 'user-unblock', data: { user: d.autorId } }
                : { label: `🚫 Bloquear a ${d.nombre}`, action: 'user-block', data: dataAttrs(d), variant: 'danger' }] : [])
        ];
    openSheet({
        id: 'contentOptions',
        title: '',
        actions: [...acciones, { label: 'Cancelar', action: 'close-sheet', variant: 'ghost' }]
    });
}

function abrirReporte(d) {
    if (!requireAccount('reportar contenido')) return;
    const yaReportado = db.reports.some(r => r.usuario?.id === state.user.id && r.estado === 'abierto'
        && ((d.tipo === 'resena' && String(r.reviewId) === d.id) || (d.tipo === 'video' && r.videoId === d.id) || (d.tipo === 'usuario' && r.reportadoId === d.autorId)));
    if (yaReportado) {
        closeSheet('contentOptions');
        return showToast('Ya reportaste esto. Lo estamos revisando.');
    }
    openSheet({
        id: 'contentOptions',
        title: `Reportar ${NOMBRE[d.tipo]}`,
        body: `<form class="sheet-form report-form" id="contentReportForm">
            <p class="sheet-text">¿Qué pasa con ${d.tipo === 'usuario' ? `el perfil de ${esc(d.nombre)}` : `est${d.tipo === 'video' ? 'e video' : 'a reseña'}`}? Lo revisamos dentro de 24 horas.</p>
            ${MOTIVOS[d.tipo].map((m, i) => `<label class="radio-row"><input type="radio" name="motivoReporte" value="${esc(m)}" ${i === 0 ? 'checked' : ''}> ${esc(m)}</label>`).join('')}
            <label for="reporteDetalle">Detalle (opcional)</label>
            <textarea id="reporteDetalle" maxlength="400" rows="2" placeholder="Cuéntanos qué viste"></textarea>
            ${d.autorId ? `<label class="check-row"><input type="checkbox" id="reporteBloquear"> <span>También bloquear a ${esc(d.nombre)} (dejarás de ver lo que publica)</span></label>` : ''}
            <p class="form-error" id="reporteError" hidden></p>
        </form>`,
        actions: [
            { label: 'Enviar reporte', action: 'send-content-report', data: dataAttrs(d), variant: 'primary' },
            { label: 'Cancelar', action: 'close-sheet', variant: 'ghost' }
        ]
    });
}

export function bloquearUsuario(id, info = {}) {
    if (!id || !isLoggedIn() || id === state.user.id) return;
    const u = state.user;
    if (!u.bloqueados.includes(id)) u.bloqueados.push(id);
    u.bloqueadosInfo = { ...(u.bloqueadosInfo || {}), [id]: { nombre: info.nombre || 'Usuario', username: info.username || '' } };
    u.siguiendo = u.siguiendo.filter(x => x !== id);
    saveSession(u);
    track('bloquear_usuario');
    refrescarVistas();
}

export function desbloquearUsuario(id) {
    const u = state.user;
    u.bloqueados = u.bloqueados.filter(x => x !== id);
    saveSession(u);
    track('desbloquear_usuario');
    refrescarVistas();
}

/** Lista de bloqueados (Perfil → Privacidad) */
export function abrirBloqueados() {
    const u = state.user;
    const ids = u.bloqueados || [];
    openSheet({
        id: 'blockedList',
        title: 'Usuarios bloqueados',
        body: ids.length
            ? `<p class="sheet-text">No ves sus reseñas, fotos ni videos, y no pueden seguirte. No les avisamos que los bloqueaste.</p>
               <ul class="blocked-list">${ids.map(id => {
                   const info = (u.bloqueadosInfo || {})[id] || {};
                   return `<li><span><b>${esc(info.nombre || 'Usuario')}</b>${info.username ? ` <small>@${esc(info.username)}</small>` : ''}</span>
                       <button class="chip-btn" data-action="user-unblock" data-user="${esc(id)}">Desbloquear</button></li>`;
               }).join('')}</ul>`
            : '<p class="sheet-text">No has bloqueado a nadie. Para bloquear a alguien, toca "⋯" en una de sus reseñas o en su perfil.</p>',
        actions: [{ label: 'Cerrar', action: 'close-sheet', variant: 'ghost' }]
    });
}

registerActions({
    'content-options': el => {
        const d = datosDe(el);
        // Un invitado solo puede reportar (y para eso se le pide la cuenta)
        if (!isLoggedIn()) return abrirReporte(d);
        abrirOpciones(d);
    },
    'content-report': el => abrirReporte(datosDe(el)),
    'send-content-report': el => {
        const d = datosDe(el);
        const motivo = document.querySelector('input[name="motivoReporte"]:checked')?.value || 'Otro motivo';
        const detalle = document.getElementById('reporteDetalle').value.trim().slice(0, 400);
        const bloquear = !!document.getElementById('reporteBloquear')?.checked;
        addReport({
            tipo: d.tipo,
            ...(d.tipo === 'resena' ? { reviewId: d.id } : {}),
            ...(d.tipo === 'video' ? { videoId: d.id } : {}),
            reportadoId: d.autorId || null,
            detalle: `${motivo}${detalle ? `: ${detalle}` : ''}`.slice(0, 500),
            usuario: { id: state.user.id, nombre: state.user.nombre }
        });
        track('reporte_contenido', { tipo: d.tipo, motivo });
        closeSheet('contentOptions');
        if (bloquear) bloquearUsuario(d.autorId, d);
        showToast(bloquear ? `Gracias. Lo revisaremos y ya no verás lo que publica ${d.nombre}.` : 'Gracias. Lo revisaremos dentro de 24 horas.', 4000);
    },
    'user-block': el => {
        const d = datosDe(el);
        openSheet({
            id: 'contentOptions',
            title: `¿Bloquear a ${d.nombre}?`,
            body: `<p class="sheet-text">Dejarás de ver sus reseñas, fotos y videos, y no podrá seguirte. No le avisaremos. Puedes desbloquearlo cuando quieras en Perfil → Privacidad.</p>`,
            actions: [
                { label: 'Bloquear', action: 'user-block-confirm', data: dataAttrs(d), variant: 'danger' },
                { label: 'Cancelar', action: 'close-sheet', variant: 'ghost' }
            ]
        });
    },
    'user-block-confirm': el => {
        const d = datosDe(el);
        closeSheet('contentOptions');
        bloquearUsuario(d.autorId, d);
        showToast(`Bloqueaste a ${d.nombre}.`);
    },
    'user-unblock': el => {
        desbloquearUsuario(el.dataset.user);
        closeSheet('contentOptions');
        if (document.getElementById('blockedList')) abrirBloqueados();
        showToast('Usuario desbloqueado.');
    },
    'blocked-list': () => abrirBloqueados(),
    'own-delete': el => {
        const d = datosDe(el);
        openSheet({
            id: 'contentOptions',
            title: `¿Eliminar tu ${NOMBRE[d.tipo]}?`,
            body: `<p class="sheet-text">Se borrará${d.tipo === 'resena' ? 'n la reseña y sus fotos' : ' el video'} para siempre. Esta acción no se puede deshacer.</p>`,
            actions: [
                { label: 'Sí, eliminar', action: 'own-delete-confirm', data: dataAttrs(d), variant: 'danger' },
                { label: 'Cancelar', action: 'close-sheet', variant: 'ghost' }
            ]
        });
    },
    'own-delete-confirm': async el => {
        const d = datosDe(el);
        el.disabled = true;
        el.textContent = 'Eliminando…';
        if (remoto) {
            borrarMiContenido(d.tipo, d.id);
            const r = await confirmarGuardado();
            if (!r.ok) {
                el.disabled = false;
                el.textContent = 'Sí, eliminar';
                return showToast(`No se pudo eliminar: ${mensajeError(r.error)}`, 5000);
            }
        } else {
            if (d.tipo === 'resena') db.reviews = db.reviews.filter(x => x.id !== d.id);
            else db.videos = db.videos.filter(x => x.id !== d.id);
            persist();
        }
        closeSheet('contentOptions');
        track('borrar_propio', { tipo: d.tipo });
        showToast(d.tipo === 'resena' ? 'Tu reseña fue eliminada.' : 'Tu video fue eliminado.');
        refrescarVistas();
    }
});
