// Acceso al panel en la versión en línea: hay que iniciar sesión con una cuenta de administrador.
// Las reglas de Supabase igual impiden que alguien sin rol "admin" cambie datos, aunque abra esta página.
import { supabase, mensajeError, urlDeRetorno, googleActivo, mostrarDetalleDeErrores } from '../services/supabase.js';

mostrarDetalleDeErrores();
import { cargarTodo, cargarUsuario, configurarAvisos, escucharCambios } from '../data/remoto.js';
import { state } from '../state.js';
import { registerActions } from '../ui/actions.js';
import { esc } from '../utils/html.js';
import { toast } from './ui.js';
import { cerrarMesPendiente } from '../data/metrics.js';
import { persist } from '../data/store.js';
import { montarCaptcha, tokenCaptcha } from '../services/captcha.js';

const captchaEl = () => document.getElementById('admCaptcha');

/** Llama a Supabase con un token anti-robots nuevo; devuelve { data, error } aunque falle la verificación */
async function conCaptcha(llamada) {
    try {
        return await llamada(await tokenCaptcha(captchaEl()));
    } catch (error) {
        return { data: null, error };
    }
}

let alEntrar = () => {};

function pantallaIngreso(mensaje = '', tipo = 'error') {
    document.getElementById('admNav').innerHTML = '';
    document.getElementById('admMain').innerHTML = `
        <section class="adm-card adm-login">
            <h1 class="adm-title">Panel de administración</h1>
            <p class="adm-help">Ingresa con tu cuenta de Mesa Gourmet. Solo las cuentas con rol de administrador pueden usar el panel.</p>
            <form id="admLoginForm" class="adm-form" novalidate>
                <label class="adm-field full" for="admEmail"><span>Correo</span><input type="email" id="admEmail" autocomplete="email" required></label>
                <label class="adm-field full" for="admPassword"><span>Contraseña</span><input type="password" id="admPassword" autocomplete="current-password" required></label>
                <div class="captcha-box" id="admCaptcha"></div>
                ${mensaje ? `<p class="${tipo === 'error' ? 'adm-error' : 'adm-help'}">${mensaje}</p>` : ''}
                <button type="button" class="adm-link" data-action="adm-login-forgot">¿Olvidaste tu contraseña?</button>
                <div class="adm-form-actions">
                    <button type="button" class="adm-btn" data-action="adm-login-google">Entrar con Google</button>
                    <button type="submit" class="adm-btn primary">Entrar</button>
                </div>
            </form>
        </section>`;
    montarCaptcha(captchaEl());
    document.getElementById('admLoginForm').addEventListener('submit', async e => {
        e.preventDefault();
        const correo = correoEscrito();
        const password = document.getElementById('admPassword').value;
        const { data, error } = await conCaptcha(captchaToken => supabase.auth.signInWithPassword({ email: correo, password, options: { captchaToken } }));
        if (error) {
            const sinConfirmar = /email not confirmed/i.test(error.message || '');
            pantallaIngreso(esc(mensajeError(error)) + (sinConfirmar ? ' <button type="button" class="adm-link" data-action="adm-login-resend">Reenviar correo de confirmación</button>' : ''));
            document.getElementById('admEmail').value = correo;
            return;
        }
        await verificar(data.session);
    });
}

const correoEscrito = () => document.getElementById('admEmail')?.value.trim().toLowerCase() || '';

async function verificar(session) {
    const usuario = await cargarUsuario(session);
    if (usuario.rol !== 'admin') {
        return pantallaIngreso(`Ingresaste como <b>${esc(usuario.email)}</b>, pero esa cuenta no es administradora.
            Para darle el rol, en Supabase abre <b>SQL Editor</b> y ejecuta:<br>
            <code>update public.perfiles set rol = 'admin' where id = (select id from auth.users where email = '${esc(usuario.email)}');</code><br>
            Luego recarga esta página. <button type="button" class="adm-link" data-action="adm-logout">Cerrar sesión</button>`);
    }
    // Segundo paso obligatorio para el panel: código de 6 dígitos de una app autenticadora.
    // Así, aunque alguien robe la contraseña, no puede entrar al panel ni cambiar datos
    // (actualizacion-11 hace que la base de datos exija este segundo paso para todo lo de administrador).
    if (!await segundoPasoListo()) return;
    document.getElementById('admMain').innerHTML = '<p class="adm-help">Cargando datos…</p>';
    await cargarTodo({ admin: true });
    // Respaldo por si el servidor no cerró el mes pasado
    if (cerrarMesPendiente()) persist();
    const nota = document.getElementById('admNota');
    nota.hidden = false;
    nota.innerHTML = `Conectado como <b>${esc(usuario.email)}</b>. Los cambios se guardan en línea y se ven al instante en la app.
        <button type="button" class="adm-link" data-action="adm-logout">Cerrar sesión</button>`;
    escucharCambios(null, { catalogo: false });
    alEntrar();
}

// =================== SEGUNDO PASO (código de la app autenticadora) ===================


/** true si la sesión ya pasó el segundo paso; si no, muestra la pantalla que corresponde y devuelve false */
async function segundoPasoListo() {
    const { data: nivel, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error) { pantallaIngreso(esc(mensajeError(error))); return false; }
    if (nivel.currentLevel === 'aal2') return true;
    const { data: factores } = await supabase.auth.mfa.listFactors();
    const listo = (factores?.totp || []).find(f => f.status === 'verified');
    if (listo) pantallaCodigo(listo.id);
    else await pantallaActivar();
    return false;
}

function pantallaCodigo(factorId, mensaje = '') {
    document.getElementById('admNav').innerHTML = '';
    document.getElementById('admMain').innerHTML = `
        <section class="adm-card adm-login">
            <h1 class="adm-title">Código de seguridad</h1>
            <p class="adm-help">Abre tu app autenticadora (Google Authenticator, Microsoft Authenticator u otra) y escribe el código de 6 dígitos de <b>Mesa Gourmet</b>.</p>
            <form id="admCodigoForm" class="adm-form" novalidate>
                <label class="adm-field full" for="admCodigo"><span>Código</span>
                    <input id="admCodigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required></label>
                ${mensaje ? `<p class="adm-error">${mensaje}</p>` : ''}
                <div class="adm-form-actions">
                    <button type="button" class="adm-btn ghost" data-action="adm-logout">Cerrar sesión</button>
                    <button type="submit" class="adm-btn primary">Entrar</button>
                </div>
            </form>
        </section>`;
    document.getElementById('admCodigo').focus();
    document.getElementById('admCodigoForm').addEventListener('submit', async e => {
        e.preventDefault();
        const code = document.getElementById('admCodigo').value.replace(/\D/g, '');
        const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
        if (error) return pantallaCodigo(factorId, 'Código incorrecto o vencido. Espera el siguiente y vuelve a intentarlo.');
        const { data: { session } } = await supabase.auth.getSession();
        await verificar(session);
    });
}

async function pantallaActivar(mensaje = '') {
    // Borra intentos anteriores que quedaron a medias
    const { data: factores } = await supabase.auth.mfa.listFactors();
    for (const f of (factores?.all || []).filter(f => f.status !== 'verified')) await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Panel Mesa Gourmet', issuer: 'Mesa Gourmet' });
    if (error) return pantallaIngreso(esc(mensajeError(error)));
    const factorId = data.id;
    document.getElementById('admNav').innerHTML = '';
    document.getElementById('admMain').innerHTML = `
        <section class="adm-card adm-login">
            <h1 class="adm-title">Activa el código de seguridad</h1>
            <p class="adm-help">Para proteger el panel, además de la contraseña se pedirá un código que cambia cada 30 segundos. Se configura una sola vez:</p>
            <ol class="adm-help">
                <li>Instala en tu celular <b>Google Authenticator</b> (o Microsoft Authenticator).</li>
                <li>Toca <b>+</b> y escanea este código QR.</li>
                <li>Escribe abajo los 6 dígitos que aparecen.</li>
            </ol>
            <img class="adm-qr" src="${esc(data.totp.qr_code)}" alt="Código QR para la app autenticadora" width="200" height="200">
            <p class="adm-help">¿No puedes escanear? Ingresa esta clave a mano: <code class="adm-secreto">${esc(data.totp.secret)}</code></p>
            <form id="admActivarForm" class="adm-form" novalidate>
                <label class="adm-field full" for="admCodigoNuevo"><span>Código de 6 dígitos</span>
                    <input id="admCodigoNuevo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>
                ${mensaje ? `<p class="adm-error">${mensaje}</p>` : ''}
                <div class="adm-form-actions">
                    <button type="button" class="adm-btn ghost" data-action="adm-logout">Cerrar sesión</button>
                    <button type="submit" class="adm-btn primary">Activar y entrar</button>
                </div>
            </form>
        </section>`;
    document.getElementById('admActivarForm').addEventListener('submit', async e => {
        e.preventDefault();
        const code = document.getElementById('admCodigoNuevo').value.replace(/\D/g, '');
        const { error: errVerificar } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
        if (errVerificar) {
            const err = document.querySelector('#admActivarForm .adm-error') || Object.assign(document.createElement('p'), { className: 'adm-error' });
            err.textContent = 'Código incorrecto. Revisa que la hora del celular esté bien y prueba con el siguiente código.';
            document.querySelector('#admActivarForm .adm-form-actions').before(err);
            return;
        }
        toast('Código de seguridad activado');
        const { data: { session } } = await supabase.auth.getSession();
        await verificar(session);
    });
}

export async function iniciarAdminEnLinea(render) {
    alEntrar = render;
    configurarAvisos(msg => toast(`No se pudo guardar: ${msg}`, 'error'));
    const { data: { session } } = await supabase.auth.getSession();
    if (session) await verificar(session).catch(err => pantallaIngreso(esc(mensajeError(err))));
    else pantallaIngreso();
}

registerActions({
    'adm-login-google': async () => {
        if (!await googleActivo()) return pantallaIngreso('El ingreso con Google aún no está activado en Supabase. Usa tu correo y contraseña.');
        const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: urlDeRetorno() } });
        if (error) pantallaIngreso(esc(mensajeError(error)));
    },
    'adm-login-resend': async () => {
        const email = correoEscrito();
        const { error } = await conCaptcha(captchaToken => supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo: urlDeRetorno(), captchaToken } }));
        pantallaIngreso(error ? esc(mensajeError(error)) : `Te enviamos otro correo de confirmación a <b>${esc(email)}</b>. Ábrelo (revisa spam) y vuelve a entrar.`, error ? 'error' : 'info');
        document.getElementById('admEmail').value = email;
    },
    'adm-login-forgot': async () => {
        const email = correoEscrito();
        if (!email) return pantallaIngreso('Escribe tu correo y vuelve a tocar "¿Olvidaste tu contraseña?".');
        const { error } = await conCaptcha(captchaToken => supabase.auth.resetPasswordForEmail(email, { redirectTo: urlDeRetorno().replace(/admin\.html$/, ''), captchaToken }));
        pantallaIngreso(error ? esc(mensajeError(error)) : `Te enviamos un link a <b>${esc(email)}</b> para crear una contraseña nueva. Después vuelve a este panel.`, error ? 'error' : 'info');
        document.getElementById('admEmail').value = email;
    },
    'adm-logout': async () => {
        await supabase.auth.signOut();
        state.user = null;
        location.reload();
    }
});
