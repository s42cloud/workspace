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

function requestError(action, error) {
  let details = '';

  if (error && error.status === 413) {
    details = 'File too large';
  } else {
    details = (error && error.body && error.body.message)
      || (error && error.message)
      || (error && error.status ? `HTTP ${error.status}` : '')
      || 'Internal error';
  }

  return action ? `${action}: ${details}` : details;
}

function getDataURLFromFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = (e) => reject(e);
    reader.readAsDataURL(file);
  });
}

function getTextFromFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = (e) => reject(e);
    reader.readAsText(file);
  });
}

function mountlike(provider) {
  return provider === 'sshfs' || provider === 'cifs' || provider === 'nfs' || provider === 'mountpoint' || provider === 'ext4' || provider === 'xfs';
}

function s3like(provider) {
  return provider === 's3' || provider === 'minio' || provider === 's3-v4-compat'
    || provider === 'exoscale-sos' || provider === 'digitalocean-spaces' || provider === 'hetzner-objectstorage'
    || provider === 'scaleway-objectstorage' || provider === 'wasabi' || provider === 'backblaze-b2' || provider === 'cloudflare-r2'
    || provider === 'linode-objectstorage' || provider === 'ovh-objectstorage' || provider === 'ionos-objectstorage'
    || provider === 'vultr-objectstorage' || provider === 'upcloud-objectstorage' || provider === 'idrive-e2'
    || provider === 'contabo-objectstorage' || provider === 'synology-c2-objectstorage';
}

// values correspond to cron days
const cronDays = [
  { id: 0, name: 'Sunday' },
  { id: 1, name: 'Monday' },
  { id: 2, name: 'Tuesday' },
  { id: 3, name: 'Wednesday' },
  { id: 4, name: 'Thursday' },
  { id: 5, name: 'Friday' },
  { id: 6, name: 'Saturday' },
];

// generates 24h time sets to avoid having to translate everything to locales eg. 12:00
const cronHours = Array.from({ length: 24 }).map(function (v, i) { return { id: i, name: (i < 10 ? '0' : '') + i + ':00' }; });

function prettySchedule(pattern) {
  if (!pattern) return '';

  const tmp = pattern.trim().split(/\s+/); // remove extra spaces between tokens, which is valid cron
  if (tmp.length === 1) return pattern.charAt(0).toUpperCase() + pattern.slice(1); // case for 'never' - capitalize

  if (tmp.length === 5) tmp.unshift('0'); // if seconds is missing, add it

  if (tmp.length !== 6) return `Unrecognized pattern - ${pattern}`;

  const hours = tmp[2].split(',').sort((a, b) => Number(a) - Number(b));
  const days = tmp[5].split(',').sort((a, b) => Number(a) - Number(b));

  try {
    const prettyDay = (days.length === 7 || days[0] === '*') ? 'Every day' : days.map((day) => { return cronDays[parseInt(day, 10)].name.substr(0, 3); }).join(', ');
    const prettyHour = (hours.length === 24 || hours[0] === '*') ? 'hourly' : hours.map((hour) => { return cronHours[parseInt(hour, 10)]; }).sort((a, b) => a.id - b.id).map(h => h.name).join(', ');
    return `${prettyDay} @ ${prettyHour}`;
  } catch (error) {
    console.error('Unable to build pattern.', error);
    return `Unrecognized pattern - ${pattern}`;
  }
}

function parseSchedule(pattern) {
  const tmp = pattern.trim().split(/\s+/); // remove extra spaces between tokens, which is valid cron
  if (tmp.length === 1) return console.error(`Never pattern should not be passed here - ${pattern}`);

  if (tmp.length === 5) tmp.unshift('0'); // if seconds is missing, add it

  if (tmp.length !== 6) return console.error(`Unrecognized pattern - ${pattern}`);

  const tmpHours = tmp[2].split(',');
  const tmpDays = tmp[5].split(',');

  let days, hours;
  if (tmpDays[0] === '*') days = cronDays.map((day) => { return day.id; });
  else days = tmpDays.map((day) => { return parseInt(day, 10); });

  if (tmpHours[0] === '*') hours = cronHours.map(h => h.id);
  else hours = tmpHours.map((hour) => { return parseInt(hour, 10); });

  return { days, hours };
}

export {
  hashColor,
  initials,
  requestError,
  getDataURLFromFile,
  getTextFromFile,
  mountlike,
  s3like,
  cronDays,
  cronHours,
  prettySchedule,
  parseSchedule,
  renderSafeMarkdown,
  renderSafeHtml,
  renderUnsafeHtml,
};
