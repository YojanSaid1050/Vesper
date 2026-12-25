const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Huellas del diseño protegido. memberAdd/memberRemove se actualizaron dos
// veces: al hacer configurables el texto, el color y la imagen, y al permitir
// elegir entre el contenedor V2 y el embed clásico. La estructura del
// contenedor no ha cambiado y, sin configuración guardada, el resultado
// publicado sigue siendo idéntico carácter a carácter (lo comprueban las
// pruebas de test/embedTemplates.test.js). panels.js cambió solo de texto: las
// palabras técnicas (webhook, Ping Role, streamer…) pasaron a lenguaje de
// usuario; la estructura del panel es la misma. Después, las listas de
// comandos de configuración se cambiaron por una línea que manda al panel web,
// porque esos comandos ya no existen. Los avisos de redes de Embers
// Void (tiktok, twitch y youtube) solo cambiaron sus textos de reserva —«Sin
// título», «Transmisión en vivo»…— al inglés, el idioma de ese servidor.
// memberRemove cambió una tercera vez sin tocar la despedida: ahora mira si
// la salida fue una expulsión para mandarla al registro de sanciones.
const expected = {
  'src/dashboard/mainPanel.js': '00cd1da3ee2b1532910ea49725cf6a67bf2065c334209e5597a541b9cbe6308f',
  'src/dashboard/panels.js': '86f32b829031eef9cea6a3698fa0a83f00b41648bf679265d0ee5bdceaee7fac',
  'src/platforms/tiktok/embeds.js': 'e214e5b2a077fef4b692a9d4520e4ce86ba2f28af074a9de521a1c2e816ad7b3',
  'src/platforms/twitch/embeds.js': 'e6b800c59461737470776a7ce26cbff4643a77cbd4b1d2d3ab50ee33140f1431',
  'src/platforms/youtube/embeds.js': 'd587b9c3801e5abe516ebdf488f14f67658ed1e97997085fa258be009a05fe61',
  'src/events/guild/memberAdd.js': 'd8572e856947956abbfe05c1b647896971df1eade3799456d69128644ddae9de',
  'src/events/guild/memberRemove.js': '0277914a0918ed5ff1167249bf996d64f956ef1ba1296926f2922d0d665f289a'
};

let failed = false;
for (const [relativePath, expectedHash] of Object.entries(expected)) {
  const filePath = path.join(__dirname, '..', relativePath);
  const actual = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  if (actual !== expectedHash) {
    failed = true;
    console.error(`❌ ${relativePath}: el diseño protegido cambió`);
  } else {
    console.log(`✅ ${relativePath}`);
  }
}

if (failed) process.exit(1);
console.log('✨ Todos los archivos visuales protegidos permanecen intactos');
