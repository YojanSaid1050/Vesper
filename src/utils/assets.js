// Dirección pública de las imágenes que vienen dentro del bot (banners,
// GIF y avatares de src/web/public/img). Viajan con el código, así que no se
// pierden cuando el servicio se reinicia. Sin WEB_BASE_URL no hay de dónde
// servirlas y el mensaje sale sin imagen.
function assetsBase() {
  const base = String(process.env.WEB_BASE_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\//.test(base) ? `${base}/panel/assets` : '';
}

// Enlace completo de una imagen incluida, o null si no se puede servir.
function assetUrl(file) {
  const base = assetsBase();
  return base ? `${base}/img/${file}` : null;
}

const BUNDLED_IMAGE = /^https:\/\/[^/\s]+\/panel\/assets\/img\/([A-Za-z0-9._-]+)$/;

// Una imagen incluida guardada con la dirección completa queda atada al
// servidor donde se guardó. Al mudar el bot, esa dirección deja de responder
// y el panel y los webhooks se quedan sin imagen. Se cambia por la misma
// imagen en la dirección actual.
function currentAssetUrl(value) {
  if (typeof value !== 'string') return value;
  const match = value.trim().match(BUNDLED_IMAGE);
  if (!match) return value;
  return assetUrl(match[1]) || value;
}

// Aplica currentAssetUrl a todos los textos de una configuración guardada.
function rehostBundledAssets(value) {
  if (typeof value === 'string') return currentAssetUrl(value);
  if (Array.isArray(value)) return value.map(rehostBundledAssets);
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    for (const key of Object.keys(value)) value[key] = rehostBundledAssets(value[key]);
  }
  return value;
}

module.exports = { assetsBase, assetUrl, currentAssetUrl, rehostBundledAssets };
