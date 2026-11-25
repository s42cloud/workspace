import DOMPurify from 'dompurify';
import { Marked } from 'marked';

const MARKDOWN_PURIFY_CONFIG = {
  ALLOWED_TAGS: [ 'p', 'br', 'strong', 'em', 'b', 'i', 'u', 's', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6' ],
  ALLOWED_ATTR: [ 'href', 'title', 'target', 'rel' ],
  ALLOW_DATA_ATTR: false,
  ALLOWED_URI_REGEXP: /^(?:(?:https?):|\/(?!\/)|#)/i,
};

function safeMarked() {
  const marked = new Marked({
    renderer: {
      link({ href, title, text }) {
        if (href && href.startsWith('mailto:')) return text;
        const titleAttr = title ? ` title="${title}"` : '';
        const isAbsolute = href && (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('//'));
        const targetAttr = isAbsolute ? ' target="_blank"' : '';
        const relAttr = isAbsolute ? ' rel="noopener noreferrer"' : '';
        return `<a href="${href}"${targetAttr}${relAttr}${titleAttr}>${text}</a>`;
      }
    }
  });
  return marked;
}

// https://github.com/cure53/DOMPurify/issues/317
DOMPurify.addHook('afterSanitizeAttributes', function (node) {
  if (node.tagName !== 'A') return;

  const href = node.getAttribute('href') || '';
  const isExternal = href.startsWith('http://') || href.startsWith('https://') || href.startsWith('//');
  if (isExternal) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  } else {
    node.removeAttribute('target');
    node.removeAttribute('rel');
  }
});

function renderSafeMarkdown(text) {
  return DOMPurify.sanitize(safeMarked().parse(text || ''), MARKDOWN_PURIFY_CONFIG);
}

function renderSafeHtml(text) {
  return DOMPurify.sanitize(text || '', MARKDOWN_PURIFY_CONFIG);
}

function renderUnsafeHtml(text) {
  return DOMPurify.sanitize(text || '');
}

function hashColor(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  return `hsl(${Math.abs(hash) % 360}, 50%, 42%)`;
}

function initials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export {
  hashColor,
  initials,
  renderSafeMarkdown,
  renderSafeHtml,
  renderUnsafeHtml,
};
