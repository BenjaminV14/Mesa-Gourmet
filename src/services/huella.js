// "Huella" de una foto (dHash de 64 bits): dos fotos iguales o casi iguales (la misma foto achicada,
// recomprimida o con otro brillo) tienen huellas que difieren en muy pocos bits. Sirve para detectar
// gratis, sin IA, una foto copiada de otra reseña. La comparación se hace en el servidor
// (función foto_repetida de actualizacion-12-fotos-repetidas.sql).

/**
 * @param {string} dataUrl foto ya comprimida (data:image/...)
 * @returns {Promise<string|null>} entero de 64 bits con signo, como texto (cabe en una columna bigint)
 */
export function huellaFoto(dataUrl) {
    return new Promise(resolve => {
        const img = new Image();
        img.onerror = () => resolve(null);
        img.onload = () => {
            try {
                // 9 x 8 en escala de grises: cada bit dice si un punto es más claro que el de su derecha
                const canvas = document.createElement('canvas');
                canvas.width = 9;
                canvas.height = 8;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, 9, 8);
                const { data } = ctx.getImageData(0, 0, 9, 8);
                const gris = i => data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
                let bits = 0n;
                for (let y = 0; y < 8; y++) {
                    for (let x = 0; x < 8; x++) {
                        bits = (bits << 1n) | (gris(y * 9 + x) > gris(y * 9 + x + 1) ? 1n : 0n);
                    }
                }
                resolve(BigInt.asIntN(64, bits).toString());
            } catch {
                resolve(null);
            }
        };
        img.src = dataUrl;
    });
}
