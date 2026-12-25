// src/i18n/engine.js
//
// Traductor de Vesper. Vesper se escribe en español y el inglés se pone al
// final, justo antes de enseñar el texto: en el navegador sobre lo que pinta
// el panel y en el bot sobre lo que se manda a Discord. Así el código sigue
// en un solo idioma y nadie tiene que acordarse de llamar a nada.
//
// El diccionario (en.json) va de la frase en español a la inglesa. Las partes
// que cambian se marcan entre llaves: «Añadí {0} a la cola» encaja con
// «Añadí Bohemian Rhapsody a la cola», y los marcadores con nombre
// ({server}, {user}…) se tratan igual. Lo que no esté en el diccionario se
// queda en español: mejor una frase sin traducir que una inventada.
//
// El mismo archivo se usa en Node (require) y en el navegador (window.VesperI18n).

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VesperI18n = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PLACEHOLDER = /\{(\w+)\}/g;
  const HAS_LETTER = /[A-Za-zÁÉÍÓÚÑáéíóúñ]/;
  // Adornos que suelen ir delante de una frase: emojis, viñetas, flechas,
  // símbolos de los paquetes de mensajes. Se apartan, se traduce el resto y se
  // vuelven a poner.
  const LEADING_DECORATION = /^([^\p{L}\p{N}¿¡«"'{<@#[(*_`~]+)([\s\S]+)$/u;
  const MAX_DEPTH = 2;

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function compile(es, en) {
    const names = [];
    let source = '^';
    let last = 0;
    es.replace(PLACEHOLDER, (match, name, offset) => {
      source += escapeRegExp(es.slice(last, offset)) + '([\\s\\S]*?)';
      names.push(name);
      last = offset + match.length;
      return match;
    });
    source += escapeRegExp(es.slice(last)) + '$';
    const literal = es.replace(PLACEHOLDER, '');
    return { re: new RegExp(source), names, en, weight: literal.length };
  }

  function createTranslator(dictionary) {
    const exact = new Map();
    const buckets = new Map();
    const generic = [];

    for (const [es, en] of Object.entries(dictionary || {})) {
      if (typeof es !== 'string' || typeof en !== 'string') continue;
      exact.set(es, en);
      PLACEHOLDER.lastIndex = 0;
      if (!PLACEHOLDER.test(es)) continue;
      // Un patrón casi sin texto fijo («{0} {1}») encajaría con cualquier
      // cosa y estropearía frases que no tienen nada que ver.
      const literalLetters = es.replace(PLACEHOLDER, '').replace(/[^\p{L}]/gu, '');
      if (literalLetters.length < 3) continue;
      const entry = compile(es, en);
      const firstPlaceholder = es.search(/\{\w+\}/);
      const prefix = es.slice(0, firstPlaceholder);
      if (prefix.length >= 2) {
        const key = prefix.slice(0, 2);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(entry);
      } else {
        generic.push(entry);
      }
    }
    const bySpecificity = (a, b) => b.weight - a.weight;
    generic.sort(bySpecificity);
    for (const list of buckets.values()) list.sort(bySpecificity);

    function fill(entry, match, depth) {
      const values = {};
      entry.names.forEach((name, index) => {
        const raw = match[index + 1];
        values[name] = depth < MAX_DEPTH ? (piece(raw, depth + 1) ?? raw) : raw;
      });
      return entry.en.replace(PLACEHOLDER, (whole, name) => (Object.hasOwn(values, name) ? values[name] : whole));
    }

    function byPattern(text, depth) {
      const candidates = [buckets.get(text.slice(0, 2)), generic];
      for (const list of candidates) {
        if (!list) continue;
        for (const entry of list) {
          const match = entry.re.exec(text);
          if (match) return fill(entry, match, depth);
        }
      }
      return null;
    }

    function lookup(text, depth) {
      if (!text || !HAS_LETTER.test(text)) return null;
      const direct = exact.get(text);
      if (direct !== undefined) return direct;
      return byPattern(text, depth);
    }

    // Una frase suelta: con sus espacios de alrededor y, si hace falta, sin
    // el adorno del principio.
    function piece(text, depth = 0) {
      const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
      const [, lead, body, trail] = match;
      let result = lookup(body, depth);
      if (result !== null) return lead + result + trail;
      const decorated = LEADING_DECORATION.exec(body);
      if (decorated) {
        result = lookup(decorated[2], depth);
        if (result !== null) return lead + decorated[1] + result + trail;
      }
      return null;
    }

    function translateLines(text, separator) {
      const parts = text.split(separator);
      if (parts.length < 2) return null;
      let changed = false;
      const out = parts.map(part => {
        const result = piece(part) ?? (separator === '\n\n' ? translateLines(part, '\n') : null);
        if (result === null) return part;
        changed = true;
        return result;
      });
      return changed ? out.join(separator) : null;
    }

    function translate(text) {
      if (typeof text !== 'string' || !text || !HAS_LETTER.test(text)) return text;
      return piece(text)
        ?? (text.includes('\n\n') ? translateLines(text, '\n\n') : null)
        ?? (text.includes('\n') ? translateLines(text, '\n') : null)
        ?? text;
    }

    return { translate, size: exact.size };
  }

  return { createTranslator };
}));
