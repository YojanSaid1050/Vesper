/* ============================================================
   Vesper · Panel de control
   ------------------------------------------------------------
   Interfaz del panel. Principios que sigue este archivo:

   1. Todo se pinta desde los datos que devuelve la API. No hay
      textos ni colores de servidor escritos a mano aquí: el
      acento, el nombre, el avatar y los valores por defecto de
      cada embed llegan del backend y cambian con la configuración.
   2. Cada pantalla es una sección independiente con su propio
      render y su propio bind, en vez de una pestaña gigante.
   3. Nada de HTML con atributos style: la CSP del panel es
      `style-src 'self'` y los bloquearía. El color se aplica
      siempre por CSSOM.
   ============================================================ */

'use strict';

const state = {
  publicConfig: null,
  bootError: null,
  session: null,
  guilds: [],
  guildId: null,
  data: null,
  section: 'inicio',
  health: null,
  loading: false,
  dirty: new Set(),
  searchResults: [],
  searchIndex: 0,
  theme: 'auto',
  invitable: [],
  inviteUrl: null
};

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

/* ---------------------------------------------------------------- */
/* Utilidades                                                        */
/* ---------------------------------------------------------------- */

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

// Fechas y números en el idioma que eligió la persona (i18n.js lo deja en <html lang>).
const LOCALE = document.documentElement.lang === 'en' ? 'en-US' : 'es-CO';

function formatDate(value) {
  if (!value) return '—';
  try {
    return new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
  } catch {
    return '—';
  }
}

function formatNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString(LOCALE) : '—';
}

const TOAST_ICONS = { ok: '✓', warn: '!', bad: '!', info: 'i' };

// Aviso flotante. `action` añade un botón con enlace (p. ej. «Abrir en Discord»).
function toast(message, kind = 'ok', { action } = {}) {
  const stack = $('#toast-stack');
  if (!stack || !message) return;
  const element = document.createElement('div');
  element.className = `toast ${kind}`;
  element.setAttribute('role', kind === 'bad' || kind === 'warn' ? 'alert' : 'status');
  // Los errores y los avisos largos se quedan más tiempo para poder leerlos.
  const time = Math.min(9000, Math.max(kind === 'bad' || kind === 'warn' ? 7000 : 4500, String(message).length * 60));
  element.style.setProperty('--toast-time', `${action ? time + 3000 : time}ms`);
  element.innerHTML = `
    <span class="toast-icon" aria-hidden="true">${TOAST_ICONS[kind] || TOAST_ICONS.info}</span>
    <div class="toast-body"><span></span>${action?.href ? `<a class="button quiet sm" href="${escapeHtml(action.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(action.label)}</a>` : ''}</div>
    <button class="toast-close" type="button" aria-label="Cerrar aviso">×</button>
    <span class="toast-timer"></span>`;
  element.querySelector('.toast-body span').textContent = message;
  let gone = false;
  const dismiss = () => {
    if (gone) return;
    gone = true;
    element.classList.add('leaving');
    setTimeout(() => element.remove(), 230);
  };
  element.querySelector('.toast-close').addEventListener('click', dismiss);
  element.querySelector('.toast-timer').addEventListener('animationend', dismiss);
  stack.append(element);
  while (stack.children.length > 3) stack.firstElementChild.remove();
}

// --------------------------------------------------------------------
// Diálogos propios
//
// El navegador muestra sus confirm() y prompt() con el dominio del
// alojamiento y sin ningún estilo. Estos usan <dialog>, que es accesible
// de serie (foco atrapado, Escape cierra) y se ve como el resto del panel.
// --------------------------------------------------------------------

function closeDialog(dialog, value) {
  dialog.close(value);
}

function openDialog({ title, message, confirmLabel = 'Aceptar', cancelLabel = 'Cancelar', danger = false, input = null }) {
  const dialog = $('#app-dialog');
  const field = $('#app-dialog-field');
  const control = $('#app-dialog-input');

  $('#app-dialog-title').textContent = title;
  $('#app-dialog-message').textContent = message || '';
  $('#app-dialog-message').hidden = !message;
  $('#app-dialog-confirm').textContent = confirmLabel;
  // Un aviso informativo no necesita «Cancelar»: solo se lee y se cierra.
  $('#app-dialog-cancel').hidden = !cancelLabel;
  if (cancelLabel) $('#app-dialog-cancel').textContent = cancelLabel;
  dialog.classList.toggle('danger', danger);

  if (input) {
    field.hidden = false;
    $('#app-dialog-label').textContent = input.label || '';
    control.value = input.value || '';
    control.placeholder = input.placeholder || '';
  } else {
    field.hidden = true;
    control.value = '';
  }

  return new Promise(resolve => {
    const onClose = () => {
      dialog.removeEventListener('close', onClose);
      const accepted = dialog.returnValue === 'confirm';
      resolve(input ? (accepted ? control.value.trim() : null) : accepted);
    };
    dialog.addEventListener('close', onClose);
    dialog.returnValue = 'cancel';
    dialog.showModal();
    (input ? control : $('#app-dialog-confirm')).focus();
  });
}

// Sustitutos directos de confirm() y prompt().
const confirmDialog = options => openDialog({ confirmLabel: 'Sí, continuar', ...options });
const promptDialog = options => openDialog({ confirmLabel: 'Guardar', ...options, input: options.input || { label: options.label || '' } });

async function api(path, options = {}) {
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const method = options.method || 'GET';
  if (state.session?.csrfToken && !['GET', 'HEAD'].includes(method)) {
    headers['X-CSRF-Token'] = state.session.csrfToken;
  }

  let response;
  try {
    response = await fetch(`/api/web${path}`, { ...options, headers });
  } catch {
    throw new Error('No se pudo contactar con Vesper. Puede estar reiniciando.');
  }

  const payload = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) showLogin();
    // El servidor de pruebas recibe además el detalle técnico del fallo.
    throw new Error([payload?.error || 'No se pudo completar. Inténtalo de nuevo.', payload?.detail ? `Detalle técnico: ${payload.detail}` : ''].filter(Boolean).join(' · '));
  }
  return payload;
}

/* ---------------------------------------------------------------- */
/* Color: paleta de Aetheris; el servidor solo tiñe su insignia      */
/* ---------------------------------------------------------------- */

function parseHex(value) {
  const hex = String(value || '').trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16)
  };
}

// El tema es una preferencia TUYA, no del servidor. Antes el panel se ponía
// claro u oscuro según el color del servidor que estuvieras configurando: al
// saltar entre uno y otro la pantalla cambiaba de blanco a negro, y con más
// servidores eso sería insoportable. Ahora eliges claro, oscuro o «el del
// sistema», y se queda así en todos.
const THEME_KEY = 'vesper.tema';
const THEMES = ['auto', 'claro', 'oscuro'];

function storedTheme() {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return THEMES.includes(value) ? value : 'auto';
  } catch {
    // Navegación privada o almacenamiento bloqueado: se usa el del sistema.
    return 'auto';
  }
}

function saveTheme(theme) {
  state.theme = THEMES.includes(theme) ? theme : 'auto';
  try {
    localStorage.setItem(THEME_KEY, state.theme);
  } catch {
    // Que no se pueda recordar no impide aplicarlo ahora.
  }
  applyTheme();
}

function systemPrefersLight() {
  return window.matchMedia?.('(prefers-color-scheme: light)')?.matches ?? false;
}

function effectiveMode() {
  // La pantalla de entrada va siempre en oscuro: tiene su propia ilustración
  // de fondo y en claro no hay forma de que quede bien. El tema que elija cada
  // uno empieza a contar una vez dentro.
  if (!document.querySelector('#login-view')?.hidden) return 'dark';
  if (state.theme === 'claro') return 'light';
  if (state.theme === 'oscuro') return 'dark';
  return systemPrefersLight() ? 'light' : 'dark';
}

function applyTheme() {
  const root = document.documentElement;
  const profile = state.data?.config?.profile || {};

  // El panel lleva la paleta de Aetheris (en styles.css). El color de cada
  // servidor ya no lo repinta entero: solo tiñe su insignia, para que se
  // reconozca de un vistazo dónde estás. Los miembros no reciben la
  // configuración, así que para ellos sale de la identidad del bot.
  const accentHex = profile.primaryColor || state.data?.identity?.accent || '#A49BD6';
  root.style.setProperty('--guild-accent', parseHex(accentHex) ? accentHex : '#A49BD6');

  const mode = effectiveMode();
  document.body.dataset.mode = mode;
  document.body.dataset.theme = state.theme;

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', mode === 'light' ? '#E9E6F3' : '#0C0B12');

  document.querySelectorAll('[data-theme-option]').forEach(button => {
    const active = button.dataset.themeOption === state.theme;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function bindTheme() {
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-theme-option]');
    if (button) saveTheme(button.dataset.themeOption);
  });
  // Si está en «auto» y el sistema cambia de claro a oscuro, el panel sigue.
  window.matchMedia?.('(prefers-color-scheme: light)')?.addEventListener?.('change', () => {
    if (state.theme === 'auto') applyTheme();
  });
}

/* ---------------------------------------------------------------- */
/* Piezas de interfaz reutilizables                                  */
/* ---------------------------------------------------------------- */

function avatarMarkup(url, fallbackText = 'V', className = 'avatar') {
  const initial = escapeHtml(String(fallbackText || 'V').trim().slice(0, 1).toUpperCase());
  return url
    ? `<span class="${className}"><img src="${escapeHtml(url)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`
    : `<span class="${className}">${initial}</span>`;
}

function selectOptions(items, selected, emptyLabel = 'Sin configurar') {
  const current = String(selected ?? '');
  const options = (items || []).map(item => {
    const baseLabel = item.parent ? `${item.parent} / ${item.name}` : item.name;
    const blocked = item.sendable === false;
    const label = blocked ? `${baseLabel} · faltan permisos` : baseLabel;
    return `<option value="${escapeHtml(item.id)}"${String(item.id) === current ? ' selected' : ''}${blocked ? ' disabled' : ''}>${escapeHtml(label)}</option>`;
  }).join('');
  return `<option value="">${escapeHtml(emptyLabel)}</option>${options}`;
}

function multiOptions(items, selected = []) {
  const chosen = new Set((selected || []).map(String));
  return (items || [])
    .map(item => `<option value="${escapeHtml(item.id)}"${chosen.has(String(item.id)) ? ' selected' : ''}>${escapeHtml(item.name)}</option>`)
    .join('');
}

// Elegir varias cosas sin Ctrl+clic. Se ven como fichas que se quitan con la
// «×» y se añaden desde un desplegable. Por debajo mantiene el mismo
// <select multiple> de antes, oculto, así que todo lo que leía sus valores
// sigue leyéndolos igual.
function multiPicker(id, items, selected = [], { addLabel = 'Añadir', empty = 'Ninguno todavía.' } = {}) {
  return `
    <div class="chip-picker" data-picker="${escapeHtml(id)}" data-empty="${escapeHtml(empty)}">
      <div class="chip-list" data-picker-list></div>
      <div class="chip-add">
        <select data-picker-add aria-label="${escapeHtml(addLabel)}"></select>
        <button class="button quiet sm" type="button" data-picker-button>${escapeHtml(addLabel)}</button>
      </div>
      <select id="${escapeHtml(id)}" multiple hidden tabindex="-1" aria-hidden="true">${multiOptions(items, selected)}</select>
    </div>`;
}

function bindMultiPickers(root) {
  root.querySelectorAll('[data-picker]').forEach(picker => {
    const store = picker.querySelector('select[multiple]');
    const list = picker.querySelector('[data-picker-list]');
    const add = picker.querySelector('[data-picker-add]');
    const button = picker.querySelector('[data-picker-button]');
    if (!store || !list || !add) return;

    const pintar = () => {
      const puestos = [...store.options].filter(option => option.selected);
      const libres = [...store.options].filter(option => !option.selected);

      list.innerHTML = puestos.length
        ? puestos.map(option => `
            <span class="chip">${escapeHtml(option.textContent)}
              <button type="button" data-picker-remove="${escapeHtml(option.value)}" aria-label="Quitar ${escapeHtml(option.textContent)}">×</button>
            </span>`).join('')
        : `<span class="chip-empty">${escapeHtml(picker.dataset.empty || '')}</span>`;

      add.innerHTML = libres.map(option =>
        `<option value="${escapeHtml(option.value)}">${escapeHtml(option.textContent)}</option>`).join('');
      const sinNada = libres.length === 0;
      add.disabled = sinNada;
      if (button) button.disabled = sinNada;
      if (sinNada) add.innerHTML = '<option>No queda ninguno por añadir</option>';

      list.querySelectorAll('[data-picker-remove]').forEach(quitar => {
        quitar.addEventListener('click', () => cambiar(quitar.dataset.pickerRemove, false));
      });
    };

    const cambiar = (valor, puesto) => {
      const option = [...store.options].find(candidate => candidate.value === valor);
      if (!option) return;
      option.selected = puesto;
      store.dispatchEvent(new Event('change', { bubbles: true }));
      pintar();
    };

    button?.addEventListener('click', () => { if (add.value) cambiar(add.value, true); });
    pintar();
  });
}

function selectedValues(select) {
  return select ? [...select.selectedOptions].map(option => option.value).filter(Boolean) : [];
}

// `ayuda` es el texto que se esconde tras el «?». Va aparte de `description`
// porque la descripción se escapa: si se le incrustaba el botón, el usuario
// veía el HTML en crudo en mitad de la tarjeta.
// El bot se presenta con otro nombre en algunos servidores (AnkeBot en
// Ankerie Dimension). Los textos del panel usan ese nombre. Se quitan los
// caracteres de HTML para poder meterlo tal cual en cualquier plantilla.
function botLabel() {
  return String(state.data?.identity?.webhook?.name || 'Vesper').replace(/[<>&"'`]/g, '') || 'Vesper';
}

function card({ eyebrow, title, description, ayuda = '', actions = '', body, id = '' }) {
  return `
    <section class="card"${id ? ` id="${id}"` : ''}>
      <div class="card-head">
        <div>
          ${eyebrow ? `<p class="eyebrow">${escapeHtml(eyebrow)}</p>` : ''}
          <h2>${escapeHtml(title)}</h2>
          ${description || ayuda ? `<p>${escapeHtml(description || '')}${help(ayuda)}</p>` : ''}
        </div>
        ${actions ? `<div class="card-actions">${actions}</div>` : ''}
      </div>
      ${body}
    </section>`;
}

// Aviso de módulo apagado con el interruptor al lado. Antes mandaba a buscar
// «Módulos y permisos», una pantalla que en el menú se llama de otra forma.
function moduleOffCallout(key, title, detail) {
  return `
    <div class="callout warn callout-action">
      <div><strong>${escapeHtml(title)}</strong><span>${escapeHtml(detail)}</span></div>
      <button class="button sm" type="button" data-enable-module="${escapeHtml(key)}">Activar ahora</button>
    </div>`;
}

// De dónde sale el audio y si YouTube está bloqueando al alojamiento.
const SOURCE_NAMES = { youtube: 'YouTube', soundcloud: 'SoundCloud', audius: 'Audius' };
function musicSourcesCallout(sources) {
  if (!sources) return '';
  const order = (sources.order || []).map(key => SOURCE_NAMES[key] || key).join(' → ');
  const extras = [sources.cookies ? 'cookies de YouTube' : null, sources.proxy ? 'proxy' : null].filter(Boolean);
  const blocked = sources.youtubeBlocked
    ? ` YouTube no responde ahora mismo: hasta las ${new Date(sources.youtubeBlockedUntil).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false })} las canciones salen de la siguiente fuente.`
    : '';
  return `
    <div class="callout ${sources.youtubeBlocked ? 'warn' : 'info'}">
      <strong>Fuentes de audio: ${escapeHtml(order)}</strong>
      <span>Se usa la primera que responda; si una falla, la siguiente toma el relevo.${escapeHtml(blocked)}${extras.length ? ` Configurado: ${escapeHtml(extras.join(' y '))}.` : ''} En Discord, /musica diagnostico prueba cada una.</span>
    </div>`;
}

function emptyBlock(title, detail) {
  return `<div class="empty"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(detail)}</span></div>`;
}

function formActions(label, extra = '') {
  return `<div class="form-actions"><button class="button" type="submit">${escapeHtml(label)}</button>${extra}<span class="dirty-flag" hidden>Cambios sin guardar</span></div>`;
}

function summaryRow(label, value) {
  return `<div class="summary-row"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(value)}</span></div>`;
}

/* ---------------------------------------------------------------- */
/* Etiquetas de dominio                                              */
/* ---------------------------------------------------------------- */

const MODULES = {
  tiktok: ['Avisos de TikTok', 'Publica cuando una cuenta empieza directo o sube un video.'],
  twitch: ['Avisos de Twitch', 'Publica cuando un streamer empieza directo.'],
  youtube: ['Avisos de YouTube', 'Publica directos, videos y Shorts de los canales seguidos.'],
  welcome: ['Mensaje de bienvenida', 'Saluda a quien entra al servidor.'],
  goodbye: ['Mensaje de despedida', 'Se despide de quien se va.'],
  logs: ['Registro de eventos', 'Anota entradas, salidas, ediciones, baneos y cambios de canal.'],
  boosts: ['Agradecimiento por boosts', 'Publica un mensaje cuando alguien mejora el servidor con Nitro.'],
  deals: ['Ofertas de juegos', 'Avisa de juegos gratis de Epic, rebajas de Steam y sorteos de llaves.'],
  music: ['Reproductor de música', 'Habilita /musica y la reproducción en canales de voz.'],
  tempvoice: ['Canales de voz temporales', 'Crea una sala privada al entrar al canal generador y la borra al quedar vacía.'],
  moderation: ['Moderación automática', 'Filtra enlaces, invitaciones, menciones y mensajes repetidos.'],
  tickets: ['Tickets de soporte', 'Panel de tickets con categoría y transcripciones.'],
  suggestions: ['Buzón de sugerencias', 'Habilita /sugerir y su revisión desde el panel.'],
  selfroles: ['Autorroles', 'Panel donde los miembros eligen sus propios roles.'],
  starboard: ['Mensajes destacados', 'Destaca mensajes que superan un número de reacciones.']
};

const PLAN_FEATURE_LABELS = {
  embeds: 'Editar mensajes y embeds',
  messageThemes: 'Paquetes de mensajes',
  branding: 'Nombre y logo del bot',
  profile: 'Identidad propia del bot',
  discordPanel: 'Panel dentro de Discord'
};
const moduleLabel = key => MODULES[key]?.[0] || PLAN_FEATURE_LABELS[key] || key;
const moduleHint = key => MODULES[key]?.[1] || '';

const EMBED_KINDS = { welcome: 'Bienvenida', goodbye: 'Despedida' };

const VARIABLES = [
  ['{user}', 'menciona al miembro'],
  ['{username}', 'su nombre de usuario'],
  ['{displayName}', 'su apodo en el servidor'],
  ['{server}', 'nombre del servidor'],
  ['{memberCount}', 'total de miembros']
];

const TIER_LABELS = {
  primary_main: 'Main principal',
  themed_main: 'Main temático',
  satellite: 'Satélite',
  external: 'No aprobado'
};

const STATUS_LABELS = { active: 'Activo', resolved: 'Resuelto', revoked: 'Revocado' };
const ACTION_LABELS = { warning: 'Advertencia', timeout: 'Aislamiento', filter: 'Filtro automático' };
// Lo que se hizo desde el panel, en palabras.
const AUDIT_LABELS = {
  'config.update': 'Cambió la configuración',
  'config.messageTheme': 'Aplicó un paquete de mensajes',
  'fixedPanel.publish': 'Publicó un panel con botones',
  'fixedPanel.remove': 'Quitó un panel con botones',
  'plan.update': 'Cambió el plan',
  'customEmbed.send': 'Envió una publicación',
  'customEmbed.edit': 'Editó una publicación',
  'customEmbed.delete': 'Borró una publicación',
  'social.add': 'Añadió una cuenta que avisar',
  'social.remove': 'Quitó una cuenta que avisar',
  'suggestion.approved': 'Aprobó una sugerencia',
  'suggestion.rejected': 'Rechazó una sugerencia',
  'suggestion.open': 'Reabrió una sugerencia',
  'case.note': 'Añadió una nota a un caso'
};
function auditLabel(action) {
  if (AUDIT_LABELS[action]) return AUDIT_LABELS[action];
  if (/^community\..+\.publish$/.test(action)) return 'Publicó un panel de comunidad';
  if (action.startsWith('case.')) return 'Actualizó un caso de moderación';
  return 'Cambió un ajuste';
}
const AUDIT_TARGETS = { 'music-controller': 'Controlador de música', 'tempvoice-interface': 'Interfaz de salas' };
// Qué parte se tocó, en palabras del panel y no con el nombre interno del ajuste.
const AUDIT_AREAS = {
  general: 'Canales', profile: 'Apariencia', branding: 'Nombre y logo', embeds: 'Mensajes', alerts: 'Registros',
  features: 'Funciones', moderation: 'Moderación', music: 'Música', tempVoice: 'Salas temporales', community: 'Comunidad',
  tiktok: 'TikTok', twitch: 'Twitch', youtube: 'YouTube', deals: 'Juegos gratis', permissions: 'Permisos', dashboard: 'Panel'
};
const SOCIAL_NAMES = { tiktok: 'TikTok', twitch: 'Twitch', youtube: 'YouTube' };
function auditWhere(item) {
  if (AUDIT_TARGETS[item.metadata?.panel]) return AUDIT_TARGETS[item.metadata.panel];
  if (item.action.startsWith('social.')) return SOCIAL_NAMES[String(item.target || '').split(':')[0]] || '—';
  if (item.action.startsWith('case.') && item.target) return `Caso ${item.target}`;
  return item.metadata?.theme || auditAreas(item.metadata?.fields) || '—';
}
const auditAreas = fields => [...new Set((fields || []).map(field => AUDIT_AREAS[String(field).split('.')[0]] || 'Otros ajustes'))].join(', ');
const SUGGESTION_LABELS = { open: 'Pendiente', approved: 'Aprobada', rejected: 'Rechazada' };

/* ---------------------------------------------------------------- */
/* Vista previa estilo Discord                                       */
/* ---------------------------------------------------------------- */

// Render mínimo de Markdown para la vista previa. Se escapa PRIMERO y luego se
// aplican las marcas, así nada de lo que escriba el usuario puede inyectar HTML.
// Espaciado como en Discord: un título (#, ##, ###) ya es un bloque, así que
// Discord se come la línea en blanco que lo sigue y el texto siguiente queda
// pegado debajo. Las líneas de bloque tampoco llevan salto extra.
function discordLines(value) {
  const lines = String(value ?? '').split('\n');
  return lines.filter((line, index) => !(line === '' && index > 0 && /^#{1,3} /.test(lines[index - 1])));
}

function renderMarkdown(value, { mentions = true } = {}) {
  const BLOCK = /^<span class="md-(h1|h2|h3|small|quote|bullet)/;
  const html = discordLines(escapeHtml(value ?? ''))
    .map(line => {
      if (line.startsWith('-# ')) return `<span class="md-small">${line.slice(3)}</span>`;
      if (line.startsWith('### ')) return `<span class="md-h3">${line.slice(4)}</span>`;
      if (line.startsWith('## ')) return `<span class="md-h2">${line.slice(3)}</span>`;
      if (line.startsWith('# ')) return `<span class="md-h1">${line.slice(2)}</span>`;
      if (line.startsWith('&gt;&gt;&gt; ')) return `<span class="md-quote">${line.slice(12)}</span>`;
      if (line.startsWith('&gt; ')) return `<span class="md-quote">${line.slice(5)}</span>`;
      if (/^[-*] /.test(line)) return `<span class="md-bullet">${line.slice(2)}</span>`;
      if (/^\d+\. /.test(line)) return `<span class="md-bullet ordered">${line}</span>`;
      return line;
    })
    .map((line, index, all) => (index < all.length - 1 && !BLOCK.test(line) ? `${line}<br>` : line))
    .join('')
    .replace(/```([\s\S]+?)```/g, '<code class="md-block">$1</code>')
    .replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<u>$1</u>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\|\|([^|]+)\|\|/g, '<span class="md-spoiler">$1</span>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<span class="md-link">$1</span>');

  // Discord solo convierte las menciones en el cuerpo. En el título y el pie
  // de un embed clásico sale texto normal, así que la vista previa tampoco
  // debe pintarlas como una mención: enseñaría algo que no va a pasar.
  return mentions ? html.replace(/(@[\w-]+)/g, '<span class="md-mention">$1</span>') : html;
}

// Valores de ejemplo para la vista previa. Cubren todas las variables del
// catálogo para que ningún marcador se quede sin sustituir en pantalla.
const SAMPLE = {
  userId: '123456789012345678',
  executor: 'Yojan',
  channel: '#general',
  channelName: 'general',
  role: '@Miembro',
  roleName: 'Miembro',
  roleId: '987654321098765432',
  roles: '@Miembro, @Avisos',
  before: 'texto anterior',
  after: 'texto nuevo',
  content: 'contenido del mensaje',
  reason: 'enlace no permitido',
  case: 'A1B2C3',
  until: '12 de enero a las 18:00',
  from: '#voz-1',
  to: '#voz-2',
  creator: 'AnkerieDimension',
  title: 'Título de la publicación',
  url: 'https://ejemplo.com/publicacion',
  game: 'Just Chatting',
  viewers: '128',
  views: '4.320',
  count: '25',
  type: 'Texto',
  thread: '#dudas',
  threadName: 'dudas',
  owner: 'Yojan',
  boostCount: '14',
  boostLevel: '3',
  previousLevel: '2',
  discount: '75',
  price: '4,99 €',
  originalPrice: '19,99 €',
  endsAt: 'el 30 de enero',
  worth: '14,99 €',
  platforms: 'PC, Steam',
  store: 'Epic Games',
  platform: 'Twitch',
  author: 'Joji',
  duration: '3:29',
  requester: '@Yojan',
  source: 'SoundCloud',
  volume: '50',
  queue: '2',
  loop: '',
  generator: '#➕ Crear sala',
  assets: `${location.origin}/panel/assets`
};

// `plain` imita lo que hace el bot en los huecos donde Discord no convierte
// menciones: usa el nombre en vez del enlace al perfil.
const SAMPLE_PLAIN = { executor: '@Yojan' };

// Lo que alguien escribe a mano creyendo que es un marcador («@usuario»,
// «@nuevo-miembro»…) el bot lo cambia por la mención de verdad. La vista
// previa hace lo mismo para enseñar lo que se va a publicar.
const LITERAL_USER = /(^|[\s(¡¿"'«*_~>])@(usuario|user|miembro|member|nuevo[-_ ]?miembro|new[-_ ]?member|nombre)(?![\w-])/giu;
const LITERAL_SERVER = /(^|[\s(¡¿"'«*_~>])@(servidor|server)(?![\w-])/giu;
function literalPlaceholders(text) {
  return String(text ?? '')
    .replace(LITERAL_USER, (_, before) => `${before}{user}`)
    .replace(LITERAL_SERVER, (_, before) => `${before}{server}`);
}

// En la vista previa, la persona del mensaje eres tú: así se ve una mención
// real y no un nombre de ejemplo que dé ganas de copiar.
function previewPerson() {
  const discord = state.session?.user?.discord;
  return discord?.globalName || discord?.username || state.session?.user?.google?.name?.split(' ')[0] || 'Miembro';
}

function sampleValues(text, { plain = false } = {}) {
  const guild = state.data?.guild;
  const person = previewPerson();
  return literalPlaceholders(text).replace(/\{(\w+)\}/g, (match, name) => {
    if (name === 'server') return guild?.name || 'tu servidor';
    if (name === 'memberCount') return formatNumber(guild?.memberCount ?? 0);
    if (name === 'user') return `@${person}`;
    if (['username', 'displayName', 'userTag', 'handle', 'ownerName'].includes(name)) return person;
    if (plain && Object.hasOwn(SAMPLE_PLAIN, name)) return SAMPLE_PLAIN[name];
    // Igual que en Discord: una variable sin dato se queda en blanco.
    return Object.hasOwn(SAMPLE, name) ? SAMPLE[name] : '';
  });
}

// El título, el autor y el pie del embed clásico no admiten «#» ni «-#».
function classicLine(text, { plain = false } = {}) {
  let line = String(text ?? '').split('\n').map(part => part.replace(/^\s*(?:-#|#{1,3})\s+/, '')).join(plain ? ' ' : '\n');
  if (plain) line = line.replace(/\*\*|__|~~|\|\||`/g, '');
  return line.trim();
}

// Cabecera del mensaje: el autor que verá un miembro. Usa la identidad efectiva
// que calcula el backend (perfil → branding → cuenta del bot).
function messageHeaderMarkup({ name, avatar }) {
  return `
    ${avatarMarkup(avatar, name, 'discord-avatar')}
    <div class="discord-body">
      <div class="discord-author">
        <strong>${escapeHtml(name)}</strong>
        <span class="discord-tag" title="App verificada"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.4 6.6 11.4 12.6 4.9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>APP</span>
        <span class="discord-time">hoy a las 14:32</span>
      </div>`;
}

function embedPreviewMarkup(values, options) {
  const {
    componentsV2 = false,
    memberAvatar = null,
    authorIcon = null,
    thumbnailUrl = null,
    footerIcon = null
  } = options;
  // El contenedor V2 sí convierte menciones en todas sus piezas; el embed
  // clásico, solo en el cuerpo.
  const title = componentsV2 ? sampleValues(values.title) : classicLine(sampleValues(values.title, { plain: true }));
  const message = sampleValues(values.message);
  const footer = componentsV2 ? sampleValues(values.footer) : classicLine(sampleValues(values.footer, { plain: true }), { plain: true });

  // Los recuadros que publica el aviso cuando nadie ha escrito un cuerpo
  // propio. Se pintan con datos de ejemplo para que la vista previa enseñe el
  // mensaje tal y como va a salir, y no una nota diciendo que hay campos.
  const fields = (values.fields || []).length
    ? `<div class="embed-fields">${values.fields.map(field => {
        const normalized = Array.isArray(field)
          ? { name: field[0], value: field[1], inline: false }
          : field;
        return `
        <div class="embed-field${normalized.inline ? ' inline' : ''}">
          <span class="embed-field-name">${escapeHtml(sampleValues(normalized.name))}</span>
          <span class="embed-field-value">${renderMarkdown(sampleValues(normalized.value))}</span>
        </div>`;
      }).join('')}</div>`
    : '';

  const thumbSource = thumbnailUrl || memberAvatar;
  const thumb = !componentsV2 && values.thumbnail && values.showThumb
    ? `<div class="embed-thumb">${thumbSource ? `<img src="${escapeHtml(thumbSource)}" alt="">` : '👤'}</div>`
    : '';

  // La fila de autor: foto pequeña y nombre de quien provocó el aviso. Es lo
  // primero que se ve en Discord, así que también va primero aquí.
  const author = values.author
    ? (componentsV2
      ? `<div class="embed-subtext">${escapeHtml(sampleValues(values.author, { plain: true }))}</div>`
      : `<div class="embed-author">${authorIcon || memberAvatar
        ? `<img src="${escapeHtml(authorIcon || memberAvatar)}" alt="">`
        : '<span class="embed-author-dot" aria-hidden="true"></span>'}<span>${escapeHtml(classicLine(sampleValues(values.author, { plain: true }), { plain: true }))}</span></div>`)
    : '';

  const image = values.image
    ? `<img class="embed-image" src="${escapeHtml(values.image)}" alt="" loading="lazy" referrerpolicy="no-referrer"
         data-fallback="La imagen no se pudo cargar. Comprueba que la URL sea pública y HTTPS.">`
    : '';

  // En el contenedor V2 el pie no es una pieza propia: se publica como texto
  // pequeño dentro del bloque, que es su equivalente exacto en Discord.
  const footerRow = footer
    ? (componentsV2
      ? `<div class="embed-subtext">${escapeHtml(footer)}</div>`
      : `<div class="embed-footer">${footerIcon ? `<img src="${escapeHtml(footerIcon)}" alt="">` : ''}<span>${escapeHtml(footer)}${values.timestamp ? ' · hoy a las 14:32' : ''}</span></div>`)
    : '';

  return `
    <div class="embed-preview${componentsV2 ? ' v2' : ''}">
      <div class="embed-top">
        <div class="embed-text">
          ${author}
          <div class="embed-title">${componentsV2 ? renderMarkdown(title) : escapeHtml(title)}</div>
          ${componentsV2 ? '<div class="embed-divider"></div>' : ''}
          ${message ? `<div class="embed-desc">${renderMarkdown(message)}</div>` : ''}
          ${fields}
        </div>
        ${thumb}
      </div>
      ${image}
      ${footerRow}
    </div>`;
}

// Los botones que el bot mete dentro del bloque en los mensajes fijos. Solo
// sirven para la vista previa: se pintan como en Discord, sin acción.
const FIXED_BUTTONS = {
  music: [
    [['🔉', 'Bajar'], ['⏮️', 'Anterior'], ['⏸️', 'Pausar', 'success'], ['⏭️', 'Saltar'], ['🔊', 'Subir']],
    [['🔀', 'Mezclar'], ['🔁', 'Bucle'], ['⏹️', 'Detener', 'danger'], ['📜', 'Cola'], ['🧭', 'Panel', 'link']]
  ],
  tempvoice: [
    [['✏️', 'Nombre'], ['👥', 'Límite'], ['🛡️', 'Privacidad'], ['💬', 'Chat'], ['🌐', 'Región']],
    [['✅', 'Permitir'], ['➖', 'Quitar'], ['📨', 'Invitar'], ['👢', 'Expulsar'], ['ℹ️', 'Info']],
    [['⛔', 'Bloquear'], ['♻️', 'Desbloquear'], ['👑', 'Reclamar'], ['🔁', 'Transferir'], ['🗑️', 'Eliminar', 'danger']]
  ]
};

// En Discord el bot traduce estos botones al idioma del servidor (mismo
// diccionario que src/i18n/en.json); la vista previa hace lo mismo.
const FIXED_BUTTONS_EN = {
  Bajar: 'Lower', Anterior: 'Previous', Pausar: 'Pause', Saltar: 'Skip', Subir: 'Louder',
  Mezclar: 'Shuffle', Bucle: 'Loop', Detener: 'Stop', Cola: 'Queue',
  Nombre: 'Name', 'Límite': 'Limit', Privacidad: 'Privacy', 'Región': 'Region',
  Permitir: 'Allow', Quitar: 'Remove', Invitar: 'Invite', Expulsar: 'Kick',
  Bloquear: 'Lock', Desbloquear: 'Unlock', Reclamar: 'Claim', Transferir: 'Transfer', Eliminar: 'Delete'
};

function fixedButtonLabel(label) {
  return state.data?.config?.general?.language === 'en' ? (FIXED_BUTTONS_EN[label] || label) : label;
}

function fixedButtonsKind(kind) {
  if (/^music_/.test(kind)) return 'music';
  if (/^tempvoice_/.test(kind)) return 'tempvoice';
  return null;
}

function fixedButtonsMarkup(kind) {
  const rows = FIXED_BUTTONS[fixedButtonsKind(kind)];
  if (!rows) return '';
  // En espera no suena nada: Discord enseña los controles apagados.
  const idle = kind === 'music_controller';
  return `<div class="embed-divider"></div><div class="v2-buttons" aria-hidden="true">${rows.map(row => `
    <div class="v2-row">${row.map(([emoji, spanish, style = '']) => {
      const label = fixedButtonLabel(spanish);
      const off = idle && style !== 'link';
      const shown = off ? '' : style;
      return `<span class="v2-button ${shown}${off ? ' off' : ''}" title="${escapeHtml(label)}"><span>${emoji}</span><em>${escapeHtml(label)}${style === 'link' ? ' ↗' : ''}</em></span>`;
    }).join('')}</div>`).join('')}</div>`;
}

// Mete los botones al final del bloque V2 que pinta embedPreviewMarkup.
function withFixedButtons(markup, kind) {
  const buttons = fixedButtonsMarkup(kind);
  return buttons ? markup.replace(/<\/div>\s*$/, `${buttons}</div>`) : markup;
}

// Si una imagen remota falla, se sustituye por una nota explicativa en vez de
// dejar el icono roto del navegador, que no dice nada al usuario.
function wireImageFallbacks(root) {
  root.querySelectorAll('img[data-fallback]').forEach(image => {
    image.addEventListener('error', () => {
      const note = document.createElement('div');
      note.className = 'embed-image-fallback';
      note.textContent = image.dataset.fallback;
      image.replaceWith(note);
    }, { once: true });
  });
}

/* ---------------------------------------------------------------- */
/* Secciones                                                         */
/* ---------------------------------------------------------------- */

// La navegación está ordenada por LO QUE QUIERES HACER, no por cómo está
// hecho el bot por dentro. Nadie entra al panel pensando «voy a configurar el
// módulo de logs»: entra pensando «quiero saber quién borra mensajes».
const SECTIONS = [
  {
    id: 'inicio', group: 'Tu servidor', icon: '◉', label: 'Inicio',
    title: 'Panel del servidor',
    hint: ''
  },
  {
    id: 'apariencia', group: 'Tu servidor', icon: '✦', label: 'Apariencia',
    title: 'Apariencia',
    hint: 'Nombre, avatar y color del bot.',
    needs: 'configure',
    feature: 'branding',
    keywords: ['identidad', 'nombre', 'avatar', 'color', 'marca', 'branding', 'apodo', 'tema']
  },

  {
    id: 'bienvenidas', group: 'Cuando pasa algo', icon: '✉', label: 'Entradas y salidas',
    title: 'Entradas y salidas',
    hint: 'Bienvenida, despedida y boosts.',
    needs: 'configure',
    keywords: ['bienvenida', 'despedida', 'boost', 'nitro', 'entrar', 'salir', 'saludo']
  },
  {
    id: 'registros', group: 'Cuando pasa algo', icon: '☰', label: 'Registros',
    title: 'Registros',
    hint: 'Qué se anota y en qué canal.',
    needs: 'configure',
    keywords: ['logs', 'registro', 'auditoría', 'canal', 'avisos', 'apagar', 'encender', 'mención', 'ping']
  },
  {
    id: 'avisos', group: 'Cuando pasa algo', icon: '◎', label: 'Avisos de redes',
    title: 'Avisos de redes',
    hint: 'A quién vigilar y dónde avisar.',
    needs: 'social',
    feature: 'youtube',
    keywords: ['twitch', 'youtube', 'tiktok', 'directo', 'stream', 'video', 'short', 'notificación']
  },
  {
    id: 'ofertas', group: 'Cuando pasa algo', icon: '◈', label: 'Juegos gratis',
    title: 'Juegos gratis',
    hint: 'Epic, Steam y sorteos.',
    needs: 'configure',
    feature: 'deals',
    keywords: ['epic', 'steam', 'gratis', 'oferta', 'rebaja', 'sorteo', 'giveaway', 'juego']
  },

  {
    id: 'mensajes', group: 'Lo que dice', icon: '✎', label: 'Mensajes',
    title: 'Mensajes',
    hint: 'Lo que escribe el bot.',
    needs: 'configure',
    feature: 'embeds',
    keywords: ['embed', 'texto', 'editar', 'plantilla', 'formato', 'letra', 'símbolos', 'markdown', 'título']
  },
  {
    id: 'publicar', group: 'Lo que dice', icon: '➤', label: 'Crear publicación',
    title: 'Enviar un embed',
    hint: 'Diseña y publica en un canal.',
    needs: 'configure',
    keywords: ['enviar', 'publicar', 'embed', 'anuncio', 'botón', 'imagen', 'canal', 'mensaje manual']
  },

  {
    id: 'moderacion', group: 'Comunidad', icon: '⚖', label: 'Moderación',
    title: 'Moderación',
    hint: 'Filtros y sanciones.',
    keywords: ['filtro', 'baneo', 'aislar', 'sanción', 'caso', 'automod', 'enlaces', 'palabras']
  },
  {
    id: 'comunidad', group: 'Comunidad', icon: '☺', label: 'Comunidad',
    title: 'Comunidad',
    hint: 'Tickets, sugerencias, autorroles y destacados.',
    needs: 'configure',
    keywords: ['ticket', 'soporte', 'sugerencia', 'autorrol', 'selfrole', 'destacado', 'starboard']
  },
  {
    id: 'musica', group: 'Comunidad', icon: '♪', label: 'Música',
    title: 'Música',
    hint: 'Dónde suena y quién manda.',
    needs: 'configure',
    feature: 'music',
    keywords: ['música', 'canción', 'voz', 'cola', 'volumen', 'dj', 'reproducir']
  },
  {
    id: 'tempvoice', group: 'Comunidad', icon: '◌', label: 'Salas temporales',
    title: 'Canales de voz temporales',
    hint: 'Salas automáticas con propietario y controles.',
    needs: 'configure',
    keywords: ['tempvoice', 'temporal', 'voz', 'sala', 'privada', 'generador', 'canal']
  },

  {
    id: 'modulos', group: 'Ajustes', icon: '⚙', label: 'Permisos y plan',
    title: 'Permisos y plan',
    hint: 'Quién puede usar qué.',
    needs: 'configure',
    keywords: ['módulo', 'activar', 'desactivar', 'permiso', 'rol', 'moderador', 'dj']
  },
  {
    id: 'resumen', group: 'Ajustes', icon: '≡', label: 'Configuración',
    title: 'Configuración',
    hint: 'Qué está listo, qué falta y todo lo guardado.',
    needs: 'configure',
    keywords: ['todo', 'exportar', 'copia', 'json', 'resumen']
  },
  {
    id: 'auditoria', group: 'Ajustes', icon: '⏱', label: 'Historial',
    title: 'Historial',
    hint: 'Quién cambió qué.',
    needs: 'configure',
    keywords: ['auditoría', 'historial', 'quién', 'cambio']
  }
];

// Un miembro sin permisos de moderación solo ve sus propios casos: la
// sección se presenta así en vez de como «Moderación · Filtros y sanciones».
function sectionDisplay(section) {
  const data = state.data;
  if (section.id === 'moderacion' && data && !data.permissions?.moderate) {
    return { ...section, group: 'Tu cuenta', label: 'Mis casos', title: 'Mis casos', hint: 'Tu historial de moderación en este servidor.' };
  }
  if (section.id === 'inicio' && data && !data.permissions?.configure) {
    return { ...section, title: data.guild?.name || section.title, hint: 'Lo que puedes hacer en este servidor.' };
  }
  return section;
}

function sectionAllowed(section) {
  if (!section.needs) return true;
  return Boolean(state.data?.permissions?.[section.needs]);
}

// Las funciones de plan NO se esconden: se enseñan bloqueadas y explicadas.
// Esconderlas dejaría al administrador preguntándose por qué a él le falta una
// pantalla que otro sí tiene.
function sectionLocked(section) {
  const feature = section.feature;
  if (!feature) return null;
  const plan = state.data?.plan;
  if (!plan || !plan.locked?.includes(feature)) return null;
  return plan.mainOnlyFeatures?.includes(feature) ? 'main' : 'premium';
}

const FEATURE_LABELS = {
  tiktok: 'los avisos de TikTok',
  twitch: 'los avisos de Twitch',
  youtube: 'los avisos de redes',
  deals: 'las ofertas y juegos gratis',
  music: 'la música',
  embeds: 'la personalización de los mensajes',
  messageThemes: 'los paquetes de mensajes',
  branding: 'el nombre y el logo del bot',
  profile: 'la identidad propia del bot',
  discordPanel: 'el panel dentro de Discord'
};

// Por qué cada función de pago lo es, para no explicar la música al que
// intenta cambiar el logo.
const PREMIUM_REASON = {
  embeds: 'Escribir los textos y los embeds del bot a tu gusto es lo que lo convierte en «tu» bot, y por eso va en el plan premium. Sin plan, los mensajes salen con el texto de siempre.',
  messageThemes: 'Los paquetes de mensajes cambian todos los textos de una vez y van con la personalización, en el plan premium.',
  branding: 'Publicar con otro nombre y otro logo es parte de la personalización del plan premium. Sin plan, el bot publica con el nombre y el avatar de su cuenta de Discord.'
};

function lockedScreen(section, kind) {
  const nombre = FEATURE_LABELS[section.feature] || 'esta función';
  return kind === 'main'
    ? card({
      eyebrow: 'No disponible aquí',
      title: `Aquí no está ${nombre}`,
      description: 'Solo en los servidores principales.',
      ayuda: 'Esta función cambia el nombre y el avatar con los que el bot publica, o le ocupa un canal permanente. Se reserva a Embers Void y Ankerie Dimension. En los demás servidores Vesper publica con el nombre y el avatar de su cuenta de Discord.',
      body: ''
    })
    : card({
      eyebrow: 'Plan premium',
      title: `${nombre.charAt(0).toUpperCase()}${nombre.slice(1)} ${/^(los|las) | y /.test(nombre) ? 'necesitan' : 'necesita'} plan`,
      description: 'Disponible con el plan premium.',
      ayuda: PREMIUM_REASON[section.feature] || 'Vigilar redes, reproducir música y consultar tiendas obliga al bot a estar preguntando a todas horas. Eso consume procesador y cuota, y por eso va en el plan de pago. Todo lo que no cuesta nada tener encendido es gratis y lo seguirá siendo.',
      body: `
        <div class="locked-body">
          <p>Sin plan sigues teniendo:</p>
          <ul class="locked-list">
            <li>Bienvenidas, despedidas y boosts</li>
            <li>Registros</li>
            <li>Moderación</li>
            <li>Tickets, sugerencias y autorroles</li>
            <li>Salas de voz temporales</li>
          </ul>
          <p class="hint">Pídeselo al propietario del bot.</p>
        </div>`
    });
}

function currentSection() {
  return SECTIONS.find(section => section.id === state.section) || SECTIONS[0];
}

/* ---------------------------------------------------------------- */
/* Inicio                                                            */
/* ---------------------------------------------------------------- */

// Un servidor recién añadido no necesita trece pantallas: necesita que
// alguien le pregunte qué quiere y lo deje funcionando. Esto aparece solo
// mientras falte lo básico, y desaparece cuando ya está montado.
const PRIMEROS_PASOS = [
  {
    id: 'saludar',
    titulo: 'Saludar a quien entra',
    detalle: 'Un mensaje de bienvenida en el canal que elijas.',
    icono: '✉',
    section: 'bienvenidas',
    listo: config => Boolean(config.general?.welcomeChannel),
    modulo: 'welcome'
  },
  {
    id: 'anotar',
    titulo: 'Llevar un registro',
    detalle: 'Quién entra, quién sale, qué se borra y quién modera.',
    icono: '☰',
    section: 'registros',
    listo: config => Boolean(config.general?.logChannel),
    modulo: 'logs'
  },
  {
    id: 'avisar',
    titulo: 'Avisar de directos y videos',
    detalle: 'TikTok, Twitch y YouTube, en el canal que quieras.',
    icono: '◎',
    section: 'avisos',
    listo: config => ['tiktok', 'twitch', 'youtube'].some(red => (config[red]?.users?.length || 0) > 0)
  },
  {
    id: 'voz',
    titulo: 'Darle una voz propia',
    detalle: 'Elige un paquete de mensajes o escribe los tuyos.',
    icono: '✎',
    section: 'mensajes',
    listo: config => Object.keys(config.embeds || {}).length > 0
  },
  {
    id: 'moderar',
    titulo: 'Moderar solo',
    detalle: 'Filtros de enlaces, palabras y menciones.',
    icono: '⚖',
    section: 'moderacion',
    listo: config => Boolean(config.features?.moderation)
  }
];

function primerosPasos() {
  const config = state.data.config || {};
  return PRIMEROS_PASOS.map(paso => ({ ...paso, hecho: paso.listo(config) }))
    .filter(paso => SECTIONS.some(section => section.id === paso.section && sectionAllowed(section)));
}

function guiaInicioCard() {
  const pasos = primerosPasos();
  const hechos = pasos.filter(paso => paso.hecho).length;
  // Cuando ya está casi todo montado, esto estorba más que ayuda.
  if (!pasos.length || hechos >= pasos.length - 1) return '';

  return card({
    eyebrow: 'Empieza por aquí',
    title: `Pon ${botLabel()} en marcha · ${hechos} de ${pasos.length}`,
    description: 'Elige lo que quieras que haga. No hace falta configurarlo todo, ni hacerlo en orden.',
    body: `
      <div class="steps">
        ${pasos.map(paso => `
          <button type="button" class="step${paso.hecho ? ' done' : ''}" data-goto="${escapeHtml(paso.section)}">
            <span class="step-icon" aria-hidden="true">${paso.hecho ? '✓' : paso.icono}</span>
            <span class="step-body">
              <strong>${escapeHtml(paso.titulo)}</strong>
              <small>${escapeHtml(paso.hecho ? 'Ya está listo. Puedes entrar a afinarlo.' : paso.detalle)}</small>
            </span>
            <span class="step-go" aria-hidden="true">→</span>
          </button>`).join('')}
      </div>`
  });
}

// El inicio ya no es una vitrina de cifras: es una lista de cosas que hacer.
// Cada problema dice qué pasa, qué consecuencia tiene y lleva de un clic a la
// pantalla donde se arregla.
function healthIssues() {
  const data = state.data;
  const health = state.health || data.health || {};
  const config = data.config || {};
  const general = config.general || {};
  const features = config.features || {};
  const issues = [];

  if (!state.session.user.discord) {
    issues.push({
      level: 'warn',
      title: 'Tu cuenta de Discord no está vinculada',
      detail: 'Con solo Google puedes configurar, pero no moderar ni gestionar cuentas de redes.',
      action: null
    });
  }

  if (health.database && !health.database.connected) {
    issues.push({
      level: 'bad',
      title: 'La base de datos está desconectada',
      detail: `${botLabel()} no puede guardar ni leer la configuración mientras siga así. Suele arreglarse solo en unos minutos.`,
      action: null
    });
  }

  for (const monitor of health.monitors || []) {
    if (!monitor.disabledUntil) continue;
    issues.push({
      level: 'warn',
      title: `El monitor «${monitor.name}» está en pausa`,
      detail: `Falló varias veces seguidas. Se reanuda solo${formatDate(monitor.disabledUntil) ? ` el ${formatDate(monitor.disabledUntil)}` : ' en unos minutos'}.`,
      action: { section: 'avisos', label: 'Ver avisos de redes' }
    });
  }

  if (features.music && health.music && health.music.available === false) {
    issues.push({
      level: 'warn',
      title: 'El reproductor de música no está disponible',
      detail: health.music.reason || 'La música no está disponible ahora mismo. Inténtalo más tarde.',
      action: { section: 'musica', label: 'Ver música' }
    });
  }

  // Módulos encendidos que no llegan a ninguna parte: es el error de
  // configuración más habitual y el más difícil de detectar desde Discord.
  const sinCanal = [
    [features.welcome, general.welcomeChannel, 'La bienvenida está activa pero no hay canal elegido', 'bienvenidas'],
    [features.goodbye, general.goodbyeChannel, 'La despedida está activa pero no hay canal elegido', 'bienvenidas'],
    [features.logs, general.logChannel, 'Los registros están activos pero no hay canal elegido', 'registros'],
    [features.deals, config.deals?.channel, 'Las ofertas están activas pero no hay canal elegido', 'ofertas']
  ];
  for (const [enabled, channel, title, section] of sinCanal) {
    if (enabled && !channel) {
      issues.push({
        level: 'warn',
        title,
        detail: 'Está encendido, pero no se publica en ningún sitio.',
        action: { section, label: 'Elegir canal' }
      });
    }
  }

  const avisosSinCanal = (data.alerts || [])
    .flatMap(group => group.items)
    .filter(item => item.enabled && !item.effectiveChannelId).length;
  if (avisosSinCanal) {
    issues.push({
      level: 'warn',
      title: `${avisosSinCanal} ${avisosSinCanal === 1 ? 'aviso encendido no tiene' : 'avisos encendidos no tienen'} canal`,
      detail: 'Están activos pero no se ven en ninguna parte.',
      action: { section: 'registros', label: 'Revisar registros' }
    });
  }

  for (const platform of ['tiktok', 'twitch', 'youtube']) {
    const cuentas = config[platform]?.users?.length || 0;
    const canales = [config[platform]?.liveChannel, config[platform]?.videoChannel, config[platform]?.shortChannel].filter(Boolean).length;
    if (features[platform] && cuentas && !canales) {
      issues.push({
        level: 'warn',
        title: `Vigilas ${cuentas} ${cuentas === 1 ? 'cuenta' : 'cuentas'} de ${platform} sin canal de destino`,
        detail: `${botLabel()} comprueba si hay novedades, pero no tiene dónde anunciarlas.`,
        action: { section: 'avisos', label: 'Elegir canal' }
      });
    }
  }

  const activeCases = (data.cases || []).filter(item => item.status === 'active').length;
  if (activeCases) {
    issues.push({
      level: 'info',
      title: `${activeCases} ${activeCases === 1 ? 'caso de moderación abierto' : 'casos de moderación abiertos'}`,
      detail: 'Sanciones que siguen activas y todavía nadie ha cerrado.',
      action: { section: 'moderacion', label: 'Ver casos' }
    });
  }

  for (const check of (data.setup?.checks || []).filter(item => !item.ready)) {
    issues.push({
      level: 'info',
      title: `Falta configurar: ${check.label}`,
      detail: `${botLabel()} funciona sin esto, pero le falta una pieza.`,
      action: null
    });
  }

  return issues;
}

function issueMarkup(issue) {
  const icon = { bad: '✕', warn: '!', info: '·' }[issue.level] || '·';
  return `
    <div class="issue ${escapeHtml(issue.level)}">
      <span class="issue-icon" aria-hidden="true">${icon}</span>
      <div class="issue-body">
        <strong>${escapeHtml(issue.title)}</strong>
        <small>${escapeHtml(issue.detail)}</small>
      </div>
      ${issue.action ? `<button class="button quiet sm" type="button" data-goto="${escapeHtml(issue.action.section)}">${escapeHtml(issue.action.label)}</button>` : ''}
    </div>`;
}

/* ---------------------------------------------------------------- */
/* Elegir servidor                                                   */
/* ---------------------------------------------------------------- */

// Lo primero al entrar. Antes el panel saltaba directamente al primer
// servidor de la lista y no había forma de añadir Vesper a uno nuevo: había
// que salir a Discord, buscar la invitación y volver.

function guildAvatarMarkup(guild, size = 'lg') {
  const initial = escapeHtml(String(guild.name || '?').trim().slice(0, 1).toUpperCase());
  return guild.icon
    ? `<span class="server-avatar ${size}"><img src="${escapeHtml(guild.icon)}" alt="" loading="lazy"></span>`
    : `<span class="server-avatar ${size}">${initial}</span>`;
}

function serverCardMarkup(guild, { invitable = false } = {}) {
  if (invitable) {
    return `
      <article class="server-card">
        ${guildAvatarMarkup(guild)}
        <div class="server-copy">
          <strong>${escapeHtml(guild.name)}</strong>
          <small>Vesper todavía no está aquí</small>
        </div>
        <a class="button" href="${escapeHtml(inviteUrlFor(guild.id))}" target="_blank" rel="noopener">Añadir Vesper</a>
      </article>`;
  }

  const permissions = guild.permissions || {};
  const role = permissions.configure ? 'Administras' : permissions.moderate ? 'Moderas' : 'Miembro';
  return `
    <article class="server-card ready">
      ${guildAvatarMarkup(guild)}
      <div class="server-copy">
        <strong>${escapeHtml(guild.name)}</strong>
        <small>${formatNumber(guild.memberCount || 0)} miembros · <span class="role-badge${permissions.configure ? ' admin' : ''}">${role}</span></small>
      </div>
      <button class="button${permissions.configure ? '' : ' quiet'}" type="button" data-open-guild="${escapeHtml(guild.id)}">${permissions.configure ? 'Configurar' : 'Abrir'}</button>
    </article>`;
}

function renderServidores() {
  const listos = state.guilds || [];
  const porInvitar = state.invitable || [];

  if (!listos.length && !porInvitar.length) {
    return `
      <div class="empty-hero">
        <span class="empty-icon" aria-hidden="true">✦</span>
        <h2>Ningún servidor tuyo tiene Vesper todavía</h2>
        <p>Cuando entres a un servidor con Vesper aparecerá aquí. Si administras uno, puedes añadirlo ahora.</p>
        <a class="button big" href="${escapeHtml(inviteUrlFor())}" target="_blank" rel="noopener">Añadir a un servidor</a>
      </div>`;
  }

  return `
    ${listos.length ? `
      <section class="server-block">
        <h2>Tus servidores</h2>
        <div class="server-grid">${listos.map(guild => serverCardMarkup(guild)).join('')}</div>
      </section>` : ''}

    ${porInvitar.length ? `
      <section class="server-block">
        <h2>Añadir a otro servidor</h2>
        <div class="server-grid">${porInvitar.map(guild => serverCardMarkup(guild, { invitable: true })).join('')}</div>
      </section>` : !listos.some(guild => guild.permissions?.configure) ? '' : `
      <section class="server-block">
        <h2>¿Otro servidor?</h2>
        <div class="server-grid">
          <article class="server-card">
            <span class="server-avatar lg">+</span>
            <div class="server-copy">
              <strong>Añadir Vesper</strong>
              <small>A cualquier servidor donde seas administrador</small>
            </div>
            <a class="button" href="${escapeHtml(inviteUrlFor())}" target="_blank" rel="noopener">Añadir</a>
          </article>
        </div>
      </section>`}`;
}

function inviteUrlFor(guildId = null) {
  const base = state.inviteUrl;
  if (!base) return 'https://discord.com/developers/applications';
  return guildId ? `${base}&guild_id=${encodeURIComponent(guildId)}&disable_guild_select=true` : base;
}

function bindServidores(root) {
  root.querySelectorAll('[data-open-guild]').forEach(button => {
    button.addEventListener('click', () => selectGuild(button.dataset.openGuild));
  });
}

/* ---------------------------------------------------------------- */
/* Inicio de un servidor: la rejilla de módulos                      */
/* ---------------------------------------------------------------- */

// Cada módulo es una tarjeta con su interruptor. Encender algo y entrar a
// configurarlo son la misma pantalla, y se ve de un vistazo qué está activo.

// Qué pantalla abre cada módulo, y con qué icono aparece.
const MODULE_CARDS = [
  { key: 'welcome', icon: '✉', section: 'bienvenidas', title: 'Bienvenidas', blurb: 'Saluda a quien entra' },
  { key: 'goodbye', icon: '👋', section: 'bienvenidas', title: 'Despedidas', blurb: 'Se despide de quien sale' },
  { key: 'boosts', icon: '💜', section: 'bienvenidas', title: 'Boosts', blurb: 'Da las gracias por los boosts' },
  { key: 'logs', icon: '☰', section: 'registros', title: 'Registros', blurb: 'Anota lo que pasa en el servidor' },
  { key: 'twitch', icon: '🟣', section: 'avisos', title: 'Twitch', blurb: 'Avisa de tus directos' },
  { key: 'youtube', icon: '🔴', section: 'avisos', title: 'YouTube', blurb: 'Avisa de videos y directos' },
  { key: 'tiktok', icon: '🎵', section: 'avisos', title: 'TikTok', blurb: 'Avisa de videos y directos' },
  { key: 'deals', icon: '🎁', section: 'ofertas', title: 'Juegos gratis', blurb: 'Epic, Steam y sorteos' },
  { key: 'moderation', icon: '⚖', section: 'moderacion', title: 'Moderación', blurb: 'Filtra enlaces y spam' },
  { key: 'tickets', icon: '🎫', section: 'comunidad', title: 'Tickets', blurb: 'Soporte con tickets' },
  { key: 'suggestions', icon: '💡', section: 'comunidad', title: 'Sugerencias', blurb: 'Buzón de ideas' },
  { key: 'selfroles', icon: '🎭', section: 'comunidad', title: 'Autorroles', blurb: 'Roles que se eligen solos' },
  { key: 'starboard', icon: '⭐', section: 'comunidad', title: 'Destacados', blurb: 'Tablón de mejores mensajes' },
  { key: 'music', icon: '🎶', section: 'musica', title: 'Música', blurb: 'Reproduce en canales de voz' },
  { key: 'tempvoice', icon: '🔊', section: 'tempvoice', title: 'Salas temporales', blurb: 'Crea salas al entrar' }
];

function modulePlanState(key) {
  const plan = state.data?.plan;
  if (!plan?.locked?.includes(key)) return null;
  return plan.mainOnlyFeatures?.includes(key) ? 'main' : 'premium';
}

function moduleCardMarkup(card) {
  const features = state.data.config?.features || {};
  const bloqueado = modulePlanState(card.key);
  const activo = Boolean(features[card.key]) && !bloqueado;

  return `
    <article class="module-card${activo ? ' on' : ''}${bloqueado ? ' locked' : ''}" data-module-card="${card.key}">
      <button class="module-open" type="button" data-goto="${escapeHtml(card.section)}">
        <span class="module-icon" aria-hidden="true">${card.icon}</span>
        <span class="module-copy">
          <strong>${escapeHtml(card.title)}</strong>
          <small>${escapeHtml(card.blurb)}</small>
        </span>
      </button>
      ${bloqueado
    ? `<span class="module-lock" title="${bloqueado === 'main' ? 'Solo en los servidores principales' : 'Disponible con premium'}">🔒</span>`
    : `<label class="switch" title="${activo ? 'Apagar' : 'Encender'}">
           <input type="checkbox" data-module-toggle="${card.key}" ${activo ? 'checked' : ''}>
           <span class="switch-track" aria-hidden="true"></span>
           <span class="sr-only">${escapeHtml(card.title)}</span>
         </label>`}
    </article>`;
}

// Lo que puede hacer un miembro sin permisos. Antes veía la rejilla de
// interruptores del administrador, todos apagados (no recibe la
// configuración) y sin poder tocarlos: parecía que el bot no hacía nada.
const MEMBER_FEATURES = [
  {
    key: 'music', icon: '♪', title: 'Música',
    blurb: 'Pon canciones en un canal de voz. Entra primero al canal y luego pide la canción.',
    commands: ['/musica reproducir', '/musica cola', '/musica saltar'],
    where: info => [
      info.requestChannel && `Pide las canciones en #${info.requestChannel.name}.`,
      info.voiceChannel && `Suena en 🔊 ${info.voiceChannel.name}.`
    ]
  },
  {
    key: 'tickets', icon: '🎫', title: 'Soporte',
    blurb: 'Abre un ticket privado y habla solo con el equipo del servidor.',
    commands: ['/ticket abrir', '/ticket estado'],
    where: info => [info.panelChannel && `También puedes usar el botón de #${info.panelChannel.name}.`]
  },
  {
    key: 'suggestions', icon: '💡', title: 'Sugerencias',
    blurb: 'Propón ideas para mejorar el servidor y sigue si se aprueban.',
    commands: ['/sugerir'],
    where: info => [info.channel && `Se publican en #${info.channel.name}.`]
  },
  {
    key: 'tempvoice', icon: '🔊', title: 'Tu propia sala de voz',
    blurb: `Entra al canal generador y ${botLabel()} crea una sala para ti. Con los botones de la interfaz le cambias el nombre, el límite, la privacidad y quién puede entrar.`,
    commands: [],
    where: info => [info.generator ? `Entra a 🔊 ${info.generator.name}.` : null]
  },
  {
    key: 'selfroles', icon: '🎭', title: 'Elige tus roles',
    blurb: 'Ponte o quítate los roles que te interesen con un clic.',
    commands: [],
    where: info => [info.panelChannel ? `Están en #${info.panelChannel.name}.` : 'Busca el mensaje con botones o el menú de roles.']
  },
  {
    key: 'starboard', icon: '⭐', title: 'Destacados',
    blurb: 'Los mensajes que más gustan aparecen en el tablón del servidor.',
    commands: [],
    where: info => [`Reacciona con ${info.emoji} a un mensaje; con ${info.threshold} o más, se destaca.`, info.channel && `Tablón: #${info.channel.name}.`]
  }
];

function memberFeatureMarkup(feature, info) {
  const where = feature.where(info).filter(Boolean);
  return `
    <article class="member-card">
      <div class="member-card-head">
        <span class="module-icon" aria-hidden="true">${feature.icon}</span>
        <strong>${escapeHtml(feature.title)}</strong>
      </div>
      <p>${escapeHtml(feature.blurb)}</p>
      ${where.length ? `<ul class="member-where">${where.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : ''}
      ${feature.commands.length ? `<div class="command-list">${feature.commands.map(command => `
        <button class="command-chip" type="button" data-copy="${escapeHtml(command)}" title="Copiar comando">
          <code>${escapeHtml(command)}</code><span aria-hidden="true">⧉</span>
        </button>`).join('')}</div>` : ''}
    </article>`;
}

function renderMemberHome() {
  const data = state.data;
  const view = data.memberView || {};
  const user = state.session?.user || {};
  const name = user.discord?.globalName || user.discord?.username || user.google?.name || '';
  const botName = data.identity?.webhook?.name || data.bot?.username || 'Vesper';
  const available = MEMBER_FEATURES.filter(feature => view[feature.key]);
  const activeCases = (data.cases || []).filter(item => item.status === 'active').length;

  const cases = data.permissions.viewOwnCases ? `
    <article class="member-card">
      <div class="member-card-head">
        <span class="module-icon" aria-hidden="true">⚖</span>
        <strong>Mis casos</strong>
      </div>
      <p>${activeCases
    ? `Tienes ${activeCases} ${activeCases === 1 ? 'caso activo' : 'casos activos'} de moderación.`
    : 'No tienes casos activos de moderación.'} Solo tú puedes verlos.</p>
      <div class="command-list"><button class="button quiet sm" type="button" data-goto="moderacion">Ver mis casos</button></div>
    </article>` : '';

  return `
    <div class="module-head member-head">
      <h2>${name ? `Hola, ${escapeHtml(name)}` : 'Hola'} 👋</h2>
      <p>Esto es lo que puedes hacer con ${escapeHtml(botName)} en <strong>${escapeHtml(data.guild.name)}</strong>. Los comandos se escriben en cualquier canal de Discord; pulsa uno para copiarlo.</p>
    </div>
    ${available.length || cases
    ? `<div class="member-grid">${available.map(feature => memberFeatureMarkup(feature, view[feature.key])).join('')}${cases}</div>`
    : emptyBlock('Este servidor todavía no ha activado funciones para miembros', 'Cuando los administradores las enciendan aparecerán aquí.')}
    <p class="member-foot">¿Administras este servidor? Necesitas el permiso «Administrar servidor» en Discord para configurarlo desde aquí.</p>`;
}

// Inicio de quien administra: un tablero. Arriba, cuatro cifras; en medio,
// la actividad de la semana, el estado del bot y lo pendiente; abajo, la
// preparación y la rejilla de funciones con sus interruptores.
const DIAS_CORTOS = LOCALE === 'en-US' ? ['S', 'M', 'T', 'W', 'T', 'F', 'S'] : ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
const DAY_MS = 86_400_000;

function sectionReachable(id) {
  return SECTIONS.some(section => section.id === id && sectionAllowed(section));
}

function activeModuleCount() {
  return MODULE_CARDS.filter(card => state.data.config?.features?.[card.key] && !modulePlanState(card.key)).length;
}

function dashStat({ label, value, note, section = null, hero = false, key = '' }) {
  const go = section && sectionReachable(section);
  return `
    <article class="dash-stat${hero ? ' hero' : ''}">
      <div class="dash-stat-head">
        <span>${escapeHtml(label)}</span>
        ${go ? `<button class="dash-go" type="button" data-goto="${escapeHtml(section)}" title="Abrir ${escapeHtml(label.toLowerCase())}"><span aria-hidden="true">↗</span><span class="sr-only">Abrir ${escapeHtml(label)}</span></button>` : ''}
      </div>
      <strong class="dash-stat-value"${key ? ` data-stat="${key}"` : ''}>${escapeHtml(String(value))}</strong>
      <small class="dash-stat-note"${key ? ` data-stat-note="${key}"` : ''}>${escapeHtml(note)}</small>
    </article>`;
}

// Casos y sugerencias de los últimos siete días, contados por día. Solo hay
// los 25 más recientes de cada cosa, que de sobra cubren una semana normal.
function weekActivity() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 7 }, (_, index) => ({
    date: new Date(today.getTime() - (6 - index) * DAY_MS), cases: 0, suggestions: 0
  }));
  const place = (value, key) => {
    const when = new Date(value);
    if (Number.isNaN(when.getTime())) return;
    when.setHours(0, 0, 0, 0);
    const index = Math.round((when - days[0].date) / DAY_MS);
    if (index >= 0 && index < 7) days[index][key] += 1;
  };
  (state.data.cases || []).forEach(item => place(item.createdAt, 'cases'));
  (state.data.suggestions || []).forEach(item => place(item.createdAt, 'suggestions'));
  return days.map(day => ({ ...day, total: day.cases + day.suggestions }));
}

function activityCard() {
  const days = weekActivity();
  const max = Math.max(1, ...days.map(day => day.total));
  const total = days.reduce((sum, day) => sum + day.total, 0);
  const peak = total ? days.reduce((best, day, index) => (day.total > days[best].total ? index : best), 0) : -1;

  const bars = days.map((day, index) => {
    const height = day.total ? Math.max(28, Math.round((day.total / max) * 100)) : 56;
    // Con prefijo is-: .empty ya es la caja punteada de «no hay nada».
    const kind = !day.total ? 'is-empty' : index === peak ? 'is-peak' : index === 6 ? 'is-today' : '';
    const fecha = day.date.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
    const detalle = `${fecha}: ${day.cases} ${day.cases === 1 ? 'caso' : 'casos'} y ${day.suggestions} ${day.suggestions === 1 ? 'sugerencia' : 'sugerencias'}`;
    return `
      <li class="dash-bar ${kind}" title="${escapeHtml(detalle)}">
        <span class="dash-bar-track"><span class="dash-bar-fill" data-h="${height}">${day.total ? `<b>${day.total}</b>` : ''}</span></span>
        <span class="dash-bar-day" aria-hidden="true">${DIAS_CORTOS[day.date.getDay()]}</span>
        <span class="sr-only">${escapeHtml(detalle)}</span>
      </li>`;
  }).join('');

  return `
    <section class="dash-card dash-activity" aria-labelledby="dash-activity-title">
      <div class="dash-card-head">
        <h2 id="dash-activity-title">Actividad de la semana</h2>
        <span class="dash-chip">${total} ${total === 1 ? 'evento' : 'eventos'}</span>
      </div>
      <ol class="dash-bars">${bars}</ol>
      <p class="dash-legend"><span class="key solid"></span>Casos y sugerencias <span class="key striped"></span>Sin actividad</p>
    </section>`;
}

function statusCard() {
  const health = state.health || state.data.health || {};
  const ready = health.ready ?? health.healthy;
  const monitors = (health.monitors || []).length;
  const paused = (health.monitors || []).filter(monitor => monitor.disabledUntil).length;
  const lines = [
    health.database ? (health.database.connected ? 'Base de datos conectada' : 'Base de datos reconectando') : null,
    monitors ? `${monitors - paused} de ${monitors} ${monitors === 1 ? 'monitor activo' : 'monitores activos'}` : null,
    health.music?.configured ? (health.music.available === false ? 'Música no disponible' : 'Música lista') : null
  ].filter(Boolean);

  return `
    <section class="dash-card dash-status ${ready ? 'ok' : health.botReady ? 'warn' : 'bad'}" aria-labelledby="dash-status-title">
      <h2 id="dash-status-title">Estado de ${escapeHtml(botLabel())}</h2>
      <p class="dash-status-main">${escapeHtml(ready ? 'Todo en orden' : healthSummary(health))}</p>
      ${lines.length ? `<ul class="dash-status-lines">${lines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>` : ''}
      <button class="button dash-status-button" type="button" data-dash-refresh><span aria-hidden="true">⟳</span> Comprobar ahora</button>
    </section>`;
}

function pendingCard() {
  const order = { bad: 0, warn: 1, info: 2 };
  const issues = healthIssues().sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3));
  const shown = issues.slice(0, 6);
  const icon = { bad: '✕', warn: '!', info: 'i' };

  return `
    <section class="dash-card dash-pending" aria-labelledby="dash-pending-title">
      <div class="dash-card-head">
        <h2 id="dash-pending-title">Pendientes</h2>
        ${issues.length ? `<span class="dash-chip">${issues.length}</span>` : ''}
      </div>
      ${shown.length ? `<ul class="dash-tasks">${shown.map(issue => {
    const inner = `
          <span class="dash-task-icon ${escapeHtml(issue.level)}" aria-hidden="true">${icon[issue.level] || '·'}</span>
          <span class="dash-task-copy"><strong>${escapeHtml(issue.title)}</strong><small>${escapeHtml(issue.action?.label || issue.detail)}</small></span>`;
    return `<li>${issue.action
      ? `<button type="button" class="dash-task" data-goto="${escapeHtml(issue.action.section)}">${inner}</button>`
      : `<div class="dash-task">${inner}</div>`}</li>`;
  }).join('')}</ul>${issues.length > shown.length ? `<p class="dash-more">Y ${issues.length - shown.length} más.</p>` : ''}`
    : `<div class="dash-clear"><span aria-hidden="true">✓</span><strong>Nada pendiente</strong><small>Todo lo que tienes encendido tiene a dónde publicar.</small></div>`}
    </section>`;
}

function recentCard() {
  const items = [
    ...(state.data.cases || []).map(item => ({
      when: item.createdAt, icon: '⚖',
      title: ACTION_LABELS[item.action] || item.action || 'Caso',
      detail: item.reason || 'Sin motivo',
      tag: STATUS_LABELS[item.status] || item.status,
      tone: item.status === 'active' ? 'warn' : item.status === 'revoked' ? '' : 'ok',
      section: 'moderacion'
    })),
    ...(state.data.suggestions || []).map(item => ({
      when: item.createdAt, icon: '💡',
      title: 'Sugerencia',
      detail: item.text || '',
      tag: SUGGESTION_LABELS[item.status] || item.status,
      tone: item.status === 'open' ? 'info' : item.status === 'approved' ? 'ok' : 'bad',
      section: 'comunidad'
    }))
  ].sort((a, b) => new Date(b.when) - new Date(a.when)).slice(0, 4);

  return `
    <section class="dash-card dash-recent" aria-labelledby="dash-recent-title">
      <div class="dash-card-head">
        <h2 id="dash-recent-title">Lo último</h2>
        ${sectionReachable('moderacion') ? '<button class="button ghost sm" type="button" data-goto="moderacion">Ver casos</button>' : ''}
      </div>
      ${items.length ? `<ul class="dash-feed">${items.map(item => `
        <li>
          <span class="dash-feed-icon" aria-hidden="true">${item.icon}</span>
          <span class="dash-feed-copy">
            <strong>${escapeHtml(item.title)} <small>· ${escapeHtml(formatDate(item.when))}</small></strong>
            <small>${escapeHtml(item.detail)}</small>
          </span>
          <span class="tag ${item.tone}">${escapeHtml(item.tag)}</span>
        </li>`).join('')}</ul>`
    : '<div class="dash-clear"><span aria-hidden="true">☾</span><strong>Semana tranquila</strong><small>Aquí verás los casos y las sugerencias más recientes.</small></div>'}
    </section>`;
}

// Semicírculo de preparación: qué parte de las piezas opcionales ya está.
function readinessCard() {
  const checks = state.data.setup?.checks || [];
  const ready = checks.filter(check => check.ready).length;
  const pct = checks.length ? Math.round((ready / checks.length) * 100) : 100;

  return `
    <section class="dash-card dash-ready" aria-labelledby="dash-ready-title">
      <h2 id="dash-ready-title">Preparación</h2>
      <div class="dash-gauge" role="img" aria-label="${pct} % configurado: ${ready} de ${checks.length} piezas listas">
        <svg viewBox="0 0 120 66" aria-hidden="true" focusable="false">
          <defs>
            <pattern id="dash-rayas" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="5" height="5" class="dash-gauge-stripe-bg"></rect>
              <rect width="2" height="5" class="dash-gauge-stripe"></rect>
            </pattern>
          </defs>
          <path class="dash-gauge-rest" d="M12 60 A48 48 0 0 1 108 60" pathLength="100" stroke="url(#dash-rayas)"></path>
          ${pct ? `<path class="dash-gauge-done" d="M12 60 A48 48 0 0 1 108 60" pathLength="100" stroke-dasharray="${pct} 100"></path>` : ''}
        </svg>
        <div class="dash-gauge-value"><strong>${pct}%</strong><small>configurado</small></div>
      </div>
      <p class="dash-legend"><span class="key solid"></span>${ready} listas <span class="key striped"></span>${checks.length - ready} por hacer</p>
    </section>`;
}

function renderInicio() {
  if (!state.data.permissions.configure) return renderMemberHome();
  const data = state.data;
  const activos = activeModuleCount();
  const cases = data.cases || [];
  const activeCases = cases.filter(item => item.status === 'active').length;
  const suggestions = data.suggestions || [];
  const openSuggestions = suggestions.filter(item => item.status === 'open').length;

  return `
    <div class="dash">
      <div class="dash-stats">
        ${dashStat({ label: 'Funciones activas', value: activos, note: `de ${MODULE_CARDS.length} disponibles`, section: 'modulos', hero: true, key: 'activos' })}
        ${dashStat({ label: 'Miembros', value: formatNumber(data.guild.memberCount || 0), note: `en ${data.guild.name}`, section: 'comunidad' })}
        ${dashStat({ label: 'Casos activos', value: activeCases, note: cases.length ? `de ${cases.length} recientes` : 'Sin casos registrados', section: 'moderacion' })}
        ${dashStat({ label: 'Sugerencias', value: openSuggestions, note: openSuggestions ? 'Esperan respuesta' : 'Nada por revisar', section: 'comunidad' })}
      </div>

      <div class="dash-grid">
        ${activityCard()}
        ${statusCard()}
        ${pendingCard()}
        ${recentCard()}
        ${readinessCard()}
      </div>

      <section class="dash-card dash-modules" aria-labelledby="dash-modules-title">
        <div class="module-head">
          <h2 id="dash-modules-title">¿Qué quieres que haga ${escapeHtml(data.identity?.webhook?.name || data.bot?.username || 'Vesper')} aquí?</h2>
          <p>${activos} de ${MODULE_CARDS.length} funciones activas. Enciende lo que te interese y oprime para configurarlo.</p>
        </div>
        <div class="module-grid">${MODULE_CARDS.map(moduleCardMarkup).join('')}</div>
      </section>
    </div>`;
}

function bindInicio(root) {
  // La CSP no deja escribir estilos en línea: las alturas se ponen por CSSOM.
  root.querySelectorAll('[data-h]').forEach(bar => bar.style.setProperty('--h', `${bar.dataset.h}%`));

  root.querySelector('[data-dash-refresh]')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    button.classList.add('is-busy');
    button.innerHTML = '<span class="spin" aria-hidden="true">⟳</span> Comprobando…';
    await refreshStatus();
    // La tarjeta se vuelve a pintar con el resultado; además se dice en voz alta.
    const ready = state.health && (state.health.ready ?? state.health.healthy);
    if (!state.health) toast('No se pudo contactar con Vesper.', 'bad');
    else toast(ready ? 'Todo funciona.' : healthSummary(state.health), ready ? 'ok' : 'bad');
  });

  root.querySelectorAll('[data-module-toggle]').forEach(input => {
    if (input.dataset.bound) return;
    input.dataset.bound = '1';
    input.addEventListener('change', async () => {
      const key = input.dataset.moduleToggle;
      const card = root.querySelector(`[data-module-card="${key}"]`);
      card?.classList.toggle('on', input.checked);
      const result = await saveConfig({ features: { [key]: input.checked } }, null, null, { rerender: false });
      if (!result) {
        input.checked = !input.checked;
        card?.classList.toggle('on', input.checked);
        return;
      }
      const activos = activeModuleCount();
      const cabecera = root.querySelector('.module-head p');
      if (cabecera) cabecera.textContent = `${activos} de ${MODULE_CARDS.length} funciones activas. Enciende lo que te interese y oprime para configurarlo.`;
      const cifra = root.querySelector('[data-stat="activos"]');
      if (cifra) cifra.textContent = String(activos);
    });
  });
}

function healthSummary(health) {
  if (!health.botReady) return 'El bot no está conectado a Discord';
  if (health.database && !health.database.connected) return 'La base de datos está reconectando';
  const paused = (health.monitors || []).filter(monitor => monitor.disabledUntil);
  if (paused.length) return `${paused.length} ${paused.length === 1 ? 'monitor' : 'monitores'} en pausa`;
  if (health.musicRequired && !health.musicHealthy) return 'El servicio de música no responde';
  return 'Todo funcionando con normalidad';
}

/* ---------------------------------------------------------------- */
/* Identidad                                                         */
/* ---------------------------------------------------------------- */

function renderIdentidad() {
  const data = state.data;
  const config = data.config;
  const identity = data.identity || {};
  const profile = config.profile || {};
  const branding = config.branding || {};
  const isMain = data.guild.tier === 'primary_main' || data.guild.tier === 'themed_main';

  const themeOptions = data.guild.tier === 'primary_main'
    ? [['void', 'Void · morado profundo'], ['custom', 'Personalizado']]
    : [['cinnamoroll', 'Cinnamoroll · nubes pastel'], ['custom', 'Personalizado']];

  const identityForm = isMain ? `
    <form id="form-profile" class="form">
      <div class="form-row">
        <div class="field">
          <label for="profile-name">Nombre visible</label>
          <input id="profile-name" type="text" maxlength="80" value="${escapeHtml(profile.displayName || '')}"
                 placeholder="${escapeHtml(identity.account?.username || 'Vesper')}">
          <span class="hint">Se usa como apodo del bot y como autor de sus mensajes.</span>
        </div>
        <div class="field">
          <label for="profile-theme">Estilo del servidor</label>
          <select id="profile-theme">
            ${themeOptions.map(([value, label]) => `<option value="${value}"${profile.theme === value ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}
          </select>
          <span class="hint">Solo una etiqueta para reconocerlo.</span>
        </div>
      </div>
      <div class="form-row">
        <div class="field">
          <label for="profile-primary">Color principal</label>
          <div class="color-field"><input id="profile-primary" type="color" value="${escapeHtml(profile.primaryColor || '#9D63FF')}"></div>
          <span class="hint">Tiñe este panel y los embeds de bienvenida.</span>
        </div>
        <div class="field">
          <label for="profile-secondary">Color secundario</label>
          <div class="color-field"><input id="profile-secondary" type="color" value="${escapeHtml(profile.secondaryColor || '#747F8D')}"></div>
          <span class="hint">Se usa en los embeds de despedida.</span>
        </div>
      </div>
      <div class="field wide">
        <label for="profile-avatar">Imagen de los mensajes (enlace)</label>
        <input id="profile-avatar" type="url" maxlength="500" placeholder="Pega aquí el enlace de la imagen" value="${escapeHtml(profile.avatar || '')}">
        <span class="hint">El avatar de la cuenta de Discord es global y no se cambia aquí; este solo afecta a este servidor.</span>
      </div>
      <div class="field wide">
        <label for="profile-member-role">Rol automático para miembros nuevos</label>
        <select id="profile-member-role">${selectOptions(data.assignableRoles || [], profile.memberRole, 'Sin rol automático')}</select>
        <span class="hint">Solo aparecen roles que ${botLabel()} puede asignar por jerarquía.</span>
      </div>
      ${formActions('Guardar identidad')}
    </form>` : `
    <div class="callout">
      <strong>Este servidor no tiene identidad propia.</strong>
      <span>La identidad completa (apodo y colores) es de los servidores principales. Con el plan premium puedes poner el nombre y el logo con los que publica el bot, más abajo.</span>
    </div>`;

  const brandingForm = `
    <form id="form-branding" class="form">
      <div class="form-row">
        <div class="field">
          <label for="branding-name">Nombre en los mensajes</label>
          <input id="branding-name" type="text" maxlength="80" value="${escapeHtml(branding.name || '')}"
                 placeholder="${escapeHtml(identity.account?.username || 'Vesper')}">
          <span class="hint">${isMain ? 'Solo se usa si no hay nombre visible arriba.' : 'Vacío: el nombre de la cuenta del bot.'}</span>
        </div>
        <div class="field">
          <label for="branding-avatar">Logo en los mensajes (enlace)</label>
          <input id="branding-avatar" type="url" maxlength="500" placeholder="Pega aquí el enlace de la imagen" value="${escapeHtml(branding.avatar || '')}">
          <span class="hint">${isMain ? 'Alternativa de reserva si no hay avatar de identidad.' : 'Vacío: el avatar de la cuenta del bot.'}</span>
        </div>
      </div>
      ${formActions('Guardar nombre y logo')}
    </form>`;

  return `
    ${card({
      eyebrow: 'Vista previa',
      title: 'Así te ve un miembro',
      description: 'Así te ve un miembro.',
      ayuda: 'El nombre y la imagen salen de lo primero que esté relleno: la identidad de este servidor, después el nombre y logo de abajo y, si no hay nada, los de la cuenta de Discord del bot.',
      body: `
        <div class="preview-shell">
          <div class="discord-message" id="identity-preview"></div>
        </div>
        <div class="grid-3" id="identity-sources"></div>`
    })}

    ${card({
      eyebrow: 'Identidad',
      title: `Identidad en ${data.guild.name}`,
      description: `Solo afecta a este servidor. En los demás, ${botLabel()} sigue igual.`,
      ayuda: `El nombre se aplica de verdad: ${botLabel()} se cambia el apodo en este servidor, así que en la lista de miembros aparece como lo pongas aquí. La imagen solo cambia en los mensajes que publica, porque Discord no deja que un bot tenga un avatar distinto en cada servidor: el de la lista de miembros es el de su cuenta y es el mismo en todas partes.`,
      body: identityForm
    })}

    ${card({
      eyebrow: 'Nombre y logo',
      title: isMain ? 'Valores de reserva' : 'Nombre y logo del bot',
      description: isMain ? 'Valores de reserva.' : 'Con los que publica en este servidor.',
      ayuda: isMain
        ? 'Se usan solo cuando la identidad de arriba está vacía.'
        : 'Los mensajes del bot (bienvenidas, avisos, paneles, música, salas…) salen con este nombre y esta imagen. Discord no deja cambiar el avatar de la lista de miembros por servidor, así que allí se sigue viendo la cuenta del bot.',
      body: brandingForm
    })}`;
}

function identityValues() {
  const data = state.data;
  const identity = data.identity || {};
  // Fuera de la pantalla «Apariencia» esos inputs no existen. Antes la vista
  // previa de Mensajes caía entonces al nombre global de la cuenta y mostraba
  // «Vesper» aunque en el servidor publicase como AnkeBot. Si el formulario no
  // está montado, se usan los valores guardados que llegaron de la API.
  const profileName = $('#profile-name')
    ? $('#profile-name').value.trim()
    : String(data.config?.profile?.displayName || '').trim();
  const profileAvatar = $('#profile-avatar')
    ? $('#profile-avatar').value.trim()
    : String(data.config?.profile?.avatar || '').trim();
  const brandingName = $('#branding-name')
    ? $('#branding-name').value.trim()
    : String(data.config?.branding?.name || '').trim();
  const brandingAvatar = $('#branding-avatar')
    ? $('#branding-avatar').value.trim()
    : String(data.config?.branding?.avatar || '').trim();
  const account = identity.account || {};

  return {
    name: profileName || brandingName || account.username || 'Vesper',
    avatar: profileAvatar || brandingAvatar || account.avatar || null,
    nameSource: profileName ? 'Identidad' : brandingName ? 'Nombre y logo' : 'Cuenta del bot',
    avatarSource: profileAvatar ? 'Identidad' : brandingAvatar ? 'Nombre y logo' : 'Cuenta del bot',
    account
  };
}

function refreshIdentityPreview() {
  const preview = $('#identity-preview');
  if (!preview) return;
  const values = identityValues();

  preview.innerHTML = `
    ${messageHeaderMarkup(values)}
      <div class="embed-desc">Ejemplo de mensaje publicado por ${botLabel()} en este servidor.</div>
    </div>`;
  wireImageFallbacks(preview);

  const sources = $('#identity-sources');
  if (sources) {
    sources.innerHTML = `
      <div class="stat"><small>Nombre</small><strong>${escapeHtml(values.name)}</strong><span class="stat-note">Desde: ${escapeHtml(values.nameSource)}</span></div>
      <div class="stat"><small>Avatar</small><strong>${escapeHtml(values.avatarSource)}</strong><span class="stat-note">${values.avatar ? 'Imagen configurada' : 'Sin imagen'}</span></div>
      <div class="stat"><small>Cuenta real del bot</small><strong>${escapeHtml(values.account.username || 'Vesper')}</strong><span class="stat-note">Global, igual en todos los servidores</span></div>`;
  }

  // El acento del panel sigue al color que estés eligiendo ahora mismo.
  const primary = $('#profile-primary')?.value;
  if (primary && state.data?.config?.profile) {
    state.data.config.profile.primaryColor = primary;
    applyTheme();
  }
}

/* ---------------------------------------------------------------- */
/* Formato del texto: barra, símbolos y letras decorativas           */
/* ---------------------------------------------------------------- */

// Cada botón de la barra o mete un prefijo al principio de la línea (los
// títulos, las citas y las listas) o envuelve lo seleccionado (negrita,
// cursiva, spoiler…). Nada de esto es magia del panel: es el Markdown que
// entiende Discord, escrito por ti sin tener que acordarte de los símbolos.
const FORMAT_TOOLS = [
  {
    group: 'Tamaño de la letra',
    tools: [
      { label: 'H1', prefix: '# ', title: 'Título muy grande — el tamaño más alto que permite Discord' },
      { label: 'H2', prefix: '## ', title: 'Título grande' },
      { label: 'H3', prefix: '### ', title: 'Título mediano, algo mayor que el texto normal' },
      { label: 'a', prefix: '-# ', title: 'Texto diminuto, ideal para notas al pie' }
    ]
  },
  {
    group: 'Estilo',
    tools: [
      { label: 'B', wrap: '**', title: 'Negrita' },
      { label: 'I', wrap: '*', title: 'Cursiva' },
      { label: 'U', wrap: '__', title: 'Subrayado' },
      { label: 'S', wrap: '~~', title: 'Tachado' },
      { label: '◼', wrap: '||', title: 'Spoiler: hay que oprimir para verlo' }
    ]
  },
  {
    group: 'Bloques',
    tools: [
      { label: '❝', prefix: '> ', title: 'Cita de una línea' },
      { label: '❞', prefix: '>>> ', title: 'Cita que sigue hasta el final del mensaje' },
      { label: '•', prefix: '- ', title: 'Lista con puntos' },
      { label: '1.', prefix: '1. ', title: 'Lista numerada' }
    ]
  },
  {
    group: 'Insertar',
    tools: [
      { label: '🔗', insert: '[texto visible](https://ejemplo.com)', title: 'Enlace con texto propio' },
      { label: '—', insert: '\n', title: 'Salto de línea' }
    ]
  }
];

// Símbolos ornamentales, agrupados por el aire que dan. Son los que usan los
// diseños del servidor: se pulsan y se pegan donde esté el cursor.
const SYMBOL_SETS = [
  { name: 'Marcos y cierres', items: ['༺', '༻', '꒰', '꒱', '⟢', '⟣', '「', '」', '『', '』', '〔', '〕', '⦇', '⦈', '⌈', '⌉', '⌊', '⌋', '❪', '❫', '❲', '❳'] },
  { name: 'Estrellas y destellos', items: ['✦', '✧', '⋆', '✩', '✪', '★', '☆', '⁺', '˖', '࿔', '༉', '⊹', '✶', '✷', '✸', '❈', '❉', '✺'] },
  { name: 'Oscuro y gótico', items: ['⛧', '⸸', '✝', '☠', '⚰', '🕯', '𓆩', '𓆪', '𖤐', '☾', '☽', '☯', '⚔', '⛥', '☾°', '.⋆'] },
  { name: 'Corazones y suaves', items: ['♡', '❥', '❤', '♥', '˚', '୨', '୧', '⑅', '𓂃', '𓈒', '໒', '꒱', '♡̷̸', '❀', '✿', '❁', '⚘', '☁'] },
  { name: 'Líneas y separadores', items: ['─', '━', '┄', '┈', '╌', '═', '⎯', '▬', '▭', '▰', '▱', '⌗', '⌁', '⌇', '∿', '⋯', '⸻', '❖'] },
  { name: 'Flechas y punteros', items: ['➤', '➣', '➢', '⇾', '⟶', '↝', '⤷', '↳', '↴', '⌁', '⟡', '◈', '◆', '◇', '▸', '▹', '▪', '▫'] },
  { name: 'Sellos y avisos', items: ['⚠', '✔', '✖', '✧', '⌛', '⏳', '⏱', '🔔', '📌', '📎', '🔒', '🔓', '⚑', '✉', '❗', '❕'] }
];

// Alfabetos decorativos de Unicode. No son una fuente distinta: son letras de
// verdad, así que se ven igual en el celular y en el computador y se pueden copiar.
const FANCY_EXCEPTIONS = {
  italic: { h: 'ℎ' },
  script: {
    B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ',
    M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ'
  },
  fraktur: { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' },
  outline: { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' }
};

const FANCY_FONTS = [
  { id: 'bold', label: 'Negrita sólida', upper: 0x1D400, lower: 0x1D41A, digits: 0x1D7CE },
  { id: 'italic', label: 'Cursiva fina', upper: 0x1D434, lower: 0x1D44E },
  { id: 'boldItalic', label: 'Cursiva gruesa', upper: 0x1D468, lower: 0x1D482 },
  { id: 'script', label: 'Caligrafía', upper: 0x1D49C, lower: 0x1D4B6 },
  { id: 'boldScript', label: 'Caligrafía gruesa', upper: 0x1D4D0, lower: 0x1D4EA },
  { id: 'fraktur', label: 'Gótica', upper: 0x1D504, lower: 0x1D51E },
  { id: 'boldFraktur', label: 'Gótica gruesa', upper: 0x1D56C, lower: 0x1D586 },
  { id: 'outline', label: 'Hueca', upper: 0x1D538, lower: 0x1D552, digits: 0x1D7D8 },
  { id: 'mono', label: 'Máquina de escribir', upper: 0x1D670, lower: 0x1D68A, digits: 0x1D7F6 },
  { id: 'wide', label: 'Ancha', upper: 0xFF21, lower: 0xFF41, digits: 0xFF10 },
  { id: 'smallCaps', label: 'Versalitas', table: 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ' }
];

function fancyText(font, text) {
  const chars = [...String(text ?? '')];
  return chars.map(char => {
    const exception = FANCY_EXCEPTIONS[font.id]?.[char];
    if (exception) return exception;
    const code = char.codePointAt(0);
    if (font.table) {
      const lower = char.toLowerCase();
      const index = lower.charCodeAt(0) - 97;
      return index >= 0 && index < 26 ? [...font.table][index] : char;
    }
    if (code >= 65 && code <= 90 && font.upper) return String.fromCodePoint(font.upper + code - 65);
    if (code >= 97 && code <= 122 && font.lower) return String.fromCodePoint(font.lower + code - 97);
    if (code >= 48 && code <= 57 && font.digits) return String.fromCodePoint(font.digits + code - 48);
    return char;
  }).join('');
}

// Barra de formato que se pinta encima de cada caja de texto.
// `compact` deja solo lo que tiene sentido en una sola línea: en un título no
// caben citas, listas ni bloques de código.
function formatToolbar(targetId, { compact = false } = {}) {
  const tools = compact
    ? FORMAT_TOOLS.filter(group => group.group === 'Tamaño de la letra' || group.group === 'Estilo')
    : FORMAT_TOOLS;
  const groups = tools.map(group => `
    <div class="format-group" role="group" aria-label="${escapeHtml(group.group)}">
      <span class="format-group-name">${escapeHtml(group.group)}</span>
      <div class="format-buttons">
        ${group.tools.map(tool => `
          <button type="button" class="format-button" title="${escapeHtml(tool.title)}"
                  data-format-target="${escapeHtml(targetId)}"
                  ${tool.prefix ? `data-prefix="${escapeHtml(tool.prefix)}"` : ''}
                  ${tool.wrap ? `data-wrap="${escapeHtml(tool.wrap)}"` : ''}
                  ${tool.insert ? `data-insert="${escapeHtml(tool.insert)}"` : ''}>${escapeHtml(tool.label)}</button>`).join('')}
      </div>
    </div>`).join('');

  return `<div class="format-toolbar" data-toolbar-for="${escapeHtml(targetId)}">
    ${groups}
    <div class="format-group">
      <span class="format-group-name">Adornos</span>
      <div class="format-buttons">
        <button type="button" class="format-button wide" data-symbols-for="${escapeHtml(targetId)}">Símbolos y letras…</button>
      </div>
    </div>
  </div>`;
}

// Aplica el formato sobre la caja de texto, respetando lo que haya
// seleccionado. Si no hay selección, deja el cursor listo para escribir dentro.
function applyFormat(field, { prefix, wrap, insert }) {
  if (!field) return;
  const value = field.value;
  const start = field.selectionStart ?? value.length;
  const end = field.selectionEnd ?? start;
  let next = value;
  let cursor = end;

  if (prefix) {
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const line = value.slice(lineStart);
    const already = line.startsWith(prefix);
    next = already
      ? value.slice(0, lineStart) + line.slice(prefix.length)
      : value.slice(0, lineStart) + prefix + value.slice(lineStart);
    cursor = already ? Math.max(lineStart, start - prefix.length) : start + prefix.length;
  } else if (wrap) {
    const closing = wrap === '```\n' ? '\n```' : wrap;
    const selected = value.slice(start, end);
    next = `${value.slice(0, start)}${wrap}${selected || 'texto'}${closing}${value.slice(end)}`;
    cursor = start + wrap.length + (selected || 'texto').length;
  } else if (insert) {
    next = value.slice(0, start) + insert + value.slice(end);
    cursor = start + insert.length;
  }

  field.value = next;
  field.focus();
  field.setSelectionRange(cursor, cursor);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

// Panel de símbolos y alfabetos. Se abre desde la barra y escribe en la misma
// caja desde la que se abrió.
function openSymbolPicker(targetId) {
  const field = document.getElementById(targetId);
  if (!field) return;

  const dialog = $('#symbol-dialog');
  const grid = $('#symbol-grid');
  const sample = $('#symbol-sample');
  const fancy = $('#symbol-fancy');
  if (!dialog || !grid) return;

  grid.innerHTML = SYMBOL_SETS.map(set => `
    <div class="symbol-set">
      <h4>${escapeHtml(set.name)}</h4>
      <div class="symbol-row">
        ${set.items.map(symbol => `<button type="button" class="symbol" data-symbol="${escapeHtml(symbol)}">${escapeHtml(symbol)}</button>`).join('')}
      </div>
    </div>`).join('');

  const paintFancy = () => {
    const text = sample.value.trim() || 'Hola';
    fancy.innerHTML = FANCY_FONTS.map(font => `
      <li>
        <span class="fancy-label">${escapeHtml(font.label)}</span>
        <code class="fancy-sample">${escapeHtml(fancyText(font, text))}</code>
        <button type="button" class="button ghost sm" data-fancy="${escapeHtml(font.id)}">Insertar</button>
      </li>`).join('');
  };
  paintFancy();

  const onInput = () => paintFancy();
  const onClick = event => {
    const symbol = event.target.closest('[data-symbol]');
    if (symbol) {
      applyFormat(field, { insert: symbol.dataset.symbol });
      return;
    }
    const fancyButton = event.target.closest('[data-fancy]');
    if (fancyButton) {
      const font = FANCY_FONTS.find(item => item.id === fancyButton.dataset.fancy);
      if (font) applyFormat(field, { insert: fancyText(font, sample.value.trim() || 'Hola') });
    }
  };

  sample.addEventListener('input', onInput);
  dialog.addEventListener('click', onClick);
  dialog.addEventListener('close', () => {
    sample.removeEventListener('input', onInput);
    dialog.removeEventListener('click', onClick);
  }, { once: true });

  dialog.showModal();
}

// Enlaza la barra de formato de una pantalla entera.
function wireFormatting(root) {
  root.querySelectorAll('[data-format-target]').forEach(button => {
    button.addEventListener('click', () => {
      applyFormat(document.getElementById(button.dataset.formatTarget), {
        prefix: button.dataset.prefix,
        wrap: button.dataset.wrap,
        insert: button.dataset.insert
      });
    });
  });
  root.querySelectorAll('[data-symbols-for]').forEach(button => {
    button.addEventListener('click', () => openSymbolPicker(button.dataset.symbolsFor));
  });
}

// Marca visualmente qué formato está elegido.
function wireLayoutChoice(root) {
  root.querySelectorAll('.layout-choice').forEach(choice => {
    choice.addEventListener('change', () => {
      choice.querySelectorAll('.layout-option').forEach(option => {
        option.classList.toggle('selected', Boolean(option.querySelector('input')?.checked));
      });
    });
  });
}

// La guía: qué símbolo hace qué, con el resultado al lado.
const FORMAT_GUIDE = [
  { group: 'Hacer la letra más grande', rows: [
    ['# Texto', 'El tamaño más grande. Tiene que ir al principio de la línea, con un espacio después de la almohadilla.'],
    ['## Texto', 'Un escalón por debajo.'],
    ['### Texto', 'El más discreto de los tres, pero se sigue notando frente al texto normal.'],
    ['-# Texto', 'Al revés: hace la letra diminuta y gris. Es lo que se usa para notas y pies.']
  ] },
  { group: 'Estilo de la letra', rows: [
    ['**Texto**', 'Negrita.'],
    ['*Texto*', 'Cursiva.'],
    ['***Texto***', 'Negrita y cursiva a la vez.'],
    ['__Texto__', 'Subrayado.'],
    ['~~Texto~~', 'Tachado.'],
    ['||Texto||', 'Spoiler: sale tapado hasta que alguien lo oprime.']
  ] },
  { group: 'Bloques y listas', rows: [
    ['> Texto', 'Cita: una barra vertical a la izquierda.'],
    ['>>> Texto', 'Cita larga: todo lo que venga después queda dentro.'],
    ['- Texto', 'Punto de lista. Con dos espacios delante se anida.'],
    ['1. Texto', 'Lista numerada.']
  ] },
  { group: 'Enlaces y menciones', rows: [
    ['[Visítanos](https://…)', 'Enlace con el texto que tú quieras. Solo funciona dentro de un embed, no en un mensaje normal.'],
    ['{user}', 'Menciona a la persona del evento; Discord la pinta en azul.'],
    ['@rol o #canal', 'Escríbelos en Discord y copia el resultado aquí: se ven como mención o enlace.']
  ] },
  { group: 'Trucos de maquetación', rows: [
    ['Línea en blanco', 'Separa párrafos. Dentro de un embed se respetan todas las que dejes.'],
    ['⠀ (espacio Braille)', 'Un espacio que Discord no recorta, útil para centrar a ojo.'],
    ['─────────', 'Una línea de guiones largos hace de separador dentro del texto.']
  ] }
];

function formatGuideCard() {
  const blocks = FORMAT_GUIDE.map(section => `
    <div class="guide-block">
      <h4>${escapeHtml(section.group)}</h4>
      <table class="guide-table">
        <tbody>
          ${section.rows.map(([symbol, meaning]) => `
            <tr>
              <td><code>${escapeHtml(symbol)}</code></td>
              <td>${escapeHtml(meaning)}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`).join('');

  const sampleText = '# ⛧°. ⋆༺ Título grande ༻⋆. °⛧\n### Un subtítulo\n\n**Negrita**, *cursiva*, __subrayado__ y ~~tachado~~.\n> Una cita.\n-# Y una nota pequeña al final.';

  return card({
    eyebrow: 'Cómo escribir',
    title: 'Guía de formato',
    description: 'Cómo poner la letra más grande, negrita, listas y demás.',
    ayuda: 'Discord no tiene botones de tamaño: se pide con símbolos al principio de la línea. La barra que hay encima de cada caja de texto los escribe por ti.',
    body: `
      <details class="guide" open>
        <summary>Ver la tabla completa de símbolos</summary>
        <div class="guide-body">
          ${blocks}
          <div class="guide-block">
            <h4>Cómo se ve todo junto</h4>
            <div class="guide-demo">
              <pre class="guide-source">${escapeHtml(sampleText)}</pre>
              <div class="guide-result">${renderMarkdown(sampleText)}</div>
            </div>
            <p class="hint">Lo de la izquierda es lo que escribes; lo de la derecha, lo que ve la gente en Discord.</p>
          </div>
          <div class="guide-block">
            <h4>Adornos y letras decorativas</h4>
            <p class="hint">Las letras raras de los diseños del servidor (𝐴 𝑛𝑒𝑤 𝑤𝑎𝑛𝑑𝑒𝑟𝑒𝑟, 𝑾𝒆𝒍𝒄𝒐𝒎𝒆…) no son una fuente: son símbolos especiales. Oprime «Símbolos y letras…» encima de cualquier caja de texto para elegirlos e insertarlos donde tengas el cursor.</p>
          </div>
        </div>
      </details>`
  });
}

/* ---------------------------------------------------------------- */
/* Bienvenidas                                                       */
/* ---------------------------------------------------------------- */

// Selector de formato. Las dos versiones están disponibles en todos los
// servidores y en todos los mensajes: la que viene marcada al abrir es la que
// ese mensaje trae de fábrica aquí, así que no cambia nada hasta que se toca.
function layoutChooser(idPrefix, dataAttr, kind, saved, factoryLayout) {
  const current = saved === 'classic' || saved === 'components_v2' ? saved : 'auto';
  const name = `${idPrefix}-${kind}-layout`;
  const option = (value, title, description) => `
    <label class="layout-option${current === value ? ' selected' : ''}">
      <input type="radio" name="${name}" value="${value}" ${dataAttr}="${kind}" ${current === value ? 'checked' : ''}>
      <span class="layout-figure layout-${value === 'auto' ? (factoryLayout === 'components_v2' ? 'components_v2' : 'classic') : value}" aria-hidden="true"></span>
      <span class="layout-text">
        <strong>${escapeHtml(title)}</strong>
        <small>${escapeHtml(description)}</small>
      </span>
    </label>`;

  const factoryName = factoryLayout === 'components_v2' ? 'bloque moderno' : 'embed clásico';

  return `
    <div class="field wide">
      <span class="field-label">Formato del mensaje</span>
      <div class="layout-choice" role="radiogroup" aria-label="Formato del mensaje">
        ${option('auto', 'El de siempre', `Lo que trae de fábrica aquí: ${factoryName}.`)}
        ${option('classic', 'Embed clásico', 'Barra de color al lado, miniatura, campos y pie con la hora.')}
        ${option('components_v2', 'Bloque moderno', 'Bloque con borde de color y títulos grandes. El estilo de Embers Void.')}
      </div>
      <span class="hint">Cambiar de formato no borra lo que escribiste.${help('El mismo contenido se ve de las dos maneras. El bloque moderno no tiene miniatura y muestra el pie como texto pequeño.')}</span>
    </div>`;
}

function embedEditorCard(kind) {
  const data = state.data;
  const defaults = data.embedDefaults || {};
  const fallback = defaults[kind] || {};
  const saved = data.config.embeds?.[kind] || {};
  const label = EMBED_KINDS[kind];
  const hasColor = Boolean(saved.color);

  const footerField = defaults.supportsFooter ? `
    <div class="field wide">
      <label for="embed-${kind}-footer">Pie de página</label>
      <input id="embed-${kind}-footer" type="text" maxlength="200" data-embed="${kind}"
             value="${escapeHtml(saved.footer || '')}" placeholder="${escapeHtml(`${data.identity?.webhook?.name || 'Vesper'} • ${data.guild.name}`)}">
    </div>` : '';

  const thumbnailField = defaults.supportsThumbnail ? `
    <label class="inline-check">
      <input id="embed-${kind}-thumbnail" type="checkbox" data-embed="${kind}" ${saved.thumbnail === false ? '' : 'checked'}>
      <span>Mostrar el avatar del miembro</span>
    </label>` : '';

  return card({
    eyebrow: `Embed de ${label.toLowerCase()}`,
    title: label,
    description: 'Deja un campo vacío para conservar el texto original del servidor.',
    actions: `<button class="button ghost sm" type="button" data-embed-reset="${kind}">Restablecer</button>`,
    body: `
      <div class="editor-layout">
        <form id="form-embed-${kind}" class="form">
          ${layoutChooser('embed', 'data-embed', kind, saved.layout, defaults.layout)}
          <div class="field wide">
            <label for="embed-${kind}-title">Título</label>
            ${formatToolbar(`embed-${kind}-title`)}
            <input id="embed-${kind}-title" type="text" maxlength="240" data-embed="${kind}"
                   value="${escapeHtml(saved.title || '')}" placeholder="${escapeHtml(fallback.title || '')}">
          </div>
          <div class="field wide">
            <label for="embed-${kind}-message">Mensaje</label>
            ${formatToolbar(`embed-${kind}-message`)}
            <textarea id="embed-${kind}-message" maxlength="3000" data-embed="${kind}"
                      placeholder="${escapeHtml(fallback.message || '')}">${escapeHtml(saved.message || '')}</textarea>
          </div>
          ${footerField}
          <div class="field wide">
            <label for="embed-${kind}-image">Imagen o GIF (enlace)</label>
            <input id="embed-${kind}-image" type="url" maxlength="500" data-embed="${kind}"
                   value="${escapeHtml(saved.image || '')}" placeholder="${fallback.image ? 'Vacío: se usa la imagen de fábrica' : 'Pega aquí el enlace de la imagen'}">
          </div>
          <div class="form-row">
            <div class="field">
              <span class="field-label">Color</span>
              <div class="color-field">
                <input id="embed-${kind}-color" type="color" data-embed="${kind}"
                       value="${escapeHtml(saved.color || fallback.color || '#5865F2')}" ${hasColor ? '' : 'disabled'}>
                <label class="inline-check">
                  <input id="embed-${kind}-usecolor" type="checkbox" data-embed="${kind}" ${hasColor ? 'checked' : ''}>
                  <span>Usar color propio</span>
                </label>
              </div>
            </div>
            <div class="field">${thumbnailField}</div>
          </div>
          ${formActions(`Guardar ${label.toLowerCase()}`)}
        </form>

        <div class="editor-preview">
          <p class="eyebrow">Vista previa</p>
          <div class="preview-shell">
            <div class="discord-message" id="preview-${kind}"></div>
          </div>
          <p class="preview-caption">Aproximación. Discord ajusta el espaciado y el tamaño de la imagen.</p>
        </div>
      </div>`
  });
}

function chosenLayout(name) {
  const picked = document.querySelector(`input[name="${name}"]:checked`);
  return picked && picked.value !== 'auto' ? picked.value : null;
}

function embedValues(kind) {
  const read = suffix => $(`#embed-${kind}-${suffix}`)?.value ?? '';
  const useColor = $(`#embed-${kind}-usecolor`)?.checked;
  const thumbnail = $(`#embed-${kind}-thumbnail`);
  return {
    layout: chosenLayout(`embed-${kind}-layout`),
    title: read('title').trim() || null,
    message: read('message').trim() || null,
    footer: read('footer').trim() || null,
    image: read('image').trim() || null,
    color: useColor ? read('color') : null,
    thumbnail: thumbnail ? thumbnail.checked : true
  };
}

function refreshEmbedPreview(kind) {
  const container = $(`#preview-${kind}`);
  if (!container) return;
  const data = state.data;
  const defaults = data.embedDefaults || {};
  const fallback = defaults[kind] || {};
  const values = embedValues(kind);
  const componentsV2 = (values.layout || defaults.layout) === 'components_v2';

  const resolved = {
    title: values.title ?? fallback.title,
    message: values.message ?? fallback.message,
    footer: values.footer ?? (componentsV2 ? null : `${data.identity?.webhook?.name || 'Vesper'} • ${data.guild.name}`),
    image: values.image ?? fallback.image ?? null,
    thumbnail: values.thumbnail
  };
  const color = values.color || fallback.color || '#5865F2';
  const author = identityValues();

  container.innerHTML = `
    ${messageHeaderMarkup(author)}
      ${embedPreviewMarkup(resolved, { componentsV2, memberAvatar: state.session.user.discord?.avatar || null })}
    </div>`;

  const embed = container.querySelector('.embed-preview');
  if (embed) embed.style.setProperty('--embed-accent', color);
  wireImageFallbacks(container);
}

function renderBienvenidas() {
  const data = state.data;
  const config = data.config;
  const defaults = data.embedDefaults || {};
  const features = config.features || {};

  const variables = VARIABLES.map(([token, description]) =>
    `<li><button type="button" data-variable="${escapeHtml(token)}"><code>${escapeHtml(token)}</code></button> · ${escapeHtml(description)}</li>`).join('');

  const channelWarnings = [];
  if (features.welcome && !config.general?.welcomeChannel) channelWarnings.push('El módulo de bienvenida está activo pero no hay canal elegido: el mensaje no se publica en ningún sitio.');
  if (features.goodbye && !config.general?.goodbyeChannel) channelWarnings.push('El módulo de despedida está activo pero no hay canal elegido.');

  return `
    ${channelWarnings.length ? `<div class="callout warn"><strong>Revisa los canales.</strong><span>${escapeHtml(channelWarnings.join(' '))}</span></div>` : ''}

    ${card({
      eyebrow: 'Dónde se publican',
      title: 'Canales de bienvenida y despedida',
      description: `Solo aparecen canales de texto donde ${botLabel()} puede escribir e insertar enlaces.`,
      body: `
        <form id="form-welcome-channels" class="form">
          <div class="form-row">
            <div class="field">
              <label for="channel-welcome">Canal de bienvenida</label>
              <select id="channel-welcome">${selectOptions(data.channels, config.general?.welcomeChannel)}</select>
            </div>
            <div class="field">
              <label for="channel-goodbye">Canal de despedida</label>
              <select id="channel-goodbye">${selectOptions(data.channels, config.general?.goodbyeChannel)}</select>
            </div>
            <div class="field">
              <label for="channel-boost">Canal de agradecimiento por boosts</label>
              <select id="channel-boost">${selectOptions(data.channels, config.general?.boostChannel, 'Usar el de bienvenida')}</select>
              <span class="hint">Donde ${botLabel()} da las gracias cuando alguien mejora el servidor.</span>
            </div>
          </div>
          ${formActions('Guardar canales')}
        </form>`
    })}

    ${formatGuideCard()}

    ${card({
      eyebrow: 'Datos',
      title: 'Datos que puedes insertar',
      description: `${defaults.note || ''} Oprime una para escribirla donde tengas el cursor.`,
      body: `<ul class="var-list">${variables}</ul>`
    })}

    ${embedEditorCard('welcome')}
    ${embedEditorCard('goodbye')}`;
}

/* ---------------------------------------------------------------- */
/* Todos los mensajes del bot                                        */
/* ---------------------------------------------------------------- */

// Valores con los que sale un mensaje si no se toca nada. Para bienvenida y
// despedida los calcula el backend a partir del diseño real del servidor; para
// el resto vienen del catálogo.
function messageFactoryDefaults(item) {
  const embedDefaults = state.data.embedDefaults || {};
  if (item.id === 'welcome' || item.id === 'goodbye') return embedDefaults[item.id] || {};
  return item.factory || {};
}

// El texto con el que sale el mensaje hoy, escrito como se escribiría en el
// editor. Cuando el aviso son recuadros (quién, dónde, cuándo) se traducen a
// líneas «**Nombre**: valor», que es lo más parecido que se puede escribir a
// mano en el cuerpo.
function originalBody(item) {
  const factory = messageFactoryDefaults(item);
  if (factory.message) return factory.message;
  const fields = factory.fields || [];
  if (!fields.length) return '';
  return fields.map(([name, value]) => `**${name}**: ${value}`).join('\n');
}

// La última caja de texto que tuvo el foco dentro de este formulario. El
// navegador quita el foco al oprimir el botón, así que se apunta antes.
let ultimoCampo = null;

function recordarCampo(root) {
  root.querySelectorAll('input[type="text"], input[type="url"], textarea').forEach(campo => {
    campo.addEventListener('focus', () => { ultimoCampo = campo; });
  });
}

function campoEnFoco(boton) {
  const formulario = boton.closest('form') || boton.closest('.message-item') || document;
  if (ultimoCampo && formulario.contains(ultimoCampo)) return ultimoCampo;
  return formulario.querySelector('textarea') || formulario.querySelector('input[type="text"]');
}

// Lo poco que cambia al guardar un mensaje: la etiqueta «Personalizado» y el
// botón de restablecer. Antes se repintaba la sección entera para esto.
function marcarMensajeGuardado(root, item) {
  const guardado = state.data.config.embeds?.[item.id] || {};
  const personalizado = ['author', 'title', 'message', 'footer', 'image', 'color', 'layout']
    .some(campo => guardado[campo]);
  const bloque = root.querySelector(`[data-message="${item.id}"]`);
  const etiqueta = bloque?.querySelector('summary .tag');
  if (etiqueta) {
    etiqueta.textContent = personalizado ? 'Personalizado' : 'Original';
    etiqueta.classList.toggle('accent', personalizado);
  }
  const restablecer = root.querySelector(`[data-msg-reset="${item.id}"]`);
  if (restablecer) restablecer.disabled = !personalizado;
  const bandera = root.querySelector(`#form-msg-${item.id} .dirty-flag`);
  if (bandera) bandera.hidden = true;
}

function messageEditorMarkup(item) {
  const saved = state.data.config.embeds?.[item.id] || {};
  const factory = messageFactoryDefaults(item);
  const hasColor = Boolean(saved.color);
  const customised = ['author', 'title', 'message', 'footer', 'image', 'color', 'layout'].some(field => saved[field]);

  const layoutField = item.plainText
    ? ''
    : item.fixedLayout
      ? '<p class="hint">Este mensaje siempre sale como bloque moderno, porque es la única forma de llevar los botones dentro.</p>'
      : layoutChooser('msg', 'data-msg', item.id, saved.layout, item.defaultLayout);

  // Discord no aplica formato al título de un embed clásico: sale tal cual. En
  // el contenedor V2 sí, y por eso ahí es donde se puede agrandar la letra.
  const classicNow = (saved.layout || item.defaultLayout) !== 'components_v2';
  // La línea de arriba de un registro: «Rol borrado · Ankerie Dimension».
  const authorField = item.plainText || !factory.author ? '' : `
    <div class="field wide">
      <label for="msg-${item.id}-author">Línea de arriba</label>
      <input id="msg-${item.id}-author" type="text" maxlength="250" data-msg="${item.id}"
             value="${escapeHtml(saved.author || '')}" placeholder="${escapeHtml(factory.author)}">
      <span class="hint">Qué pasó y dónde. Sale en pequeño, junto a la foto.</span>
    </div>`;

  const titleField = item.plainText ? '' : `
    <div class="field wide">
      <label for="msg-${item.id}-title">Título</label>
      ${formatToolbar(`msg-${item.id}-title`, { compact: true })}
      <input id="msg-${item.id}-title" type="text" maxlength="240" data-msg="${item.id}"
             value="${escapeHtml(saved.title || '')}" placeholder="${escapeHtml(factory.title || 'Sin título')}">
      <span class="hint" data-title-hint="${item.id}"${classicNow ? '' : ' hidden'}>En el embed clásico el título sale sin formato. Para agrandar la letra, cambia a Bloque moderno.</span>
    </div>`;

  const footerField = item.supports.footer ? `
    <div class="field">
      <label for="msg-${item.id}-footer">Pie de página</label>
      <input id="msg-${item.id}-footer" type="text" maxlength="200" data-msg="${item.id}"
             value="${escapeHtml(saved.footer || '')}" placeholder="${escapeHtml(factory.footer || 'Sin pie')}">
    </div>` : '';

  const imageField = item.supports.image ? `
    <div class="field">
      <label for="msg-${item.id}-image">Imagen (enlace)</label>
      <input id="msg-${item.id}-image" type="url" maxlength="500" data-msg="${item.id}"
             value="${escapeHtml(saved.image || '')}" placeholder="${factory.image ? 'Vacío: se usa la imagen de fábrica' : 'Pega aquí el enlace de la imagen'}">
    </div>` : '';

  const colorField = item.plainText ? '' : `
    <div class="field">
      <span class="field-label">Color</span>
      <div class="color-field">
        <input id="msg-${item.id}-color" type="color" data-msg="${item.id}"
               value="${escapeHtml(saved.color || factory.color || '#5865F2')}" ${hasColor ? '' : 'disabled'}>
        <label class="inline-check">
          <input id="msg-${item.id}-usecolor" type="checkbox" data-msg="${item.id}" ${hasColor ? 'checked' : ''}>
          <span>Usar color propio</span>
        </label>
      </div>
    </div>`;

  const thumbField = item.supports.thumbnail ? `
    <label class="inline-check">
      <input id="msg-${item.id}-thumbnail" type="checkbox" data-msg="${item.id}" ${saved.thumbnail === false ? '' : 'checked'}>
      <span>Mostrar la imagen de perfil</span>
    </label>` : '';

  // Fichas en vez de una lista larga: se pulsan y se escriben donde tengas el
  // cursor, así que ya no hay que copiar arriba y bajar a pegar.
  const variables = (item.variables || []).map(([token, description]) =>
    `<button type="button" class="var-chip" data-variable="${escapeHtml(token)}"
             data-variable-target="msg-${item.id}-message"
             title="${escapeHtml(description)}">${escapeHtml(token)}</button>`).join('');

  const bodyHint = item.plainText
    ? 'Este mensaje es texto normal, no un embed.'
    : 'Vacío = sale como ahora. Lo que escribas aquí sustituye al cuerpo entero.';

  // Empezar desde cero delante de una caja vacía es lo que hace que nadie
  // toque los mensajes. Este botón escribe el texto original en el formulario
  // para tener una base que retocar.
  const baseText = originalBody(item);
  const baseButton = baseText
    ? `<button class="button ghost" type="button" data-msg-base="${item.id}">Partir del original</button>`
    : '';

  return `
    <details class="message-item"${customised ? ' open' : ''} data-message="${item.id}">
      <summary>
        <span class="message-summary">
          <strong>${escapeHtml(item.label)}</strong>
          <small>${escapeHtml(item.description)}</small>
        </span>
        <span class="tag ${customised ? 'accent' : ''}">${customised ? 'Personalizado' : 'Original'}</span>
      </summary>
      <div class="editor-layout">
        <form id="form-msg-${item.id}" class="form">
          ${authorField}
          ${titleField}
          <div class="field wide">
            <label for="msg-${item.id}-message">${item.plainText ? 'Mensaje' : 'Cuerpo del mensaje'}</label>
            ${formatToolbar(`msg-${item.id}-message`)}
            <textarea id="msg-${item.id}-message" maxlength="3000" data-msg="${item.id}"
                      placeholder="${escapeHtml(factory.message || '')}">${escapeHtml(saved.message || '')}</textarea>
            <span class="hint">${escapeHtml(bodyHint)}</span>
          </div>

          ${variables ? `
          <div class="field wide">
            <span class="field-label">Datos que puedes meter${help('Oprime uno y se escribe donde tengas el cursor. Déjale el cursor encima para ver qué pone cada uno. {user} pone una mención con enlace al perfil; {username} y {displayName} ponen el nombre a secas, y son los que hay que usar con quien ya no está en el servidor, porque a esa persona Discord ya no la puede mencionar.')}</span>
            <div class="var-chips">${variables}</div>
          </div>` : ''}

          ${layoutField || colorField || footerField || imageField || thumbField ? `
          <details class="more-options" data-panel="opciones-${item.id}">
            <summary>Color, imagen y formato</summary>
            ${layoutField}
            <div class="form-row">
              ${colorField}
              ${footerField}
              ${imageField}
              ${thumbField ? `<div class="field">${thumbField}</div>` : ''}
            </div>
          </details>` : ''}

          <div class="form-actions">
            <button class="button" type="submit">Guardar</button>
            ${baseButton}
            <button class="button ghost" type="button" data-msg-reset="${item.id}" ${customised ? '' : 'disabled'}>Restablecer</button>
            <span class="dirty-flag" hidden>Cambios sin guardar</span>
          </div>
        </form>
        <div class="editor-preview">
          <p class="eyebrow">Vista previa</p>
          <div class="preview-shell"><div class="discord-message" id="msg-preview-${item.id}"></div></div>
        </div>
      </div>
    </details>`;
}

function messageValues(id) {
  const read = suffix => document.querySelector(`#msg-${id}-${suffix}`)?.value ?? '';
  const useColor = document.querySelector(`#msg-${id}-usecolor`)?.checked;
  const thumbnail = document.querySelector(`#msg-${id}-thumbnail`);
  const colorInput = document.querySelector(`#msg-${id}-color`);
  const values = {
    author: read('author').trim() || null,
    title: read('title').trim() || null,
    message: read('message').trim() || null,
    footer: read('footer').trim() || null,
    image: read('image').trim() || null
  };
  if (document.querySelector(`input[name="msg-${id}-layout"]`)) values.layout = chosenLayout(`msg-${id}-layout`);
  if (colorInput) values.color = useColor ? read('color') : null;
  if (thumbnail) values.thumbnail = thumbnail.checked;
  return values;
}

function refreshMessagePreview(item) {
  const container = document.querySelector(`#msg-preview-${item.id}`);
  if (!container) return;
  const factory = messageFactoryDefaults(item);
  const values = messageValues(item.id);
  const author = identityValues();

  if (item.plainText) {
    const text = sampleValues(values.message ?? factory.message ?? '');
    container.innerHTML = `${messageHeaderMarkup(author)}<div class="embed-desc">${renderMarkdown(text)}</div></div>`;
    return;
  }

  // Si nadie ha escrito un cuerpo propio, el aviso sale con sus recuadros.
  // En cuanto se escribe algo, ese texto los sustituye —igual que hace el
  // bot— así que la vista previa los quita.
  const body = values.message ?? factory.message ?? null;
  const resolved = {
    title: values.title ?? factory.title,
    message: body,
    fields: body ? [] : (factory.fields || []),
    footer: values.footer ?? factory.footer ?? null,
    image: sampleValues(values.image ?? factory.image ?? '') || null,
    thumbnail: values.thumbnail !== false && item.supports.thumbnail,
    author: values.author ?? factory.author ?? null,
    showThumb: false
  };
  const color = values.color || factory.color || '#5865F2';

  const preview = embedPreviewMarkup(resolved, {
    componentsV2: item.fixedLayout === 'components_v2' || (values.layout || item.defaultLayout) === 'components_v2',
    memberAvatar: state.session.user.discord?.avatar || null
  });
  container.innerHTML = `${messageHeaderMarkup(author)}${withFixedButtons(preview, item.id)}</div>`;

  const embed = container.querySelector('.embed-preview');
  if (embed) embed.style.setProperty('--embed-accent', color);
  wireImageFallbacks(container);
}

/* ---------------------------------------------------------------- */
/* Paquetes de mensajes                                              */
/* ---------------------------------------------------------------- */

// Personalizar 38 mensajes a mano es una tarde entera. Un paquete los escribe
// todos de golpe en una misma voz, y luego se retoca lo que haga falta.
function themeCardMarkup(theme) {
  const sample = theme.sample?.welcome || {};
  const active = state.data.activeMessageTheme === theme.id;
  return `
    <button type="button" class="theme-card${active ? ' active' : ''}" data-apply-theme="${escapeHtml(theme.id)}"${active ? ' aria-current="true"' : ''}>
      ${active ? '<span class="tag accent theme-active">En uso</span>' : ''}
      <span class="theme-swatches" aria-hidden="true">
        ${(theme.swatches || []).map(color => `<span data-swatch="${escapeHtml(color)}"></span>`).join('')}
      </span>
      <strong>${escapeHtml(theme.name)}</strong>
      <small>${escapeHtml(theme.tagline)}</small>
      <span class="theme-sample">${renderMarkdown(sampleValues(sample.title || ''))}</span>
      <span class="theme-count">${theme.count} mensajes</span>
    </button>`;
}

function themePickerCard() {
  const themes = state.data.messageThemes || [];
  if (!themes.length) return '';

  return card({
    eyebrow: 'De una vez',
    title: 'Paquetes de mensajes',
    description: 'Escribe todos los mensajes de golpe, en un mismo tono.',
    ayuda: 'Aplicar un paquete reescribe todos los mensajes. Los que no hayas tocado siguen al paquete en uso, también los que se añadan más adelante. Se deshace eligiendo otro o «Sin paquete».',
    body: `
      <div class="theme-grid">
        ${themes.map(themeCardMarkup).join('')}
        <button type="button" class="theme-card plain${state.data.activeMessageTheme ? '' : ' active'}" data-apply-theme="ninguno">
          <span class="theme-swatches" aria-hidden="true">${['#5865F2', '#57F287', '#ED4245', '#FAA61A'].map(color => `<span data-swatch="${color}"></span>`).join('')}</span>
          <strong>Sin paquete</strong>
          <small>Los textos originales de ${botLabel()}, sin ninguna personalización.</small>
          <span class="theme-sample">📥 Miembro entró</span>
          <span class="theme-count">vuelve a lo de fábrica</span>
        </button>
      </div>
      <p class="hint">Reescribe todos los mensajes. Se puede deshacer.</p>`
  });
}

function bindThemePicker(root) {
  // El panel prohíbe los atributos `style` en línea por su propia política de
  // seguridad, así que las muestras de color se pintan desde JavaScript.
  root.querySelectorAll('[data-swatch]').forEach(swatch => {
    swatch.style.setProperty('--c', swatch.dataset.swatch);
  });

  root.querySelectorAll('[data-apply-theme]').forEach(button => {
    button.addEventListener('click', async () => {
      const id = button.dataset.applyTheme;
      const theme = (state.data.messageThemes || []).find(item => item.id === id);
      const nombre = theme?.name || 'los textos originales';

      if (!await confirmDialog({
        title: id === 'ninguno' ? 'Quitar la personalización' : `Aplicar el paquete «${nombre}»`,
        message: id === 'ninguno'
          ? 'Todos los mensajes volverán a su texto original y se perderá lo que hayas escrito.'
          : `Se reescribirán todos los mensajes con el tono de «${nombre}». Se perderá lo que hayas escrito en ellos.`,
        confirmLabel: id === 'ninguno' ? 'Quitar' : 'Aplicar',
        danger: true
      })) return;

      button.disabled = true;
      try {
        const result = await api(`/guilds/${state.guildId}/message-theme`, {
          method: 'POST',
          body: JSON.stringify({ theme: id })
        });
        state.data.config = result.config;
        toast(id === 'ninguno' ? 'Mensajes devueltos a su texto original.' : `Paquete «${nombre}» aplicado.`, 'ok');
        await selectGuild(state.guildId, { keepSection: true, silent: true });
      } catch (error) {
        toast(error.message, 'bad');
      } finally {
        button.disabled = false;
      }
    });
  });
}

function renderMensajes() {
  const catalog = state.data.messageCatalog || [];
  if (!catalog.length) {
    return card({ eyebrow: 'Mensajes', title: 'No hay catálogo disponible', description: 'Actualiza la página para volver a cargarlo.', body: '' });
  }

  const total = catalog.reduce((sum, group) => sum + group.items.length, 0);
  const customised = catalog.reduce((sum, group) =>
    sum + group.items.filter(item => ['author', 'title', 'message', 'footer', 'image', 'color', 'layout']
      .some(field => state.data.config.embeds?.[item.id]?.[field])).length, 0);

  const groups = catalog.map(group => card({
    eyebrow: group.group,
    title: `${group.items.length} ${group.items.length === 1 ? 'mensaje' : 'mensajes'}`,
    description: 'Ábrelo para ver cómo queda y cambiar lo que quieras.',
    body: `<div class="message-list">${group.items.map(messageEditorMarkup).join('')}</div>`
  })).join('');

  return `
    <div class="callout info">
      <strong>${customised} de ${total} mensajes personalizados.</strong>
      <span>Abre cualquiera y verás justo cómo queda. Los que no toques salen como ahora.</span>
    </div>
    ${themePickerCard()}
    ${formatGuideCard()}
    ${groups}`;
}

function bindMensajes(root) {
  const items = (state.data.messageCatalog || []).flatMap(group => group.items);
  wireFormatting(root);
  wireLayoutChoice(root);
  bindThemePicker(root);

  for (const item of items) {
    const form = root.querySelector(`#form-msg-${item.id}`);
    if (!form) continue;

    const update = () => {
      refreshMessagePreview(item);
      const hint = root.querySelector(`[data-title-hint="${item.id}"]`);
      if (hint) {
        const layout = document.querySelector(`input[name="msg-${item.id}-layout"]`)
          ? chosenLayout(`msg-${item.id}-layout`)
          : item.defaultLayout;
        hint.hidden = layout === 'components_v2';
      }
    };
    form.addEventListener('input', event => {
      if (event.target.id === `msg-${item.id}-usecolor`) {
        const picker = document.querySelector(`#msg-${item.id}-color`);
        if (picker) picker.disabled = !event.target.checked;
      }
      update();
    });
    form.addEventListener('change', update);

    form.addEventListener('submit', async event => {
      event.preventDefault();
      const guardado = await saveConfig(
        { embeds: { [item.id]: messageValues(item.id) } },
        `«${item.label}» guardado.`,
        event.submitter,
        { rerender: false }
      );
      // Sin repintar la sección: se actualiza a mano lo poco que cambia, así
      // el mensaje se queda abierto y la página no salta al principio.
      if (guardado) marcarMensajeGuardado(root, item);
    });

    root.querySelector(`[data-msg-base="${item.id}"]`)?.addEventListener('click', () => {
      const factory = messageFactoryDefaults(item);
      const body = document.querySelector(`#msg-${item.id}-message`);
      const title = document.querySelector(`#msg-${item.id}-title`);
      if (title && !title.value.trim() && factory.title) title.value = factory.title;
      if (body) {
        body.value = originalBody(item);
        body.focus();
      }
      update();
      markDirty(form);
      toast('Texto original copiado al editor. Retócalo y guarda.', 'ok');
    });

    root.querySelector(`[data-msg-reset="${item.id}"]`)?.addEventListener('click', async event => {
      if (!await confirmDialog({
        title: `Restablecer «${item.label}»`,
        message: 'Volverá al formato original y se perderá tu texto.',
        confirmLabel: 'Restablecer',
        danger: true
      })) return;
      saveConfig(
        { embeds: { [item.id]: { author: null, title: null, message: null, footer: null, image: null, color: null, layout: null, thumbnail: true } } },
        `«${item.label}» restablecido.`,
        event.currentTarget
      );
    });

    // La vista previa solo se pinta al desplegar, para no montar 30 a la vez.
    const details = root.querySelector(`[data-message="${item.id}"]`);
    details?.addEventListener('toggle', () => { if (details.open) update(); });
    if (details?.open) update();
  }

  root.querySelectorAll('[data-variable]').forEach(button => {
    // Antes copiaba al portapapeles y había que ir a buscar la caja y pegar.
    // Ahora se escribe donde tengas el cursor; si no hay ninguno, en el cuerpo.
    button.addEventListener('click', () => {
      const destino = campoEnFoco(button) || root.querySelector(`#${CSS.escape(button.dataset.variableTarget || '')}`);
      if (!destino) {
        toast('Pon el cursor en un cuadro de texto y vuelve a oprimir.', 'bad');
        return;
      }
      applyFormat(destino, { insert: button.dataset.variable });
      destino.focus();
      destino.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
}

/* ---------------------------------------------------------------- */
/* Publicaciones manuales                                            */
/* ---------------------------------------------------------------- */

const CUSTOM_DRAFT_VERSION = 2;

function customDraftKey() {
  return `vesper.publicacion.${state.guildId}`;
}

function emptyCustomDraft() {
  return {
    version: CUSTOM_DRAFT_VERSION,
    channelId: '',
    mentionRoleId: '',
    content: '',
    embed: {
      author: { name: '', url: '', iconUrl: '' },
      title: '',
      url: '',
      description: '',
      color: state.data?.config?.profile?.primaryColor || '#5865F2',
      thumbnail: '',
      image: '',
      fields: [],
      footer: { text: '', iconUrl: '' },
      timestamp: false
    },
    buttons: [],
    roleMenu: { enabled: false, mode: 'toggle', placeholder: 'Elige tus roles', roles: [] }
  };
}

// Publicación ya enviada que se está editando (null = publicación nueva).
// Mientras se edita, el borrador local de la publicación nueva no se toca.
function customEditing() {
  return state.customEdit && state.customEdit.guildId === state.guildId ? state.customEdit : null;
}

function loadCustomDraft() {
  const editing = customEditing();
  if (editing) return mergeCustomDraft(editing.draft);
  try {
    return mergeCustomDraft(JSON.parse(localStorage.getItem(customDraftKey()) || 'null'));
  } catch {
    return emptyCustomDraft();
  }
}

function mergeCustomDraft(saved) {
  const base = emptyCustomDraft();
  try {
    if (!saved || ![1, CUSTOM_DRAFT_VERSION].includes(saved.version)) return base;
    return {
      ...base,
      ...saved,
      embed: {
        ...base.embed,
        ...(saved.embed || {}),
        author: { ...base.embed.author, ...(saved.embed?.author || {}) },
        footer: { ...base.embed.footer, ...(saved.embed?.footer || {}) },
        fields: Array.isArray(saved.embed?.fields) ? saved.embed.fields.slice(0, 25) : []
      },
      buttons: Array.isArray(saved.buttons) ? saved.buttons.slice(0, 20).map(button => ({ type: 'link', style: 'secondary', roleAction: 'toggle', ...button })) : [],
      roleMenu: {
        ...base.roleMenu,
        ...(saved.roleMenu || {}),
        roles: Array.isArray(saved.roleMenu?.roles)
          ? saved.roleMenu.roles.map(role => typeof role === 'string' ? role : role.roleId).filter(Boolean).slice(0, 25)
          : []
      }
    };
  } catch {
    return base;
  }
}

function customFieldMarkup(field = {}, index = 0) {
  return `
    <div class="composer-row" data-custom-field>
      <div class="composer-row-main">
        <div class="field">
          <label for="custom-field-name-${index}">Nombre</label>
          <input id="custom-field-name-${index}" data-field-name type="text" maxlength="256" value="${escapeHtml(field.name || '')}" placeholder="Por ejemplo: Fecha" required>
        </div>
        <div class="field grow">
          <label for="custom-field-value-${index}">Contenido</label>
          <textarea id="custom-field-value-${index}" data-field-value rows="2" maxlength="1024" placeholder="El contenido del campo" required>${escapeHtml(field.value || '')}</textarea>
        </div>
      </div>
      <div class="composer-row-actions">
        <label class="check compact"><input data-field-inline type="checkbox"${field.inline ? ' checked' : ''}><span>En línea</span></label>
        <button class="button ghost sm" type="button" data-remove-custom-field aria-label="Quitar campo">Quitar</button>
      </div>
    </div>`;
}

function customButtonMarkup(button = {}, index = 0) {
  const canVerify = state.data?.guild?.tier === 'primary_main';
  const types = ['link', 'channel', 'role', 'ticket', ...(canVerify || button.type === 'verify' ? ['verify'] : [])];
  const type = types.includes(button.type) ? button.type : 'link';
  const channels = state.data?.channels || [];
  const roles = state.data?.assignableRoles || [];
  return `
    <div class="composer-row" data-custom-button>
      <div class="composer-row-main three">
        <div class="field">
          <label for="custom-button-type-${index}">Función</label>
          <select id="custom-button-type-${index}" data-button-type>
            <option value="link"${type === 'link' ? ' selected' : ''}>Abrir enlace</option>
            <option value="channel"${type === 'channel' ? ' selected' : ''}>Ir a un canal</option>
            <option value="role"${type === 'role' ? ' selected' : ''}>Dar o quitar rol</option>
            <option value="ticket"${type === 'ticket' ? ' selected' : ''}>Abrir ticket</option>
            ${types.includes('verify') ? `<option value="verify"${type === 'verify' ? ' selected' : ''}>Verificar (entrar al servidor)</option>` : ''}
          </select>
        </div>
        <div class="field">
          <label for="custom-button-label-${index}">Texto</label>
          <input id="custom-button-label-${index}" data-button-label type="text" maxlength="80" value="${escapeHtml(button.label || '')}" placeholder="Visitar sitio" required>
        </div>
        <div class="field emoji-field">
          <label for="custom-button-emoji-${index}">Emoji</label>
          <input id="custom-button-emoji-${index}" data-button-emoji type="text" maxlength="100" value="${escapeHtml(button.emoji || '')}" placeholder="✨">
        </div>
      </div>
      <div class="composer-row-main" data-button-panel="link">
        <div class="field grow"><label for="custom-button-url-${index}">Enlace HTTPS</label><input id="custom-button-url-${index}" data-button-url type="url" maxlength="500" value="${escapeHtml(button.url || '')}" placeholder="Pega aquí el enlace de la imagen" pattern="https://.*"></div>
      </div>
      <div class="composer-row-main" data-button-panel="channel">
        <div class="field grow"><label for="custom-button-channel-${index}">Canal</label><select id="custom-button-channel-${index}" data-button-channel>${selectOptions(channels, button.channelId, 'Elige un canal')}</select></div>
      </div>
      <div class="composer-row-main" data-button-panel="role">
        <div class="field grow"><label for="custom-button-role-${index}">Rol autogestionable</label><select id="custom-button-role-${index}" data-button-role>${selectOptions(roles, button.roleId, 'Elige un rol')}</select></div>
        <div class="field"><label for="custom-button-role-action-${index}">Acción</label><select id="custom-button-role-action-${index}" data-button-role-action>
          <option value="toggle"${button.roleAction === 'toggle' || !button.roleAction ? ' selected' : ''}>Alternar</option>
          <option value="add"${button.roleAction === 'add' ? ' selected' : ''}>Dar rol</option>
          <option value="remove"${button.roleAction === 'remove' ? ' selected' : ''}>Quitar rol</option>
        </select></div>
      </div>
      <div class="composer-row-actions">
        <div class="field compact" data-button-style-wrap>
          <label for="custom-button-style-${index}">Color</label>
          <select id="custom-button-style-${index}" data-button-style>
            ${[['primary', 'Azul'], ['secondary', 'Gris'], ['success', 'Verde'], ['danger', 'Rojo']].map(([value, label]) => `<option value="${value}"${(button.style || 'secondary') === value ? ' selected' : ''}>${label}</option>`).join('')}
          </select>
        </div>
        <span class="hint" data-button-ticket-hint>Usa la configuración actual de Tickets.</span>
        <span class="hint" data-button-verify-hint>Da el rol de verificación de Embers Void, sin dejar mensaje.</span>
        <button class="button ghost sm" type="button" data-remove-custom-button aria-label="Quitar botón">Quitar</button>
      </div>
    </div>`;
}

function renderPublicar() {
  const editing = customEditing();
  const draft = loadCustomDraft();
  const channels = (state.data.channels || []).filter(channel => channel.sendable !== false);
  const noChannels = channels.length === 0;
  const editingChannel = editing ? (state.data.channels || []).find(channel => channel.id === editing.channelId) : null;

  return `
    <div class="callout info">
      <strong>Esta publicación es independiente de los mensajes automáticos.</strong>
      <span>Se envía una vez al canal que elijas. Puedes añadir enlaces, accesos a canales, tickets y autorroles. El borrador queda solo en este navegador.</span>
    </div>
    ${card({
      eyebrow: 'Enviadas',
      title: 'Publicaciones enviadas',
      description: 'Las que se enviaron desde aquí y siguen en Discord. Ábrelas para cambiarlas o bórralas.',
      ayuda: 'El panel no guarda el texto de las publicaciones: lo lee de Discord al abrirlas. Aparecen las enviadas en los últimos meses, mientras se conserva el historial de cambios.',
      actions: '<button class="button quiet sm" type="button" id="refresh-custom-sent">Actualizar</button>',
      body: `<form id="custom-open-link" class="composer-row-main" data-no-dirty>
          <div class="field grow">
            <label for="custom-open-link-url">Abrir otra publicación de ${botLabel()}</label>
            <input id="custom-open-link-url" type="url" inputmode="url" placeholder="https://discord.com/channels/…" required>
            <span class="hint">En Discord: clic derecho sobre el mensaje › Copiar enlace del mensaje. Sirve para las que ${botLabel()} publicó antes de que el panel las registrara.</span>
          </div>
          <div class="field"><label>&nbsp;</label><button class="button quiet sm" type="submit">Abrir para editar</button></div>
        </form>
        <div id="custom-sent-list" class="composer-list" aria-live="polite"><p class="hint">Cargando publicaciones…</p></div>`
    })}
    ${noChannels ? `<div class="callout danger"><strong>No hay canales disponibles.</strong><span>${botLabel()} necesita Ver canal, Enviar mensajes e Insertar enlaces en al menos un canal de texto.</span></div>` : ''}
    ${card({
      eyebrow: editing ? 'Editando' : 'Compositor',
      title: editing ? 'Editar publicación' : 'Nueva publicación',
      description: editing
        ? `Los cambios se aplican al mensaje que ya está en #${editingChannel?.name || 'canal'}, sin enviar uno nuevo.`
        : 'Título, imágenes, campos, menciones controladas y componentes interactivos.',
      ayuda: 'Los roles gestionables deben estar debajo del rol del bot. Discord admite cinco filas: hasta 20 botones si también usas un menú de roles, o 25 sin menú.',
      body: `
        <div class="editor-layout composer-layout">
          <form id="form-custom-embed" class="form">
            <div class="field wide">
              <label for="custom-channel">Canal de destino</label>
              <select id="custom-channel" required${noChannels || editing ? ' disabled' : ''}>${selectOptions(editing && editingChannel && !channels.includes(editingChannel) ? [...channels, editingChannel] : channels, draft.channelId, 'Elige un canal')}</select>
              <span class="hint">${editing ? 'Discord no permite mover un mensaje a otro canal. Para eso, envíalo como publicación nueva.' : `Solo aparecen canales donde ${botLabel()} puede publicar embeds.`}</span>
            </div>
            <div class="field wide">
              <label for="custom-mention-role">Mencionar un rol (opcional)</label>
              <select id="custom-mention-role">${selectOptions(state.data.roles || [], draft.mentionRoleId, 'No mencionar ningún rol')}</select>
              <span class="hint">${editing ? 'Al editar, Discord no vuelve a notificar la mención.' : 'Solo se permitirá esta mención; @everyone y menciones escritas dentro del texto quedan bloqueadas.'}</span>
            </div>

            <details class="more-options" open>
              <summary>Texto y título</summary>
              <div class="field wide">
                <label for="custom-content">Texto encima del embed (opcional)</label>
                ${formatToolbar('custom-content', { compact: true })}
                <textarea id="custom-content" rows="3" maxlength="2000" placeholder="Un texto corto fuera del recuadro">${escapeHtml(draft.content || '')}</textarea>
              </div>
              <div class="form-row">
                <div class="field">
                  <label for="custom-title">Título</label>
                  <input id="custom-title" type="text" maxlength="256" value="${escapeHtml(draft.embed.title || '')}" placeholder="Título de la publicación">
                </div>
                <div class="field">
                  <label for="custom-title-url">Enlace del título (opcional)</label>
                  <input id="custom-title-url" type="url" maxlength="500" pattern="https://.*" value="${escapeHtml(draft.embed.url || '')}" placeholder="Pega aquí el enlace de la imagen">
                </div>
              </div>
              <div class="field wide">
                <label for="custom-description">Descripción</label>
                ${formatToolbar('custom-description')}
                <textarea id="custom-description" rows="8" maxlength="4096" placeholder="Escribe el contenido principal del embed…">${escapeHtml(draft.embed.description || '')}</textarea>
              </div>
            </details>

            <details class="more-options">
              <summary>Autor y pie</summary>
              <div class="form-row">
                <div class="field">
                  <label for="custom-author-name">Nombre del autor</label>
                  <input id="custom-author-name" type="text" maxlength="256" value="${escapeHtml(draft.embed.author.name || '')}" placeholder="Nombre opcional">
                </div>
                <div class="field">
                  <label for="custom-author-url">Enlace del autor</label>
                  <input id="custom-author-url" type="url" maxlength="500" pattern="https://.*" value="${escapeHtml(draft.embed.author.url || '')}" placeholder="Pega aquí el enlace de la imagen">
                </div>
              </div>
              <div class="field wide">
                <label for="custom-author-icon">Icono del autor (enlace)</label>
                <input id="custom-author-icon" type="url" maxlength="500" pattern="https://.*" value="${escapeHtml(draft.embed.author.iconUrl || '')}" placeholder="Pega aquí el enlace de la imagen">
              </div>
              <div class="form-row">
                <div class="field">
                  <label for="custom-footer">Texto del pie</label>
                  <input id="custom-footer" type="text" maxlength="2048" value="${escapeHtml(draft.embed.footer.text || '')}" placeholder="Pie opcional">
                </div>
                <div class="field">
                  <label for="custom-footer-icon">Icono del pie (enlace)</label>
                  <input id="custom-footer-icon" type="url" maxlength="500" pattern="https://.*" value="${escapeHtml(draft.embed.footer.iconUrl || '')}" placeholder="Pega aquí el enlace de la imagen">
                </div>
              </div>
              <label class="check"><input id="custom-timestamp" type="checkbox"${draft.embed.timestamp ? ' checked' : ''}><span>Añadir fecha y hora del envío</span></label>
            </details>

            <details class="more-options">
              <summary>Color e imágenes</summary>
              <div class="form-row">
                <div class="field">
                  <label for="custom-color">Color lateral</label>
                  <div class="color-field"><input id="custom-color" type="color" value="${escapeHtml(draft.embed.color || '#5865F2')}"></div>
                </div>
                <div class="field">
                  <label for="custom-thumbnail">Miniatura (enlace)</label>
                  <input id="custom-thumbnail" type="url" maxlength="500" pattern="https://.*" value="${escapeHtml(draft.embed.thumbnail || '')}" placeholder="Pega aquí el enlace de la imagen">
                </div>
              </div>
              <div class="field wide">
                <label for="custom-image">Imagen principal o GIF (enlace)</label>
                <input id="custom-image" type="url" maxlength="500" pattern="https://.*" value="${escapeHtml(draft.embed.image || '')}" placeholder="Pega aquí el enlace de la imagen">
                <span class="hint">Usa un enlace directo público. Discord admite PNG, JPG, WebP y GIF.</span>
              </div>
            </details>

            <details class="more-options"${draft.embed.fields.length ? ' open' : ''}>
              <summary>Campos adicionales · <span id="custom-field-count">${draft.embed.fields.length}/25</span></summary>
              <div id="custom-fields" class="composer-list">${draft.embed.fields.map(customFieldMarkup).join('')}</div>
              <button id="add-custom-field" class="button quiet sm" type="button"${draft.embed.fields.length >= 25 ? ' disabled' : ''}>Añadir campo</button>
            </details>

            <details class="more-options"${draft.buttons.length ? ' open' : ''}>
              <summary>Botones y acciones · <span id="custom-button-count">${draft.buttons.length}/20</span></summary>
              <div id="custom-buttons" class="composer-list">${draft.buttons.map(customButtonMarkup).join('')}</div>
              <button id="add-custom-button" class="button quiet sm" type="button"${draft.buttons.length >= 20 ? ' disabled' : ''}>Añadir botón</button>
            </details>

            <details class="more-options"${draft.roleMenu.enabled ? ' open' : ''}>
              <summary>Menú desplegable de roles</summary>
              <label class="check"><input id="custom-role-menu-enabled" type="checkbox"${draft.roleMenu.enabled ? ' checked' : ''}><span>Activar menú de autorroles</span></label>
              <div class="form-row">
                <div class="field">
                  <label for="custom-role-menu-mode">Comportamiento</label>
                  <select id="custom-role-menu-mode">
                    <option value="toggle"${draft.roleMenu.mode === 'toggle' ? ' selected' : ''}>Alternar roles seleccionados</option>
                    <option value="add"${draft.roleMenu.mode === 'add' ? ' selected' : ''}>Solo añadir</option>
                    <option value="remove"${draft.roleMenu.mode === 'remove' ? ' selected' : ''}>Solo quitar</option>
                    <option value="exclusive"${draft.roleMenu.mode === 'exclusive' ? ' selected' : ''}>Uno exclusivo</option>
                  </select>
                </div>
                <div class="field grow">
                  <label for="custom-role-menu-placeholder">Texto del menú</label>
                  <input id="custom-role-menu-placeholder" type="text" maxlength="150" value="${escapeHtml(draft.roleMenu.placeholder || 'Elige tus roles')}">
                </div>
              </div>
              <div class="field wide">
                <label>Roles disponibles (máximo 25)</label>
                ${multiPicker('custom-role-menu-roles', state.data.assignableRoles || [], draft.roleMenu.roles, { addLabel: 'Añadir rol', empty: 'No hay roles que el bot pueda gestionar.' })}
              </div>
            </details>

            <div class="form-actions">
              <button class="button" type="submit"${noChannels && !editing ? ' disabled' : ''}>${editing ? 'Guardar cambios' : 'Enviar a Discord'}</button>
              ${editing
                ? `<button id="cancel-custom-edit" class="button ghost" type="button">Cancelar edición</button>
                   <a class="button quiet" href="${escapeHtml(editing.url || '#')}" target="_blank" rel="noopener noreferrer">Abrir en Discord</a>`
                : '<button id="clear-custom-embed" class="button ghost" type="button">Limpiar borrador</button>'}
            </div>
          </form>

          <div class="editor-preview">
            <p class="eyebrow">Vista previa en vivo</p>
            <div class="preview-shell"><div class="discord-message" id="custom-embed-preview"></div></div>
            <div id="custom-embed-usage" class="usage-line"></div>
          </div>
        </div>`
    })}`;
}

function customEmbedValues() {
  const value = selector => document.querySelector(selector)?.value.trim() || '';
  const fields = [...document.querySelectorAll('[data-custom-field]')].map(row => ({
    name: row.querySelector('[data-field-name]')?.value.trim() || '',
    value: row.querySelector('[data-field-value]')?.value.trim() || '',
    inline: row.querySelector('[data-field-inline]')?.checked === true
  })).filter(field => field.name || field.value);
  const buttons = [...document.querySelectorAll('[data-custom-button]')].map(row => ({
    type: row.querySelector('[data-button-type]')?.value || 'link',
    label: row.querySelector('[data-button-label]')?.value.trim() || '',
    url: row.querySelector('[data-button-url]')?.value.trim() || '',
    channelId: row.querySelector('[data-button-channel]')?.value || '',
    roleId: row.querySelector('[data-button-role]')?.value || '',
    roleAction: row.querySelector('[data-button-role-action]')?.value || 'toggle',
    style: row.querySelector('[data-button-style]')?.value || 'secondary',
    emoji: row.querySelector('[data-button-emoji]')?.value.trim() || ''
  })).filter(button => button.label || button.url || button.channelId || button.roleId || button.emoji);
  const roleIds = selectedValues(document.querySelector('#custom-role-menu-roles')).slice(0, 25);
  const rolesById = new Map((state.data.assignableRoles || []).map(role => [role.id, role]));

  return {
    version: CUSTOM_DRAFT_VERSION,
    channelId: value('#custom-channel'),
    mentionRoleId: value('#custom-mention-role'),
    content: value('#custom-content'),
    embed: {
      author: { name: value('#custom-author-name'), url: value('#custom-author-url'), iconUrl: value('#custom-author-icon') },
      title: value('#custom-title'),
      url: value('#custom-title-url'),
      description: value('#custom-description'),
      color: document.querySelector('#custom-color')?.value || '#5865F2',
      thumbnail: value('#custom-thumbnail'),
      image: value('#custom-image'),
      fields,
      footer: { text: value('#custom-footer'), iconUrl: value('#custom-footer-icon') },
      timestamp: document.querySelector('#custom-timestamp')?.checked === true
    },
    buttons,
    roleMenu: {
      enabled: document.querySelector('#custom-role-menu-enabled')?.checked === true,
      mode: value('#custom-role-menu-mode') || 'toggle',
      placeholder: value('#custom-role-menu-placeholder') || 'Elige tus roles',
      roles: roleIds.map(roleId => ({ roleId, label: rolesById.get(roleId)?.name || `Rol ${roleId}` }))
    }
  };
}

function saveCustomDraft() {
  if (customEditing()) return;
  try { localStorage.setItem(customDraftKey(), JSON.stringify(customEmbedValues())); } catch {}
}

function refreshCustomPreview() {
  const root = document.querySelector('#custom-embed-preview');
  if (!root) return;
  const draft = customEmbedValues();
  const identity = identityValues();
  const hasEmbedContent = draft.embed.title || draft.embed.description || draft.embed.image ||
    draft.embed.thumbnail || draft.embed.fields.length || draft.embed.author.name || draft.embed.footer.text;
  const preview = {
    author: draft.embed.author.name || null,
    title: draft.embed.title || (hasEmbedContent ? '' : 'Título de tu publicación'),
    message: draft.embed.description || (hasEmbedContent ? '' : 'Aquí verás el contenido mientras lo escribes.'),
    fields: draft.embed.fields,
    footer: draft.embed.footer.text || (draft.embed.timestamp ? ' ' : null),
    image: draft.embed.image || null,
    thumbnail: Boolean(draft.embed.thumbnail),
    showThumb: Boolean(draft.embed.thumbnail),
    timestamp: draft.embed.timestamp
  };
  const actionIcon = { link: '↗', channel: '#', role: '✓', ticket: '🎫', verify: '✓' };
  const buttons = draft.buttons.length
    ? `<div class="discord-components">${draft.buttons.map(button => `<span class="discord-button ${escapeHtml(button.style || 'secondary')}">${button.emoji ? `${escapeHtml(button.emoji)} ` : ''}${escapeHtml(button.label || 'Botón')} <span aria-hidden="true">${actionIcon[button.type] || '↗'}</span></span>`).join('')}</div>`
    : '';
  const roleMenu = draft.roleMenu.enabled
    ? `<div class="discord-role-menu"><span>${escapeHtml(draft.roleMenu.placeholder || 'Elige tus roles')}</span><span>⌄</span></div>`
    : '';
  root.innerHTML = `${messageHeaderMarkup(identity)}
      ${draft.content ? `<div class="message-content">${renderMarkdown(draft.content)}</div>` : ''}
      ${embedPreviewMarkup(preview, {
        authorIcon: draft.embed.author.iconUrl || null,
        thumbnailUrl: draft.embed.thumbnail || null,
        footerIcon: draft.embed.footer.iconUrl || null
      })}
      ${buttons}
      ${roleMenu}
    </div>`;
  const embed = root.querySelector('.embed-preview');
  if (embed) embed.style.setProperty('--embed-accent', draft.embed.color);
  wireImageFallbacks(root);

  const total = [draft.embed.author.name, draft.embed.title, draft.embed.description, draft.embed.footer.text,
    ...draft.embed.fields.flatMap(field => [field.name, field.value])]
    .reduce((sum, text) => sum + text.length, 0);
  const usage = document.querySelector('#custom-embed-usage');
  if (usage) {
    usage.textContent = `${total.toLocaleString(LOCALE)} / 6.000 caracteres del embed · ${draft.embed.fields.length}/25 campos · ${draft.buttons.length}/20 botones · ${draft.roleMenu.enabled ? `${draft.roleMenu.roles.length}/25 roles` : 'sin menú de roles'}`;
    usage.classList.toggle('danger', total > 6000);
  }
}

function refreshComposerCounts() {
  const fields = document.querySelectorAll('[data-custom-field]').length;
  const buttons = document.querySelectorAll('[data-custom-button]').length;
  const fieldCount = document.querySelector('#custom-field-count');
  const buttonCount = document.querySelector('#custom-button-count');
  if (fieldCount) fieldCount.textContent = `${fields}/25`;
  if (buttonCount) buttonCount.textContent = `${buttons}/20`;
  const addField = document.querySelector('#add-custom-field');
  const addButton = document.querySelector('#add-custom-button');
  if (addField) addField.disabled = fields >= 25;
  if (addButton) addButton.disabled = buttons >= 20;
}

function syncCustomButtonRow(row) {
  const type = row.querySelector('[data-button-type]')?.value || 'link';
  row.querySelectorAll('[data-button-panel]').forEach(panel => { panel.hidden = panel.dataset.buttonPanel !== type; });
  const url = row.querySelector('[data-button-url]');
  const channel = row.querySelector('[data-button-channel]');
  const role = row.querySelector('[data-button-role]');
  if (url) url.required = type === 'link';
  if (channel) channel.required = type === 'channel';
  if (role) role.required = type === 'role';
  const style = row.querySelector('[data-button-style-wrap]');
  if (style) style.hidden = ['link', 'channel'].includes(type);
  const ticketHint = row.querySelector('[data-button-ticket-hint]');
  if (ticketHint) ticketHint.hidden = type !== 'ticket';
  const verifyHint = row.querySelector('[data-button-verify-hint]');
  if (verifyHint) verifyHint.hidden = type !== 'verify';
}

function customSentMarkup(posts) {
  if (!posts.length) return '<p class="hint">Todavía no hay publicaciones enviadas desde el panel.</p>';
  const editing = customEditing();
  return posts.map(post => `
    <div class="composer-row" data-sent-post>
      <div class="composer-row-main">
        <div class="field grow">
          <strong>${escapeHtml(post.title)}</strong>
          <span class="hint">#${escapeHtml(post.channelName || 'canal')} · ${escapeHtml(formatDate(post.sentAt))}${post.editedAt ? ` · editada ${escapeHtml(formatDate(post.editedAt))}` : ''}</span>
        </div>
      </div>
      <div class="composer-row-actions">
        ${editing?.messageId === post.messageId ? '<span class="tag">Editando</span>' : `<button class="button quiet sm" type="button" data-edit-post="${escapeHtml(post.messageId)}" data-post-channel="${escapeHtml(post.channelId)}">Editar</button>`}
        <a class="button ghost sm" href="${escapeHtml(post.url)}" target="_blank" rel="noopener noreferrer">Abrir</a>
        <button class="button ghost sm" type="button" data-delete-post="${escapeHtml(post.messageId)}" data-post-channel="${escapeHtml(post.channelId)}" data-post-title="${escapeHtml(post.title)}">Borrar</button>
      </div>
    </div>`).join('');
}

async function loadCustomSent(root) {
  const list = root.querySelector('#custom-sent-list');
  if (!list) return;
  const guildId = state.guildId;
  try {
    const result = await api(`/guilds/${guildId}/custom-embeds`);
    if (state.guildId !== guildId || !list.isConnected) return;
    list.innerHTML = customSentMarkup(result.posts || []);
  } catch (error) {
    if (list.isConnected) list.innerHTML = `<p class="hint">No pude cargar las publicaciones: ${escapeHtml(error.message)}</p>`;
  }
}

async function openCustomPost(channelId, messageId) {
  const result = await api(`/guilds/${state.guildId}/custom-embeds/${channelId}/${messageId}`);
  if (result.pathPanel) {
    const rules = result.panel === 'rules';
    const title = rules ? 'Reglas' : 'Choose Your Path';
    if (!await confirmDialog({
      title,
      message: rules
        ? 'Este es el panel de reglas. Lo publico de nuevo en el mismo canal con el título en inglés, las reglas en español, el emoji EmbraceTheVoid del servidor en el botón, y borro el anterior. Así no queda la marca «(editado)».'
        : 'Este es el panel de roles. Lo publico de nuevo en el mismo canal, con los textos en inglés y los mismos emojis y botones, y borro el anterior. Así no queda la marca «(editado)».',
      confirmLabel: 'Publicar de nuevo'
    })) return;
    const done = await api(`/guilds/${state.guildId}/path-panel/republish`, { method: 'POST', body: JSON.stringify({ channelId, messageId }) });
    toast(done.removed ? `${title}: publicado de nuevo.` : 'Publiqué el nuevo, pero no pude borrar el anterior: bórralo en Discord.', done.removed ? 'ok' : 'bad');
    return;
  }
  state.customEdit = { guildId: state.guildId, channelId, messageId, url: result.url, draft: result.draft };
  renderView();
  document.querySelector('#form-custom-embed')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// https://discord.com/channels/<servidor>/<canal>/<mensaje> (también ptb. y canary.)
function parseMessageLink(value, guildId) {
  const match = String(value || '').trim().match(/^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(\d{16,22})\/(\d{16,22})\/(\d{16,22})\/?$/);
  if (!match) return { error: 'Pega el enlace de un mensaje de Discord (Copiar enlace del mensaje).' };
  if (match[1] !== String(guildId)) return { error: 'Ese mensaje es de otro servidor.' };
  return { channelId: match[2], messageId: match[3] };
}

function bindCustomSent(root) {
  root.querySelector('#refresh-custom-sent')?.addEventListener('click', () => loadCustomSent(root));
  root.querySelector('#custom-open-link')?.addEventListener('submit', async event => {
    event.preventDefault();
    const input = root.querySelector('#custom-open-link-url');
    const link = parseMessageLink(input?.value, state.guildId);
    if (link.error) return toast(link.error, 'bad');
    const button = event.currentTarget.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      await openCustomPost(link.channelId, link.messageId);
    } catch (error) {
      toast(error.message, 'bad');
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  });
  root.querySelector('#custom-sent-list')?.addEventListener('click', async event => {
    const edit = event.target.closest('[data-edit-post]');
    const remove = event.target.closest('[data-delete-post]');
    if (edit) {
      edit.disabled = true;
      try {
        await openCustomPost(edit.dataset.postChannel, edit.dataset.editPost);
      } catch (error) {
        toast(error.message, 'bad');
        edit.disabled = false;
      }
    }
    if (remove) {
      const { postChannel: channelId, postTitle } = remove.dataset;
      const messageId = remove.dataset.deletePost;
      if (!await confirmDialog({
        title: 'Borrar la publicación',
        message: `«${postTitle}» desaparecerá de Discord. No se puede deshacer.`,
        confirmLabel: 'Borrar',
        danger: true
      })) return;
      remove.disabled = true;
      try {
        await api(`/guilds/${state.guildId}/custom-embeds/${channelId}/${messageId}`, { method: 'DELETE' });
        if (customEditing()?.messageId === messageId) {
          state.customEdit = null;
          renderView();
        } else loadCustomSent(root);
        toast('Publicación borrada.', 'ok');
      } catch (error) {
        toast(error.message, 'bad');
        remove.disabled = false;
      }
    }
  });
  loadCustomSent(root);
}

function bindPublicar(root) {
  bindCustomSent(root);
  const form = root.querySelector('#form-custom-embed');
  if (!form) return;
  wireFormatting(root);
  let saveTimer = null;
  const changed = () => {
    refreshCustomPreview();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveCustomDraft, 250);
  };
  form.addEventListener('input', changed);
  form.addEventListener('change', event => {
    const row = event.target.closest('[data-custom-button]');
    if (row && event.target.matches('[data-button-type]')) syncCustomButtonRow(row);
    changed();
  });

  root.querySelector('#add-custom-field')?.addEventListener('click', () => {
    const list = root.querySelector('#custom-fields');
    const index = list.querySelectorAll('[data-custom-field]').length;
    if (index >= 25) return;
    list.insertAdjacentHTML('beforeend', customFieldMarkup({}, index));
    refreshComposerCounts();
    changed();
  });
  root.querySelector('#add-custom-button')?.addEventListener('click', () => {
    const list = root.querySelector('#custom-buttons');
    const index = list.querySelectorAll('[data-custom-button]').length;
    if (index >= 20) return;
    list.insertAdjacentHTML('beforeend', customButtonMarkup({}, index));
    syncCustomButtonRow(list.lastElementChild);
    refreshComposerCounts();
    changed();
  });
  root.addEventListener('click', event => {
    const fieldButton = event.target.closest('[data-remove-custom-field]');
    const linkButton = event.target.closest('[data-remove-custom-button]');
    if (fieldButton) fieldButton.closest('[data-custom-field]')?.remove();
    if (linkButton) linkButton.closest('[data-custom-button]')?.remove();
    if (fieldButton || linkButton) {
      refreshComposerCounts();
      changed();
    }
  });

  root.querySelector('#cancel-custom-edit')?.addEventListener('click', () => {
    state.customEdit = null;
    renderView();
  });

  root.querySelector('#clear-custom-embed')?.addEventListener('click', async () => {
    if (!await confirmDialog({
      title: 'Limpiar el borrador',
      message: 'Se borrará todo lo escrito en esta publicación. Los mensajes ya enviados a Discord no cambian.',
      confirmLabel: 'Limpiar',
      danger: true
    })) return;
    try { localStorage.removeItem(customDraftKey()); } catch {}
    renderView();
    toast('Borrador limpio.', 'ok');
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const draft = customEmbedValues();
    const editing = customEditing();
    if (editing) {
      const submit = event.submitter;
      if (submit) submit.disabled = true;
      try {
        await api(`/guilds/${state.guildId}/custom-embeds/${editing.channelId}/${editing.messageId}`, {
          method: 'PATCH',
          body: JSON.stringify({ ...draft, channelId: editing.channelId })
        });
        state.customEdit = { ...editing, draft: { ...draft, channelId: editing.channelId } };
        toast('Cambios guardados. El mensaje ya se ve así en Discord.', 'ok', editing.url ? { action: { label: 'Abrir en Discord', href: editing.url } } : {});
        loadCustomSent(root);
      } catch (error) {
        toast(error.message, 'bad');
      } finally {
        if (submit) submit.disabled = false;
      }
      return;
    }
    const channel = state.data.channels.find(item => item.id === draft.channelId);
    if (!channel) return toast('Elige un canal disponible.', 'bad');
    if (!await confirmDialog({
      title: `Enviar a #${channel.name}`,
      message: 'El mensaje se publicará inmediatamente. Después podrás editarlo o borrarlo desde «Publicaciones enviadas».',
      confirmLabel: 'Enviar ahora'
    })) return;

    const submit = event.submitter;
    if (submit) submit.disabled = true;
    try {
      const result = await api(`/guilds/${state.guildId}/custom-embeds/send`, {
        method: 'POST',
        body: JSON.stringify(draft)
      });
      saveCustomDraft();
      loadCustomSent(root);
      toast(`Publicado en #${channel.name}.`, 'ok', result.url ? { action: { label: 'Abrir en Discord', href: result.url } } : {});
    } catch (error) {
      toast(error.message, 'bad');
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  root.querySelectorAll('[data-custom-button]').forEach(syncCustomButtonRow);
  refreshComposerCounts();
  refreshCustomPreview();
}

/* ---------------------------------------------------------------- */
/* Avisos de redes                                                   */
/* ---------------------------------------------------------------- */

const PLATFORMS = [
  { id: 'tiktok', name: 'TikTok', placeholder: '@usuario o enlace del perfil',
    channels: [['liveChannel', 'Canal de directos'], ['videoChannel', 'Canal de videos']] },
  { id: 'twitch', name: 'Twitch', placeholder: 'nombre del streamer',
    channels: [['liveChannel', 'Canal de directos']] },
  { id: 'youtube', name: 'YouTube', placeholder: 'Enlace, @usuario o nombre del canal',
    channels: [['liveChannel', 'Canal de directos'], ['videoChannel', 'Canal de videos'], ['shortChannel', 'Canal de Shorts']] }
];

function renderAvisos() {
  const data = state.data;
  const config = data.config;
  const canEdit = data.permissions.social;

  const cards = PLATFORMS.map(platform => {
    const section = config[platform.id] || {};
    const accounts = section.users || [];
    const enabled = config.features?.[platform.id];
    const noChannel = accounts.length > 0 && !platform.channels.some(([field]) => section[field]);

    const chips = accounts.length
      ? accounts.map(account => `
          <span class="chip">
            <span>${escapeHtml(account)}</span>
            ${canEdit ? `<button type="button" data-remove-account="${escapeHtml(account)}" data-platform="${platform.id}" aria-label="Dejar de seguir a ${escapeHtml(account)}">×</button>` : ''}
          </span>`).join('')
      : '<span class="hint">Todavía no sigues ninguna cuenta.</span>';

    return card({
      eyebrow: platform.name,
      title: `${accounts.length} ${accounts.length === 1 ? 'cuenta vigilada' : 'cuentas vigiladas'}`,
      description: `${botLabel()} comprueba estas cuentas periódicamente y avisa en el canal que elijas.`,
      actions: `<span class="tag ${enabled ? 'ok' : 'warn'}">${enabled ? 'Módulo activo' : 'Módulo apagado'}</span>`,
      body: `
        ${noChannel ? '<div class="callout warn"><strong>Falta el canal de destino.</strong><span>Tienes cuentas vigiladas pero los avisos no tienen dónde publicarse.</span></div>' : ''}
        ${canEdit ? `
        <form class="form" data-add-account="${platform.id}">
          <div class="form-row">
            <div class="field wide">
              <label for="add-${platform.id}">Añadir cuenta</label>
              <div class="color-field">
                <input id="add-${platform.id}" type="text" name="account" maxlength="200" placeholder="${escapeHtml(platform.placeholder)}" required>
                <button class="button" type="submit">Añadir</button>
              </div>
              <span class="hint">${botLabel()} verifica que la cuenta existe antes de guardarla.</span>
            </div>
          </div>
        </form>` : ''}
        <div class="chips watched-accounts">${chips}</div>
        <form class="form" data-platform-channels="${platform.id}">
          <div class="form-row">
            ${platform.channels.map(([field, label]) => `
              <div class="field">
                <label for="${platform.id}-${field}">${escapeHtml(label)}</label>
                <select id="${platform.id}-${field}" data-field="${field}">${selectOptions(data.channels, section[field])}</select>
              </div>`).join('')}
            <div class="field">
              <label for="${platform.id}-pingRole">Rol al que avisar</label>
              <select id="${platform.id}-pingRole" data-field="pingRole">${selectOptions(data.roles, section.pingRole, 'Sin mención')}</select>
            </div>
          </div>
          ${data.permissions.configure ? formActions(`Guardar ${platform.name}`) : ''}
        </form>`
    });
  }).join('');

  const notice = !canEdit
    ? '<div class="callout warn"><strong>Solo lectura.</strong><span>Necesitas el permiso de gestión de redes, o vincular tu cuenta de Discord, para añadir o quitar cuentas.</span></div>'
    : '';

  return `${notice}${cards}`;
}

/* ---------------------------------------------------------------- */
/* Ofertas y juegos gratis                                           */
/* ---------------------------------------------------------------- */

const GIVEAWAY_PLATFORMS = [
  ['steam', 'Steam'], ['epic-games-store', 'Epic Games'], ['gog', 'GOG'],
  ['ubisoft', 'Ubisoft'], ['origin', 'EA'], ['itchio', 'itch.io'],
  ['battlenet', 'Battle.net'], ['drm-free', 'Sin DRM'],
  ['xbox-one', 'Xbox'], ['ps4', 'PlayStation'], ['switch', 'Switch'],
  ['android', 'Android'], ['ios', 'iOS'], ['vr', 'VR']
];

function renderOfertas() {
  const data = state.data;
  const deals = data.config.deals || {};
  const enabled = data.config.features?.deals;
  const chosen = new Set(deals.giveawayPlatforms || ['steam', 'epic-games-store', 'gog']);

  return `
    ${!enabled ? moduleOffCallout('deals', 'El módulo de ofertas está apagado.', `Mientras siga apagado, ${botLabel()} no publica juegos gratis ni sorteos.`) : ''}

    ${card({
      eyebrow: 'Cómo funciona',
      title: 'Tres fuentes, ninguna de pago',
      description: `${botLabel()} consulta cada media hora y publica solo lo que no haya publicado antes en este servidor.`,
      body: `
        <div class="grid-3">
          <div class="stat"><small>Epic Games</small><strong>Juegos gratis</strong><span class="stat-note">El regalo semanal y el de la semana siguiente.</span></div>
          <div class="stat"><small>Sorteos</small><strong>Llaves y DLC</strong><span class="stat-note">Steam, GOG, Ubisoft, itch.io y más, vía GamerPower. Sin clave.</span></div>
          <div class="stat"><small>Steam</small><strong>Rebajas</strong><span class="stat-note">Ofertas de la portada por encima del descuento que elijas.</span></div>
        </div>`
    })}

    ${card({
      eyebrow: 'Dónde y a quién',
      title: 'Canal de publicación',
      description: 'Sin canal elegido, el módulo no publica nada aunque esté activo.',
      body: `
        <form id="form-deals" class="form">
          <div class="form-row">
            <div class="field">
              <label for="deals-channel">Canal de ofertas</label>
              <select id="deals-channel">${selectOptions(data.channels, deals.channel)}</select>
            </div>
            <div class="field">
              <label for="deals-ping">Rol al que avisar</label>
              <select id="deals-ping">${selectOptions(data.roles, deals.pingRole, 'Sin mención')}</select>
            </div>
            <div class="field">
              <label for="deals-max">Máximo de avisos por ronda</label>
              <input id="deals-max" type="number" min="1" max="10" value="${Number(deals.maxPerCycle ?? 5)}">
              <span class="hint">Evita una avalancha si aparecen muchas ofertas de golpe.</span>
            </div>
          </div>

          <div class="switch-list">
            <label class="switch">
              <input id="deals-epic" type="checkbox" ${deals.epicFree !== false ? 'checked' : ''}>
              <span class="switch-copy"><strong>Juegos gratis de Epic Games</strong><small>El regalo semanal y el anuncio del siguiente.</small></span>
            </label>
            <label class="switch">
              <input id="deals-giveaways" type="checkbox" ${deals.giveaways !== false ? 'checked' : ''}>
              <span class="switch-copy"><strong>Sorteos y llaves gratis</strong><small>Juegos, DLC y llaves de varias tiendas.</small></span>
            </label>
            <label class="switch">
              <input id="deals-steam" type="checkbox" ${deals.steamSpecials === true ? 'checked' : ''}>
              <span class="switch-copy"><strong>Rebajas de Steam</strong><small>Puede ser ruidoso: ajusta el descuento mínimo.</small></span>
            </label>
          </div>

          <div class="form-row">
            <div class="field">
              <label for="deals-discount">Descuento mínimo (%)</label>
              <input id="deals-discount" type="number" min="10" max="95" value="${Number(deals.minDiscount ?? 50)}">
            </div>
            <div class="field wide">
              <label for="deals-platforms">Tiendas de los sorteos</label>
              ${multiPicker('deals-platforms', GIVEAWAY_PLATFORMS.map(([value, label]) => ({ id: value, name: label })), [...chosen], { addLabel: 'Añadir tienda', empty: 'Todas las tiendas.' })}
            </div>
          </div>
          ${formActions('Guardar ofertas')}
        </form>`
    })}

    <div class="callout info">
      <strong>Los textos de estos avisos también se editan.</strong>
      <span>Están en «Todos los mensajes», grupo «Ofertas y juegos gratis».</span>
    </div>`;
}

function bindOfertas(root) {
  root.querySelector('#form-deals')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ deals: {
      channel: $('#deals-channel').value || null,
      pingRole: $('#deals-ping').value || null,
      epicFree: $('#deals-epic').checked,
      giveaways: $('#deals-giveaways').checked,
      steamSpecials: $('#deals-steam').checked,
      minDiscount: Number($('#deals-discount').value),
      maxPerCycle: Number($('#deals-max').value),
      giveawayPlatforms: selectedValues($('#deals-platforms'))
    } }, 'Ofertas actualizadas.', event.submitter);
  });
}

/* ---------------------------------------------------------------- */
/* Moderación                                                        */
/* ---------------------------------------------------------------- */

function caseRowsMarkup() {
  const data = state.data;
  const canModerate = data.permissions.moderate;
  if (!data.cases?.length) {
    return `<tr><td colspan="${canModerate ? 7 : 5}">${escapeHtml(canModerate ? 'No hay casos registrados.' : 'No tienes ningún caso. ¡Sigue así!')}</td></tr>`;
  }

  return data.cases.map(item => `
    <tr>
      <td class="mono">#${escapeHtml(item.id)}</td>
      ${canModerate ? `<td class="mono">${escapeHtml(item.userId)}</td>` : ''}
      <td>${escapeHtml(ACTION_LABELS[item.action] || item.action)}</td>
      <td><span class="tag ${item.status === 'active' ? 'warn' : item.status === 'revoked' ? '' : 'ok'}">${escapeHtml(STATUS_LABELS[item.status] || item.status)}</span></td>
      <td class="wrap">${escapeHtml(item.reason)}</td>
      <td>${escapeHtml(formatDate(item.createdAt))}</td>
      ${canModerate ? `<td><div class="row-actions">
        <button class="button ghost sm" type="button" data-case-note="${escapeHtml(item.id)}">Nota</button>
        ${item.status === 'active'
          ? `<button class="button quiet sm" type="button" data-case-status="${escapeHtml(item.id)}" data-status="resolved">Resolver</button>`
          : `<button class="button quiet sm" type="button" data-case-status="${escapeHtml(item.id)}" data-status="active">Reabrir</button>`}
        ${item.status !== 'revoked' ? `<button class="button danger sm" type="button" data-case-status="${escapeHtml(item.id)}" data-status="revoked">Revocar</button>` : ''}
      </div></td>` : ''}
    </tr>`).join('');
}

function renderModeracion() {
  const data = state.data;
  const config = data.config;
  const canModerate = data.permissions.moderate;
  const canConfigure = data.permissions.configure;
  const moderationOn = data.modules?.moderation;

  const automod = canConfigure ? card({
    eyebrow: 'Automático',
    title: 'Filtros de mensajes',
    description: 'Qué se filtra automáticamente.',
    ayuda: `${botLabel()} revisa cada mensaje y actúa solo cuando se cumple una de estas reglas. Los administradores y los roles excluidos nunca se filtran.`,
    actions: `<span class="tag ${moderationOn ? 'ok' : 'warn'}">${moderationOn ? 'Módulo activo' : 'Módulo apagado'}</span>`,
    body: `
      <form id="form-automod" class="form">
        <div class="switch-list">
          <label class="switch">
            <input id="automod-links" type="checkbox" ${config.moderation?.filterLinks ? 'checked' : ''}>
            <span class="switch-copy"><strong>Filtrar enlaces</strong><small>Borra mensajes con enlaces a dominios que no estén en la lista permitida.</small></span>
          </label>
          <label class="switch">
            <input id="automod-invites" type="checkbox" ${config.moderation?.blockInvites ? 'checked' : ''}>
            <span class="switch-copy"><strong>Bloquear invitaciones de Discord</strong><small>Borra los enlaces discord.gg y similares.</small></span>
          </label>
        </div>
        <div class="form-row">
          <div class="field">
            <label for="automod-mentions">Máximo de menciones por mensaje</label>
            <input id="automod-mentions" type="number" min="1" max="25" value="${Number(config.moderation?.maxMentions ?? 5)}">
          </div>
          <div class="field">
            <label for="automod-repeat">Repeticiones permitidas</label>
            <input id="automod-repeat" type="number" min="2" max="15" value="${Number(config.moderation?.repeatLimit ?? 4)}">
            <span class="hint">Mismo mensaje repetido en menos de 30 segundos.</span>
          </div>
          <div class="field">
            <label for="automod-action">Qué hacer al detectar</label>
            <select id="automod-action">
              ${[['delete', 'Solo borrar el mensaje'], ['warn', 'Borrar y advertir'], ['timeout', 'Borrar y aislar 5 minutos']]
                .map(([value, label]) => `<option value="${value}"${config.moderation?.action === value ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field wide">
          <label for="automod-domains">Dominios permitidos</label>
          <textarea id="automod-domains" placeholder="youtube.com&#10;twitch.tv">${escapeHtml((config.moderation?.allowedDomains || []).join('\n'))}</textarea>
          <span class="hint">Uno por línea, sin rutas. Solo se aplica si «Filtrar enlaces» está activo.</span>
        </div>
        <div class="form-row">
          <div class="field">
            <label for="automod-exempt-channels">Canales excluidos</label>
            ${multiPicker('automod-exempt-channels', data.channels, config.moderation?.exemptChannels, { addLabel: 'Añadir canal', empty: 'Se revisan todos los canales.' })}
          </div>
          <div class="field">
            <label for="automod-exempt-roles">Roles excluidos</label>
            ${multiPicker('automod-exempt-roles', data.roles, config.moderation?.exemptRoles, { addLabel: 'Añadir rol', empty: 'Se revisa a todo el mundo.' })}
          </div>
        </div>
        ${formActions('Guardar filtros')}
      </form>`
  }) : '';

  const newCase = canModerate ? card({
    eyebrow: 'Manual',
    title: 'Registrar una sanción',
    description: 'Busca al miembro por su nombre.',
    body: `
      ${!moderationOn && canConfigure ? moduleOffCallout('moderation', 'El módulo de moderación está apagado.', 'Actívalo para que funcionen los filtros y se puedan registrar casos.') : ''}
      ${!moderationOn && !canConfigure ? '<div class="callout warn"><strong>El módulo de moderación está apagado.</strong><span>Pide a un administrador que lo active para poder registrar casos.</span></div>' : ''}
      <form id="form-case" class="form">
        <div class="field wide">
          <label for="case-search">Buscar miembro</label>
          <input id="case-search" type="search" autocomplete="off" placeholder="Escribe al menos dos letras de su nombre">
          <span class="hint" id="case-search-status">Escribe al menos dos caracteres.</span>
        </div>
        <div class="form-row">
          <div class="field">
            <label for="case-user">Miembro</label>
            <select id="case-user" name="userId" required><option value="">Busca y selecciona</option></select>
          </div>
          <div class="field">
            <label for="case-action">Acción</label>
            <select id="case-action" name="action">
              <option value="warning">Advertencia</option>
              <option value="timeout">Aislamiento temporal</option>
            </select>
          </div>
          <div class="field" id="case-minutes-field" hidden>
            <label for="case-minutes">Duración en minutos</label>
            <input id="case-minutes" name="minutes" type="number" min="1" max="40320" value="10">
          </div>
        </div>
        <div class="field wide">
          <label for="case-reason">Motivo</label>
          <textarea id="case-reason" name="reason" maxlength="1000" required placeholder="Queda registrado en el caso y se envía al miembro si es una advertencia."></textarea>
        </div>
        <div class="form-actions">
          <button class="button" type="submit" ${moderationOn ? '' : 'disabled'}>Registrar sanción</button>
        </div>
      </form>`
  }) : '';

  const history = card({
    eyebrow: 'Historial',
    title: canModerate ? 'Casos recientes' : 'Mis casos',
    description: canModerate
      ? 'Los 25 casos más recientes del servidor.'
      : 'Solo tú puedes ver esta lista. Ningún otro miembro tiene acceso a tus casos.',
    actions: '<button class="button quiet sm" type="button" id="reload-cases">Recargar</button>',
    body: `
      <div class="table-scroll">
        <table>
          <thead><tr><th>Caso</th>${canModerate ? '<th>Usuario</th>' : ''}<th>Acción</th><th>Estado</th><th>Motivo</th><th>Fecha</th>${canModerate ? '<th>Acciones</th>' : ''}</tr></thead>
          <tbody id="case-rows">${caseRowsMarkup()}</tbody>
        </table>
      </div>`
  });

  return `${automod}${newCase}${history}`;
}

/* ---------------------------------------------------------------- */
/* Comunidad                                                         */
/* ---------------------------------------------------------------- */

function renderComunidad() {
  const data = state.data;
  const config = data.config;
  const community = config.community || {};
  const features = config.features || {};

  const suggestions = (data.suggestions || []).map(item => `
    <tr>
      <td class="mono">${escapeHtml(item.userId)}</td>
      <td class="wrap">${escapeHtml(item.text)}${item.reviewNote ? `<br><small>Nota: ${escapeHtml(item.reviewNote)}</small>` : ''}</td>
      <td><span class="tag ${item.status === 'approved' ? 'ok' : item.status === 'rejected' ? 'bad' : 'warn'}">${escapeHtml(SUGGESTION_LABELS[item.status] || item.status)}</span></td>
      <td>${escapeHtml(formatDate(item.createdAt))}</td>
      <td><div class="row-actions">
        <button class="button ghost sm" type="button" data-suggestion="${escapeHtml(item.messageId)}" data-status="open" ${item.status === 'open' ? 'disabled' : ''}>Pendiente</button>
        <button class="button quiet sm" type="button" data-suggestion="${escapeHtml(item.messageId)}" data-status="approved" ${item.status === 'approved' ? 'disabled' : ''}>Aprobar</button>
        <button class="button danger sm" type="button" data-suggestion="${escapeHtml(item.messageId)}" data-status="rejected" ${item.status === 'rejected' ? 'disabled' : ''}>Rechazar</button>
      </div></td>
    </tr>`).join('') || '<tr><td colspan="5">Todavía no hay sugerencias.</td></tr>';

  return `
    ${card({
      eyebrow: 'Tickets',
      title: 'Soporte por tickets',
      description: `Los miembros abren un ticket desde un panel y ${botLabel()} crea un canal privado con el equipo.`,
      actions: `<span class="tag ${features.tickets ? 'ok' : 'warn'}">${features.tickets ? 'Activo' : 'Apagado'}</span>
                <button class="button quiet sm" type="button" id="publish-tickets">Publicar panel</button>`,
      body: `
        <form id="form-tickets" class="form">
          <div class="form-row">
            <div class="field">
              <label for="ticket-panel">Canal del panel</label>
              <select id="ticket-panel">${selectOptions(data.channels, community.tickets?.panelChannel)}</select>
            </div>
            <div class="field">
              <label for="ticket-category">Categoría para los tickets</label>
              <select id="ticket-category">${selectOptions(data.categories || [], community.tickets?.category, 'Sin categoría')}</select>
            </div>
            <div class="field">
              <label for="ticket-transcripts">Canal de transcripciones</label>
              <select id="ticket-transcripts">${selectOptions(data.channels, community.tickets?.transcriptChannel)}</select>
            </div>
            <div class="field">
              <label for="ticket-limit">Tickets abiertos por usuario</label>
              <input id="ticket-limit" type="number" min="1" max="5" value="${Number(community.tickets?.maxOpenPerUser ?? 1)}">
            </div>
            <div class="field wide">
              <label for="ticket-staff">Roles de soporte</label>
              ${multiPicker('ticket-staff', data.roles, community.tickets?.staffRoles, { addLabel: 'Añadir rol', empty: 'Sin roles de soporte.' })}
            </div>
          </div>
          ${formActions('Guardar tickets')}
        </form>`
    })}

    ${card({
      eyebrow: 'Sugerencias',
      title: 'Buzón de sugerencias',
      description: 'Los miembros usan /sugerir y tú apruebas o rechazas desde aquí.',
      actions: `<span class="tag ${features.suggestions ? 'ok' : 'warn'}">${features.suggestions ? 'Activo' : 'Apagado'}</span>`,
      body: `
        <form id="form-suggestions" class="form">
          <div class="field wide">
            <label for="suggestions-channel">Canal de sugerencias</label>
            <select id="suggestions-channel">${selectOptions(data.channels, community.suggestions?.channel)}</select>
          </div>
          ${formActions('Guardar canal')}
        </form>
        <div class="table-scroll">
          <table>
            <thead><tr><th>Usuario</th><th>Sugerencia</th><th>Estado</th><th>Fecha</th><th>Acciones</th></tr></thead>
            <tbody>${suggestions}</tbody>
          </table>
        </div>`
    })}

    ${card({
      eyebrow: 'Autorroles',
      title: 'Roles que los miembros eligen',
      description: `Solo se ofrecen roles que ${botLabel()} puede asignar por jerarquía.`,
      actions: `<span class="tag ${features.selfroles ? 'ok' : 'warn'}">${features.selfroles ? 'Activo' : 'Apagado'}</span>
                <button class="button quiet sm" type="button" id="publish-selfroles">Publicar panel</button>`,
      body: `
        <form id="form-selfroles" class="form">
          <div class="form-row">
            <div class="field">
              <label for="selfroles-channel">Canal del panel</label>
              <select id="selfroles-channel">${selectOptions(data.channels, community.selfRoles?.panelChannel)}</select>
            </div>
            <div class="field">
              <label for="selfroles-roles">Roles disponibles</label>
              ${multiPicker('selfroles-roles', data.assignableRoles || [], (community.selfRoles?.roles || []).map(item => item.roleId), { addLabel: 'Añadir rol', empty: 'Sin roles que puedan elegirse.' })}
            </div>
          </div>
          ${formActions('Guardar autorroles')}
        </form>`
    })}

    ${card({
      eyebrow: 'Destacados',
      title: 'Mensajes destacados',
      description: `Cuando un mensaje supera el número de reacciones, ${botLabel()} lo copia al canal de destacados.`,
      actions: `<span class="tag ${features.starboard ? 'ok' : 'warn'}">${features.starboard ? 'Activo' : 'Apagado'}</span>`,
      body: `
        <form id="form-starboard" class="form">
          <div class="form-row">
            <div class="field">
              <label for="starboard-channel">Canal de destacados</label>
              <select id="starboard-channel">${selectOptions(data.channels, community.starboard?.channel)}</select>
            </div>
            <div class="field">
              <label for="starboard-threshold">Reacciones necesarias</label>
              <input id="starboard-threshold" type="number" min="2" max="50" value="${Number(community.starboard?.threshold ?? 3)}">
            </div>
            <div class="field">
              <label for="starboard-emoji">Emoji</label>
              <input id="starboard-emoji" type="text" maxlength="100" value="${escapeHtml(community.starboard?.emoji || '⭐')}">
            </div>
            <div class="field">
              <label for="starboard-ignored">Canales ignorados</label>
              ${multiPicker('starboard-ignored', data.channels, community.starboard?.ignoredChannels, { addLabel: 'Añadir canal', empty: 'No se ignora ningún canal.' })}
            </div>
          </div>
          ${formActions('Guardar destacados')}
        </form>`
    })}`;
}

/* ---------------------------------------------------------------- */
/* Paneles fijos con botones                                          */
/* ---------------------------------------------------------------- */

function catalogItem(kind) {
  for (const group of state.data.messageCatalog || []) {
    const item = group.items.find(entry => entry.id === kind);
    if (item) return item;
  }
  return null;
}

// Vista previa de un mensaje fijo tal y como sale hoy: lo guardado en el
// editor encima del texto del paquete del servidor.
function fixedPanelPreview(kind) {
  const item = catalogItem(kind);
  if (!item) return '';
  const factory = item.factory || {};
  const saved = state.data.config.embeds?.[kind] || {};
  const pick = field => (saved[field] ? saved[field] : factory[field] ?? null);
  const preview = embedPreviewMarkup({
    title: pick('title'), message: pick('message'), footer: pick('footer'), image: sampleValues(pick('image') || '') || null, fields: []
  }, { componentsV2: true });
  return `
    <div class="preview-shell fixed-preview" data-fixed-color="${escapeHtml(pick('color') || '#5865F2')}">
      <div class="discord-message">${messageHeaderMarkup(identityValues())}${withFixedButtons(preview, kind)}</div></div>
    </div>`;
}

function fixedPanelCard({ panel, kind, extraKind = null, eyebrow, title, description, channelId, messageId, channels, place }) {
  const published = Boolean(channelId && messageId);
  const channel = (channels || []).find(item => item.id === channelId);
  return card({
    eyebrow,
    title,
    description,
    body: `
      <div class="fixed-panel">
        <div class="fixed-panel-side">
          <div class="callout ${published ? 'ok' : 'info'}">
            <strong>${published ? `Publicado en #${escapeHtml(channel?.name || 'canal')}` : 'Todavía no está publicado'}</strong>
            <span>${escapeHtml(place)}</span>
          </div>
          <div class="field">
            <label for="fixed-${panel}-channel">Canal</label>
            <select id="fixed-${panel}-channel">${selectOptions(channels || [], channelId, 'Elige un canal de texto')}</select>
          </div>
          <div class="form-actions">
            <button class="button" type="button" data-fixed-publish="${panel}">${published ? 'Volver a publicar' : 'Publicar'}</button>
            ${published ? `<button class="button ghost" type="button" data-fixed-remove="${panel}">Quitar</button>` : ''}
            <button class="button quiet" type="button" data-goto="mensajes" data-goto-message="${escapeHtml(kind)}">Editar textos</button>
          </div>
          <p class="hint">Los textos siguen el paquete de mensajes del servidor${extraKind ? '; mientras suena una canción se usa «Controlador de música · sonando»' : ''}. Al guardarlos, el mensaje publicado se actualiza solo.</p>
        </div>
        <div class="fixed-panel-preview">
          <p class="eyebrow">Vista previa</p>
          ${fixedPanelPreview(kind)}
        </div>
      </div>`
  });
}

function bindFixedPanels(root) {
  root.querySelectorAll('[data-fixed-color]').forEach(shell => {
    shell.querySelector('.embed-preview')?.style.setProperty('--embed-accent', shell.dataset.fixedColor);
  });
  wireImageFallbacks(root);
  root.querySelectorAll('[data-fixed-publish]').forEach(button => {
    button.addEventListener('click', async () => {
      const panel = button.dataset.fixedPublish;
      const channelId = root.querySelector(`#fixed-${panel}-channel`)?.value;
      if (!channelId) { toast('Elige primero un canal.', 'bad'); return; }
      button.disabled = true;
      try {
        const result = await api(`/guilds/${state.guildId}/fixed-panels/${panel}`, { method: 'POST', body: JSON.stringify({ channelId }) });
        state.data.config = result.config;
        toast(result.canManageMessages === false
          ? `Publicado. Dale a ${botLabel()} «Gestionar mensajes» en ese canal para que borre las peticiones.`
          : 'Publicado en Discord.', result.canManageMessages === false ? 'bad' : 'ok');
        await selectGuild(state.guildId, { keepSection: true, silent: true });
      } catch (error) {
        toast(error.message, 'bad');
        button.disabled = false;
      }
    });
  });
  root.querySelectorAll('[data-fixed-remove]').forEach(button => {
    button.addEventListener('click', async () => {
      if (!await confirmDialog({ title: 'Quitar el mensaje', message: 'Se borra el mensaje de Discord. Puedes volver a publicarlo cuando quieras.', confirmLabel: 'Quitar', danger: true })) return;
      button.disabled = true;
      try {
        const result = await api(`/guilds/${state.guildId}/fixed-panels/${button.dataset.fixedRemove}`, { method: 'DELETE' });
        state.data.config = result.config;
        toast('Mensaje quitado.', 'ok');
        await selectGuild(state.guildId, { keepSection: true, silent: true });
      } catch (error) {
        toast(error.message, 'bad');
        button.disabled = false;
      }
    });
  });
}

/* ---------------------------------------------------------------- */
/* Música                                                            */
/* ---------------------------------------------------------------- */

function renderMusica() {
  const data = state.data;
  const config = data.config;
  const music = config.music || {};
  const health = state.health || {};
  const limits = [
    ['defaultVolume', 'Volumen por defecto', 1, 100, 'Con el que empieza cada sesión.'],
    ['maxQueue', 'Máximo de canciones en cola', 1, 500, ''],
    ['maxPerUser', 'Máximo por persona', 1, 25, 'Canciones en cola que puede tener cada uno.'],
    ['maxTrackMinutes', 'Duración máxima por pista', 1, 180, ''],
    ['idleSeconds', 'Salir tras (segundos)', 30, 3600, `Cuánto espera ${botLabel()} si se queda solo en el canal.`]
  ];

  return `
    ${!config.features?.music ? moduleOffCallout('music', 'El módulo de música está apagado.', 'Mientras siga apagado, /musica no responde en este servidor.') : ''}
    ${health.music?.available === false
      ? `<div class="callout warn"><strong>El reproductor no está disponible.</strong><span>${escapeHtml(health.music.reason || 'La música no está disponible ahora mismo. Inténtalo más tarde.')}</span></div>`
      : `<div class="callout ok"><strong>El reproductor está listo.</strong><span>${botLabel()} busca y reproduce por su cuenta. No hace falta ningún otro bot de música ni pagar nada.</span></div>`}
    ${musicSourcesCallout(health.music?.sources)}

    ${fixedPanelCard({
      panel: 'music-controller',
      kind: 'music_controller',
      extraKind: 'music_playing',
      eyebrow: 'Controlador',
      title: 'Controlador de música',
      description: 'Un mensaje fijo con los botones del reproductor dentro. En su canal, la gente pide canciones escribiendo el nombre o el enlace.',
      channelId: music.controllerChannel,
      messageId: music.controllerMessage,
      channels: data.channels,
      place: `Lo ideal es un canal solo para música. ${botLabel()} necesita Ver canal, Enviar mensajes, Leer el historial y Gestionar mensajes (para borrar las peticiones).`
    })}

    ${card({
      eyebrow: 'Música',
      title: 'Dónde se puede pedir música',
      description: 'Deja los campos vacíos para permitir cualquier canal.',
      body: `
        <form id="form-music" class="form">
          <div class="form-row">
            <div class="field">
              <label for="music-request">Canal de solicitudes</label>
              <select id="music-request">${selectOptions(data.channels, music.requestChannel, 'Cualquier canal de texto')}</select>
            </div>
            <div class="field">
              <label for="music-voice">Canal de voz preferido</label>
              <select id="music-voice">${selectOptions(data.voiceChannels || [], music.preferredVoiceChannel, 'Cualquier canal de voz')}</select>
            </div>
          </div>
          <div class="form-row">
            ${limits.map(([field, label, min, max, hint]) => `
              <div class="field">
                <label for="music-${field}">${escapeHtml(label)}</label>
                <input id="music-${field}" type="number" min="${min}" max="${max}" value="${Number(music[field] ?? min)}">
                ${hint ? `<span class="hint">${escapeHtml(hint)}</span>` : ''}
              </div>`).join('')}
          </div>
          ${formActions('Guardar música')}
        </form>`
    })}`;
}

/* ---------------------------------------------------------------- */
/* Canales de voz temporales                                        */
/* ---------------------------------------------------------------- */

function renderTempVoice() {
  const data = state.data;
  const config = data.config;
  const temp = config.tempVoice || {};
  const enabled = config.features?.tempvoice === true;
  const configured = Boolean(temp.generatorChannel);
  const maxBitrate = Number(data.guild?.maximumBitrate || 96000);
  return `
    ${!enabled
    ? moduleOffCallout('tempvoice', 'Las salas temporales están apagadas.', `Actívalas${configured ? '' : ' y elige un canal generador'}. El bot necesita Ver canal, Gestionar canales y Mover miembros.`)
    : `<div class="callout ${configured ? 'ok' : 'warn'}">
      <strong>${configured ? 'Las salas temporales están listas.' : 'Falta elegir el canal generador.'}</strong>
      <span>${configured ? '' : 'Elígelo abajo y guarda. '}El bot necesita Ver canal, Gestionar canales y Mover miembros.</span>
    </div>`}
    ${card({
      eyebrow: 'TempVoice',
      title: 'Canal «unirse para crear»',
      description: 'Cuando alguien entra al canal generador, el bot crea su sala y lo mueve automáticamente.',
      ayuda: 'La sala conserva la jerarquía de la categoría. El propietario recibe controles, pero nunca permisos como Gestionar canales o roles.',
      body: `
        <form id="form-tempvoice" class="form">
          <div class="form-row">
            <div class="field">
              <label for="tempvoice-generator">Canal generador</label>
              <select id="tempvoice-generator">${selectOptions((data.voiceChannels || []).filter(channel => !channel.stage), temp.generatorChannel, 'Elige un canal de voz')}</select>
              <span class="hint">Usa un canal de voz normal; los escenarios no sirven como generador.</span>
            </div>
            <div class="field">
              <label for="tempvoice-category">Categoría de las salas</label>
              <select id="tempvoice-category">${selectOptions(data.categories || [], temp.category, 'La misma del generador')}</select>
            </div>
          </div>
          <div class="form-row">
            <div class="field grow">
              <label for="tempvoice-name">Nombre de la sala</label>
              <input id="tempvoice-name" type="text" maxlength="80" value="${escapeHtml(data.roomNameTemplate || temp.nameTemplate || 'Sala de {username}')}" required>
              <span class="hint">{username}: el nombre visible del perfil · {displayName}: el apodo del servidor · {handle}: el @usuario. Usa al menos uno.</span>
            </div>
            <div class="field">
              <label for="tempvoice-limit">Límite inicial</label>
              <input id="tempvoice-limit" type="number" min="0" max="99" value="${Number(temp.userLimit || 0)}">
              <span class="hint">0 significa sin límite.</span>
            </div>
            <div class="field">
              <label for="tempvoice-bitrate">Bitrate</label>
              <select id="tempvoice-bitrate">${[8000, 16000, 32000, 48000, 64000, 96000, 128000, 256000, 384000].filter(value => value <= maxBitrate).map(value => `<option value="${value}"${Number(temp.bitrate || 64000) === value ? ' selected' : ''}>${Math.round(value / 1000)} kbps</option>`).join('')}</select>
              <span class="hint">Máximo de este servidor: ${Math.round(maxBitrate / 1000)} kbps.</span>
            </div>
          </div>
          <div class="switch-grid compact-grid">
            <label class="switch"><input id="tempvoice-locked" type="checkbox"${temp.lockedByDefault ? ' checked' : ''}><span class="switch-copy"><strong>Nacer bloqueada</strong><small>Solo entran quienes ya tengan permiso.</small></span></label>
            <label class="switch"><input id="tempvoice-hidden" type="checkbox"${temp.hiddenByDefault ? ' checked' : ''}><span class="switch-copy"><strong>Nacer oculta</strong><small>Solo la ven el propietario y quienes tengan permiso.</small></span></label>
          </div>
          ${formActions('Guardar TempVoice')}
        </form>`
    })}
    ${fixedPanelCard({
      panel: 'tempvoice-interface',
      kind: 'tempvoice_interface',
      eyebrow: 'Interfaz',
      title: 'Interfaz de salas',
      description: 'Un mensaje fijo con 15 botones para que cada uno gestione su sala: nombre, límite, privacidad, chat, región, quién entra, reclamar, transferir y eliminar.',
      channelId: temp.interfaceChannel,
      messageId: temp.interfaceMessage,
      channels: data.channels,
      place: 'Los botones actúan sobre la sala en la que esté quien los pulsa. Cada sala nueva recibe además su propia copia en el chat de voz.'
    })}
    ${card({
      eyebrow: 'Controles del propietario',
      title: 'Qué hace cada botón',
      description: 'Solo el dueño de la sala puede usarlos, salvo Info y Reclamar.',
      body: `<div class="summary-list">
        ${summaryRow('Nombre y Límite', 'Cambiar el nombre (2 veces cada 10 minutos, por Discord) y el máximo de personas')}
        ${summaryRow('Privacidad', 'Cerrar, abrir, ocultar o mostrar la sala')}
        ${summaryRow('Chat', 'Cerrar el chat de la sala para que solo escriba el dueño')}
        ${summaryRow('Región', 'Elegir el servidor de voz de Discord (o automático)')}
        ${summaryRow('Permitir y Quitar', 'Dejar entrar a alguien aunque la sala esté cerrada')}
        ${summaryRow('Invitar', 'Le da permiso y le manda un mensaje privado con el enlace')}
        ${summaryRow('Expulsar, Bloquear y Desbloquear', 'Sacar a alguien o impedir que vea y entre a la sala')}
        ${summaryRow('Reclamar y Transferir', 'Quedarse la sala si el dueño se fue, o pasársela a otro de dentro')}
        ${summaryRow('Eliminar', 'Borrar la sala; también se borra sola al quedar vacía')}
      </div>`
    })}`;
}

/* ---------------------------------------------------------------- */
/* Módulos y permisos                                                */
/* ---------------------------------------------------------------- */

function renderModulos() {
  const data = state.data;
  const config = data.config;

  const plan = data.plan || { id: 'free', locked: [], premiumFeatures: [] };
  const switches = Object.entries(config.features || {}).map(([key, value]) => {
    // Un módulo de pago en un servidor sin plan se enseña apagado y sin poder
    // tocarlo, con el motivo al lado. Esconderlo confundiría más.
    const bloqueado = plan.locked.includes(key);
    return `
    <label class="switch${bloqueado ? ' locked' : ''}">
      <input type="checkbox" name="${escapeHtml(key)}" ${value && !bloqueado ? 'checked' : ''} ${bloqueado ? 'disabled' : ''}>
      <span class="switch-copy">
        <strong>${escapeHtml(moduleLabel(key))}${bloqueado ? ' <span class="plan-badge premium">Premium</span>' : ''}</strong>
        <small>${escapeHtml(bloqueado ? 'Necesita plan premium: consume recursos a todas horas.' : moduleHint(key))}</small>
      </span>
    </label>`;
  }).join('');

  const PLAN_COPY = {
    main: { badge: 'Principal', title: 'Servidor principal', detail: 'Lo tiene todo, incluida la identidad propia del bot y el panel dentro de Discord.' },
    premium: { badge: 'Premium', title: 'Plan premium', detail: 'Además de lo gratis: avisos de TikTok, Twitch y YouTube, música, ofertas y la personalización (mensajes, embeds, nombre y logo del bot).' },
    free: { badge: 'Gratis', title: 'Plan gratis', detail: 'Bienvenidas, registros, moderación, comunidad y salas de voz, sin límite ni caducidad.' }
  };
  const copy = PLAN_COPY[plan.id] || PLAN_COPY.free;

  const planCard = card({
    eyebrow: 'Plan',
    title: copy.title,
    description: copy.detail,
    body: `
      <div class="plan-state">
        <span class="plan-badge ${escapeHtml(plan.id)}">${escapeHtml(copy.badge)}</span>
        ${plan.locked.length
    ? `<p class="hint">Sin plan quedan fuera: ${escapeHtml(plan.locked.map(key => moduleLabel(key)).join(', '))}. Todo lo demás funciona igual.</p>`
    : '<p class="hint">No hay nada bloqueado en este servidor.</p>'}
      </div>
      ${state.session.user.globalOwner && plan.id !== 'main' ? `
        <div class="button-row">
          <button class="button${plan.id === 'premium' ? ' ghost' : ''}" type="button" data-set-plan="${plan.id === 'premium' ? 'free' : 'premium'}">
            ${plan.id === 'premium' ? 'Quitar el plan premium' : 'Conceder plan premium'}
          </button>
        </div>
        <p class="hint">Solo tú ves este botón: el plan decide cuánto trabaja el bot por este servidor.</p>` : ''}`
  });

  // El idioma del bot en Discord. Es distinto del idioma de esta página, que
  // cada persona elige arriba con ES · EN.
  const language = config.general?.language === 'en' ? 'en' : 'es';
  const languageCard = card({
    eyebrow: 'Idioma',
    title: 'Idioma del bot en este servidor',
    description: `En qué idioma habla ${botLabel()} en Discord: respuestas, botones, avisos, bienvenidas y registros. Lo que hayas escrito tú en los mensajes no se traduce.`,
    body: `
      <form id="form-language" class="form">
        <div class="field">
          <label for="general-language">Idioma del bot</label>
          <select id="general-language" data-no-i18n>
            <option value="es"${language === 'es' ? ' selected' : ''}>Español</option>
            <option value="en"${language === 'en' ? ' selected' : ''}>English</option>
          </select>
          <span class="hint">Los comandos aparecen en inglés a quien usa Discord en inglés, sea cual sea este ajuste.</span>
        </div>
        ${formActions('Guardar idioma')}
      </form>`
  });

  return `
    ${planCard}

    ${languageCard}

    ${card({
      eyebrow: 'Módulos',
      title: `Qué hace ${botLabel()} en este servidor`,
      description: 'Apagar un módulo detiene su función al instante, sin perder la configuración.',
      body: `<form id="form-features" class="form"><div class="switch-list">${switches}</div>${formActions('Guardar módulos')}</form>`
    })}

    ${card({
      eyebrow: 'Permisos',
      title: 'Roles autorizados',
      description: 'Quién puede usar qué.',
      ayuda: 'Los permisos nativos de Discord —Administrador, Moderar miembros, Gestionar canales— siguen funcionando además de estos roles.',
      body: `
        <form id="form-permissions" class="form">
          <div class="form-row">
            <div class="field">
              <label for="roles-social">Gestión de redes</label>
              ${multiPicker('roles-social', data.roles, config.permissions?.socialManagerRoles, { addLabel: 'Añadir rol', empty: 'Solo los administradores.' })}
              <span class="hint">Pueden añadir y quitar cuentas vigiladas.</span>
            </div>
            <div class="field">
              <label for="roles-moderator">Moderación</label>
              ${multiPicker('roles-moderator', data.roles, config.permissions?.moderatorRoles, { addLabel: 'Añadir rol', empty: 'Solo los administradores.' })}
              <span class="hint">Pueden advertir, aislar y gestionar casos.</span>
            </div>
            <div class="field">
              <label for="roles-dj">DJ de música</label>
              ${multiPicker('roles-dj', data.roles, config.permissions?.musicDjRoles, { addLabel: 'Añadir rol', empty: 'Solo los administradores.' })}
              <span class="hint">Pueden saltar, parar y cambiar el volumen.</span>
            </div>
          </div>
          ${formActions('Guardar permisos')}
        </form>`
    })}

    ${card({
      eyebrow: 'Canales generales',
      title: 'Registros y rol de bots',
      description: `Dónde deja ${botLabel()} el rastro de lo que pasa en el servidor.`,
      body: `
        <form id="form-general" class="form">
          <div class="form-row">
            <div class="field">
              <label for="general-log">Registro general</label>
              <select id="general-log">${selectOptions(data.channels, config.general?.logChannel)}</select>
            </div>
            <div class="field">
              <label for="general-botlog">Registro de bots</label>
              <select id="general-botlog">${selectOptions(data.channels, config.general?.botLogChannel)}</select>
            </div>
            <div class="field">
              <label for="general-botrole">Rol automático para bots</label>
              <select id="general-botrole">${selectOptions(data.assignableRoles || [], config.general?.botRole, 'Sin rol')}</select>
            </div>
          </div>
          ${formActions('Guardar canales')}
        </form>`
    })}`;
}

/* ---------------------------------------------------------------- */
/* Configuración completa                                            */
/* ---------------------------------------------------------------- */

function nameOf(collection, id, empty = 'Sin configurar') {
  if (!id) return empty;
  const found = (collection || []).find(item => String(item.id) === String(id));
  if (!found) return `ID ${id} (ya no existe)`;
  return found.parent ? `${found.parent} / ${found.name}` : found.name;
}

function namesOf(collection, ids, empty = 'Ninguno') {
  const list = (ids || []).map(id => nameOf(collection, id, null)).filter(Boolean);
  return list.length ? list.join(', ') : empty;
}

// Valores internos traducidos a lo que significan.
const MOD_ACTION_LABELS = { warn: 'Advertir', timeout: 'Aislar 5 minutos', delete: 'Solo borrar el mensaje' };
const PROFILE_THEME_LABELS = { cinnamoroll: 'Cinnamoroll (pastel)', void: 'Void', neutral: 'Neutro', custom: 'Personalizado' };
const STORE_LABELS = { steam: 'Steam', 'epic-games-store': 'Epic Games', gog: 'GOG', 'itch.io': 'itch.io', ubisoft: 'Ubisoft', origin: 'EA', battlenet: 'Battle.net', 'xbox-one': 'Xbox', ps4: 'PlayStation', 'nintendo-switch': 'Nintendo Switch' };

// Lo que necesita cada función para estar lista, en una línea. Devuelve el
// estado y los datos clave que se enseñan en su tarjeta.
function areaStatus(card) {
  const data = state.data;
  const config = data.config || {};
  const features = config.features || {};
  const channels = data.channels || [];
  const voice = data.voiceChannels || [];
  const general = config.general || {};
  const community = config.community || {};
  const pick = (collection, id, empty) => nameOf(collection, id, empty);
  const missing = [];
  let facts = [];

  switch (card.key) {
    case 'welcome':
      if (!general.welcomeChannel) missing.push('elegir el canal');
      facts = [['Canal', pick(channels, general.welcomeChannel)]];
      break;
    case 'goodbye':
      if (!general.goodbyeChannel) missing.push('elegir el canal');
      facts = [['Canal', pick(channels, general.goodbyeChannel)]];
      break;
    case 'boosts':
      facts = [['Canal', pick(channels, general.boostChannel, 'El de bienvenida')]];
      break;
    case 'logs':
      if (!general.logChannel) missing.push('elegir el canal de registro');
      facts = [['Registro', pick(channels, general.logChannel)], ['Bots', pick(channels, general.botLogChannel, 'El general')]];
      break;
    case 'twitch': case 'youtube': case 'tiktok': {
      const settings = config[card.key] || {};
      const accounts = settings.users?.length || 0;
      const destinations = [settings.liveChannel, settings.videoChannel, settings.shortChannel].filter(Boolean);
      if (!accounts) missing.push('añadir una cuenta');
      if (!destinations.length) missing.push('elegir dónde avisar');
      facts = [['Cuentas', accounts ? String(accounts) : 'Ninguna'], ['Avisa en', destinations.length ? destinations.map(id => pick(channels, id)).join(', ') : 'Sin canal']];
      break;
    }
    case 'deals':
      if (!config.deals?.channel) missing.push('elegir el canal');
      facts = [['Canal', pick(channels, config.deals?.channel)], ['Tiendas', (config.deals?.giveawayPlatforms || []).map(id => STORE_LABELS[id] || id).join(', ') || 'Todas']];
      break;
    case 'moderation': {
      const rules = [config.moderation?.blockInvites !== false && 'invitaciones', config.moderation?.filterLinks && 'enlaces', 'menciones', 'repeticiones'].filter(Boolean);
      facts = [['Vigila', rules.join(', ')], ['Qué hace', MOD_ACTION_LABELS[config.moderation?.action] || 'Advertir']];
      break;
    }
    case 'tickets':
      if (!community.tickets?.panelChannel) missing.push('publicar el panel de tickets');
      facts = [['Panel', pick(channels, community.tickets?.panelChannel)], ['Equipo', namesOf(data.roles || [], community.tickets?.staffRoles, 'Sin roles')]];
      break;
    case 'suggestions':
      if (!community.suggestions?.channel) missing.push('elegir el canal');
      facts = [['Canal', pick(channels, community.suggestions?.channel)]];
      break;
    case 'selfroles':
      if (!(community.selfRoles?.roles || []).length) missing.push('elegir los roles');
      if (!community.selfRoles?.panelChannel) missing.push('publicar el panel');
      facts = [['Roles', String((community.selfRoles?.roles || []).length)], ['Panel', pick(channels, community.selfRoles?.panelChannel)]];
      break;
    case 'starboard':
      if (!community.starboard?.channel) missing.push('elegir el canal');
      facts = [['Canal', pick(channels, community.starboard?.channel)], ['Con', `${community.starboard?.threshold ?? 3} ${community.starboard?.emoji || '⭐'}`]];
      break;
    case 'music':
      if (!config.music?.controllerMessage) missing.push('publicar el controlador');
      facts = [['Controlador', config.music?.controllerMessage ? pick(channels, config.music.controllerChannel) : 'Sin publicar'], ['Voz', pick(voice, config.music?.preferredVoiceChannel, 'Cualquier canal')]];
      break;
    case 'tempvoice':
      if (!config.tempVoice?.generatorChannel) missing.push('elegir el canal generador');
      if (!config.tempVoice?.interfaceMessage) missing.push('publicar la interfaz');
      facts = [['Generador', pick(voice, config.tempVoice?.generatorChannel)], ['Salas', data.roomNameTemplate || config.tempVoice?.nameTemplate || 'Sala de {username}']];
      break;
    default:
      break;
  }

  const locked = modulePlanState(card.key);
  const on = Boolean(features[card.key]) && !locked;
  const status = locked ? 'locked' : !on ? 'off' : missing.length ? 'warn' : 'ok';
  return { status, missing, facts };
}

const AREA_STATUS_TEXT = { ok: 'Listo', warn: 'Falta algo', off: 'Apagado', locked: 'Necesita plan' };

function areaCardMarkup(card) {
  const { status, missing, facts } = areaStatus(card);
  return `
    <article class="area-card ${status}">
      <header class="area-head">
        <span class="module-icon" aria-hidden="true">${card.icon}</span>
        <strong>${escapeHtml(card.title)}</strong>
        <span class="tag ${status === 'ok' ? 'ok' : status === 'warn' ? 'warn' : ''}">${AREA_STATUS_TEXT[status]}</span>
      </header>
      <dl class="area-facts">${facts.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value))}</dd></div>`).join('')}</dl>
      ${status === 'warn' ? `<p class="area-missing">Falta: ${escapeHtml(missing.join(' y '))}.</p>` : ''}
      <div class="area-actions">
        ${status === 'off'
    ? `<button class="button sm" type="button" data-enable-module="${escapeHtml(card.key)}">Activar</button>
           <button class="button quiet sm" type="button" data-goto="${escapeHtml(card.section)}">Ver</button>`
    : status === 'locked'
      ? '<button class="button quiet sm" type="button" data-goto="modulos">Ver plan</button>'
      : `<button class="button ${status === 'warn' ? '' : 'quiet'} sm" type="button" data-goto="${escapeHtml(card.section)}">${status === 'warn' ? 'Arreglar' : 'Editar'}</button>`}
      </div>
    </article>`;
}

function renderResumen() {
  const data = state.data;
  const config = data.config;
  const channels = data.channels || [];
  const roles = data.roles || [];
  const voice = data.voiceChannels || [];
  const categories = data.categories || [];
  const yesNo = value => (value ? 'Sí' : 'No');

  const statuses = MODULE_CARDS.map(card => ({ card, ...areaStatus(card) }));
  const ready = statuses.filter(item => item.status === 'ok').length;
  const active = statuses.filter(item => item.status === 'ok' || item.status === 'warn').length;
  const pending = statuses.filter(item => item.status === 'warn');
  const theme = (data.messageThemes || []).find(item => item.id === data.activeMessageTheme);
  const groups = [
    ['Cuando pasa algo', ['welcome', 'goodbye', 'boosts', 'logs', 'twitch', 'youtube', 'tiktok', 'deals']],
    ['Comunidad', ['moderation', 'tickets', 'suggestions', 'selfroles', 'starboard', 'music', 'tempvoice']]
  ];

  const embedSummary = kind => {
    const saved = config.embeds?.[kind] || {};
    const custom = ['title', 'message', 'footer', 'image', 'color'].filter(field => saved[field]);
    return custom.length ? `Personalizado (${custom.join(', ')})` : 'Diseño original del servidor';
  };

  const blocks = [
    ['Identidad', [
      ['Nombre visible', config.profile?.displayName || `El de la cuenta (${data.identity?.account?.username || 'Vesper'})`],
      ['Autor de los mensajes', data.identity?.webhook?.name || '—'],
      ['Apodo en el servidor', data.identity?.nickname || 'Sin apodo'],
      ['Tema', PROFILE_THEME_LABELS[config.profile?.theme] || 'Neutro'],
      ['Paquete de mensajes', theme?.name || 'Textos de fábrica'],
      ['Color principal', config.profile?.primaryColor || '—'],
      ['Color secundario', config.profile?.secondaryColor || '—'],
      ['Rol automático de miembros', nameOf(roles, config.profile?.memberRole, 'Sin rol')]
    ]],
    ['Canales', [
      ['Bienvenida', nameOf(channels, config.general?.welcomeChannel)],
      ['Despedida', nameOf(channels, config.general?.goodbyeChannel)],
      ['Agradecimiento por boosts', nameOf(channels, config.general?.boostChannel, 'El de bienvenida')],
      ['Registro general', nameOf(channels, config.general?.logChannel)],
      ['Registro de bots', nameOf(channels, config.general?.botLogChannel)],
      ['Rol automático de bots', nameOf(roles, config.general?.botRole, 'Sin rol')]
    ]],
    ['Embeds', [
      ['Bienvenida', embedSummary('welcome')],
      ['Despedida', embedSummary('goodbye')],
      ['Formato', data.embedDefaults?.layout === 'components_v2' ? 'Bloque moderno' : 'Embed clásico']
    ]],
    ['TikTok', [
      ['Directos', nameOf(channels, config.tiktok?.liveChannel)],
      ['Videos', nameOf(channels, config.tiktok?.videoChannel)],
      ['Cuentas', (config.tiktok?.users || []).join(', ') || 'Ninguna'],
      ['Rol de aviso', nameOf(roles, config.tiktok?.pingRole, 'Sin mención')]
    ]],
    ['Twitch', [
      ['Directos', nameOf(channels, config.twitch?.liveChannel)],
      ['Cuentas', (config.twitch?.users || []).join(', ') || 'Ninguna'],
      ['Rol de aviso', nameOf(roles, config.twitch?.pingRole, 'Sin mención')]
    ]],
    ['YouTube', [
      ['Directos', nameOf(channels, config.youtube?.liveChannel)],
      ['Videos', nameOf(channels, config.youtube?.videoChannel)],
      ['Shorts', nameOf(channels, config.youtube?.shortChannel)],
      ['Canales', (config.youtube?.users || []).join(', ') || 'Ninguno'],
      ['Rol de aviso', nameOf(roles, config.youtube?.pingRole, 'Sin mención')]
    ]],
    ['Ofertas de juegos', [
      ['Canal', nameOf(channels, config.deals?.channel)],
      ['Rol de aviso', nameOf(roles, config.deals?.pingRole, 'Sin mención')],
      ['Epic gratis', config.deals?.epicFree === false ? 'No' : 'Sí'],
      ['Sorteos', config.deals?.giveaways === false ? 'No' : 'Sí'],
      ['Rebajas de Steam', config.deals?.steamSpecials === true ? `Sí (desde ${config.deals?.minDiscount ?? 50}%)` : 'No'],
      ['Tiendas de sorteos', (config.deals?.giveawayPlatforms || []).map(id => STORE_LABELS[id] || id).join(', ') || 'Todas']
    ]],
    ['Permisos', [
      ['Gestión de redes', namesOf(roles, config.permissions?.socialManagerRoles)],
      ['Moderación', namesOf(roles, config.permissions?.moderatorRoles)],
      ['DJ de música', namesOf(roles, config.permissions?.musicDjRoles)]
    ]],
    ['Moderación', [
      ['Filtrar enlaces', yesNo(config.moderation?.filterLinks)],
      ['Bloquear invitaciones', yesNo(config.moderation?.blockInvites)],
      ['Máximo de menciones', config.moderation?.maxMentions ?? 5],
      ['Repeticiones permitidas', config.moderation?.repeatLimit ?? 4],
      ['Acción', MOD_ACTION_LABELS[config.moderation?.action] || 'Advertir'],
      ['Dominios permitidos', (config.moderation?.allowedDomains || []).join(', ') || 'Ninguno'],
      ['Canales excluidos', namesOf(channels, config.moderation?.exemptChannels)],
      ['Roles excluidos', namesOf(roles, config.moderation?.exemptRoles)]
    ]],
    ['Música', [
      ['Canal de solicitudes', nameOf(channels, config.music?.requestChannel, 'Cualquiera')],
      ['Canal de voz preferido', nameOf(voice, config.music?.preferredVoiceChannel, 'Cualquiera')],
      ['Volumen', config.music?.defaultVolume ?? 50],
      ['Cola máxima', config.music?.maxQueue ?? 100],
      ['Por usuario', config.music?.maxPerUser ?? 3],
      ['Minutos por pista', config.music?.maxTrackMinutes ?? 15],
      ['Inactividad (s)', config.music?.idleSeconds ?? 180],
      ['Controlador', config.music?.controllerMessage ? nameOf(channels, config.music.controllerChannel) : 'Sin publicar']
    ]],
    ['Salas de voz', [
      ['Canal generador', nameOf(voice, config.tempVoice?.generatorChannel)],
      ['Categoría', nameOf(categories, config.tempVoice?.category, 'La del generador')],
      ['Nombre de las salas', data.roomNameTemplate || config.tempVoice?.nameTemplate || 'Sala de {username}'],
      ['Límite inicial', config.tempVoice?.userLimit ? `${config.tempVoice.userLimit} personas` : 'Sin límite'],
      ['Interfaz', config.tempVoice?.interfaceMessage ? nameOf(channels, config.tempVoice.interfaceChannel) : 'Sin publicar']
    ]],
    ['Comunidad', [
      ['Panel de tickets', nameOf(channels, config.community?.tickets?.panelChannel)],
      ['Categoría', nameOf(categories, config.community?.tickets?.category, 'Sin categoría')],
      ['Transcripciones', nameOf(channels, config.community?.tickets?.transcriptChannel)],
      ['Roles de soporte', namesOf(roles, config.community?.tickets?.staffRoles)],
      ['Tickets por usuario', config.community?.tickets?.maxOpenPerUser ?? 1],
      ['Sugerencias', nameOf(channels, config.community?.suggestions?.channel)],
      ['Panel de autorroles', nameOf(channels, config.community?.selfRoles?.panelChannel)],
      ['Autorroles', namesOf(roles, (config.community?.selfRoles?.roles || []).map(item => item.roleId))],
      ['Destacados', nameOf(channels, config.community?.starboard?.channel)],
      ['Reacciones', config.community?.starboard?.threshold ?? 3],
      ['Emoji', config.community?.starboard?.emoji || '⭐']
    ]]
  ];

  const percent = active ? Math.round((ready / active) * 100) : 0;
  const overview = card({
    eyebrow: `${TIER_LABELS[data.guild.tier] || data.guild.tier} · ${formatNumber(data.guild.memberCount)} miembros`,
    title: active ? `${ready} de ${active} funciones activas están listas` : 'No hay funciones activas',
    description: pending.length
      ? 'Estas están encendidas pero les falta algo para funcionar del todo.'
      : active ? 'Todo lo que tienes encendido está bien configurado.' : 'Enciende lo que quieras usar desde Inicio o desde cada pantalla.',
    body: `
      <div class="overview-meter" role="img" aria-label="${percent}% listo"><span data-meter="${percent}"></span></div>
      ${pending.length ? `<div class="pending-list">${pending.map(item => `
        <div class="pending-row">
          <span class="module-icon" aria-hidden="true">${item.card.icon}</span>
          <span><strong>${escapeHtml(item.card.title)}</strong><small>Falta ${escapeHtml(item.missing.join(' y '))}</small></span>
          <button class="button sm" type="button" data-goto="${escapeHtml(item.card.section)}">Arreglar</button>
        </div>`).join('')}</div>` : ''}`
  });

  const areas = groups.map(([title, keys]) => card({
    eyebrow: 'Funciones',
    title,
    body: `<div class="area-grid">${keys.map(key => MODULE_CARDS.find(item => item.key === key)).filter(Boolean).map(areaCardMarkup).join('')}</div>`
  })).join('');

  const identity = card({
    eyebrow: 'Identidad',
    title: `Cómo se presenta ${botLabel()}`,
    actions: '<button class="button quiet sm" type="button" data-goto="apariencia">Editar</button>',
    body: `<dl class="area-facts wide">
      ${[
        ['Nombre en los mensajes', data.identity?.webhook?.name || botLabel()],
        ['Apodo en el servidor', data.identity?.nickname || 'Sin apodo'],
        ['Paquete de mensajes', theme?.name || 'Textos de fábrica'],
        ['Color principal', config.profile?.primaryColor || '—']
      ].map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value))}</dd></div>`).join('')}
    </dl>`
  });

  return `${overview}${identity}${areas}${card({
    eyebrow: 'Detalle',
    title: 'Todo lo guardado',
    description: 'Cada ajuste con su valor, ya traducido a nombres de canales y roles.',
    // Solo en el servidor de pruebas: la configuración guardada tal cual.
    actions: data.guild.tier === 'primary_main' ? '<button class="button quiet sm" type="button" id="copy-config">Copiar configuración técnica</button>' : '',
    body: `
      <details class="more-options">
        <summary>Ver todos los ajustes</summary>
      <div class="def-grid">
        ${blocks.map(([title, rows]) => `
          <div class="def-block">
            <h3>${escapeHtml(title)}</h3>
            <dl>${rows.map(([label, value]) => `<div class="def-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value))}</dd></div>`).join('')}</dl>
          </div>`).join('')}
      </div>
      </details>`
  })}`;
}

/* ---------------------------------------------------------------- */
/* Auditoría                                                         */
/* ---------------------------------------------------------------- */

function renderAuditoria() {
  return card({
    eyebrow: 'Trazabilidad',
    title: 'Cambios hechos desde el panel',
    description: 'Los últimos 100 cambios hechos desde el panel.',
    body: '<div id="audit-body"><div class="skeleton block"></div></div>'
  });
}

async function loadAudit() {
  const body = $('#audit-body');
  if (!body) return;
  try {
    const result = await api(`/guilds/${state.guildId}/audit`);
    const rows = (result.audit || []).map(item => `
      <tr>
        <td>${escapeHtml(formatDate(item.createdAt))}</td>
        <td>${escapeHtml(item.actorName || item.actorGoogleEmail || 'Desconocido')}</td>
        <td>${escapeHtml(auditLabel(item.action))}</td>
        <td class="wrap">${escapeHtml(auditWhere(item))}</td>
      </tr>`).join('');

    body.innerHTML = rows
      ? `<div class="table-scroll"><table><thead><tr><th>Fecha</th><th>Quién</th><th>Qué hizo</th><th>Dónde</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : emptyBlock('Sin movimientos', 'Todavía nadie ha cambiado nada desde el panel.');
  } catch (error) {
    body.innerHTML = `<div class="callout danger"><strong>No se pudo cargar el historial.</strong><span>${escapeHtml(error.message)}</span></div>`;
  }
}

/* ---------------------------------------------------------------- */
/* Guardado                                                          */
/* ---------------------------------------------------------------- */

/**
 * Guarda y refresca. `options.rerender: false` deja la pantalla como está —
 * lo usan los interruptores sueltos, porque volver a pintar la lista entera
 * al marcar una casilla te manda el scroll al principio y pierdes de vista
 * justo la fila que acabas de tocar.
 */
async function saveConfig(body, successMessage, submitter = null, options = {}) {
  const { rerender = true } = options;
  const button = submitter?.tagName === 'BUTTON' ? submitter : null;
  const previousLabel = button?.textContent;
  if (button) { button.disabled = true; button.textContent = 'Guardando…'; }

  try {
    const result = await api(`/guilds/${state.guildId}/config`, { method: 'PATCH', body: JSON.stringify(body) });
    state.data.config = result.config;
    state.data.setup = result.setup;
    state.dirty.clear();
    updateSaveBar();
    if (result.warning) toast(result.warning, 'bad');
    else if (successMessage) toast(successMessage, 'ok');

    if (rerender) {
      // Se recarga el servidor para que la identidad efectiva, los avisos y el
      // resumen reflejen lo recién guardado sin tener que refrescar a mano.
      await selectGuild(state.guildId, { keepSection: true, silent: true });
    } else {
      await refreshGuildData();
    }
    return result;
  } catch (error) {
    toast(error.message, 'bad');
    return null;
  } finally {
    if (button) { button.disabled = false; button.textContent = previousLabel; }
  }
}

// Trae los datos del servidor sin volver a pintar la pantalla.
async function refreshGuildData() {
  try {
    const data = await api(`/guilds/${state.guildId}`);
    state.data = data;
    applyTheme();
  } catch {
    // Si falla, lo que hay en pantalla sigue siendo lo último confirmado.
  }
}

function markDirty(form) {
  if (!form || !form.id) return;
  state.dirty.add(form.id);
  const flag = form.querySelector('.dirty-flag');
  if (flag) flag.hidden = false;
  updateSaveBar();
}

function watchDirty(root) {
  // Los formularios que solo buscan o abren algo (data-no-dirty) no guardan
  // nada, así que no cuentan como cambios sin guardar.
  root.querySelectorAll('form:not([data-no-dirty])').forEach(form => {
    form.addEventListener('input', () => markDirty(form));
    form.addEventListener('change', () => markDirty(form));
  });
}

/* ---------------------------------------------------------------- */
/* Enlaces de comportamiento por sección                             */
/* ---------------------------------------------------------------- */

function bindCommon(root) {
  watchDirty(root);
  recordarCampo(root);
  bindMultiPickers(root);
  wireImageFallbacks(root);
  bindHelp(root);

  root.querySelectorAll('[data-goto]').forEach(button => {
    button.addEventListener('click', () => {
      showSection(button.dataset.goto);
      // «Editar textos» abre directamente el mensaje que toca.
      const kind = button.dataset.gotoMessage;
      const item = kind && document.querySelector(`[data-message="${CSS.escape(kind)}"]`);
      if (item) {
        item.open = true;
        setTimeout(() => item.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
      }
    });
  });

  root.querySelectorAll('[data-enable-module]').forEach(button => {
    button.addEventListener('click', () => {
      saveConfig({ features: { [button.dataset.enableModule]: true } }, 'Módulo activado.', button);
    });
  });

  root.querySelectorAll('[data-copy]').forEach(button => {
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        toast(`Copiado: ${button.dataset.copy}`, 'ok');
      } catch {
        toast('No se pudo copiar. Escríbelo en Discord tal cual.', 'bad');
      }
    });
  });

  root.querySelectorAll('[data-meter]').forEach(meter => {
    meter.style.setProperty('width', `${Math.max(0, Math.min(100, Number(meter.dataset.meter) || 0))}%`);
  });
}

function bindIdentidad(root) {
  refreshIdentityPreview();
  ['#profile-name', '#profile-avatar', '#branding-name', '#branding-avatar', '#profile-primary']
    .forEach(selector => root.querySelector(selector)?.addEventListener('input', refreshIdentityPreview));

  root.querySelector('#form-profile')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ profile: {
      theme: $('#profile-theme').value,
      displayName: $('#profile-name').value.trim() || null,
      avatar: $('#profile-avatar').value.trim() || null,
      primaryColor: $('#profile-primary').value,
      secondaryColor: $('#profile-secondary').value,
      memberRole: $('#profile-member-role').value || null
    } }, 'Identidad actualizada.', event.submitter);
  });

  root.querySelector('#form-branding')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ branding: {
      name: $('#branding-name').value.trim() || null,
      avatar: $('#branding-avatar').value.trim() || null
    } }, 'Nombre y logo guardados.', event.submitter);
  });
}

function bindBienvenidas(root) {
  wireFormatting(root);
  wireLayoutChoice(root);

  root.querySelector('#form-welcome-channels')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ general: {
      welcomeChannel: $('#channel-welcome').value || null,
      goodbyeChannel: $('#channel-goodbye').value || null,
      boostChannel: $('#channel-boost').value || null
    } }, 'Canales actualizados.', event.submitter);
  });

  root.querySelectorAll('[data-variable]').forEach(button => {
    button.addEventListener('click', async () => {
      const token = button.dataset.variable;
      try {
        await navigator.clipboard.writeText(token);
        toast(`${token} copiado.`, 'ok');
      } catch {
        toast(`Copia manualmente: ${token}`, 'bad');
      }
    });
  });

  for (const kind of Object.keys(EMBED_KINDS)) {
    const form = root.querySelector(`#form-embed-${kind}`);
    if (!form) continue;

    const update = () => refreshEmbedPreview(kind);
    form.addEventListener('input', event => {
      if (event.target.id === `embed-${kind}-usecolor`) {
        const picker = $(`#embed-${kind}-color`);
        if (picker) picker.disabled = !event.target.checked;
      }
      update();
    });
    form.addEventListener('change', update);

    form.addEventListener('submit', event => {
      event.preventDefault();
      saveConfig({ embeds: { [kind]: embedValues(kind) } }, `Embed de ${EMBED_KINDS[kind].toLowerCase()} guardado.`, event.submitter);
    });

    root.querySelector(`[data-embed-reset="${kind}"]`)?.addEventListener('click', async event => {
      const label = EMBED_KINDS[kind].toLowerCase();
      if (!await confirmDialog({
        title: `Restablecer ${label}`,
        message: `El embed de ${label} volverá al diseño original del servidor y se perderá lo que hayas escrito.`,
        confirmLabel: 'Restablecer',
        danger: true
      })) return;
      saveConfig(
        { embeds: { [kind]: { title: null, message: null, footer: null, image: null, color: null, layout: null, thumbnail: true } } },
        `Embed de ${EMBED_KINDS[kind].toLowerCase()} restablecido.`,
        event.currentTarget
      );
    });

    update();
  }
}

function bindAvisos(root) {
  root.querySelectorAll('[data-add-account]').forEach(form => {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const platform = form.dataset.addAccount;
      const input = form.querySelector('input[name="account"]');
      const button = form.querySelector('button[type="submit"]');
      const account = input.value.trim();
      if (!account) return;

      button.disabled = true;
      const label = button.textContent;
      button.textContent = 'Verificando…';
      try {
        await api(`/guilds/${state.guildId}/social/${platform}`, { method: 'POST', body: JSON.stringify({ account }) });
        input.value = '';
        toast('Cuenta verificada y añadida.', 'ok');
        await selectGuild(state.guildId, { keepSection: true, silent: true });
      } catch (error) {
        toast(error.message, 'bad');
      } finally {
        button.disabled = false;
        button.textContent = label;
      }
    });
  });

  root.querySelectorAll('[data-remove-account]').forEach(button => {
    button.addEventListener('click', async () => {
      const account = button.dataset.removeAccount;
      if (!await confirmDialog({
        title: 'Dejar de vigilar la cuenta',
        message: `${botLabel()} dejará de avisar cuando ${account} publique o empiece directo.`,
        confirmLabel: 'Dejar de vigilar',
        danger: true
      })) return;
      button.disabled = true;
      try {
        await api(`/guilds/${state.guildId}/social/${button.dataset.platform}/${encodeURIComponent(account)}`, { method: 'DELETE' });
        toast('Cuenta retirada.', 'ok');
        await selectGuild(state.guildId, { keepSection: true, silent: true });
      } catch (error) {
        toast(error.message, 'bad');
        button.disabled = false;
      }
    });
  });

  root.querySelectorAll('[data-platform-channels]').forEach(form => {
    form.addEventListener('submit', event => {
      event.preventDefault();
      const platform = form.dataset.platformChannels;
      const body = { [platform]: {} };
      form.querySelectorAll('select[data-field]').forEach(select => {
        body[platform][select.dataset.field] = select.value || null;
      });
      saveConfig(body, `Canales de ${platform} actualizados.`, event.submitter);
    });
  });
}

function bindModeracion(root) {
  root.querySelector('#form-automod')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ moderation: {
      filterLinks: $('#automod-links').checked,
      blockInvites: $('#automod-invites').checked,
      maxMentions: Number($('#automod-mentions').value),
      repeatLimit: Number($('#automod-repeat').value),
      action: $('#automod-action').value,
      allowedDomains: $('#automod-domains').value.split(/\n|,/).map(value => value.trim()).filter(Boolean),
      exemptChannels: selectedValues($('#automod-exempt-channels')),
      exemptRoles: selectedValues($('#automod-exempt-roles'))
    } }, 'Filtros actualizados.', event.submitter);
  });

  const actionSelect = root.querySelector('#case-action');
  actionSelect?.addEventListener('change', () => {
    $('#case-minutes-field').hidden = actionSelect.value !== 'timeout';
  });

  let searchTimer = null;
  root.querySelector('#case-search')?.addEventListener('input', event => {
    clearTimeout(searchTimer);
    const query = event.target.value.trim();
    const status = $('#case-search-status');
    const select = $('#case-user');
    if (query.length < 2) {
      select.innerHTML = '<option value="">Busca y selecciona</option>';
      status.textContent = 'Escribe al menos dos caracteres.';
      return;
    }
    status.textContent = 'Buscando en Discord…';
    searchTimer = setTimeout(async () => {
      try {
        const result = await api(`/guilds/${state.guildId}/members?q=${encodeURIComponent(query)}`);
        select.innerHTML = `<option value="">Selecciona un miembro</option>${(result.members || [])
          .map(member => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.displayName)} · @${escapeHtml(member.username)}</option>`).join('')}`;
        status.textContent = result.members?.length
          ? `${result.members.length} ${result.members.length === 1 ? 'resultado' : 'resultados'}.`
          : 'No se encontró a nadie con ese nombre.';
      } catch (error) {
        status.textContent = error.message;
      }
    }, 350);
  });

  root.querySelector('#form-case')?.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api(`/guilds/${state.guildId}/cases`, {
        method: 'POST',
        body: JSON.stringify({ ...values, minutes: Number(values.minutes || 0) })
      });
      form.reset();
      $('#case-minutes-field').hidden = true;
      toast('Sanción registrada.', 'ok');
      await reloadCases();
    } catch (error) {
      toast(error.message, 'bad');
    } finally {
      button.disabled = false;
    }
  });

  root.querySelector('#reload-cases')?.addEventListener('click', reloadCases);
  bindCaseRowActions();
}

function bindCaseRowActions() {
  $$('[data-case-note]').forEach(button => button.addEventListener('click', async () => {
    const note = await promptDialog({
      title: `Nota del caso #${button.dataset.caseNote}`,
      message: 'Solo la ve el equipo de moderación.',
      label: 'Nota interna'
    });
    if (!note) return;
    await updateCase(button.dataset.caseNote, { note });
  }));

  $$('[data-case-status]').forEach(button => button.addEventListener('click', async () => {
    const labels = { active: 'Reabrir', resolved: 'Resolver', revoked: 'Revocar' };
    const action = labels[button.dataset.status];
    const note = await promptDialog({
      title: `${action} el caso #${button.dataset.caseStatus}`,
      message: 'Puedes dejar constancia del motivo. La nota es opcional.',
      label: 'Nota (opcional)',
      confirmLabel: action,
      danger: button.dataset.status === 'revoked'
    });
    if (note === null) return;
    await updateCase(button.dataset.caseStatus, { status: button.dataset.status, note });
  }));
}

async function updateCase(caseId, body) {
  try {
    await api(`/guilds/${state.guildId}/cases/${caseId}`, { method: 'PATCH', body: JSON.stringify(body) });
    toast(`Caso #${caseId} actualizado.`, 'ok');
    await reloadCases();
  } catch (error) {
    toast(error.message, 'bad');
  }
}

async function reloadCases() {
  try {
    const result = await api(`/guilds/${state.guildId}/cases`);
    state.data.cases = result.cases || [];
    const body = $('#case-rows');
    if (body) {
      body.innerHTML = caseRowsMarkup();
      bindCaseRowActions();
    }
  } catch (error) {
    toast(error.message, 'bad');
  }
}

function communityBody() {
  return { community: {
    tickets: {
      panelChannel: $('#ticket-panel').value || null,
      category: $('#ticket-category').value || null,
      transcriptChannel: $('#ticket-transcripts').value || null,
      staffRoles: selectedValues($('#ticket-staff')),
      maxOpenPerUser: Number($('#ticket-limit').value)
    },
    suggestions: { channel: $('#suggestions-channel').value || null },
    selfRoles: { panelChannel: $('#selfroles-channel').value || null, roles: selectedValues($('#selfroles-roles')) },
    starboard: {
      channel: $('#starboard-channel').value || null,
      threshold: Number($('#starboard-threshold').value),
      emoji: $('#starboard-emoji').value,
      ignoredChannels: selectedValues($('#starboard-ignored'))
    }
  } };
}

function bindComunidad(root) {
  ['#form-tickets', '#form-suggestions', '#form-selfroles', '#form-starboard'].forEach(selector => {
    root.querySelector(selector)?.addEventListener('submit', event => {
      event.preventDefault();
      saveConfig(communityBody(), 'Configuración de comunidad guardada.', event.submitter);
    });
  });

  const publish = async (kind, button) => {
    button.disabled = true;
    try {
      const saved = await saveConfig(communityBody(), 'Configuración guardada.', null);
      if (!saved) return;
      await api(`/guilds/${state.guildId}/community/publish`, { method: 'POST', body: JSON.stringify({ kind }) });
      toast(kind === 'tickets' ? 'Panel de tickets publicado.' : 'Panel de autorroles publicado.', 'ok');
      await selectGuild(state.guildId, { keepSection: true, silent: true });
    } catch (error) {
      toast(error.message, 'bad');
    } finally {
      button.disabled = false;
    }
  };

  root.querySelector('#publish-tickets')?.addEventListener('click', event => publish('tickets', event.currentTarget));
  root.querySelector('#publish-selfroles')?.addEventListener('click', event => publish('selfroles', event.currentTarget));

  root.querySelectorAll('[data-suggestion]').forEach(button => {
    button.addEventListener('click', async () => {
      const labels = { open: 'Devolver a pendiente', approved: 'Aprobar', rejected: 'Rechazar' };
      const action = labels[button.dataset.status];
      const note = await promptDialog({
        title: `${action} la sugerencia`,
        message: 'La nota se le muestra a quien la propuso.',
        label: 'Nota (opcional)',
        confirmLabel: action,
        danger: button.dataset.status === 'rejected'
      });
      if (note === null) return;
      button.disabled = true;
      try {
        await api(`/guilds/${state.guildId}/suggestions/${button.dataset.suggestion}`, {
          method: 'PATCH', body: JSON.stringify({ status: button.dataset.status, note })
        });
        toast('Sugerencia actualizada.', 'ok');
        await selectGuild(state.guildId, { keepSection: true, silent: true });
      } catch (error) {
        toast(error.message, 'bad');
        button.disabled = false;
      }
    });
  });
}

function bindMusica(root) {
  bindFixedPanels(root);
  root.querySelector('#form-music')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ music: {
      requestChannel: $('#music-request').value || null,
      preferredVoiceChannel: $('#music-voice').value || null,
      defaultVolume: Number($('#music-defaultVolume').value),
      maxQueue: Number($('#music-maxQueue').value),
      maxPerUser: Number($('#music-maxPerUser').value),
      maxTrackMinutes: Number($('#music-maxTrackMinutes').value),
      idleSeconds: Number($('#music-idleSeconds').value)
    } }, 'Ajustes de música guardados.', event.submitter);
  });
}

function bindTempVoice(root) {
  bindFixedPanels(root);
  root.querySelector('#form-tempvoice')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ tempVoice: {
      generatorChannel: $('#tempvoice-generator').value || null,
      category: $('#tempvoice-category').value || null,
      nameTemplate: $('#tempvoice-name').value.trim(),
      userLimit: Number($('#tempvoice-limit').value),
      bitrate: Number($('#tempvoice-bitrate').value),
      lockedByDefault: $('#tempvoice-locked').checked,
      hiddenByDefault: $('#tempvoice-hidden').checked
    } }, 'Canales temporales configurados.', event.submitter);
  });
}

function bindModulos(root) {
  root.querySelector('#form-features')?.addEventListener('submit', event => {
    event.preventDefault();
    // Los módulos bloqueados salen deshabilitados; no se mandan para no
    // sobrescribir con `false` algo que el servidor sí tenía guardado.
    const features = Object.fromEntries(
      [...event.currentTarget.querySelectorAll('input[type="checkbox"]:not(:disabled)')].map(input => [input.name, input.checked])
    );
    saveConfig({ features }, 'Módulos actualizados.', event.submitter);
  });

  root.querySelector('[data-set-plan]')?.addEventListener('click', async event => {
    const nuevo = event.currentTarget.dataset.setPlan;
    const conceder = nuevo === 'premium';
    if (!await confirmDialog({
      title: conceder ? 'Conceder el plan premium' : 'Quitar el plan premium',
      message: conceder
        ? 'Este servidor podrá vigilar TikTok, Twitch y YouTube, poner música y avisar de ofertas. Todo eso consulta a todas horas y consume recursos de la máquina.'
        : 'Se detendrán los monitores, la música y las ofertas de este servidor. La configuración se conserva por si vuelves a concederlo.',
      confirmLabel: conceder ? 'Conceder' : 'Quitar',
      danger: !conceder
    })) return;

    const button = event.currentTarget;
    button.disabled = true;
    try {
      await api(`/guilds/${state.guildId}/plan`, { method: 'POST', body: JSON.stringify({ plan: nuevo }) });
      toast(conceder ? 'Plan premium concedido.' : 'Plan premium retirado.', 'ok');
      await selectGuild(state.guildId, { keepSection: true, silent: true });
    } catch (error) {
      toast(error.message, 'bad');
      button.disabled = false;
    }
  });

  root.querySelector('#form-permissions')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ permissions: {
      socialManagerRoles: selectedValues($('#roles-social')),
      moderatorRoles: selectedValues($('#roles-moderator')),
      musicDjRoles: selectedValues($('#roles-dj'))
    } }, 'Permisos actualizados.', event.submitter);
  });

  root.querySelector('#form-language')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ general: { language: $('#general-language').value === 'en' ? 'en' : 'es' } }, 'Idioma guardado.', event.submitter);
  });

  root.querySelector('#form-general')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ general: {
      logChannel: $('#general-log').value || null,
      botLogChannel: $('#general-botlog').value || null,
      botRole: $('#general-botrole').value || null
    } }, 'Canales actualizados.', event.submitter);
  });
}

function bindResumen(root) {
  root.querySelectorAll('[data-meter]').forEach(bar => bar.style.setProperty('--meter', `${bar.dataset.meter}%`));
  root.querySelector('#copy-config')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(state.data.config, null, 2));
      toast('Configuración copiada.', 'ok');
    } catch {
      toast('El navegador no dejó copiar. Prueba de nuevo.', 'bad');
    }
  });
}

/* ---------------------------------------------------------------- */
/* Registros: qué se anota, dónde y a quién se avisa                 */
/* ---------------------------------------------------------------- */

// Cada aviso que Vesper puede publicar, con tres decisiones por separado:
// si se publica, en qué canal y a quién se menciona. Antes esto solo se podía
// encender o apagar por módulos enteros, y todo caía en el mismo canal.

function alertGroups() {
  return state.data.alerts || [];
}

function alertSaved(kind) {
  return state.data.config.alerts?.[kind] || {};
}

function alertRowMarkup(item) {
  const saved = alertSaved(item.kind);
  const channelLabel = item.effectiveChannelId
    ? nameOf(state.data.channels, item.effectiveChannelId, 'canal desconocido')
    : null;

  // Estado real, en una palabra, para poder escanear la lista de un vistazo.
  const estado = item.blockedByModule
    ? { tag: 'Bloqueado', kind: 'warn', why: `El módulo «${item.module}» está apagado, así que este aviso no sale aunque lo enciendas aquí.` }
    : !item.enabled
      ? { tag: 'Apagado', kind: '', why: 'No se publica en ningún sitio.' }
      : !item.effectiveChannelId
        ? { tag: 'Sin canal', kind: 'warn', why: 'Está encendido pero no hay ningún canal elegido, así que no se ve en ninguna parte.' }
        : { tag: 'Activo', kind: 'ok', why: `Se publica en #${channelLabel}.` };

  return `
    <div class="alert-row${item.enabled ? ' on' : ''}" data-alert="${escapeHtml(item.kind)}">
      <label class="switch" title="${item.enabled ? 'Apagar este aviso' : 'Encender este aviso'}">
        <input type="checkbox" data-alert-toggle="${escapeHtml(item.kind)}" ${item.enabled ? 'checked' : ''}>
        <span class="switch-track" aria-hidden="true"></span>
        <span class="sr-only">${escapeHtml(item.label)}</span>
      </label>

      <div class="alert-main">
        <strong>${escapeHtml(item.label)}</strong>
        <small>${escapeHtml(estado.why)}</small>
      </div>

      <div class="alert-target">
        <label class="sr-only" for="alert-${item.kind}-channel">Canal de ${escapeHtml(item.label)}</label>
        <select id="alert-${item.kind}-channel" data-alert-channel="${escapeHtml(item.kind)}">
          ${selectOptions(state.data.channels, saved.channel, channelLabel ? 'El de siempre' : 'Sin canal elegido')}
        </select>
        <label class="sr-only" for="alert-${item.kind}-ping">Mención de ${escapeHtml(item.label)}</label>
        <select id="alert-${item.kind}-ping" data-alert-ping="${escapeHtml(item.kind)}">
          ${selectOptions(state.data.roles, saved.ping, 'Sin mención')}
        </select>
      </div>

      <span class="tag ${estado.kind}">${estado.tag}</span>
    </div>`;
}

function renderRegistros() {
  const groups = alertGroups();
  if (!groups.length) {
    return card({
      eyebrow: 'Registros',
      title: 'No hay avisos que configurar',
      description: 'Actualiza la página para volver a cargarlos.',
      body: ''
    });
  }

  const general = state.data.config.general || {};
  const todos = groups.flatMap(group => group.items);
  const activos = todos.filter(item => item.enabled).length;
  const sinCanal = todos.filter(item => item.enabled && !item.effectiveChannelId).length;
  const bloqueados = todos.filter(item => item.blockedByModule).length;

  const avisos = [];
  if (!general.logChannel) {
    avisos.push('No hay canal general de registros. Elígelo abajo: es donde caen todos los avisos que no tengan uno propio.');
  }
  if (sinCanal) avisos.push(`${sinCanal} ${sinCanal === 1 ? 'aviso está encendido' : 'avisos están encendidos'} pero sin canal, así que no se publican en ningún sitio.`);
  if (bloqueados) avisos.push(`${bloqueados} ${bloqueados === 1 ? 'aviso tiene' : 'avisos tienen'} su módulo apagado y no salen aunque estén encendidos aquí.`);

  const bloques = groups.map(group => card({
    eyebrow: group.group,
    title: `${group.items.filter(item => item.enabled).length} de ${group.items.length} activos`,
    description: 'Cada fila se enciende o se apaga por su cuenta. El canal vacío significa «el de siempre».',
    body: `<div class="alert-list">${group.items.map(alertRowMarkup).join('')}</div>`
  })).join('');

  return `
    ${avisos.length ? `<div class="callout warn"><strong>Revisa esto.</strong><span>${escapeHtml(avisos.join(' '))}</span></div>` : ''}

    <div class="stat-row">
      <div class="stat"><span class="stat-value">${activos}</span><span class="stat-label">avisos activos</span></div>
      <div class="stat"><span class="stat-value">${todos.length - activos}</span><span class="stat-label">apagados</span></div>
      <div class="stat"><span class="stat-value">${new Set(todos.filter(i => i.enabled).map(i => i.effectiveChannelId).filter(Boolean)).size}</span><span class="stat-label">canales en uso</span></div>
    </div>

    ${card({
      eyebrow: 'Dónde caen por defecto',
      title: 'Canales generales',
      description: 'Dónde va todo por defecto.',
      ayuda: 'Un aviso que no tenga canal propio se publica aquí. Eliges estos dos y te olvidas; luego puedes mandar avisos sueltos a otro canal.',
      body: `
        <form id="form-log-channels" class="form">
          <div class="form-row">
            <div class="field">
              <label for="channel-log">Canal de registros</label>
              <select id="channel-log">${selectOptions(state.data.channels, general.logChannel)}</select>
              <span class="hint">Entradas, salidas, moderación, cambios del servidor…</span>
            </div>
            <div class="field">
              <label for="channel-botlog">Canal de registros de bots</label>
              <select id="channel-botlog">${selectOptions(state.data.channels, general.botLogChannel, 'Usar el de registros')}</select>
              <span class="hint">Cuando se añade o se retira un bot.</span>
            </div>
          </div>
          ${formActions('Guardar canales')}
        </form>`
    })}

    ${card({
      eyebrow: 'De golpe',
      title: 'Encender o apagar todo',
      description: 'Útil para empezar de cero: apágalo todo y enciende solo lo que te interese.',
      body: `
        <div class="button-row">
          <button class="button ghost" type="button" data-alerts-all="on">Encender todos</button>
          <button class="button ghost" type="button" data-alerts-all="off">Apagar todos</button>
          <button class="button ghost" type="button" data-alerts-all="reset">Volver a lo de fábrica</button>
        </div>`
    })}

    ${bloques}`;
}

// Repinta una sola fila con el estado recién confirmado por el servidor.
function refreshAlertRow(kind) {
  const item = alertGroups().flatMap(group => group.items).find(entry => entry.kind === kind);
  const row = document.querySelector(`[data-alert="${kind}"]`);
  if (!item || !row) return;
  const replacement = document.createElement('div');
  replacement.innerHTML = alertRowMarkup(item);
  const fresh = replacement.firstElementChild;
  row.replaceWith(fresh);
  bindAlertRow(fresh);
  updateAlertCounters();
}

function updateAlertCounters() {
  const todos = alertGroups().flatMap(group => group.items);
  const values = [
    todos.filter(item => item.enabled).length,
    todos.filter(item => !item.enabled).length,
    new Set(todos.filter(item => item.enabled).map(item => item.effectiveChannelId).filter(Boolean)).size
  ];
  document.querySelectorAll('.stat-row .stat-value').forEach((node, index) => {
    if (values[index] !== undefined) node.textContent = values[index];
  });
}

function bindAlertRow(row) {
  row.querySelector('[data-alert-toggle]')?.addEventListener('change', event => {
    const kind = event.target.dataset.alertToggle;
    saveConfig({ alerts: { [kind]: { enabled: event.target.checked } } }, null, null, { rerender: false })
      .then(() => refreshAlertRow(kind));
  });
  row.querySelector('[data-alert-channel]')?.addEventListener('change', event => {
    const kind = event.target.dataset.alertChannel;
    saveConfig({ alerts: { [kind]: { channel: event.target.value || null } } }, null, null, { rerender: false })
      .then(() => refreshAlertRow(kind));
  });
  row.querySelector('[data-alert-ping]')?.addEventListener('change', event => {
    const kind = event.target.dataset.alertPing;
    saveConfig({ alerts: { [kind]: { ping: event.target.value || null } } }, null, null, { rerender: false })
      .then(() => refreshAlertRow(kind));
  });
}

function bindRegistros(root) {
  root.querySelector('#form-log-channels')?.addEventListener('submit', event => {
    event.preventDefault();
    saveConfig({ general: {
      logChannel: $('#channel-log').value || null,
      botLogChannel: $('#channel-botlog').value || null
    } }, 'Canales de registro actualizados.', event.submitter);
  });

  // Cada fila guarda sola, sin botón: es una sola casilla y obligar a oprimir
  // «Guardar» después sobra.
  root.querySelectorAll('.alert-row').forEach(bindAlertRow);

  root.querySelectorAll('[data-alerts-all]').forEach(button => {
    button.addEventListener('click', async event => {
      const mode = button.dataset.alertsAll;
      const labels = { on: 'Encender todos los avisos', off: 'Apagar todos los avisos', reset: 'Volver a lo de fábrica' };
      const detail = {
        on: 'Se encenderán los avisos de todos los módulos que estén activos.',
        off: `${botLabel()} dejará de anotar nada en los canales de registro.`,
        reset: 'Cada aviso volverá a depender de su módulo, y se olvidarán los canales y menciones que hayas puesto uno a uno.'
      };
      if (!await confirmDialog({ title: labels[mode], message: detail[mode], confirmLabel: labels[mode], danger: mode !== 'on' })) return;

      const alerts = {};
      for (const item of alertGroups().flatMap(group => group.items)) {
        alerts[item.kind] = mode === 'reset'
          ? { enabled: null, channel: null, ping: null }
          : { enabled: mode === 'on' };
      }
      saveConfig({ alerts }, `${labels[mode]}: hecho.`, event.currentTarget);
    });
  });
}

const RENDERERS = {
  servidores: { render: renderServidores, bind: bindServidores },
  inicio: { render: renderInicio, bind: bindInicio },
  apariencia: { render: renderIdentidad, bind: bindIdentidad },
  registros: { render: renderRegistros, bind: bindRegistros },
  bienvenidas: { render: renderBienvenidas, bind: bindBienvenidas },
  avisos: { render: renderAvisos, bind: bindAvisos },
  mensajes: { render: renderMensajes, bind: bindMensajes },
  publicar: { render: renderPublicar, bind: bindPublicar },
  ofertas: { render: renderOfertas, bind: bindOfertas },
  moderacion: { render: renderModeracion, bind: bindModeracion },
  comunidad: { render: renderComunidad, bind: bindComunidad },
  musica: { render: renderMusica, bind: bindMusica },
  tempvoice: { render: renderTempVoice, bind: bindTempVoice },
  modulos: { render: renderModulos, bind: bindModulos },
  resumen: { render: renderResumen, bind: bindResumen },
  auditoria: { render: renderAuditoria, bind: () => loadAudit() }
};

/* ---------------------------------------------------------------- */
/* Barra de guardado y buscador                                      */
/* ---------------------------------------------------------------- */

// Antes cada tarjeta avisaba de sus cambios sin guardar con una etiqueta
// diminuta que era fácil no ver, y se perdía trabajo al cambiar de pantalla.
// Ahora aparece una barra abajo que no se puede pasar por alto y que guarda
// todo lo pendiente de una vez.
function dirtyForms() {
  return [...state.dirty]
    .map(id => document.getElementById(id))
    .filter(form => form && document.body.contains(form));
}

function updateSaveBar() {
  const bar = $('#save-bar');
  if (!bar) return;
  const forms = dirtyForms();
  bar.hidden = forms.length === 0;
  const label = $('#save-bar-text');
  if (label) {
    label.textContent = forms.length === 1
      ? 'Tienes un cambio sin guardar.'
      : `Tienes ${forms.length} cambios sin guardar.`;
  }
}

function bindSaveBar() {
  $('#save-bar-save')?.addEventListener('click', () => {
    for (const form of dirtyForms()) {
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.click();
      else form.requestSubmit?.();
    }
  });

  $('#save-bar-discard')?.addEventListener('click', async () => {
    if (!await confirmDialog({
      title: 'Descartar los cambios',
      message: 'Se perderá lo que hayas escrito y no guardado en esta pantalla.',
      confirmLabel: 'Descartar',
      danger: true
    })) return;
    state.dirty.clear();
    updateSaveBar();
    renderView();
  });
}

/* ---------------------------------------------------------------- */


// La explicación no desaparece: se guarda detrás de un «?» para quien la
// quiera. A la vista solo queda el nombre del ajuste.
function help(text) {
  return text ? ` <button class="help" type="button" data-help="${escapeHtml(text)}" aria-label="Más información">?</button>` : '';
}

function bindHelp(root) {
  root.querySelectorAll('[data-help]').forEach(button => {
    button.addEventListener('click', () => {
      openDialog({ title: 'Cómo funciona', message: button.dataset.help, confirmLabel: 'Entendido', cancelLabel: null });
    });
  });
}

/* ---------------------------------------------------------------- */
/* Navegación y estructura                                           */
/* ---------------------------------------------------------------- */

function renderNav() {
  const nav = $('#section-nav');
  const available = SECTIONS.filter(sectionAllowed).map(sectionDisplay);
  let lastGroup = null;
  nav.innerHTML = available.map(section => {
    const heading = section.group !== lastGroup ? `<p class="nav-group-label">${escapeHtml(section.group)}</p>` : '';
    lastGroup = section.group;
    const tally = section.id === 'moderacion' && state.data?.cases
      ? `<span class="nav-tally">${state.data.cases.filter(item => item.status === 'active').length}</span>`
      : '';
    // Las funciones de plan se listan igual, con un candado: esconderlas
    // dejaría al administrador sin saber siquiera que existen.
    const locked = sectionLocked(section);
    const lock = locked ? '<span class="nav-lock" aria-label="Necesita plan">🔒</span>' : '';
    return `${heading}
      <button class="nav-item${locked ? ' locked' : ''}" type="button" data-section="${section.id}"${state.section === section.id ? ' aria-current="page"' : ''}>
        <span class="nav-icon" aria-hidden="true">${section.icon}</span>
        <span>${escapeHtml(section.label)}</span>
        ${tally}${lock}
      </button>`;
  }).join('');

  nav.querySelectorAll('[data-section]').forEach(button => {
    button.addEventListener('click', () => showSection(button.dataset.section));
  });
}

function renderGuildSwitcher() {
  const container = $('#guild-switcher');
  const actual = state.guilds.find(guild => guild.id === state.guildId);

  if (!actual) {
    container.innerHTML = '';
    return;
  }

  // Dentro de un servidor no se listan los demás: se vuelve al selector. Una
  // lista de servidores en la barra lateral compite con la navegación y en
  // cuanto hay más de tres deja de caber.
  container.innerHTML = `
    <button class="guild-current" type="button" id="change-guild">
      ${guildAvatarMarkup(actual, 'sm')}
      <span class="guild-current-copy">
        <strong>${escapeHtml(actual.name)}</strong>
        <small>Cambiar de servidor</small>
      </span>
      <span class="guild-current-go" aria-hidden="true">⇄</span>
    </button>`;

  $('#change-guild')?.addEventListener('click', () => showServerPicker());
}

function renderBrand() {
  const identity = state.data?.identity;
  const name = identity?.webhook?.name || state.data?.guild?.name || 'Vesper';
  const brandAvatar = $('#brand-avatar');
  brandAvatar.innerHTML = identity?.webhook?.avatar
    ? `<img src="${escapeHtml(identity.webhook.avatar)}" alt="" referrerpolicy="no-referrer">`
    : escapeHtml(name.slice(0, 1).toUpperCase());
  // Un avatar caído dejaba el icono de imagen rota junto al nombre.
  brandAvatar.querySelector('img')?.addEventListener('error', () => {
    brandAvatar.textContent = name.slice(0, 1).toUpperCase();
  }, { once: true });
  $('#brand-name').textContent = name;
  $('#brand-sub').textContent = state.data?.guild?.name || 'Panel de control';
}

function renderAccount() {
  const user = state.session.user;
  const preferred = user.discord || user.google;
  const name = user.discord?.globalName || user.discord?.username || user.google?.name || user.google?.email || 'Cuenta vinculada';
  const detail = user.globalOwner ? 'Propietario global' : user.discord ? 'Cuenta de Discord' : 'Cuenta de Google';

  // Cada cuenta dice si ya está vinculada (en dorado) o enseña el botón para
  // vincularla, que avisa mientras abre la página de Discord o de Google.
  const linked = [];
  if (user.discord) linked.push('<span class="state-chip done"><span aria-hidden="true">✓</span> Discord vinculado</span>');
  if (user.google) linked.push('<span class="state-chip done"><span aria-hidden="true">✓</span> Google vinculado</span>');
  const actions = [];
  if (!user.discord && state.publicConfig?.discordEnabled) actions.push('<a class="button sm" href="/auth/discord" data-busy-link="Abriendo Discord…">Vincular Discord</a>');
  if (!user.google && state.publicConfig?.googleEnabled) actions.push('<a class="button quiet sm" href="/auth/google" data-busy-link="Abriendo Google…">Vincular Google</a>');
  if (user.discord && user.google) actions.push('<button class="button ghost sm" type="button" id="unlink-google">Separar Google</button>');
  actions.push('<button class="button ghost sm" type="button" id="logout">Cerrar sesión</button>');

  $('#account-summary').innerHTML = `
    ${avatarMarkup(preferred?.avatar || preferred?.picture, name)}
    <span class="account-copy"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(detail)}</small></span>
    <span class="account-chevron" aria-hidden="true">▾</span>`;

  $('#account-card').innerHTML = `
    <div class="account-row">
      ${avatarMarkup(preferred?.avatar || preferred?.picture, name)}
      <div class="account-copy"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(detail)}</small></div>
    </div>
    ${linked.length ? `<div class="account-linked">${linked.join('')}</div>` : ''}
    <div class="account-actions">${actions.join('')}</div>`;

  applyTheme();

  $('#account-card').querySelectorAll('[data-busy-link]').forEach(link => {
    link.addEventListener('click', () => {
      link.classList.add('is-busy');
      link.setAttribute('aria-busy', 'true');
      link.textContent = link.dataset.busyLink;
    });
  });

  $('#logout')?.addEventListener('click', async event => {
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = 'Cerrando sesión…';
    try {
      await api('/logout', { method: 'POST' });
      location.href = '/panel';
    } catch (error) { toast(error.message, 'bad'); }
  });

  $('#unlink-google')?.addEventListener('click', async () => {
    if (!await confirmDialog({
      title: 'Separar las cuentas',
      message: 'Google y Discord dejarán de estar vinculadas. Podrás volver a unirlas cuando quieras.',
      confirmLabel: 'Separar'
    })) return;
    try {
      const result = await api('/unlink', { method: 'POST', body: JSON.stringify({ provider: 'google' }) });
      state.session = { ...state.session, ...result };
      renderAccount();
      toast('Identidades separadas.', 'ok');
    } catch (error) { toast(error.message, 'bad'); }
  });
}

// Dónde estás va en la dirección (/panel#<servidor>/<sección>): al recargar la
// página vuelves al mismo servidor y a la misma pantalla, no a la portada.
function syncUrl() {
  const hash = state.guildId ? `#${state.guildId}/${state.section || 'inicio'}` : '';
  if (location.hash !== hash) history.replaceState(null, '', `/panel${hash}`);
}

function savedLocation() {
  const [guildId, section] = decodeURIComponent(location.hash.slice(1)).split('/');
  return /^\d{5,25}$/.test(guildId || '') ? { guildId, section: section || 'inicio' } : null;
}

function showSection(id) {
  const section = SECTIONS.find(item => item.id === id);
  if (!section || !sectionAllowed(section)) return showSection('inicio');

  if (state.dirty.size) {
    // La navegación es asíncrona a partir de aquí, así que se delega en una
    // función aparte para no dejar showSection a medias.
    confirmDialog({
      title: 'Cambios sin guardar',
      message: 'Has modificado esta pantalla y no la has guardado. Si sales, se pierden los cambios.',
      confirmLabel: 'Salir sin guardar',
      cancelLabel: 'Seguir aquí',
      danger: true
    }).then(accepted => { if (accepted) { state.dirty.clear(); showSection(id); } });
    return;
  }
  state.section = id;
  syncUrl();
  closeNav();
  renderNav();
  renderView();
  $('#view').focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderView() {
  const section = currentSection();
  const view = $('#view');

  const shown = sectionDisplay(section);
  $('#view-eyebrow').textContent = shown.group;
  $('#view-title').textContent = shown.title;
  $('#view-hint').textContent = shown.hint || '';

  if (!state.data) {
    view.innerHTML = '<div class="card"><div class="skeleton line"></div><div class="skeleton block"></div></div>';
    return;
  }

  if (!state.data.permissions.configure && section.needs === 'configure') {
    view.innerHTML = card({
      eyebrow: 'Acceso',
      title: 'Necesitas permisos de administración',
      description: 'Necesitas «Administrar servidor» para entrar aquí.',
      ayuda: 'El permiso lo da el dueño del servidor desde los ajustes de Discord. Mientras tanto puedes ver el resumen y tus propios casos de moderación.',
      body: ''
    });
    return;
  }

  const locked = sectionLocked(section);
  if (locked) {
    view.innerHTML = lockedScreen(section, locked);
    bindCommon(view);
    updateSaveBar();
    return;
  }

  // Volver a pintar dejaba la página en lo alto y cerraba todo lo desplegado.
  // Se guarda dónde estabas y qué tenías abierto para devolverlo tal cual.
  const desplazamiento = window.scrollY;
  const desplegados = [...view.querySelectorAll('details[open]')]
    .map(d => d.dataset.message || d.dataset.panel || d.id).filter(Boolean);

  const renderer = RENDERERS[section.id];
  view.innerHTML = renderer.render();
  bindCommon(view);
  renderer.bind(view);

  for (const clave of desplegados) {
    const destino = view.querySelector(`details[data-message="${clave}"], details[data-panel="${clave}"], details#${CSS.escape(clave)}`);
    if (destino) destino.open = true;
  }
  if (desplazamiento > 0) window.scrollTo({ top: desplazamiento });

  // Al cambiar de pantalla, lo pendiente de la anterior ya no está en el DOM.
  updateSaveBar();
}

function openNav() {
  document.body.dataset.nav = 'open';
  $('#nav-toggle').setAttribute('aria-expanded', 'true');
  $('#nav-scrim').hidden = false;
}

function closeNav() {
  delete document.body.dataset.nav;
  $('#nav-toggle')?.setAttribute('aria-expanded', 'false');
  const scrim = $('#nav-scrim');
  if (scrim) scrim.hidden = true;
}

/* ---------------------------------------------------------------- */
/* Carga de datos                                                    */
/* ---------------------------------------------------------------- */

async function refreshStatus() {
  const pill = $('#status-pill');
  try {
    const health = await api('/status');
    state.health = health;
    const ready = health.ready ?? health.healthy;
    // El bot se llama distinto en cada servidor (Vesper, AnkeBot…).
    const botName = state.data?.identity?.webhook?.name || 'Vesper';
    pill.textContent = ready ? `${botName} operativo` : healthSummary(health);
    pill.className = `pill ${ready ? 'ok' : health.botReady ? 'warn' : 'bad'}`;
    // La tarjeta de estado del inicio se pinta con los mismos datos: se
    // renueva junto con la píldora para que no se quede atrás.
    const card = $('#view .dash-status');
    if (card && state.data) {
      card.outerHTML = statusCard();
      bindInicio($('#view'));
    }
  } catch {
    state.health = null;
    pill.textContent = 'Sin conexión con Vesper';
    pill.className = 'pill bad';
  }
}

async function selectGuild(guildId, { keepSection = false, silent = false } = {}) {
  state.guildId = guildId;
  document.body.dataset.view = 'servidor';
  if (!keepSection) state.section = 'inicio';
  state.dirty.clear();
  syncUrl();
  renderGuildSwitcher();

  if (!silent) {
    $('#view').innerHTML = '<div class="card"><div class="skeleton line"></div><div class="skeleton block"></div></div>';
    $('#view-title').textContent = 'Cargando…';
  }

  try {
    state.data = await api(`/guilds/${guildId}`);
    // La sección que venía en la dirección puede no estar permitida aquí.
    if (!sectionAllowed(currentSection()) || currentSection().id !== state.section) state.section = 'inicio';
    syncUrl();
    applyTheme();
    renderBrand();
    renderNav();
    renderView();
    refreshStatus();
  } catch (error) {
    state.data = null;
    $('#view').innerHTML = card({
      eyebrow: 'Error',
      title: 'No se pudo cargar este servidor',
      description: error.message,
      actions: '<button class="button quiet sm" type="button" data-goto="inicio">Reintentar</button>',
      body: ''
    });
    toast(error.message, 'bad');
  }
}

function showLogin() {
  $('#boot-view').hidden = true;
  $('#app-view').hidden = true;
  $('#login-view').hidden = false;
  applyTheme();

  const params = new URLSearchParams(location.search);
  const message = $('#login-message');
  if (params.get('message')) {
    message.textContent = params.get('message');
    message.className = 'callout danger';
    message.hidden = false;
  }

  const actions = [];
  if (state.bootError) {
    message.innerHTML = `<strong>No se pudo contactar con Vesper.</strong><span>${escapeHtml(state.bootError)} Puede estar reiniciando; inténtalo en un momento.</span>`;
    message.className = 'callout danger';
    message.hidden = false;
    actions.push('<a class="button" href="/panel">Reintentar</a>');
  } else if (!state.publicConfig?.enabled) {
    actions.push('<div class="callout danger"><strong>El panel está desactivado.</strong><span>El propietario del bot tiene que activarlo.</span></div>');
  } else if (!state.publicConfig.ready) {
    actions.push('<div class="callout danger"><strong>El panel no está listo todavía.</strong><span>El propietario del bot tiene que terminar de configurarlo.</span></div>');
  } else {
    if (state.publicConfig.discordEnabled) actions.push('<a class="button" href="/auth/discord">Continuar con Discord</a>');
    if (state.publicConfig.googleEnabled) actions.push('<a class="button quiet" href="/auth/google">Continuar con Google</a>');
    if (!state.publicConfig.discordEnabled && !state.publicConfig.googleEnabled) {
      actions.push('<div class="callout danger"><strong>No hay proveedor de acceso configurado.</strong><span>Añade DISCORD_OAUTH_CLIENT_SECRET para poder entrar.</span></div>');
    }
  }
  $('#login-actions').innerHTML = actions.join('');
}

async function boot() {
  // El tema se aplica antes de nada, para que no haya un fogonazo blanco
  // mientras carga si el usuario lo tiene en oscuro.
  state.theme = storedTheme();
  applyTheme();
  bindTheme();

  try {
    const response = await fetch('/api/web/public', { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`El servidor respondió ${response.status}.`);
    state.publicConfig = await response.json();
  } catch (error) {
    state.bootError = error.message;
    showLogin();
    return;
  }

  try {
    state.session = await api('/session');
  } catch {
    showLogin();
    return;
  }

  // Se quita ?message= y lo demás que traiga la vuelta del inicio de sesión,
  // pero se conserva #servidor/sección para volver donde estabas.
  const volverA = savedLocation();
  history.replaceState({}, '', `/panel${location.hash}`);
  $('#boot-view').hidden = true;
  $('#login-view').hidden = true;
  applyTheme();
  $('#app-view').hidden = false;

  renderAccount();
  bindSaveBar();
  await refreshStatus();

  try {
    const result = await api('/guilds');
    state.guilds = result.guilds || [];
    state.invitable = result.invitable || [];
    state.inviteUrl = result.inviteUrl || null;
    renderGuildSwitcher();
    // Al recargar se vuelve al servidor y la pantalla de antes. Si no hay
    // ninguno guardado (o ya no tienes acceso), se empieza eligiendo servidor.
    if (volverA && state.guilds.some(guild => guild.id === volverA.guildId)) {
      state.section = volverA.section;
      await selectGuild(volverA.guildId, { keepSection: true });
    } else {
      showServerPicker();
    }
  } catch (error) {
    toast(error.message, 'bad');
  }
}

// Pantalla de elegir servidor: sin barra lateral, porque todavía no hay
// servidor que configurar.
function showServerPicker() {
  state.guildId = null;
  state.data = null;
  state.section = 'servidores';
  syncUrl();
  document.body.dataset.view = 'servidores';
  $('#view-eyebrow').textContent = 'Tus servidores';
  $('#view-title').textContent = 'Elige un servidor';
  $('#view-hint').textContent = '';
  const view = $('#view');
  view.innerHTML = renderServidores();
  bindCommon(view);
  bindServidores(view);
  renderNav();
  updateSaveBar();
}

/* ---------------------------------------------------------------- */
/* Arranque                                                          */
/* ---------------------------------------------------------------- */

$('#refresh-button').addEventListener('click', async () => {
  await refreshStatus();
  if (state.guildId) await selectGuild(state.guildId, { keepSection: true });
});

$('#nav-toggle').addEventListener('click', () => {
  if (document.body.dataset.nav === 'open') closeNav(); else openNav();
});
$('#nav-scrim').addEventListener('click', closeNav);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.body.dataset.nav === 'open') closeNav();
  if (event.key === 'Escape' && $('#account-menu')?.open) {
    $('#account-menu').open = false;
    $('#account-summary').focus();
  }
});
// El menú de la cuenta se cierra al pulsar fuera, como cualquier desplegable.
document.addEventListener('click', event => {
  const menu = $('#account-menu');
  if (menu?.open && !menu.contains(event.target)) menu.open = false;
});

// Este sí es del navegador y no se puede estilar, pero solo salta al cerrar la
// pestaña de verdad: dentro del panel la navegación usa el diálogo propio.
window.addEventListener('beforeunload', event => {
  if (!state.dirty.size) return;
  event.preventDefault();
  event.returnValue = '';
});

// El estado del bot se refresca solo para que la insignia no se quede antigua.
setInterval(() => { if (state.session) refreshStatus(); }, 45_000);

boot();
