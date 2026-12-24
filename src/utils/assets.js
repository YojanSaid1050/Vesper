// Dirección pública de las imágenes que vienen dentro del bot (banners,
// GIF y avatares de src/web/public/img). Viajan con el código, así que no se
// pierden cuando Render reinicia el servicio. Sin WEB_BASE_URL no hay de
// dónde servirlas y el mensaje sale sin imagen.
function assetsBase() {
  const base = String(process.env.WEB_BASE_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\//.test(base) ? `${base}/panel/assets` : '';
}

// Enlace completo de una imagen incluida, o null si no se puede servir.
function assetUrl(file) {
  const base = assetsBase();
  return base ? `${base}/img/${file}` : null;
}

module.exports = { assetsBase, assetUrl };
