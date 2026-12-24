// Idioma de lo que lee la comunidad en cada servidor.
//
// En Embers Void, el servidor de origen de Vesper, lo que va dirigido a los
// miembros (botones de la música y de las salas, ceremonias, avisos) sale en
// inglés: es la identidad con la que Vesper nació ahí. Lo que va dirigido al
// equipo del servidor (registros, moderación, panel, errores de comandos)
// sigue en español en todas partes, porque es información importante y tiene
// que entenderse sin esfuerzo.
const { isMainGuild } = require('./guildPolicy');

function communityLanguage(guildId) {
  return isMainGuild(guildId) ? 'en' : 'es';
}

// Elige el texto según el idioma de la comunidad: `pick(guildId, 'Pausar', 'Pause')`.
function pick(guildId, es, en) {
  return communityLanguage(guildId) === 'en' ? en : es;
}

module.exports = { communityLanguage, pick };
