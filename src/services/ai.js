// Verificación con IA de las fotos de las reseñas: confirma que la foto muestra el plato o producto elegido.
// La llamada real se hace desde una función del servidor (Supabase Edge Function) para no exponer
// la clave de la IA en la app. Ver docs/SUPABASE.md, sección "Verificación de fotos con IA".
const VERIFY_URL = import.meta.env?.VITE_PHOTO_VERIFY_URL;

/**
 * @returns {Promise<{ estado: 'aprobada' | 'rechazada' | 'revision' | 'sin_verificar', motivo?: string }>}
 */
export async function verifyDishPhoto(imageDataUrl, dishName) {
    if (!VERIFY_URL) {
        // Demo sin servidor: la foto queda marcada para revisión manual en el panel de administración
        return { estado: 'sin_verificar', motivo: 'La verificación con IA se activa al conectar el servidor.' };
    }
    try {
        const response = await fetch(VERIFY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: imageDataUrl, dish: dishName })
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
    } catch (err) {
        console.warn('No se pudo verificar la foto:', err);
        return { estado: 'revision', motivo: 'No se pudo verificar automáticamente; la revisará un moderador.' };
    }
}

const MODERATE_URL = import.meta.env?.VITE_VIDEO_MODERATION_URL;

/**
 * Revisa con IA tres cuadros del video (inicio, mitad y final) para detectar contenido inapropiado.
 * Sin servidor conectado, el video queda pendiente para que lo revises en el panel.
 */
export async function moderateVideoFrames(frames) {
    if (!MODERATE_URL) return { estado: 'revision', motivo: 'Revisión manual (la revisión con IA se activa al conectar el servidor).' };
    try {
        const response = await fetch(MODERATE_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ frames })
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
    } catch (err) {
        console.warn('No se pudo revisar el video:', err);
        return { estado: 'revision', motivo: 'No se pudo revisar automáticamente; lo verá un moderador.' };
    }
}

/**
 * Convierte un canvas en imagen WebP (pesa ~25-35% menos que JPEG con la misma calidad).
 * Si el navegador no sabe crear WebP (Safari antiguo devuelve PNG), se usa JPEG.
 */
export function canvasAImagen(canvas, quality = 0.72) {
    const webp = canvas.toDataURL('image/webp', quality);
    return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality);
}

// Reduce la foto antes de subirla (máx. 900 px, WebP o JPEG) para ahorrar datos y almacenamiento
export function compressImage(file, maxSize = 900, quality = 0.72) {
    return new Promise((resolve, reject) => {
        if (!file.type.startsWith('image/')) return reject(new Error('El archivo no es una imagen.'));
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error('La imagen está dañada o no es compatible.'));
            img.onload = () => {
                const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvasAImagen(canvas, quality));
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}
