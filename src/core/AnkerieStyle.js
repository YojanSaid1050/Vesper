// Títulos de los paneles de Ankerie Dimension.
//
// Todos los paneles de este servidor (reglas, verificación, autoroles, redes,
// música, salas temporales y los que vengan) llevan el título con el mismo
// adorno y la misma letra, y sin emojis: ₊˚⊹ ♡ 𝑇𝑒𝑥𝑡𝑜 ♡ ⊹˚₊. Sale siempre de
// aquí, para que ningún panel tenga que escribirlo a mano.
//
// La letra es la cursiva matemática de Unicode (𝑇ℎ𝑒 𝑣𝑜𝑖𝑑). No tiene tildes
// ni eñes, así que se quitan; la «h» minúscula está en otro bloque (ℎ).

// Simétrico: el mismo corazón de texto (♡, no emoji) a los dos lados.
const ORNAMENT_LEFT = '₊˚⊹ ♡';
const ORNAMENT_RIGHT = '♡ ⊹˚₊';

function italic(text) {
  return [...String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '')].map(char => {
    if (char === 'h') return '\u210E';
    if (char >= 'A' && char <= 'Z') return String.fromCodePoint(0x1D434 + char.charCodeAt(0) - 65);
    if (char >= 'a' && char <= 'z') return String.fromCodePoint(0x1D44E + char.charCodeAt(0) - 97);
    return char;
  }).join('');
}

// Quita los emojis y los signos que no van en un título.
function bare(text) {
  return String(text || '')
    .replace(/^#+\s*/, '')
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\u200D]/gu, '')
    .replace(/[¡!¿?]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// `level` es el tamaño del título: 1 (#) en los paneles grandes, 2 (##) en
// los de música y salas.
function panelTitle(text, level = 1) {
  return `${'#'.repeat(level)} ${ORNAMENT_LEFT} ${italic(bare(text))} ${ORNAMENT_RIGHT}`;
}

module.exports = { ORNAMENT_LEFT, ORNAMENT_RIGHT, italic, bare, panelTitle };
