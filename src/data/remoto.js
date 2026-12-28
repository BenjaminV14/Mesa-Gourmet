// Sincronización con Supabase.
// La app sigue trabajando sobre el objeto `db` (igual que en la demo). Al abrir se llena desde Supabase,
// y cada vez que algo se guarda (persist) se compara con la última versión sincronizada y se envían
// solo los cambios: reseñas nuevas con sus fotos, "me gusta", reportes, videos y, para el administrador,
// locales, cartas, eventos, promociones, destacados, moderación y la encuesta.
// Lo propio de cada persona (perfil, favoritos, "quiero ir", seguidos, guardados) se envía al guardar la sesión.
import { supabase, remoto } from '../services/supabase.js';
import { db, registrarSincronizacion } from './store.js';
import { horarioOrdenado } from '../utils/time.js';
import { state, normalizeUser } from '../state.js';
import { normalizarCaracteristicas } from './caracteristicas.js';

const FOTOS = 'fotos-resenas';
const VIDEOS = 'videos';
const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let avisar = msg => console.warn(msg);
let foto = null;        // última versión sincronizada de los datos (para saber qué cambió)
let fotoUsuario = null; // ídem para lo propio de la persona
let esAdmin = false;
let cola = Promise.resolve();
let erroresGuardado = 0;   // cuántos guardados fallaron (para saber si el último se completó)
let ultimoError = null;

/** Mensaje para errores al guardar (la app y el panel muestran sus propios avisos) */
export function configurarAvisos(fn) { avisar = fn; }

export function urlPublica(bucket, path) {
    if (!path) return null;
    if (/^(https?:|data:|blob:)/.test(path)) return path;
    return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

const lista = async consulta => {
    const { data, error } = await consulta;
    if (error) throw error;
    return data || [];
};

// =================== DE LA BASE DE DATOS A LA APP ===================

function localDesdeFila(l, extra) {
    const patros = extra.patrocinios.filter(p => p.local_id === l.id);
    const [ultimo, ...anteriores] = patros;
    return {
        id: l.id, nombre: l.nombre, tipo: l.tipo, slogan: l.slogan || '', direccion: l.direccion || '',
        referencia: l.referencia || '', notaAcceso: l.nota_acceso || '', telefono: l.telefono || '',
        whatsapp: l.whatsapp || '', whatsappReservas: l.whatsapp_reservas || '', instagram: l.instagram || '',
        tiktok: l.tiktok || '', facebook: l.facebook || '', website: l.website || '', cartaUrl: l.carta_url || '',
        descripcion: l.descripcion || '', imagen: l.imagen_url || '', lat: l.lat, lng: l.lng,
        horariosSemana: horarioOrdenado(l.horarios || {}), horarioFeriados: l.horario_feriados || '', mediosPago: l.medios_pago || '',
        celiacoSeguro: typeof l.celiaco_seguro === 'boolean' ? l.celiaco_seguro : null,
        vacaciones: l.vacaciones_desde && l.vacaciones_hasta ? { desde: l.vacaciones_desde, hasta: l.vacaciones_hasta, nota: l.vacaciones_nota || '' } : null,
        tematica: l.tematica || '',
        horasPeak: l.horas_peak || '', diasPeak: l.dias_peak || '',
        caracteristicas: l.caracteristicas || [], caracteristicasDetalle: l.caracteristicas_detalle || {},
        etiquetas: l.etiquetas || [], notaComida: Number(l.nota_comida) || 0, notaServicio: Number(l.nota_servicio) || 0,
        distinciones: [], activo: l.activo !== false, cerradoAt: l.cerrado_at || null, motivoCierre: l.motivo_cierre || '',
        beneficioTop50: l.beneficio_top50 || '',
        ...(extra.contactos?.[l.id] ? { contacto: extra.contactos[l.id] } : {}),
        menu: extra.platos.filter(p => p.local_id === l.id).map(p => ({
            nombre: p.nombre, categoria: p.categoria, precio: p.precio, imagen: p.imagen_url || '',
            isDrink: p.es_bebida, dietas: p.dietas || []
        })),
        eventos: extra.eventos.filter(e => e.local_id === l.id).map(e => ({ id: String(e.id), titulo: e.titulo, inicio: e.inicio, descripcion: e.descripcion || '' })),
        promociones: extra.promociones.filter(p => p.local_id === l.id).map(p => ({
            descripcion: p.descripcion, icono: p.icono || '🏷️', metodo: p.metodo || '', dias: p.dias || [],
            horaInicio: (p.hora_inicio || '').slice(0, 5), horaFin: (p.hora_fin || '').slice(0, 5),
            desde: p.desde || '', hasta: p.hasta || '', tipo: p.tipo || 'promo',
            n: p.id // orden en que se crearon (el panel muestra primero las últimas)
        })),
        patrocinio: ultimo ? {
            plan: ultimo.plan, precio: ultimo.precio, desde: ultimo.desde, hasta: ultimo.hasta, pagado: ultimo.pagado,
            historial: anteriores.map(p => ({ desde: p.desde, hasta: p.hasta }))
        } : undefined,
        ...(extra.encuestas[l.id] ? { encuesta: extra.encuestas[l.id] } : {})
    };
}

function usuarioDesdePerfil(p) {
    return p ? { id: p.id, nombre: p.nombre, username: p.username, avatarUrl: p.avatar_url || null, perfilPublico: p.perfil_publico !== false } : { id: '?', nombre: 'Usuario', username: '' };
}

function resenaDesdeFila(r, misLikes, misFotoLikes, uid) {
    return {
        id: r.id, localId: r.local_id, usuario: usuarioDesdePerfil(r.autor), fecha: r.creado_at,
        productos: r.productos || [], notaComida: Number(r.nota_comida), notaServicio: Number(r.nota_servicio),
        comentario: r.comentario, precioPersona: r.precio_persona, enPromocion: r.en_promocion, estado: r.estado,
        motivoRevision: r.motivo_revision || '',
        likes: r.likes || 0, likedBy: misLikes.has(r.id) ? [uid] : [],
        fotos: (r.resena_fotos || []).sort((a, b) => new Date(a.creado_at) - new Date(b.creado_at)).map(f => ({
            id: f.id, item: f.plato, url: urlPublica(FOTOS, f.path), path: f.path, verificada: f.verificada,
            likes: f.likes || 0, likedBy: misFotoLikes.has(f.id) ? [uid] : [], fecha: f.creado_at, tomada: f.tomada_at || null
        }))
    };
}

function videoDesdeFila(v, misLikes, uid) {
    return {
        id: v.id, plataforma: v.plataforma, url: v.url || '', archivoUrl: urlPublica(VIDEOS, v.archivo_path),
        portada: urlPublica(VIDEOS, v.portada_path), autor: v.autor?.username ? `@${v.autor.username}` : '',
        usuarioId: v.usuario_id, localId: v.local_id, descripcion: v.descripcion || '', estado: v.estado,
        motivoRevision: v.motivo_revision || '', fecha: v.creado_at, likes: v.likes || 0, likedBy: misLikes.has(v.id) ? [uid] : []
    };
}

/** Trae todo desde Supabase y reemplaza los datos de la app */
export async function cargarTodo({ admin = false } = {}) {
    const uid = (await supabase.auth.getSession()).data.session?.user.id || null;
    const conCuenta = consulta => (uid ? lista(consulta) : Promise.resolve([]));
    const [locales, platos, eventos, promociones, patrocinios, resenas, rLikes, fLikes, videos, vLikes, cierres] = await Promise.all([
        lista(supabase.from('locales').select('*').order('id')),
        lista(supabase.from('platos').select('*').order('orden')),
        conCuenta(supabase.from('eventos').select('*')),
        conCuenta(supabase.from('promociones').select('*').order('id')),
        lista(supabase.from('patrocinios').select('*').order('hasta', { ascending: false })),
        lista(supabase.from('resenas').select('*, autor:perfiles!resenas_usuario_id_fkey(id, nombre, username, avatar_url, perfil_publico), resena_fotos(*)').order('creado_at', { ascending: false }).limit(1000)),
        conCuenta(supabase.from('resena_likes').select('resena_id').eq('usuario_id', uid)),
        conCuenta(supabase.from('foto_likes').select('foto_id').eq('usuario_id', uid)),
        lista(supabase.from('videos').select('*, autor:perfiles!videos_usuario_id_fkey(username)').order('creado_at', { ascending: false }).limit(300)),
        conCuenta(supabase.from('video_likes').select('video_id').eq('usuario_id', uid)),
        lista(supabase.from('cierres_mes').select('*'))
    ]);
    let reportes = [], moderacion = [], encuestas = [], preguntas = [], metricas = [], favoritos = [], quiero = [], decisiones = [], reglas = [], perfiles = [];
    let contactos = [], top50 = [], envios = [];
    if (admin) {
        // Tablas de la actualización 2: si aún no se ejecuta, el panel funciona igual sin ellas
        const opcional = consulta => lista(consulta).catch(() => []);
        const desde = new Date(Date.now() - 400 * 86400000).toISOString();
        [metricas, favoritos, quiero, decisiones, reglas, perfiles] = await Promise.all([
            opcional(supabase.from('metricas_locales').select('*').gte('creado_at', desde).limit(50000)),
            opcional(supabase.from('favoritos').select('local_id, usuario_id, creado_at')),
            opcional(supabase.from('quiero_ir').select('local_id, usuario_id, creado_at')),
            opcional(supabase.from('decisiones_admin').select('*').order('creado_at', { ascending: false }).limit(2000)),
            opcional(supabase.from('reglas_admin').select('*')),
            opcional(supabase.from('perfiles').select('id, nombre, username, avatar_url, rol, creado_at').order('creado_at', { ascending: false }))
        ]);
        // Tablas de la actualización 3 (Top 50 de clientes): si aún no se ejecuta, el panel funciona igual
        [contactos, top50, envios] = await Promise.all([
            opcional(supabase.from('contactos_locales').select('*')),
            opcional(supabase.from('top50_para_locales').select('*').order('puesto')),
            opcional(supabase.from('envios_top50').select('*').order('enviado_at', { ascending: false }))
        ]);
        [reportes, moderacion, encuestas, preguntas] = await Promise.all([
            lista(supabase.from('reportes').select('*, autor:perfiles!reportes_usuario_id_fkey(id, nombre), reportado:perfiles!reportes_reportado_id_fkey(id, nombre, username)').order('creado_at', { ascending: false }))
                .catch(() => lista(supabase.from('reportes').select('*, autor:perfiles!reportes_usuario_id_fkey(id, nombre)').order('creado_at', { ascending: false }))),
            lista(supabase.from('moderacion').select('*').eq('resuelto', false)),
            lista(supabase.from('encuestas_locales').select('*')),
            lista(supabase.from('encuesta_preguntas').select('*').order('orden'))
        ]);
    }
    esAdmin = admin;
    const encuestasPorLocal = Object.fromEntries(encuestas.map(e => [e.local_id, { respuestas: e.respuestas || {}, actualizada: e.actualizada_at }]));
    const misLikes = new Set(rLikes.map(x => x.resena_id));
    const misFotoLikes = new Set(fLikes.map(x => x.foto_id));
    const misVideoLikes = new Set(vLikes.map(x => x.video_id));

    const contactosPorLocal = Object.fromEntries(contactos.map(c => [c.local_id, { email: c.email || '', nombre: c.contacto || '', recibeTop50: c.recibe_top50 === true }]));
    const todos = locales.map(l => normalizarCaracteristicas(localDesdeFila(l, { platos, eventos, promociones, patrocinios, encuestas: encuestasPorLocal, contactos: contactosPorLocal })));
    // Los locales cerrados quedan archivados aparte (no aparecen en la app, pero sus reseñas siguen siendo de sus autores)
    db.locales = todos.filter(l => l.activo);
    db.localesCerrados = todos.filter(l => !l.activo);
    db.reviews = resenas.map(r => resenaDesdeFila(r, misLikes, misFotoLikes, uid));
    db.videos = videos.map(v => videoDesdeFila(v, misVideoLikes, uid));
    db.cierres = cierres.map(c => ({ mes: c.mes, fecha: c.creado_at, distinciones: c.distinciones || {}, clientes: c.clientes || null }));
    if (admin) {
        db.metricas = metricas.map(m => ({ localId: m.local_id, tipo: m.tipo, usuarioId: m.usuario_id, visitante: m.visitante || null, fecha: m.creado_at }));
        db.favoritosLocales = favoritos.map(f => ({ localId: f.local_id, usuarioId: f.usuario_id, fecha: f.creado_at }));
        db.quieroIrLocales = quiero.map(f => ({ localId: f.local_id, usuarioId: f.usuario_id, fecha: f.creado_at }));
        db.decisiones = decisiones.map(d => ({ id: `dec-${d.id}`, tipo: d.tipo, caso: d.caso, decision: d.decision, nota: d.nota, fecha: d.creado_at }));
        db.reglas = Object.fromEntries(reglas.map(r => [r.tipo, { decision: r.decision, automatico: r.automatico, nota: r.nota || '' }]));
        db.usuarios = perfiles.map(p => ({ id: p.id, nombre: p.nombre, username: p.username, avatarUrl: p.avatar_url, rol: p.rol, creado: p.creado_at }));
        // Top 50 cerrados (con nombre solo de quienes aceptaron compartirlo) y correos enviados a los locales
        db.top50Listas = top50.map(t => ({ mes: t.mes, localId: t.local_id, puesto: t.puesto, resenas: t.resenas, comparte: t.comparte, nombre: t.nombre, apellido: t.apellido, username: t.username }));
        db.enviosTop50 = envios.map(e => ({ mes: e.mes, localId: e.local_id, email: e.email, personas: e.personas, estado: e.estado, detalle: e.detalle, fecha: e.enviado_at }));
    }
    db.reports = reportes.map(r => ({
        id: r.id, tipo: r.tipo, localId: r.local_id, reviewId: r.resena_id, videoId: r.video_id || null, reportadoId: r.reportado_id || null,
        reportado: r.reportado ? { id: r.reportado.id, nombre: r.reportado.nombre, username: r.reportado.username } : null,
        detalle: r.detalle || '', estado: r.estado,
        fecha: r.creado_at, usuario: { id: r.usuario_id, nombre: r.autor?.nombre || 'Usuario' }
    }));
    // Moderación: lo que marcó la IA + fotos de reseñas publicadas que aún nadie verificó
    // Sin foto_id: la IA marcó el comentario de la reseña
    const marcadas = moderacion.map(m => ({ id: `mod-${m.id}`, dbId: m.id, tipo: m.foto_id ? 'foto' : 'comentario', reviewId: m.resena_id, fotoId: m.foto_id, motivo: m.motivo, fecha: m.creado_at }));
    const sinVerificar = admin ? db.reviews
        .filter(r => r.estado === 'publicada' && r.fotos.some(f => !f.verificada) && !marcadas.some(m => m.reviewId === r.id))
        .map(r => ({ id: `sinv-${r.id}`, tipo: 'foto', reviewId: r.id, motivo: 'Foto sin verificar', fecha: r.fecha })) : [];
    db.moderation = [...marcadas, ...sinVerificar];
    db.encuesta = admin && preguntas.length
        ? { preguntas: preguntas.map(p => ({ id: p.id, seccion: p.seccion, texto: p.texto, uso: p.uso, sugerencia: p.sugerencia || '' })) }
        : (admin ? null : db.encuesta);
    foto = tomarFoto();
}

// =================== PERFIL Y SESIÓN ===================

/** Carga la cuenta de la persona (perfil, favoritos, seguidos, guardados) y la deja en state.user */
export async function cargarUsuario(session) {
    const uid = session.user.id;
    const [perfiles, favoritos, quiero, siguiendo, guardados, miTop50, bloqueos] = await Promise.all([
        // El perfil completo (apellido, preferencias, consentimientos) solo lo puede leer su dueño, con mi_perfil()
        lista(supabase.rpc('mi_perfil')).catch(() => lista(supabase.from('perfiles').select('*').eq('id', uid))),
        lista(supabase.from('favoritos').select('local_id').eq('usuario_id', uid)),
        lista(supabase.from('quiero_ir').select('local_id').eq('usuario_id', uid)),
        lista(supabase.from('seguidores').select('seguido_id').eq('seguidor_id', uid)),
        lista(supabase.from('guardados').select('tipo, item_id').eq('usuario_id', uid)),
        // Mis puestos en el Top 50 de clientes de meses cerrados (la base solo me muestra los míos)
        lista(supabase.from('top50_mes').select('mes, local_id, puesto, resenas').eq('usuario_id', uid)).catch(() => []),
        // Usuarios que bloqueé (actualizacion-8-tiendas.sql; si aún no se ejecuta, la lista queda vacía)
        lista(supabase.from('bloqueos').select('bloqueado_id, perfil:perfiles!bloqueos_bloqueado_id_fkey(nombre, username)').eq('usuario_id', uid)).catch(() => [])
    ]);
    const p = perfiles[0] || {};
    const meta = session.user.user_metadata || {};
    const preferencias = p.preferencias || {};
    state.user = normalizeUser({
        id: uid,
        email: session.user.email,
        nombre: p.nombre || meta.given_name || meta.full_name || meta.name || session.user.email.split('@')[0],
        apellido: p.apellido || meta.family_name || '',
        comparteConLocales: !!p.comparte_con_locales,
        comparteConLocalesFecha: p.comparte_con_locales_at || null,
        top50: miTop50.map(t => ({ mes: t.mes, localId: t.local_id, puesto: t.puesto, resenas: t.resenas })),
        username: p.username,
        avatarUrl: p.avatar_url || meta.avatar_url || null,
        rol: p.rol || 'usuario',
        bloqueado: !!p.bloqueado,
        productoFavorito: p.producto_favorito || null,
        bienvenidaVista: preferencias.bienvenidaVista ?? !!p.producto_favorito,
        preferencias: { notificaciones: true, mostrarEnRanking: true, perfilPublico: true, ...preferencias },
        favoritos: favoritos.map(f => f.local_id),
        quieroIr: quiero.map(f => f.local_id),
        siguiendo: siguiendo.map(s => s.seguido_id),
        bloqueados: bloqueos.map(b => b.bloqueado_id),
        bloqueadosInfo: Object.fromEntries(bloqueos.map(b => [b.bloqueado_id, { nombre: b.perfil?.nombre || 'Usuario', username: b.perfil?.username || '' }])),
        guardados: {
            resenas: guardados.filter(g => g.tipo === 'resena').map(g => g.item_id),
            videos: guardados.filter(g => g.tipo === 'video').map(g => g.item_id)
        },
        creado: p.creado_at
    });
    state.isGuest = false;
    fotoUsuario = fotoDeUsuario(state.user);
    return state.user;
}

function fotoDeUsuario(u) {
    return {
        perfil: JSON.stringify(filaDePerfil(u)),
        favoritos: new Set(u.favoritos),
        quieroIr: new Set(u.quieroIr),
        siguiendo: new Set(u.siguiendo),
        bloqueados: new Set(u.bloqueados || []),
        guardados: new Set([...u.guardados.resenas.map(id => `resena:${id}`), ...u.guardados.videos.map(id => `video:${id}`)])
    };
}

function filaDePerfil(u) {
    return {
        nombre: u.nombre, apellido: u.apellido || null, comparte_con_locales: !!u.comparteConLocales,
        username: u.username, avatar_url: u.avatarUrl || null, producto_favorito: u.productoFavorito || null,
        preferencias: { ...(u.preferencias || {}), bienvenidaVista: !!u.bienvenidaVista },
        // Columna pública aparte para que los demás sepan si pueden ver el perfil (las preferencias son privadas)
        perfil_publico: (u.preferencias || {}).perfilPublico !== false
    };
}

async function subirImagen(bucket, path, dataUrl) {
    const blob = await (await fetch(dataUrl)).blob();
    // Sin "upsert": reemplazar un archivo exige permisos de lectura y edición que nadie tiene en el bucket,
    // y Supabase rechazaba TODAS las subidas ("new row violates row-level security policy").
    // Cada ruta es única; si el archivo ya está (un reintento), se usa el que ya se subió.
    const { error } = await supabase.storage.from(bucket).upload(path, blob, { contentType: blob.type || 'image/jpeg' });
    if (error && !/already exists|duplicate/i.test(error.message || '') && String(error.statusCode) !== '409') throw error;
    return path;
}

// Diferencias entre dos conjuntos: [agregados, quitados]
const cambios = (antes, ahora) => [[...ahora].filter(x => !antes.has(x)), [...antes].filter(x => !ahora.has(x))];

async function sincronizarUsuario(u) {
    if (!u || !fotoUsuario || !state.user || u.id !== state.user.id) return;
    const uid = u.id;
    if (u.avatarUrl?.startsWith('data:')) {
        const path = await subirImagen(FOTOS, `${uid}/avatar-${Date.now()}.jpg`, u.avatarUrl);
        u.avatarUrl = urlPublica(FOTOS, path);
        db.reviews.filter(r => r.usuario.id === uid).forEach(r => { r.usuario.avatarUrl = u.avatarUrl; });
    }
    const ahora = fotoDeUsuario(u);
    if (ahora.perfil !== fotoUsuario.perfil) {
        const { error } = await supabase.from('perfiles').update(filaDePerfil(u)).eq('id', uid);
        if (error) throw error;
    }
    const tablas = [
        ['favoritos', 'favoritos', id => ({ usuario_id: uid, local_id: id }), q => q],
        ['quieroIr', 'quiero_ir', id => ({ usuario_id: uid, local_id: id }), q => q]
    ];
    for (const [campo, tabla, fila] of tablas) {
        const [mas, menos] = cambios(fotoUsuario[campo], ahora[campo]);
        if (mas.length) { const { error } = await supabase.from(tabla).insert(mas.map(fila)); if (error) throw error; }
        for (const id of menos) await supabase.from(tabla).delete().eq('usuario_id', uid).eq('local_id', id);
    }
    const [seguir, dejar] = cambios(fotoUsuario.siguiendo, ahora.siguiendo);
    const seguirValidos = seguir.filter(id => ES_UUID.test(id) && id !== uid);
    if (seguirValidos.length) { const { error } = await supabase.from('seguidores').insert(seguirValidos.map(id => ({ seguidor_id: uid, seguido_id: id }))); if (error) throw error; }
    for (const id of dejar) await supabase.from('seguidores').delete().eq('seguidor_id', uid).eq('seguido_id', id);
    const [bloquear, desbloquear] = cambios(fotoUsuario.bloqueados, ahora.bloqueados);
    const bloquearValidos = bloquear.filter(id => ES_UUID.test(id) && id !== uid);
    if (bloquearValidos.length) { const { error } = await supabase.from('bloqueos').insert(bloquearValidos.map(id => ({ usuario_id: uid, bloqueado_id: id }))); if (error) throw error; }
    for (const id of desbloquear) await supabase.from('bloqueos').delete().eq('usuario_id', uid).eq('bloqueado_id', id);
    const [guardar, quitar] = cambios(fotoUsuario.guardados, ahora.guardados);
    const filasGuardar = guardar.map(k => k.split(':')).filter(([, id]) => ES_UUID.test(id)).map(([tipo, item_id]) => ({ usuario_id: uid, tipo, item_id }));
    if (filasGuardar.length) { const { error } = await supabase.from('guardados').insert(filasGuardar); if (error) throw error; }
    for (const k of quitar) {
        const [tipo, id] = k.split(':');
        await supabase.from('guardados').delete().eq('usuario_id', uid).eq('tipo', tipo).eq('item_id', id);
    }
    fotoUsuario = ahora;
}

// =================== DE LA APP A LA BASE DE DATOS ===================

function filaDeLocal(l) {
    return {
        id: l.id, nombre: l.nombre, tipo: l.tipo || 'Restaurante', slogan: l.slogan || null, direccion: l.direccion || null,
        referencia: l.referencia || null, nota_acceso: l.notaAcceso || null, telefono: l.telefono || null,
        whatsapp: l.whatsapp || null, whatsapp_reservas: l.whatsappReservas || null, instagram: l.instagram || null,
        tiktok: l.tiktok || null, facebook: l.facebook || null, website: l.website || null, carta_url: l.cartaUrl || null,
        descripcion: l.descripcion || null, imagen_url: l.imagen || null, lat: Number(l.lat), lng: Number(l.lng),
        horarios: l.horariosSemana || {}, horario_feriados: l.horarioFeriados || null, medios_pago: l.mediosPago || null,
        // Capacidad y tipo de público son solo para el administrador: quedan en la encuesta, no en la tabla pública
        capacidad: null, ambiente: null, tematica: l.tematica || null,
        celiaco_seguro: typeof l.celiacoSeguro === 'boolean' ? l.celiacoSeguro : null,
        // Vacaciones del local (actualizacion-10)
        vacaciones_desde: l.vacaciones?.desde || null, vacaciones_hasta: l.vacaciones?.hasta || null, vacaciones_nota: l.vacaciones?.nota || null,
        horas_peak: l.horasPeak || null, dias_peak: l.diasPeak || null, caracteristicas: l.caracteristicas || [],
        caracteristicas_detalle: l.caracteristicasDetalle || {}, etiquetas: l.etiquetas || [],
        beneficio_top50: l.beneficioTop50 || null,
        activo: l.activo !== false, cerrado_at: l.cerradoAt || null, motivo_cierre: l.motivoCierre || null
    };
}
const contactoDe = l => l.contacto ? { local_id: l.id, email: l.contacto.email || null, contacto: l.contacto.nombre || null, recibe_top50: l.contacto.recibeTop50 === true } : null;
const platosDe = l => (l.menu || []).filter(m => m.nombre).map((m, i) => ({
    local_id: l.id, nombre: m.nombre, categoria: m.categoria || 'Otros', precio: Math.max(0, Number(m.precio) || 0),
    imagen_url: m.imagen || null, es_bebida: !!m.isDrink, dietas: m.dietas || [], orden: i
}));
const eventosDe = l => (l.eventos || []).map(e => ({ local_id: l.id, titulo: e.titulo, inicio: e.inicio, descripcion: e.descripcion || null }));
const promosDe = l => (l.promociones || []).map(p => ({
    local_id: l.id, descripcion: p.descripcion, icono: p.icono || '🏷️', metodo: p.metodo || null, dias: p.dias || [],
    hora_inicio: p.horaInicio || null, hora_fin: p.horaFin || null, desde: p.desde || null, hasta: p.hasta || null,
    tipo: p.tipo === 'tarjeta' ? 'tarjeta' : 'promo'
}));
const patrociniosDe = l => !l.patrocinio ? [] : [
    { local_id: l.id, plan: l.patrocinio.plan, precio: l.patrocinio.precio, desde: l.patrocinio.desde, hasta: l.patrocinio.hasta, pagado: !!l.patrocinio.pagado },
    ...(l.patrocinio.historial || []).map(h => ({ local_id: l.id, plan: l.patrocinio.plan, precio: l.patrocinio.precio, desde: h.desde, hasta: h.hasta, pagado: true }))
];

const todosLosLocales = () => [...db.locales, ...(db.localesCerrados || [])];

function tomarFoto() {
    const uid = state.user?.id;
    const mapa = (items, clave, valor) => new Map(items.map(x => [clave(x), JSON.stringify(valor(x))]));
    // Abiertos y archivados: archivar un local NO es borrarlo (si no, se borrarían sus reseñas en cascada)
    const todos = todosLosLocales();
    return {
        locales: mapa(todos, l => l.id, filaDeLocal),
        menus: mapa(todos, l => l.id, platosDe),
        eventos: mapa(todos, l => l.id, eventosDe),
        promos: mapa(todos, l => l.id, promosDe),
        patrocinios: mapa(todos, l => l.id, patrociniosDe),
        encuestas: mapa(todos, l => l.id, l => l.encuesta?.respuestas || null),
        contactos: mapa(todos, l => l.id, contactoDe),
        resenas: mapa(db.reviews, r => r.id, r => ({ estado: r.estado, fotos: (r.fotos || []).map(f => [f.id, !!f.verificada]) })),
        resenaLikes: new Set(db.reviews.filter(r => (r.likedBy || []).includes(uid)).map(r => r.id)),
        fotoLikes: new Set(db.reviews.flatMap(r => r.fotos || []).filter(f => (f.likedBy || []).includes(uid)).map(f => f.id)),
        videos: new Map(db.videos.map(v => [v.id, v.estado])),
        videoLikes: new Set(db.videos.filter(v => (v.likedBy || []).includes(uid)).map(v => v.id)),
        reportes: new Map(db.reports.map(r => [r.id, r.estado])),
        moderacion: new Map(db.moderation.map(m => [m.id, m])),
        preguntas: JSON.stringify(db.encuesta?.preguntas || null),
        cierres: new Set((db.cierres || []).map(c => c.mes)),
        decisiones: new Set((db.decisiones || []).map(d => d.id)),
        reglas: JSON.stringify(db.reglas || {})
    };
}

// Inserta una fila con columnas nuevas (actualizacion-7-seguridad.sql); si la base aún no las tiene, la inserta sin ellas
// (primero quita solo la columna que falta, para no perder las demás; si no se sabe cuál es, las quita todas)
async function insertarConNuevas(tabla, fila, nuevas) {
    let extra = { ...nuevas };
    for (let intento = 0; intento <= Object.keys(nuevas).length; intento++) {
        const { error } = await supabase.from(tabla).insert({ ...fila, ...extra });
        if (!error) return;
        const texto = `${error.code} ${error.message}`;
        if (!/column|schema cache|PGRST204/i.test(texto)) throw error;
        const falta = Object.keys(extra).find(c => texto.includes(`'${c}'`) || texto.includes(`.${c}`) || texto.includes(` ${c} `));
        if (falta) delete extra[falta];
        else extra = {};
    }
    throw new Error(`No se pudo guardar en ${tabla}`);
}

async function subirResena(r, uid) {
    await insertarConNuevas('resenas', {
        id: r.id, local_id: r.localId, usuario_id: uid, productos: r.productos, nota_comida: r.notaComida,
        nota_servicio: r.notaServicio, comentario: r.comentario, precio_persona: r.precioPersona || null,
        en_promocion: !!r.enPromocion, estado: r.estado === 'pendiente' ? 'pendiente' : 'publicada'
    }, { motivo_revision: r.motivoRevision || null });
    for (const f of r.fotos || []) {
        if (!ES_UUID.test(f.id)) continue;
        const path = f.url?.startsWith('data:') ? await subirImagen(FOTOS, `${uid}/${r.id}/${f.id}.jpg`, f.url) : f.path;
        if (!path) continue;
        await insertarConNuevas('resena_fotos', { id: f.id, resena_id: r.id, usuario_id: uid, plato: f.item, path }, { tomada_at: f.tomada || null, huella: f.huella || null });
        f.path = path;
        f.url = urlPublica(FOTOS, path);
        f.verificada = false;
    }
    // La IA revisa las fotos y el comentario en el servidor (si la función está publicada; si no, quedan para el panel)
    supabase.functions.invoke('verificar-foto', { body: { resena_id: r.id } }).catch(() => {});
}

async function subirVideo(v, uid) {
    let archivo = null;
    let portada = null;
    if (v.archivoId) {
        const { getVideoBlob } = await import('../services/media.js');
        const blob = await getVideoBlob(v.archivoId);
        if (blob) {
            archivo = `${uid}/${v.id}.${(blob.type.split('/')[1] || 'mp4').replace('quicktime', 'mov')}`;
            const { error } = await supabase.storage.from(VIDEOS).upload(archivo, blob, { contentType: blob.type || 'video/mp4' });
            if (error) throw error;
        }
    }
    if (v.portada?.startsWith('data:')) portada = await subirImagen(VIDEOS, `${uid}/${v.id}-portada.jpg`, v.portada);
    const { error } = await supabase.from('videos').insert({
        id: v.id, usuario_id: uid, local_id: v.localId, plataforma: archivo ? 'archivo' : v.plataforma,
        url: archivo ? null : v.url || null, archivo_path: archivo, portada_path: portada,
        descripcion: v.descripcion || null, estado: 'pendiente', motivo_revision: v.motivoRevision || null
    });
    if (error) throw error;
    if (archivo) v.archivoUrl = urlPublica(VIDEOS, archivo);
}

async function reemplazar(tabla, localId, filas) {
    const { error } = await supabase.from(tabla).delete().eq('local_id', localId);
    if (error) throw error;
    if (filas.length) {
        const { error: e2 } = await supabase.from(tabla).insert(filas);
        if (e2) throw e2;
    }
}

async function sincronizarDatos() {
    if (!foto) return;
    const uid = state.user?.id;
    const conCuenta = !!uid && ES_UUID.test(uid);
    const ahora = tomarFoto();

    if (conCuenta) {
        // Reseñas nuevas de la persona (con sus fotos)
        for (const r of db.reviews) {
            if (!foto.resenas.has(r.id) && r.usuario.id === uid && ES_UUID.test(r.id)) await subirResena(r, uid);
        }
        // "Me gusta" en reseñas, fotos y videos
        for (const [tabla, campo, antes, ahoraSet] of [
            ['resena_likes', 'resena_id', foto.resenaLikes, ahora.resenaLikes],
            ['foto_likes', 'foto_id', foto.fotoLikes, ahora.fotoLikes],
            ['video_likes', 'video_id', foto.videoLikes, ahora.videoLikes]
        ]) {
            const [mas, menos] = cambios(antes, ahoraSet);
            if (mas.length) { const { error } = await supabase.from(tabla).insert(mas.map(id => ({ [campo]: id, usuario_id: uid }))); if (error) throw error; }
            for (const id of menos) await supabase.from(tabla).delete().eq(campo, id).eq('usuario_id', uid);
        }
        // Videos y reportes nuevos
        for (const v of db.videos) if (!foto.videos.has(v.id) && v.usuarioId === uid && ES_UUID.test(v.id)) await subirVideo(v, uid);
        for (const rep of db.reports) {
            if (foto.reportes.has(rep.id) || !ES_UUID.test(rep.id)) continue;
            const fila = {
                id: rep.id, usuario_id: uid, local_id: rep.localId || null,
                resena_id: ES_UUID.test(String(rep.reviewId || '')) ? rep.reviewId : null,
                tipo: rep.tipo, detalle: rep.detalle || null, estado: 'abierto'
            };
            // Reportes de videos y perfiles (actualizacion-8-tiendas.sql)
            if (ES_UUID.test(String(rep.videoId || ''))) fila.video_id = rep.videoId;
            if (ES_UUID.test(String(rep.reportadoId || ''))) fila.reportado_id = rep.reportadoId;
            const { error } = await supabase.from('reportes').insert(fila);
            if (error) throw error;
        }
    }

    if (esAdmin) {
        // Dos locales con el mismo número se pisarían al guardar: mejor avisar que perder uno en silencio
        const ids = todosLosLocales().map(l => l.id);
        const repetido = ids.find((id, i) => ids.indexOf(id) !== i);
        if (repetido !== undefined) throw new Error(`Hay dos locales con el número ${repetido}. Recarga el panel y vuelve a crear el local nuevo.`);
        // Locales (abiertos y archivados) y todo lo que cuelga de ellos
        for (const l of todosLosLocales()) {
            const id = l.id;
            if (l.imagen?.startsWith('data:')) {
                // Logo subido desde el panel: se guarda como archivo y la ficha queda con su dirección
                const path = await subirImagen(FOTOS, `${uid}/locales/${id}-${Date.now()}.jpg`, l.imagen);
                l.imagen = urlPublica(FOTOS, path);
                ahora.locales.set(id, JSON.stringify(filaDeLocal(l)));
            }
            if (ahora.locales.get(id) !== foto.locales.get(id)) {
                const { error } = await supabase.from('locales').upsert(filaDeLocal(l));
                if (error) throw error;
            }
            if (ahora.menus.get(id) !== foto.menus.get(id)) await reemplazar('platos', id, platosDe(l));
            if (ahora.eventos.get(id) !== foto.eventos.get(id)) await reemplazar('eventos', id, eventosDe(l));
            if (ahora.promos.get(id) !== foto.promos.get(id)) await reemplazar('promociones', id, promosDe(l));
            if (ahora.patrocinios.get(id) !== foto.patrocinios.get(id)) await reemplazar('patrocinios', id, patrociniosDe(l));
            if (ahora.contactos.get(id) !== foto.contactos.get(id) && contactoDe(l)) {
                const { error } = await supabase.from('contactos_locales').upsert({ ...contactoDe(l), actualizado_at: new Date().toISOString() });
                if (error) throw error;
            }
            if (ahora.encuestas.get(id) !== foto.encuestas.get(id) && l.encuesta?.respuestas) {
                const { error } = await supabase.from('encuestas_locales').upsert({ local_id: id, respuestas: l.encuesta.respuestas, actualizada_at: new Date().toISOString() });
                if (error) throw error;
            }
        }
        for (const id of foto.locales.keys()) {
            if (!ahora.locales.has(id)) await supabase.from('locales').delete().eq('id', id);
        }
        // Moderación de reseñas y fotos
        for (const r of db.reviews) {
            const antes = foto.resenas.get(r.id);
            if (!antes || antes === ahora.resenas.get(r.id)) continue;
            const previo = JSON.parse(antes);
            if (previo.estado !== r.estado) await supabase.from('resenas').update({ estado: r.estado }).eq('id', r.id);
            const fotosAntes = new Map(previo.fotos);
            for (const f of r.fotos || []) {
                if (fotosAntes.has(f.id) && fotosAntes.get(f.id) !== !!f.verificada) await supabase.from('resena_fotos').update({ verificada: !!f.verificada }).eq('id', f.id);
            }
            for (const [fid] of previo.fotos) {
                if (!(r.fotos || []).some(f => f.id === fid)) await supabase.from('resena_fotos').delete().eq('id', fid);
            }
        }
        for (const id of foto.resenas.keys()) {
            if (!ahora.resenas.has(id)) await supabase.from('resenas').delete().eq('id', id);
        }
        for (const [id, m] of foto.moderacion) {
            if (!ahora.moderacion.has(id) && m.dbId) await supabase.from('moderacion').update({ resuelto: true }).eq('id', m.dbId);
        }
        for (const v of db.videos) {
            if (foto.videos.has(v.id) && foto.videos.get(v.id) !== v.estado) await supabase.from('videos').update({ estado: v.estado }).eq('id', v.id);
        }
        for (const rep of db.reports) {
            if (foto.reportes.has(rep.id) && foto.reportes.get(rep.id) !== rep.estado) await supabase.from('reportes').update({ estado: rep.estado }).eq('id', rep.id);
        }
        // Banco de preguntas de la encuesta y cierres de mes
        if (ahora.preguntas !== foto.preguntas && db.encuesta?.preguntas) {
            await supabase.from('encuesta_preguntas').delete().neq('id', '');
            const { error } = await supabase.from('encuesta_preguntas').insert(db.encuesta.preguntas.map((p, i) => ({ id: p.id, seccion: p.seccion, texto: p.texto, uso: p.uso, sugerencia: p.sugerencia || null, orden: i })));
            if (error) throw error;
        }
        // Manual de decisiones: lo que resuelves queda anotado para que la IA lo repita
        for (const d of db.decisiones || []) {
            if (foto.decisiones.has(d.id)) continue;
            const { data, error } = await supabase.from('decisiones_admin').insert({ tipo: d.tipo, caso: d.caso || null, decision: d.decision, nota: d.nota || null }).select('id').single();
            if (error) throw error;
            d.id = `dec-${data.id}`;
        }
        if (ahora.reglas !== foto.reglas) {
            const antes = JSON.parse(foto.reglas);
            for (const [tipo, regla] of Object.entries(db.reglas || {})) {
                if (JSON.stringify(antes[tipo]) === JSON.stringify(regla)) continue;
                const { error } = await supabase.from('reglas_admin').upsert({ tipo, decision: regla.decision, automatico: !!regla.automatico, nota: regla.nota || null, actualizado_at: new Date().toISOString() });
                if (error) throw error;
            }
            for (const tipo of Object.keys(antes)) if (!(tipo in (db.reglas || {}))) await supabase.from('reglas_admin').delete().eq('tipo', tipo);
        }
        for (const c of db.cierres || []) {
            if (!foto.cierres.has(c.mes)) {
                const { error } = await supabase.from('cierres_mes').upsert({ mes: c.mes, distinciones: c.distinciones, ...(c.clientes ? { clientes: c.clientes } : {}) });
                if (error) throw error;
            }
        }
    }
    // Lo que se acaba de enviar queda como la nueva versión sincronizada
    foto = ahora;
}

/** Encola un trabajo para que los guardados no se pisen entre sí */
function encolar(trabajo) {
    cola = cola.then(trabajo).catch(err => {
        erroresGuardado++;
        ultimoError = err;
        console.error('Error al guardar en Supabase:', err);
        import('../services/supabase.js').then(m => avisar(m.mensajeError(err)));
        // Se vuelve a la versión del servidor para no quedar con datos que no se guardaron
        foto = tomarFoto();
    });
    return cola;
}

/** Espera a que terminen los guardados pendientes */
export function esperarGuardado() {
    return cola;
}

/**
 * Espera los guardados pendientes y dice si se completaron sin errores.
 * Sirve para no anunciar "¡Reseña publicada!" antes de que llegue de verdad al servidor.
 */
export async function confirmarGuardado() {
    const antes = erroresGuardado;
    await cola;
    return erroresGuardado === antes ? { ok: true } : { ok: false, error: ultimoError };
}

/** Rutas de archivos propios a partir de su dirección pública (las fotos y videos viven en <uid>/...) */
function rutaDe(bucket, urlOPath) {
    if (!urlOPath) return null;
    const marca = `/object/public/${bucket}/`;
    const i = urlOPath.indexOf(marca);
    return i >= 0 ? decodeURIComponent(urlOPath.slice(i + marca.length).split('?')[0]) : (/^(https?:|data:|blob:)/.test(urlOPath) ? null : urlOPath);
}

/**
 * Borra una reseña o un video propio (con sus archivos). Si la subida de una reseña falló a medias,
 * también sirve para limpiar lo que alcanzó a llegar.
 */
export function borrarMiContenido(tipo, id) {
    return encolar(async () => {
        const uid = state.user?.id;
        if (!uid || !ES_UUID.test(String(id))) return;
        if (tipo === 'resena') {
            const r = db.reviews.find(x => x.id === id);
            const rutas = (r?.fotos || []).map(f => f.path || rutaDe(FOTOS, f.url)).filter(p => p && p.startsWith(`${uid}/`));
            if (rutas.length) await supabase.storage.from(FOTOS).remove(rutas).catch(() => {});
            const { error } = await supabase.from('resenas').delete().eq('id', id).eq('usuario_id', uid);
            if (error) throw error;
            db.reviews = db.reviews.filter(x => x.id !== id);
        } else {
            const v = db.videos.find(x => x.id === id);
            const rutas = [rutaDe(VIDEOS, v?.archivoUrl), rutaDe(VIDEOS, v?.portada)].filter(p => p && p.startsWith(`${uid}/`));
            if (rutas.length) await supabase.storage.from(VIDEOS).remove(rutas).catch(() => {});
            const { error } = await supabase.from('videos').delete().eq('id', id).eq('usuario_id', uid);
            if (error) throw error;
            db.videos = db.videos.filter(x => x.id !== id);
        }
        foto = tomarFoto();
    });
}

let tiempoReal = null;

/** Escucha reseñas, fotos y videos nuevos, y los cambios del panel (locales, cartas, eventos, promos), y recarga */
export function escucharCambios(alCambiar, { catalogo = true } = {}) {
    if (tiempoReal) return;
    let espera = null;
    const recargar = () => {
        clearTimeout(espera);
        espera = setTimeout(() => encolar(async () => {
            await cargarTodo({ admin: esAdmin });
            alCambiar?.();
            window.dispatchEvent(new CustomEvent('mg:data-changed'));
        }), 1500);
    };
    tiempoReal = supabase.channel('cambios-app');
    // Lo que editas en el panel llega solo a la app abierta (actualizacion-9: tablas en tiempo real).
    // El panel no escucha su propio catálogo: recargarlo mientras editas borraría lo que no has guardado.
    const tablas = ['resenas', 'resena_fotos', 'videos', ...(catalogo ? ['locales', 'platos', 'eventos', 'promociones'] : [])];
    for (const table of tablas) tiempoReal.on('postgres_changes', { event: '*', schema: 'public', table }, recargar);
    tiempoReal.subscribe();
}

if (remoto) {
    registrarSincronizacion({
        datos: () => encolar(sincronizarDatos),
        usuario: u => encolar(() => sincronizarUsuario(u))
    });
}
