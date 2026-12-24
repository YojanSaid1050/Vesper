// La voz de Vesper en Embers Void: lo que lee la comunidad en inglés y con la
// identidad de la bienvenida; lo que lee el equipo del servidor en español.
const test = require('node:test');
const assert = require('node:assert/strict');

const { THEMES, voidType } = require('../src/core/MessageThemes');

// Quita la cursiva Unicode para poder leer el texto.
function plano(texto) {
  return [...String(texto || '')].map(char => {
    const code = char.codePointAt(0);
    if (char === 'ℎ') return 'h';
    for (const [upper, lower] of [[0x1D434, 0x1D44E], [0x1D468, 0x1D482]]) {
      if (code >= upper && code < upper + 26) return String.fromCharCode(65 + code - upper);
      if (code >= lower && code < lower + 26) return String.fromCharCode(97 + code - lower);
    }
    return char;
  }).join('').normalize('NFC');
}

const VOID = THEMES.void.messages;
const PARA_LA_COMUNIDAD = [
  'boost_started', 'boost_stopped', 'boost_level',
  'automod_notice', 'automod_dm',
  'notify_twitch_live', 'notify_youtube_live', 'notify_youtube_video', 'notify_youtube_short', 'notify_tiktok_live', 'notify_tiktok_video',
  'deal_epic_free', 'deal_steam_special', 'deal_giveaway',
  'music_controller', 'music_playing', 'tempvoice_interface', 'tempvoice_room'
];
const PARA_EL_EQUIPO = Object.keys(VOID).filter(kind => kind.startsWith('log_'));
const INGLÉS = /\b(the|an?|of|has|was|member|banned|message|voice|soul)\b/i;
const ESPAÑOL = /[áéíóúñ¿¡]|\b(el|la|los|las|del|una?|que|por|con|para)\b/i;

test('lo que lee la comunidad en Embers Void está en inglés', () => {
  for (const kind of PARA_LA_COMUNIDAD) {
    const entrada = VOID[kind];
    const texto = plano([entrada.title, entrada.message, entrada.footer].filter(Boolean).join('\n'));
    assert.doesNotMatch(texto, ESPAÑOL, `${kind}: ${texto}`);
  }
});

test('los registros de Embers Void siguen en español para el equipo', () => {
  assert.ok(PARA_EL_EQUIPO.length >= 20);
  for (const kind of PARA_EL_EQUIPO) {
    assert.doesNotMatch(plano(VOID[kind].author), INGLÉS, `${kind}: ${plano(VOID[kind].author)}`);
  }
});

test('las celebraciones llevan título H1, línea ### y cierre tachado', () => {
  for (const kind of ['boost_started', 'boost_stopped', 'boost_level', 'notify_twitch_live', 'notify_tiktok_video']) {
    const { title, message } = VOID[kind];
    assert.match(title, /^# .*༺.*༻/, `${kind}: título`);
    assert.match(message, /^### /, `${kind}: línea principal`);
    assert.match(message, /༺𓆩~~.+~~𓆪༻/, `${kind}: cierre`);
  }
});

test('la línea ### va en negrita cursiva y las variables no se tocan', () => {
  const texto = voidType('### Welcome to {server}\nEmbers burning: {boostCount}');
  const [principal, cuerpo] = texto.split('\n');
  assert.equal(principal, '### 𝑾𝒆𝒍𝒄𝒐𝒎𝒆 𝒕𝒐 {server}');
  assert.equal(cuerpo, '𝐸𝑚𝑏𝑒𝑟𝑠 𝑏𝑢𝑟𝑛𝑖𝑛𝑔: {boostCount}');
});

test('los avisos de moderación salen en letra normal', () => {
  assert.equal(VOID.automod_notice.message, '{user}, I removed your message: {reason}. Case **#{case}**.');
  assert.match(VOID.automod_dm.message, /^You received a warning/);
});
