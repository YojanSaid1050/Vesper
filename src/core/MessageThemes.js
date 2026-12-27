// src/core/MessageThemes.js
//
// Paquetes de mensajes: los 38 avisos del bot escritos de una vez en una
// misma voz y con una misma paleta.
//
// Existen porque personalizar 38 mensajes a mano es una tarde entera, y
// porque un servidor con la mitad de los avisos en el tono de su comunidad y
// la otra mitad en el tono de fábrica queda peor que no haber tocado nada.
//
// Cada paquete tiene DUEÑO. «Void» es la voz de Embers Void y «Limones» la de
// Ankerie Dimension: son la identidad de esos servidores, no plantillas para
// repartir. Ofrecérselas a cualquiera sería regalar la cara de otro.
//
// Para el resto hay «Estándar»: neutro, claro y sin guiños a nadie. Y editar
// los mensajes uno a uno es parte del plan premium.
//
// Aplicar un paquete solo escribe en `config.embeds`, así que se puede volver
// atrás mensaje a mensaje.

const VOID = {
  id: 'void',
  scope: 'primary_main',
  name: 'Void',
  tagline: 'Morado profundo, negro y blanco. Solemne, con ornamentos y en cursiva fina.',
  typeface: 'italic',
  // Vesper habla inglés en Embers Void: los botones y rótulos que acompañan a
  // estos mensajes (música, salas) también salen en inglés.
  language: 'en',
  accent: '#9D63FF',
  swatches: ['#1B1425', '#9D63FF', '#C9A7FF', '#FFFFFF'],
  colors: {
    neutral: '#9D63FF',
    good: '#A78BFA',
    bad: '#6D28D9',
    warn: '#C9A7FF',
    dark: '#1B1425'
  }
};

const LIMONES = {
  id: 'limones',
  panelTitles: 'ankerie',
  scope: 'themed_main',
  name: 'Limones',
  tagline: 'Pastel de principio a fin: cielo, menta, mantequilla y rosa. Cercano y sin adornos.',
  accent: '#A8DCEF',
  swatches: ['#A8DCEF', '#C7EBD6', '#FBE0A2', '#F8C8DC'],
  colors: {
    // Toda la paleta es pastel, sin un solo color saturado: el cielo para lo
    // corriente, la menta para lo bueno, el rosa para lo que va mal y la
    // lavanda para las despedidas.
    neutral: '#A8DCEF',
    good: '#C7EBD6',
    bad: '#F8B8C4',
    warn: '#FBE0A2',
    dark: '#C9BDEF',
    boost: '#F8C8DC'
  }
};

// La tipografía de Embers Void: la cursiva fina de Unicode (𝐸𝑚𝑏𝑒𝑟𝑠 𝑉𝑜𝑖𝑑𝑠,
// 𝐴 𝑛𝑒𝑤 𝑤𝑎𝑛𝑑𝑒𝑟𝑒𝑟) y, en la línea principal (###), la negrita cursiva
// (𝑾𝒆𝒍𝒄𝒐𝒎𝒆 𝒕𝒐…), igual que la bienvenida original. No es una fuente: son
// letras de verdad, así que se ven igual en el celular y en el computador.
const ITALIC = { upper: 0x1D434, lower: 0x1D44E };
const BOLD_ITALIC = { upper: 0x1D468, lower: 0x1D482 };

function italicLetters(text, face = ITALIC) {
  // Esas letras no traen tildes ni eñe: se escriben como letra + tilde
  // combinada (𝑖́, 𝑛̃), que Discord pinta encima sin problema.
  return [...String(text).normalize('NFD')].map(char => {
    const code = char.codePointAt(0);
    // La «h» cursiva normal tiene su propio sitio en Unicode (ℎ).
    if (char === 'h' && face === ITALIC) return 'ℎ';
    if (code >= 65 && code <= 90) return String.fromCodePoint(face.upper + code - 65);
    if (code >= 97 && code <= 122) return String.fromCodePoint(face.lower + code - 97);
    return char;
  }).join('');
}

// Pasa a cursiva el texto escrito, nunca lo que rellena el bot: {variables},
// direcciones de enlaces ni URLs. La línea que empieza por «### » va en
// negrita cursiva.
function voidType(text) {
  if (typeof text !== 'string' || !text) return text;
  return text.split('\n').map(line => {
    const face = /^###\s/.test(line) ? BOLD_ITALIC : ITALIC;
    return line
      .split(/(\{\w+\}|\]\([^)]*\)|https?:\/\/\S+)/)
      .map((part, index) => (index % 2 ? part : italicLetters(part, face)))
      .join('');
  }).join('\n');
}

// Un mensaje del paquete: título, cuerpo y color. Dejar el cuerpo vacío
// conserva los campos originales del aviso (quién, cuándo, dónde), que en los
// registros es justo lo que interesa.
function pack(theme, messages) {
  const resolved = {};
  // La bienvenida y la despedida ya vienen escritas a mano con su diseño, y
  // los avisos de moderación (`plain`) van en letra normal: tienen que
  // entenderse a la primera.
  for (const [kind, entry] of Object.entries(messages)) {
    const italic = theme.typeface === 'italic' && !entry.plain && !['welcome', 'goodbye'].includes(kind);
    const type = text => (italic ? voidType(text) : text);
    // Los paneles de Ankerie Dimension llevan siempre el título con su adorno
    // y su letra, y sin emojis (AnkerieStyle).
    const title = entry.panel && theme.panelTitles === 'ankerie'
      ? require('./AnkerieStyle').panelTitle(entry.title, 2)
      : type(entry.title ?? null);
    resolved[kind] = {
      author: type(entry.author ?? null),
      title,
      message: type(entry.message ?? null),
      footer: type(entry.footer ?? null),
      ...(entry.image ? { image: entry.image } : {}),
      color: theme.colors[entry.tone || 'neutral']
    };
  }
  return { ...theme, messages: resolved };
}

/* ------------------------------------------------------------------ */
/* Void — la voz de Vesper en Embers Void                              */
/* ------------------------------------------------------------------ */

// La voz de Vesper en Embers Void, su servidor de origen. Una regla decide el
// idioma de cada mensaje:
//
//   - Lo que lee la comunidad va en inglés y con la identidad completa:
//     título H1 enmarcado, línea principal ### en negrita cursiva, cuerpo en
//     cursiva y una frase de cierre tachada entre ༺𓆩 y 𓆪༻. Es el estilo de la
//     bienvenida y la despedida originales.
//   - Lo que lee el equipo del servidor (registros y moderación) va en
//     español, porque es información importante y tiene que entenderse sin
//     esfuerzo. Lleva el ornamento solo en la fila de autor y el cuerpo de
//     fábrica: un dato por línea.
//
// El lore acompaña, nunca tapa el dato: quién y qué van en la primera línea.
// Vesper protege; en moderación no amenaza ni dramatiza.
const VOID_MESSAGES = {
  // La bienvenida y la despedida son el diseño original de Embers Void: la
  // tipografía, los ornamentos y el GIF no se tocan.
  welcome: {
    title: '# ⛧°. ⋆༺ 𝐴 𝑛𝑒𝑤 𝑤𝑎𝑛𝑑𝑒𝑟𝑒𝑟 ℎ𝑎𝑠 𝑎𝑟𝑟𝑖𝑣𝑒𝑑 ༻⋆. °⛧',
    message: '### 𝑾𝒆𝒍𝒄𝒐𝒎𝒆 𝒕𝒐 {server}, {user}!\n\n༺𓆩~~𝐿𝑒𝑡 𝑡ℎ𝑒 𝑣𝑜𝑖𝑑 𝑔𝑢𝑖𝑑𝑒 𝑦𝑜𝑢𝑟 𝑝𝑎𝑡ℎ.~~𓆪༻'
  },
  goodbye: {
    title: '# ☾°.⋆༺ 𝑇ℎ𝑒 𝑣𝑜𝑖𝑑 𝑐𝑙𝑎𝑖𝑚𝑠 𝑎𝑛𝑜𝑡ℎ𝑒𝑟 𝑠𝑜𝑢𝑙 ༻⋆.°☽',
    message: '### 𝑭𝒂𝒓𝒆𝒘𝒆𝒍𝒍, {username}...\n\n𝑨𝒏𝒐𝒕𝒉𝒆𝒓 𝒆𝒄𝒉𝒐 𝒇𝒂𝒍𝒍𝒔 𝒔𝒊𝒍𝒆𝒏𝒕.\n\n༺𓆩~~𝑀𝑎𝑦 𝑖𝑡𝑠 𝑒𝑚𝑏𝑒𝑟𝑠 𝑐𝑜𝑛𝑡𝑖𝑛𝑢𝑒 𝑡𝑜 𝑏𝑢𝑟𝑛 𝑏𝑒𝑦𝑜𝑛𝑑 𝑡ℎ𝑒 𝑣𝑜𝑖𝑑.~~𓆪༻'
  },

  // ------------------------------------------------ Para la comunidad (EN)
  boost_started: {
    title: '# ⛧°. ⋆༺ A new ember feeds the void ༻⋆. °⛧',
    message: '### {user} has boosted {server}\n\nEmbers burning: {boostCount}\nLevel: {boostLevel}\n\n༺𓆩~~May its flame burn for a long time.~~𓆪༻',
    tone: 'good'
  },
  boost_stopped: {
    title: '# ☾°.⋆༺ An ember has faded ༻⋆.°☽',
    message: '### {username} withdrew their boost\n\nEmbers burning: {boostCount}\nLevel: {boostLevel}\n\n༺𓆩~~The void grows a little colder.~~𓆪༻',
    tone: 'dark'
  },
  boost_level: {
    title: '# ⛧°. ⋆༺ The void grows deeper ༻⋆. °⛧',
    message: '### {server} reached level {boostLevel}\n\nPrevious level: {previousLevel}\nEmbers burning: {boostCount}\n\n༺𓆩~~One more threshold crossed.~~𓆪༻',
    tone: 'good'
  },

  // ------------------------------------------- Para el equipo (ES, claro)
  // Los registros conservan el ornamento de Embers Void en la fila de autor;
  // el cuerpo es el de fábrica: una línea por dato, sin recuadros.
  log_member_join: { author: '⟡ Un alma cruzó el umbral · {server}', tone: 'good' },
  log_member_leave: { author: '⟡ Un alma se desvaneció · {server}', tone: 'dark' },
  log_bot_join: { author: '⚙ Un autómata despertó · {server}', tone: 'neutral' },
  log_bot_leave: { author: '⚙ Un autómata se apagó · {server}', tone: 'dark' },
  log_nickname: { author: '⟡ Otro nombre en la penumbra · {server}', tone: 'warn' },
  log_roles_added: { author: '✦ Marcas concedidas · {server}', tone: 'good' },
  log_roles_removed: { author: '✦ Marcas retiradas · {server}', tone: 'bad' },

  // Moderación: la acción con su nombre de siempre, sin dramatizar.
  log_timeout_on: { author: '⛧ Miembro aislado · {server}', tone: 'bad' },
  log_timeout_off: { author: '⛧ Aislamiento retirado · {server}', tone: 'good' },
  log_ban_added: { author: '⸸ Miembro baneado · {server}', tone: 'bad' },
  log_ban_removed: { author: '⸸ Baneo retirado · {server}', tone: 'good' },
  log_member_kick: { author: '⸸ Miembro expulsado · {server}', tone: 'bad' },

  log_message_deleted: { author: '☾ Un mensaje se disolvió · {server}', tone: 'bad' },
  log_message_edited: { author: '☾ Un mensaje cambió de forma · {server}', tone: 'warn' },
  log_messages_purged: { author: '☾ Purga en la penumbra · {server}', tone: 'warn' },
  log_channel_created: { author: '⟡ Se abrió un pasaje · {server}', tone: 'good' },
  log_channel_deleted: { author: '⟡ Un pasaje se cerró · {server}', tone: 'bad' },
  log_role_created: { author: '✦ Nueva marca forjada · {server}', tone: 'good' },
  log_role_deleted: { author: '✦ Una marca se deshizo · {server}', tone: 'bad' },
  log_thread_created: { author: '⟡ Un hilo en la penumbra · {server}', tone: 'good' },
  log_voice_join: { author: '♪ Una voz en el vacío · {server}', tone: 'good' },
  log_voice_leave: { author: '♪ La voz se apagó · {server}', tone: 'dark' },
  log_voice_move: { author: '♪ La voz cambió de eco · {server}', tone: 'neutral' },

  // ------------------------------------------------ Para la comunidad (EN)
  // El aviso público y el mensaje privado van a la persona sancionada: en
  // inglés, en primera persona y en letra normal.
  automod_notice: { message: '{user}, I removed your message: {reason}. Case **#{case}**.', plain: true },
  automod_dm: { message: 'You received a warning in **{server}**.\n\nReason: {reason}\nCase: **#{case}**', plain: true },

  // Los avisos de redes repiten el lore de los avisos reales de Embers Void,
  // así el editor del panel enseña lo mismo que se publica.
  notify_twitch_live: {
    title: '# ✧°.⋆༺ An echo calls from beyond the void ༻⋆.°✧',
    message: '### {creator} has awakened\n\n**{title}**\n\nRealm: {game}\nSouls watching: {viewers}\n\n༺𓆩~~A forgotten ember glows once again.~~𓆪༻\n\n{url}'
  },
  notify_youtube_live: {
    title: '# ✧˖°.⋆༺ A stream of light pierces the void ༻⋆.°˖✧',
    message: '### {creator} has awakened the eternal eye\n\n**{title}**\n\nObservers in the sky: {viewers}\n\n༺𓆩~~A new celestial ember burns in the firmament.~~𓆪༻\n\n{url}'
  },
  notify_youtube_video: {
    title: '# ☽✧˚.⋆༺ A new record in the cosmic library ༻⋆.˚✧☾',
    message: '### {creator} has unveiled a fragment\n\n**{title}**\n\nWho have witnessed: {views}\n\n༺𓆩~~Another piece of the celestial puzzle finds its place.~~𓆪༻\n\n{url}'
  },
  notify_youtube_short: {
    title: '# ✧°.⋆༺ A quick echo from the void ༻⋆.°✧',
    message: '### {creator} released a fleeting whisper\n\n**{title}**\n\nEyes that saw the flash: {views}\n\n༺𓆩~~A shared moment drifts through the cosmos.~~𓆪༻\n\n{url}'
  },
  notify_tiktok_live: {
    title: '# ☽✮˚.⋆༺ A live echo has crossed the void ༻⋆.˚✮☾',
    message: '### {creator} has resonated\n\n**{title}**\n\nSouls listening: {viewers}\n\n༺𓆩~~Can you hear it beyond the sky?~~𓆪༻\n\n{url}'
  },
  notify_tiktok_video: {
    title: '# ☽✦˚.⋆༺ A new signal reaches the stars ༻⋆.˚✦☾',
    message: '### {creator} has left a trace\n\n**{title}**\n\nStars reached: {views}\n\n༺𓆩~~Another memory now shines among the stars.~~𓆪༻\n\n{url}'
  },

  deal_epic_free: {
    title: '⟡ 𝐴 𝑓𝑟𝑒𝑒 𝑜𝑓𝑓𝑒𝑟𝑖𝑛𝑔 ⟡',
    message: '**[{title}]({url})**\nUsual price: {originalPrice}\nNow: **free**\nEnds: {endsAt}\n\n{url}',
    footer: 'Claim it before the void does',
    tone: 'good'
  },
  deal_steam_special: {
    title: '⟡ 𝐴 𝑑𝑒𝑎𝑙 𝑠𝑢𝑟𝑓𝑎𝑐𝑒𝑠 ⟡',
    message: '**[{title}]({url})** · -{discount}%\nBefore: {originalPrice}\nNow: **{price}**\nEnds: {endsAt}\n\n{url}',
    footer: 'A Steam deal surfaces from the dark',
    tone: 'warn'
  },
  deal_giveaway: {
    title: '⟡ 𝐴 𝑔𝑖𝑣𝑒𝑎𝑤𝑎𝑦 ℎ𝑎𝑠 𝑜𝑝𝑒𝑛𝑒𝑑 ⟡',
    message: '**[{title}]({url})**\nUsual value: {worth}\nPlatforms: {platforms}\nEnds: {endsAt}\n\n{url}',
    footer: 'Giveaway or free key',
    tone: 'good'
  },

  // Música y salas de voz: el controlador fijo del canal de música y la
  // interfaz de las salas temporales. Llevan los botones dentro.
  music_controller: {
    title: '## ☾ Resonance of the Void',
    message: 'The void awaits a melody…\nType a song name or link here and its echo will fill the room.\n\n-# Join a voice channel first.',
    footer: '⛧ {server} · Resonance system',
    image: '{assets}/img/musica-void.png'
  },
  music_playing: {
    title: '## ⛧ Resonating in the void',
    message: '### [{title}]({url})\n{author} · {duration}\n\nSummoned by {requester} · from {source}\nVolume {volume}% · {queue} waiting{loop}',
    footer: '⛧ {server} · Resonance system'
  },
  tempvoice_interface: {
    title: '## ⛧ Chambers of the Void',
    message: 'Every soul can open its own voice chamber.\nJoin {generator} to create yours, then rule it with the seals below while you are inside.',
    footer: 'Only the chamber\'s owner can change it. Use «Claim» if the owner has left.'
  },
  tempvoice_room: {
    title: '## ☾ Your chamber has awakened',
    message: 'This chamber belongs to {owner}.\nChange its name, its limit or who may enter with the seals below. It dissolves on its own once empty.',
    footer: '⛧ Chambers of the Void'
  }
};

/* ------------------------------------------------------------------ */
/* Limones — la voz de AnkeBot en Ankerie Dimension                    */
/* ------------------------------------------------------------------ */

// La voz de AnkeBot: cercana, juguetona y con limones (el cielo y las nubes
// quedan solo en los colores pastel).
// - Lo que lee la comunidad lleva 🍋, «¡!» y «:3» cuando celebra.
// - Los registros son para el equipo: primero la acción, para que se entienda
//   de un vistazo, y después el guiño de AnkeBot cuando lo hay.
// - La moderación hacia el miembro va clara y sin «:3».
const LIMONES_MESSAGES = {
  welcome: {
    title: '🍋 ¡Qué bueno que llegaste! :3',
    message: 'Olaaa {user}, ya eres parte de **{server}**\nEspero que te sientas como en casa y que disfrutes mucho',
    footer: 'Reclama tu limón'
  },
  goodbye: {
    title: '🍋 Hasta pronto, {displayName}',
    message: 'Adiós {username}, gracias por haber sido parte de **{server}**\n¡Te guardamos tu limón! :3',
    footer: 'Devuelve los limones',
    tone: 'dark'
  },

  boost_started: {
    title: '🍋 ¡Gracias por dejar tu limón!',
    message: '{user} acaba de mejorar **{server}** :3\nYa vamos por {boostCount} boosts (nivel {boostLevel})',
    footer: 'La bolsa de limones crece',
    image: '{assets}/img/ankebot-boost.webp',
    tone: 'boost'
  },
  boost_stopped: {
    title: '🍋 ¿Por qué te llevas el limón? :c',
    message: '{username} retiró su mejora de **{server}**\nQuedan {boostCount} boosts (nivel {boostLevel})',
    footer: 'Un limón se despidió de la bolsa',
    image: '{assets}/img/ankebot-boost-retirado.webp',
    tone: 'boost'
  },
  boost_level: {
    title: '🍋 ¡La bolsa de limones creció!',
    message: '**{server}** llegó al nivel {boostLevel}\nVeníamos del nivel {previousLevel}, con {boostCount} boosts\n\nY todavía caben muchos limones más :3',
    footer: 'Nueva bolsa desbloqueada',
    image: '{assets}/img/ankebot-nivel.webp',
    tone: 'boost'
  },

  // Los registros llevan el mismo cuerpo que trae el bot de fábrica: una
  // línea por dato y sin adornos. Aquí solo cambia el color y el encabezado.
  log_member_join: { author: '🍋 Llegó alguien nuevo · {server}', tone: 'good' },
  log_member_leave: { author: '🍋 Alguien se fue · {server}', tone: 'dark' },
  log_bot_join: { author: 'Llegó un bot nuevo · {server}', tone: 'neutral' },
  log_bot_leave: { author: 'Se fue un bot · {server}', tone: 'dark' },
  log_nickname: { author: 'Cambió de apodo · {server}', tone: 'neutral' },
  log_roles_added: { author: 'Le dieron roles · {server}', tone: 'good' },
  log_roles_removed: { author: 'Le quitaron roles · {server}', tone: 'bad' },

  log_timeout_on: { author: 'Aislado · a pensar un rato · {server}', tone: 'bad' },
  log_timeout_off: { author: 'Aislamiento retirado · ya puede hablar · {server}', tone: 'good' },
  log_ban_added: { author: 'Baneado · sin limones para ti · {server}', tone: 'bad' },
  log_ban_removed: { author: 'Baneo retirado · puede volver por su limón · {server}', tone: 'good' },
  log_member_kick: { author: 'Expulsado · fuera del limonar · {server}', tone: 'bad' },
  automod_notice: { message: '{user}, quité tu mensaje: {reason}. Caso **#{case}**.' },
  automod_dm: { message: 'Recibiste una advertencia en **{server}**.\n\nMotivo: {reason}\nCaso: **#{case}**' },

  log_message_deleted: { author: 'Se borró un mensaje · {server}', tone: 'bad' },
  log_message_edited: { author: 'Alguien editó un mensaje · {server}', tone: 'warn' },
  log_messages_purged: { author: 'Limpieza general · mensajes borrados · {server}', tone: 'warn' },
  log_channel_created: { author: 'Se creó un canal · {server}', tone: 'good' },
  log_channel_deleted: { author: 'Se borró un canal · {server}', tone: 'bad' },
  log_role_created: { author: 'Se creó un rol · {server}', tone: 'good' },
  log_role_deleted: { author: 'Se borró un rol · {server}', tone: 'bad' },
  log_thread_created: { author: 'Se abrió un hilo · {server}', tone: 'good' },
  log_voice_join: { author: 'Se unió a la voz · {server}', tone: 'good' },
  log_voice_leave: { author: 'Salió de la voz · {server}', tone: 'dark' },
  log_voice_move: { author: 'Se pasó a otro canal de voz · {server}', tone: 'neutral' },

  // En un aviso de redes lo que importa es qué han publicado y dónde verlo.
  notify_twitch_live: {
    title: '🍋 ¡{creator} está en directo!',
    message: '**{title}**\n\nJugando a: {game}\nViéndolo ahora: {viewers}\n\n{url}',
    footer: 'Pásate a saludar :3'
  },
  notify_youtube_live: {
    title: '🍋 ¡{creator} está en directo!',
    message: '**{title}**\n\nViéndolo ahora: {viewers}\n\n{url}',
    footer: 'Pásate a saludar :3'
  },
  notify_youtube_video: {
    title: '🍋 ¡{creator} subió un video nuevo!',
    message: '**{title}**\n\nVisualizaciones: {views}\n\n{url}',
    footer: 'Corre a verlo :3'
  },
  notify_youtube_short: {
    title: '🍋 ¡{creator} subió un short!',
    message: '**{title}**\n\nVisualizaciones: {views}\n\n{url}',
    footer: 'Corre a verlo :3'
  },
  notify_tiktok_live: {
    title: '🍋 ¡{creator} está en directo!',
    message: '**{title}**\n\nViéndolo ahora: {viewers}\n\n{url}',
    footer: 'Pásate a saludar :3'
  },
  notify_tiktok_video: {
    title: '🍋 ¡{creator} subió un TikTok!',
    message: '**{title}**\n\nReproducciones: {views}\n\n{url}',
    footer: 'Corre a verlo :3'
  },

  // Y en una oferta, cuánto cuesta y hasta cuándo. Los juegos gratis y las
  // ofertas llevan su propia decoración de regalo, ⋆｡°✩ … ✩°｡⋆, en vez del
  // limón. La decoración va sola en el título (que enlaza a la oferta) y el
  // nombre del juego, también enlazado, en la línea de abajo.
  deal_epic_free: {
    title: '⋆｡°✩ 𝐺𝑟𝑎𝑡𝑖𝑠 𝑒𝑛 𝐸𝑝𝑖𝑐 ✩°｡⋆',
    message: '**[{title}]({url})**\nPrecio habitual: {originalPrice}\nAhora: **gratis**\nTermina: {endsAt}\n\n{url}',
    footer: 'Reclámalo antes de que se acabe',
    tone: 'good'
  },
  deal_steam_special: {
    title: '⋆｡°✩ 𝑂𝑓𝑒𝑟𝑡𝑎 ✩°｡⋆',
    message: '**[{title}]({url})** · -{discount}%\nAntes: {originalPrice}\nAhora: **{price}**\nTermina: {endsAt}\n\n{url}',
    footer: '¡Aprovecha! :3',
    tone: 'warn'
  },
  deal_giveaway: {
    title: '⋆｡°✩ 𝐺𝑟𝑎𝑡𝑖𝑠 ✩°｡⋆',
    message: '**[{title}]({url})**\nValor habitual: {worth}\nPlataformas: {platforms}\nTermina: {endsAt}\n\n{url}',
    footer: 'Sorteo o llave gratis',
    tone: 'good'
  },

  music_controller: {
    title: 'Rockolita', panel: true,
    message: 'Esperando una canción… :3\nEscribe aquí el nombre o el enlace de una canción y la pongo a sonar.\n\n-# Entra antes a un canal de voz.',
    footer: 'Rockolita de {server}',
    image: '{assets}/img/musica-limones.png',
    tone: 'warn'
  },
  music_playing: {
    title: 'Sonando ahora', panel: true,
    message: '### [{title}]({url})\n{author} · {duration}\n\nLa pidió {requester} · desde {source}\nVolumen {volume}% · {queue} en cola{loop}',
    footer: 'Rockolita de {server}',
    tone: 'warn'
  },
  tempvoice_interface: {
    title: 'Equipos Temporales', panel: true,
    message: 'Arma tu propio equipo de voz :3\nEntra en {generator} para crearlo y cámbialo con los botones de abajo mientras estés dentro.',
    footer: 'Solo quien creó el equipo puede cambiarlo. Si se fue, usa Reclamar.'
  },
  tempvoice_room: {
    title: 'Tu equipo está listo', panel: true,
    message: 'Este equipo es de {owner}.\nCambia el nombre, el límite o quién puede entrar con los botones de abajo. Se borra solo cuando queda vacío.',
    footer: 'Equipos Temporales'
  }
};


/* ------------------------------------------------------------------ */
/* Estándar — el paquete para cualquier servidor                       */
/* ------------------------------------------------------------------ */

// Sin guiños a ninguna comunidad: dice lo que pasó, con claridad y en
// castellano. Es lo que se le ofrece a un servidor que acaba de añadir el bot.
const ESTANDAR = {
  id: 'estandar',
  scope: 'all',
  name: 'Estándar',
  tagline: 'Claro y directo, sin adornos. Va bien en cualquier servidor.',
  accent: '#5865F2',
  swatches: ['#5865F2', '#57F287', '#ED4245', '#FAA61A'],
  colors: {
    neutral: '#5865F2',
    good: '#57F287',
    bad: '#ED4245',
    warn: '#FAA61A',
    dark: '#747F8D'
  }
};

const ESTANDAR_MESSAGES = {
  welcome: {
    title: 'Te damos la bienvenida',
    message: 'Hola {user}, te damos la bienvenida a **{server}**.\nYa son {memberCount} miembros.',
    tone: 'good'
  },
  goodbye: {
    title: 'Hasta pronto',
    message: '**{displayName}** ha dejado el servidor.\nGracias por haber pasado por aquí.',
    tone: 'dark'
  },

  boost_started: {
    title: 'Gracias por el boost',
    message: '{user} acaba de mejorar **{server}**.\n\nBoosts: {boostCount}\nNivel: {boostLevel}',
    tone: 'good'
  },
  boost_stopped: {
    title: 'Boost retirado',
    message: '{username} dejó de mejorar **{server}**.\n\nBoosts: {boostCount}\nNivel: {boostLevel}',
    tone: 'warn'
  },
  boost_level: {
    title: 'Nivel {boostLevel}',
    message: '**{server}** subió de nivel de mejora.\n\nNivel anterior: {previousLevel}\nBoosts: {boostCount}',
    tone: 'good'
  },

  log_member_join: { author: 'Miembro entró · {server}', tone: 'good' },
  log_member_leave: { author: 'Miembro salió · {server}', tone: 'bad' },
  log_bot_join: { author: 'Bot añadido · {server}', tone: 'neutral' },
  log_bot_leave: { author: 'Bot retirado · {server}', tone: 'warn' },
  log_nickname: { author: 'Apodo cambiado · {server}', tone: 'neutral' },
  log_roles_added: { author: 'Roles añadidos · {server}', tone: 'good' },
  log_roles_removed: { author: 'Roles retirados · {server}', tone: 'bad' },

  log_timeout_on: { author: 'Miembro aislado · {server}', tone: 'bad' },
  log_timeout_off: { author: 'Aislamiento retirado · {server}', tone: 'good' },
  log_ban_added: { author: 'Miembro baneado · {server}', tone: 'bad' },
  log_ban_removed: { author: 'Baneo retirado · {server}', tone: 'good' },
  log_member_kick: { author: 'Miembro expulsado · {server}', tone: 'bad' },
  automod_notice: { message: '{user}, retiré tu mensaje: {reason}. Caso **#{case}**.' },
  automod_dm: { message: 'Recibiste una advertencia en **{server}**.\n\nMotivo: {reason}\nCaso: **#{case}**' },

  log_message_deleted: { author: 'Mensaje borrado · {server}', tone: 'bad' },
  log_message_edited: { author: 'Mensaje editado · {server}', tone: 'warn' },
  log_messages_purged: { author: 'Mensajes purgados · {server}', tone: 'warn' },
  log_channel_created: { author: 'Canal creado · {server}', tone: 'good' },
  log_channel_deleted: { author: 'Canal borrado · {server}', tone: 'bad' },
  log_role_created: { author: 'Rol creado · {server}', tone: 'good' },
  log_role_deleted: { author: 'Rol borrado · {server}', tone: 'bad' },
  log_thread_created: { author: 'Hilo creado · {server}', tone: 'good' },
  log_voice_join: { author: 'Entró a un canal de voz · {server}', tone: 'good' },
  log_voice_leave: { author: 'Salió de un canal de voz · {server}', tone: 'warn' },
  log_voice_move: { author: 'Cambió de canal de voz · {server}', tone: 'neutral' },

  notify_twitch_live: {
    title: '{creator} está en directo',
    message: '**{title}**\n\nJugando a: {game}\nEspectadores: {viewers}\n\n{url}'
  },
  notify_youtube_live: {
    title: '{creator} está en directo',
    message: '**{title}**\n\nEspectadores: {viewers}\n\n{url}'
  },
  notify_youtube_video: {
    title: 'Video nuevo de {creator}',
    message: '**{title}**\n\nVisualizaciones: {views}\n\n{url}'
  },
  notify_youtube_short: {
    title: 'Short nuevo de {creator}',
    message: '**{title}**\n\nVisualizaciones: {views}\n\n{url}'
  },
  notify_tiktok_live: {
    title: '{creator} está en directo',
    message: '**{title}**\n\nEspectadores: {viewers}\n\n{url}'
  },
  notify_tiktok_video: {
    title: 'TikTok nuevo de {creator}',
    message: '**{title}**\n\nReproducciones: {views}\n\n{url}'
  },

  deal_epic_free: {
    title: 'Gratis en Epic: {title}',
    message: 'Precio habitual: {originalPrice}\nAhora: **gratis**\nTermina: {endsAt}\n\n{url}',
    tone: 'good'
  },
  deal_steam_special: {
    title: '{title} · -{discount}%',
    message: 'Antes: {originalPrice}\nAhora: **{price}**\nTermina: {endsAt}\n\n{url}',
    tone: 'warn'
  },
  deal_giveaway: {
    title: 'Gratis: {title}',
    message: 'Valor habitual: {worth}\nPlataformas: {platforms}\nTermina: {endsAt}\n\n{url}',
    tone: 'good'
  },

  music_controller: {
    title: '## 🎶 Controlador de música',
    message: 'Esperando música…\nEscribe en este canal el nombre o el enlace de una canción y empezará a sonar.\n\n-# Entra antes a un canal de voz.',
    footer: 'Sistema de música de {server}',
    image: '{assets}/img/musica-estandar.png'
  },
  music_playing: {
    title: '## 🎶 Ahora suena',
    message: '### [{title}]({url})\n{author} · {duration}\n\nPedida por {requester} · desde {source}\nVolumen {volume}% · {queue} en cola{loop}',
    footer: 'Sistema de música de {server}'
  },
  tempvoice_interface: {
    title: '## 🔊 Salas de voz',
    message: 'Este panel controla tu sala de voz temporal.\nEntra en {generator} para crear la tuya y usa los botones de abajo mientras estés dentro.',
    footer: 'Solo el dueño de la sala puede cambiarla. «Reclamar» sirve cuando el dueño se fue.'
  },
  tempvoice_room: {
    title: '## 🔊 Tu sala está lista',
    message: 'Este equipo es de {owner}.\nCambia el nombre, el límite o quién puede entrar con los botones de abajo. Se borra solo cuando queda vacío.',
    footer: 'Salas de voz'
  }
};


/* ------------------------------------------------------------------ */

const THEMES = Object.freeze({
  estandar: Object.freeze(pack(ESTANDAR, ESTANDAR_MESSAGES)),
  void: Object.freeze(pack(VOID, VOID_MESSAGES)),
  limones: Object.freeze(pack(LIMONES, LIMONES_MESSAGES))
});

const THEME_IDS = Object.freeze(Object.keys(THEMES));

function getTheme(id) {
  return THEMES[id] || null;
}

// ¿Puede este servidor usar este paquete? Los temáticos son de su servidor y
// de nadie más: son su identidad, no una plantilla que repartir.
function themeAllowed(id, tier) {
  const theme = THEMES[id];
  if (!theme) return false;
  if (theme.scope === 'all') return true;
  return theme.scope === tier;
}

// Lo que el panel necesita para enseñar los paquetes sin mandar los 38
// mensajes de cada uno. `tier` decide cuáles se ofrecen.
function themesForPanel(tier = null) {
  return THEME_IDS.filter(id => themeAllowed(id, tier)).map(id => {
    const theme = THEMES[id];
    return {
      id: theme.id,
      name: theme.name,
      tagline: theme.tagline,
      accent: theme.accent,
      swatches: theme.swatches,
      count: Object.keys(theme.messages).length,
      sample: {
        welcome: theme.messages.welcome,
        log_ban_added: theme.messages.log_ban_added,
        notify_twitch_live: theme.messages.notify_twitch_live
      }
    };
  });
}

/**
 * Convierte un paquete en el bloque `embeds` que se guarda.
 * `kinds` limita qué mensajes se tocan; sin él se aplican todos.
 */
function applyTheme(id, { kinds = null } = {}) {
  const theme = getTheme(id);
  if (!theme) return null;
  const embeds = {};
  for (const [kind, entry] of Object.entries(theme.messages)) {
    if (kinds && !kinds.includes(kind)) continue;
    // La imagen del paquete no se escribe: queda como valor por defecto y no
    // pisa la que el servidor ya tuviera puesta.
    const { image, ...fields } = entry;
    embeds[kind] = fields;
  }
  return embeds;
}

// Deja los 38 mensajes como venían de fábrica.
function clearTheme(kinds) {
  const embeds = {};
  for (const kind of kinds) {
    embeds[kind] = { title: null, message: null, footer: null, image: null, color: null, layout: null };
  }
  return embeds;
}

// El paquete que lleva cada Main sin que nadie lo aplique: Embers Void habla
// con la voz de Void y Ankerie Dimension con la de Limones. Lo guardado en el
// panel siempre manda, y elegir «ninguno» vuelve a los mensajes de fábrica.
const TIER_THEMES = Object.freeze({ primary_main: 'void', themed_main: 'limones' });

// La bienvenida y la despedida tienen su propio diseño por servidor (el de
// Embers Void es un contenedor con GIF) y no se tocan desde aquí.
const OWN_DESIGN = new Set(['welcome', 'goodbye']);

function activeThemeId(config, tier) {
  const chosen = config?.profile?.messageTheme;
  if (chosen === 'ninguno') return null;
  if (chosen && themeAllowed(chosen, tier)) return chosen;
  return TIER_THEMES[tier] || null;
}

// El idioma de los botones y rótulos que acompañan a los mensajes del paquete.
function themeLanguage(config, tier) {
  return getTheme(activeThemeId(config, tier))?.language || 'es';
}

// Los campos del paquete activo para un mensaje, o un objeto vacío.
function themeLayer(config, kind, tier) {
  if (OWN_DESIGN.has(kind)) return {};
  const theme = getTheme(activeThemeId(config, tier));
  const entry = theme?.messages?.[kind];
  if (!entry) return {};
  return Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== null && value !== undefined && value !== ''));
}

module.exports = { voidType, THEMES, THEME_IDS, TIER_THEMES, getTheme, themeAllowed, themesForPanel, applyTheme, clearTheme, activeThemeId, themeLanguage, themeLayer };
