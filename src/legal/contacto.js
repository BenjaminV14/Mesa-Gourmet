// Completa el correo de contacto en las páginas públicas (soporte y eliminar cuenta) desde textos.js
import { RESPONSABLE } from './textos.js';

const correo = RESPONSABLE.correo;
document.querySelectorAll('[data-correo]').forEach(el => {
    if (correo) {
        const asunto = el.dataset.correo ? `?subject=${encodeURIComponent(el.dataset.correo)}` : '';
        el.innerHTML = `<a href="mailto:${correo}${asunto}">${correo}</a>`;
    } else {
        el.innerHTML = '<span class="legal-falta">[correo de contacto]</span>';
    }
});
