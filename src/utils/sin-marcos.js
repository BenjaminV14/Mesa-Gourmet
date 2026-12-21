// Evita que otro sitio muestre la app o el panel dentro de un marco invisible para engañar a quien lo usa
// ("clickjacking"). GitHub Pages no permite enviar la cabecera que lo impide, así que se hace aquí.
// Solo en la versión en línea: la vista previa de Claude y otras herramientas sí usan marcos.
import { remoto } from '../services/supabase.js';

if (remoto && typeof window !== 'undefined' && window.top !== window.self) {
    document.documentElement.style.display = 'none';
    try {
        window.top.location = window.self.location.href;
    } catch {
        // El otro sitio no deja salir del marco: la página queda en blanco
    }
}
