// src/web/public/i18n.js
//
// Idioma de la portada y del panel. Las páginas se escriben en español; si la
// persona elige inglés (o su navegador está en otro idioma y no ha elegido
// nada), este archivo carga el diccionario y cambia los textos según se
// pintan, también los que el panel dibuja después de cargar.
//
// La elección se guarda en el navegador y vale para la portada, el panel y
// las páginas legales.

(function () {
  'use strict';

  const LANG_KEY = 'vesper.idioma';
  const LANGS = ['es', 'en'];
  const ATTRIBUTES = ['placeholder', 'title', 'aria-label', 'alt', 'data-fallback'];
  // Donde no se toca el texto: lo que escribe la persona, código y ejemplos.
  const SKIP = 'script, style, textarea, code, pre, [data-no-i18n], [contenteditable="true"]';
  // Los atributos (placeholder, title…) sí se traducen en las cajas de texto.
  const SKIP_ATTRIBUTES = 'script, style, [data-no-i18n]';
  const root = document.documentElement;
  const DICTIONARY_SET = /^[a-z]+$/.test(root.dataset.i18nSet || '') ? root.dataset.i18nSet : '';

  function storedLang() {
    try {
      const value = localStorage.getItem(LANG_KEY);
      if (LANGS.includes(value)) return value;
    } catch {
      // Navegación privada: se decide por el idioma del navegador.
    }
    const browser = String(navigator.language || 'es').toLowerCase();
    return browser.startsWith('es') ? 'es' : 'en';
  }

  function saveLang(value) {
    try {
      localStorage.setItem(LANG_KEY, value);
    } catch {
      // Si no se puede recordar, se aplica igual en esta visita.
    }
  }

  const lang = storedLang();
  root.lang = lang;
  root.dataset.lang = lang;

  // ── Selector ES · EN ──────────────────────────────────────────────────────
  // Va junto al selector de tema, que existe en la portada y en el panel.

  function buildSwitch() {
    const group = document.createElement('div');
    // Usa el mismo aspecto que el selector de tema de cada página.
    group.className = 'theme-switch lang-switch';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Idioma · Language');
    group.setAttribute('data-no-i18n', '');
    for (const [value, label, name] of [['es', 'ES', 'Español'], ['en', 'EN', 'English']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.langOption = value;
      button.textContent = label;
      button.title = name;
      button.setAttribute('lang', value);
      button.setAttribute('aria-pressed', String(value === lang));
      if (value === lang) button.classList.add('active');
      group.appendChild(button);
    }
    return group;
  }

  function mountSwitches() {
    // Páginas sin selector de tema (las legales): el de idioma va donde está
    // el hueco marcado con data-lang-slot.
    document.querySelectorAll('[data-lang-slot]').forEach(slot => slot.replaceWith(buildSwitch()));
    document.querySelectorAll('.theme-switch:not(.lang-switch)').forEach(themeSwitch => {
      if (themeSwitch.nextElementSibling?.classList.contains('lang-switch')) return;
      themeSwitch.after(buildSwitch());
    });
    // La pantalla de acceso del panel no enseña la barra de arriba: allí el
    // selector va dentro de la tarjeta.
    const loginCard = document.querySelector('.login-card');
    if (loginCard && !loginCard.querySelector('.lang-switch')) {
      const loginSwitch = buildSwitch();
      loginSwitch.classList.add('login-lang');
      loginCard.prepend(loginSwitch);
    }
  }

  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-lang-option]');
    if (!button) return;
    const value = button.dataset.langOption;
    if (!LANGS.includes(value) || value === lang) return;
    saveLang(value);
    // Volver a cargar deja la página limpia en el idioma nuevo, sin restos
    // del anterior en lo que ya estaba pintado.
    location.reload();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountSwitches);
  else mountSwitches();

  if (lang === 'es') return;

  // ── Traducción ────────────────────────────────────────────────────────────

  // Mientras llega el diccionario la página se oculta un instante, para no
  // enseñar el español y cambiarlo delante de la persona. Si tarda, se
  // enseña igual.
  root.classList.add('i18n-pending');
  const reveal = () => root.classList.remove('i18n-pending');
  const revealTimer = setTimeout(reveal, 1500);

  let translator = null;
  const done = new WeakMap();

  function skipped(element) {
    return Boolean(element?.closest?.(SKIP));
  }

  function translateText(node) {
    const value = node.nodeValue;
    if (!value || !value.trim() || done.get(node) === value) return;
    if (skipped(node.parentElement)) return;
    let result = translator.translate(value);
    // En el HTML las frases largas se parten en varias líneas con sangría;
    // en pantalla eso es un solo espacio, y así está en el diccionario.
    if (result === value && /\s{2,}|\n/.test(value.trim())) {
      const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
      const joined = translator.translate(body.replace(/\s+/g, ' '));
      if (joined !== body.replace(/\s+/g, ' ')) result = lead + joined + trail;
    }
    done.set(node, result);
    if (result !== value) node.nodeValue = result;
  }

  function translateAttributes(element) {
    if (element?.closest?.(SKIP_ATTRIBUTES)) return;
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (!value) continue;
      const result = translator.translate(value);
      if (result !== value) element.setAttribute(name, result);
    }
    if (element.tagName === 'META' && element.getAttribute('name') === 'description') {
      const value = element.getAttribute('content');
      const result = translator.translate(value);
      if (result !== value) element.setAttribute('content', result);
    }
  }

  function translateTree(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      translateText(node);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    translateAttributes(node);
    if (node.matches(SKIP)) return;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(current) {
        if (current.nodeType === Node.ELEMENT_NODE && current.matches(SKIP)) {
          translateAttributes(current);
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let current = walker.nextNode();
    while (current) {
      if (current.nodeType === Node.TEXT_NODE) translateText(current);
      else translateAttributes(current);
      current = walker.nextNode();
    }
  }

  function start(dictionary) {
    translator = window.VesperI18n.createTranslator(dictionary);
    translateTree(document.head);
    translateTree(document.body);
    // El título va por partes («Política de privacidad · Vesper»), así basta
    // con que el diccionario tenga cada parte por separado.
    document.title = document.title.split(' · ').map(part => translator.translate(part)).join(' · ');
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'characterData') translateText(record.target);
        else if (record.type === 'attributes') translateAttributes(record.target);
        else record.addedNodes.forEach(translateTree);
      }
    }).observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRIBUTES
    });
  }

  function loadEngine() {
    if (window.VesperI18n) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/panel/assets/i18n/engine.js?v=1';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  const ready = new Promise(resolve => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', resolve, { once: true });
    else resolve();
  });

  Promise.all([
    loadEngine(),
    // La portada y las páginas legales piden un diccionario pequeño
    // (data-i18n-set="site"), con solo sus textos, en vez del del panel entero.
    fetch(`/panel/assets/i18n/${DICTIONARY_SET ? `${DICTIONARY_SET}-` : ''}${lang}.json?v=2`, { credentials: 'same-origin' }).then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    }),
    ready
  ])
    .then(([, dictionary]) => start(dictionary))
    .catch(error => console.warn('No se pudo cargar el idioma:', error))
    .finally(() => {
      clearTimeout(revealTimer);
      reveal();
    });
}());
