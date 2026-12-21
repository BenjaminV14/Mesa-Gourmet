// Punto de entrada de la app Mesa Gourmet
import './utils/sin-marcos.js';
import './style.css';
import './app.css';
import './desktop.css';
import { state } from './state.js';
import { initAuth } from './features/auth.js';
import { setupNavigation, switchTab, updateHeader } from './features/navigation.js';
import { refreshLocalDetail, hideLocalDetail } from './features/detalle.js';
import { refreshResenas } from './features/resenas.js';
import { setReviewPublishedHandler } from './features/review-form.js';
import { showWelcomeIfNeeded } from './features/perfil.js';
import { renderResults } from './features/inicio.js';
import { track } from './services/analytics.js';
import './features/perfil-publico.js';
import { setupPwa } from './services/pwa.js';
import { remoto, supabase, mensajeError } from './services/supabase.js';
import { cargarTodo, cargarUsuario, configurarAvisos, escucharCambios } from './data/remoto.js';
import { showToast } from './ui/feedback.js';
import { setRefrescarVistas } from './features/seguridad-usuarios.js';
import { iniciarCercania, revisarCercania, mostrarLocalDelDia } from './features/en-el-local.js';
import { renderPerfil } from './features/perfil.js';

// La ubicación NO se pide al abrir la app (las tiendas piden hacerlo cuando la persona la necesita):
// se usa solo si ya dio permiso antes y no la desactivó en Perfil → Privacidad.
// "Cerca de ti" y el mapa la piden al tocarlos.
async function requestLocation() {
    if (!navigator.geolocation) return;
    if (state.user && !state.isGuest && state.user.preferencias?.usarUbicacion === false) return;
    try {
        const permiso = await navigator.permissions?.query({ name: 'geolocation' });
        if (!permiso || permiso.state !== 'granted') return;
    } catch {
        return;   // el navegador no dice si hay permiso: se espera a que la persona toque "Cerca de ti"
    }
    navigator.geolocation.getCurrentPosition(pos => {
        state.userLocation = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        state.hasRealLocation = true;
        if (state.currentView === 'inicio') renderResults();
        // Con la ubicación ya permitida: pregunta por visitas a "Quiero ir" e invita a pasar a locales cercanos
        iniciarCercania();
        setTimeout(() => revisarCercania(), 3000);
    }, () => { /* sin permiso: se usa el centro de Talca */ }, { maximumAge: 300000, timeout: 10000 });
}

// Si ya hay una sesión guardada (o se vuelve del login de Google), se muestra el logo de inmediato
// en vez de la pantalla de ingreso, para que no aparezca el login un instante antes de entrar
let haySesionGuardada = false;
try { haySesionGuardada = remoto && (!!localStorage.getItem('mg-sesion') || /[?&]code=/.test(location.search)); } catch { /* sin acceso al almacenamiento */ }
const splashEl = document.getElementById('splashScreen');
const registroEl = document.getElementById('registerScreen');
// En línea se entra directo a mirar los locales (sin cuenta): mientras cargan se muestra el logo
if (haySesionGuardada || remoto) {
    registroEl.classList.add('hidden');
    splashEl.classList.remove('hidden');
    splashEl.style.opacity = '1';
}

/** Sin sesión válida: se quita el logo y se muestra el ingreso */
function mostrarIngreso() {
    splashEl.classList.add('hidden');
    registroEl.classList.remove('hidden');
}

let entrandoApp = false;
function enterApp({ withSplash = true } = {}) {
    // Ya dentro de la app (un invitado que acaba de ingresar o crear su cuenta): se cierra el ingreso y se refresca
    if (!entrandoApp && !document.getElementById('mainContent').classList.contains('hidden')) {
        registroEl.classList.add('hidden');
        updateHeader();
        switchTab(state.currentView || 'inicio');
        setTimeout(showWelcomeIfNeeded, 600);
        return;
    }
    // Puede llamarse dos veces (al cargar y al volver de Google): solo cuenta la primera
    if (entrandoApp) return;
    entrandoApp = true;
    registroEl.classList.add('hidden');
    const show = () => {
        entrandoApp = false;
        document.getElementById('mainHeader').classList.remove('hidden');
        document.getElementById('mainContent').classList.remove('hidden');
        document.getElementById('bottomNav').classList.remove('hidden');
        updateHeader();
        // Las necesidades alimentarias guardadas en el perfil se aplican como filtro
        if (state.user && !state.isGuest && state.user.preferencias?.dietas?.length) state.filtros.dietas = [...state.user.preferencias.dietas];
        setupNavigation();
        switchTab('inicio');
        requestLocation();
        setTimeout(showWelcomeIfNeeded, 600);
        // Cada 2 días, al abrir la app, un local al azar (después de la bienvenida, si la hay)
        setTimeout(() => mostrarLocalDelDia(), 6000);
    };
    const splashVisible = !splashEl.classList.contains('hidden');
    if (!withSplash && !splashVisible) return show();

    // La app se arma debajo del logo y el logo se desvanece encima: nunca se ve otra pantalla entremedio
    splashEl.classList.remove('hidden');
    splashEl.style.opacity = '1';
    setTimeout(() => {
        show();
        splashEl.style.opacity = '0';
        setTimeout(() => splashEl.classList.add('hidden'), 500);
    }, splashVisible ? 150 : 1200);
}

setReviewPublishedHandler(() => {
    refreshLocalDetail();
    if (state.currentView === 'resenas') refreshResenas();
});

// Después de bloquear, desbloquear o borrar algo se redibuja lo que esté a la vista
setRefrescarVistas(() => {
    refreshLocalDetail();
    if (state.currentView === 'resenas') { refreshResenas(); window.dispatchEvent(new CustomEvent('mg:videos-cambiaron')); }
    if (state.currentView === 'inicio') renderResults();
    if (state.currentView === 'perfil') renderPerfil();
});

initAuth({ onEnter: () => enterApp(), arrancando: () => arrancando });
configurarAvisos(msg => showToast(`No se pudo guardar: ${msg}`, 4500));
setupPwa();

// Escape cierra la ficha del local (útil en computador)
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.getElementById('detailView').classList.contains('hidden') && !document.querySelector('.sheet-overlay, #reviewModal')) {
        hideLocalDetail();
    }
});
track('app_abierta');

// Mientras la app arranca, el aviso de "sesión iniciada" de Supabase no debe abrir la app por segunda vez
let arrancando = remoto;

if (remoto) {
    iniciarEnLinea();
} else if (state.user) {
    // Sesión guardada: entra directo sin pedir login otra vez
    enterApp({ withSplash: false });
} else {
    // Sin cuenta se puede mirar todo; la cuenta se pide al reseñar, guardar o seguir
    state.isGuest = true;
    enterApp();
}

// En línea: se cargan los locales y reseñas desde Supabase; si ya había sesión, entra directo
async function iniciarEnLinea() {
    const aviso = document.createElement('div');
    aviso.className = 'app-cargando';
    aviso.textContent = 'Cargando locales…';
    document.body.appendChild(aviso);
    const invitado = document.querySelector('[data-action="auth-guest"]');
    invitado.disabled = true;
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
            await cargarUsuario(session);
            await cargarTodo();
            enterApp({ withSplash: false });
        } else {
            // Sin sesión: se entra a mirar como invitado; la cuenta se pide al reseñar, guardar o seguir
            await cargarTodo();
            if (!state.user) {
                state.isGuest = true;
                enterApp({ withSplash: false });
            }
        }
    } catch (err) {
        console.error(err);
        if (!state.user) mostrarIngreso();
        showToast(`No se pudieron cargar los datos: ${mensajeError(err)}`, 6000);
    } finally {
        arrancando = false;
        aviso.remove();
        invitado.disabled = false;
    }
    // Reseñas, fotos y videos nuevos de otras personas llegan solos
    escucharCambios(() => {
        if (state.currentView === 'inicio') renderResults();
        refreshLocalDetail();
    });
}

// Al volver a la app (estaba en segundo plano) se revisa de nuevo si estás cerca de algún local
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.hasRealLocation) setTimeout(() => revisarCercania(), 1500);
});
