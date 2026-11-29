// Notificaciones push (Web Push con VAPID), sin librerías externas.
// Las claves VAPID se crean solas la primera vez y se guardan en la base de datos
// (tabla "secrets"), nunca en el repositorio.

const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => {
  const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
};
const concat = (...arrs) => {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let i = 0; for (const a of arrs) { out.set(a, i); i += a.length; }
  return out;
};

// Tipos de aviso que cada persona puede prender o apagar
export const PUSH_EVENTS = {
  factura_nueva: { label: 'Se crea una factura', roles: ['admin', 'gerente'] },
  factura_cobrada: { label: 'Una factura se marca cobrada', roles: ['admin', 'gerente'] },
  cotizacion_nueva: { label: 'Se crea una cotización', roles: ['admin', 'gerente'] },
  trabajo_asignado: { label: 'Me asignan un trabajo', roles: ['admin', 'gerente', 'tecnico'] },
  trabajo_estado: { label: 'Un trabajo cambia de estado', roles: ['admin', 'gerente'] },
  mantenimiento: { label: 'Clientes a los que les toca mantenimiento (cada mañana)', roles: ['admin', 'gerente'] },
  inventario_bajo: { label: 'Un material se está agotando', roles: ['admin', 'gerente'] },
  compra_material: { label: 'Se registra una compra de materiales', roles: ['admin', 'gerente'] },
  caja_chica: { label: 'Movimientos de caja chica', roles: ['admin', 'gerente'] },
  solicitud_acceso: { label: 'Alguien pide acceso a la app', roles: ['admin'] },
};

async function secret(env, key) {
  const r = await env.DB.prepare('SELECT value FROM secrets WHERE key = ?').bind(key).first();
  return r ? r.value : null;
}

export async function getVapid(env) {
  let v = await secret(env, 'vapid');
  if (!v) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
    await env.DB.prepare('INSERT OR IGNORE INTO secrets (key, value) VALUES (?, ?)').bind('vapid', JSON.stringify({ jwk, pub })).run();
    v = await secret(env, 'vapid');
  }
  return JSON.parse(v);
}

async function vapidAuth(vapid, endpoint, subject) {
  const aud = new URL(endpoint).origin;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', vapid.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${vapid.pub}`;
}

async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

// Cifrado del mensaje (RFC 8291, aes128gcm)
async function encryptPayload(sub, text) {
  const uaPub = unb64u(sub.p256dh);
  const auth = unb64u(sub.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2]))));
  const header = new Uint8Array(86);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  header.set(asPub, 21);
  return concat(header, ct);
}

export async function sendPush(env, sub, data) {
  const vapid = await getVapid(env);
  const origin = (await secret(env, 'origin')) || 'https://segemat.app';
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal',
      Authorization: await vapidAuth(vapid, sub.endpoint, origin.startsWith('https:') ? origin : 'mailto:avisos@segemat.app'),
    },
    body: await encryptPayload(sub, JSON.stringify(data)),
  });
  // La suscripción ya no existe (desinstalaron la app o quitaron el permiso)
  if (res.status === 404 || res.status === 410) await env.DB.prepare('DELETE FROM push_subs WHERE id = ?').bind(sub.id).run();
  return res.status;
}

const prefsOf = (u) => { try { return JSON.parse(u.notify_prefs || '{}') || {}; } catch (e) { return {}; } };
export const wants = (u, event) => {
  const ev = PUSH_EVENTS[event];
  if (!ev || !ev.roles.includes(u.role)) return false;
  return prefsOf(u)[event] !== false; // prendido por defecto
};

// Envía un aviso a quien corresponda. Corre en segundo plano para no hacer esperar a nadie.
export function notify(env, event, { title, body, url = '/', users = null, roles = null, except = null, tag }) {
  const run = (async () => {
    try {
      let list;
      if (users) {
        const ids = users.filter(Boolean);
        if (!ids.length) return;
        list = (await env.DB.prepare(`SELECT id, role, notify_prefs FROM users WHERE active = 1 AND id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results;
      } else {
        list = (await env.DB.prepare(`SELECT id, role, notify_prefs FROM users WHERE active = 1 AND role != 'pendiente'`).all()).results;
        if (roles) list = list.filter((u) => roles.includes(u.role));
      }
      list = list.filter((u) => u.id !== except && wants(u, event));
      if (!list.length) return;
      const subs = (await env.DB.prepare(`SELECT * FROM push_subs WHERE user_id IN (${list.map(() => '?').join(',')})`).bind(...list.map((u) => u.id)).all()).results;
      await Promise.allSettled(subs.map((s) => sendPush(env, s, { title, body, url, tag: tag || event })));
    } catch (e) { console.error('push', e); }
  })();
  if (env.bg) env.bg(run); else return run;
}
