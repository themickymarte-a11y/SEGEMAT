// SEGEMAT · API en Cloudflare Workers + D1
// Las páginas (carpeta /public) se sirven como assets estáticos; aquí solo vive /api/*.

import { SCHEMA, UPGRADES } from './schema.js';
import { PUSH_EVENTS, getVapid, sendPush, notify, wants } from './push.js';

const SESSION_DAYS = 30;
const ROLES = ['admin', 'gerente', 'tecnico', 'pendiente'];
const ROLE_NAMES = { admin: 'Administrador', gerente: 'Gerente', tecnico: 'Técnico', pendiente: 'Sin rol (en espera)' };
const isStaff = (u) => u && (u.role === 'admin' || u.role === 'gerente');
const JOB_STATUS = ['pendiente', 'en_atencion', 'resuelto'];
const JOB_STATUS_NAMES = { pendiente: 'Pendiente', en_atencion: 'En atención', resuelto: 'Resuelto' };

// Crea las tablas la primera vez (una vez por instancia del Worker)
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) {
    const stmts = SCHEMA.split(';').map((s) => s.trim()).filter(Boolean).map((s) => env.DB.prepare(s));
    schemaReady = env.DB.batch(stmts)
      .then(async () => {
        // Columnas agregadas después de la primera versión (fallan sin problema si ya existen)
        for (const sql of UPGRADES) { try { await env.DB.prepare(sql).run(); } catch (e) {} }
      })
      .catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}
const PBKDF2_ITER = 100000;

// ---------- utilidades ----------
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
const err = (message, status = 400) => json({ error: message }, status);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const randomToken = (bytes = 24) =>
  [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

async function hashPassword(password, saltB64) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITER }, key, 256);
  return `pbkdf2$${PBKDF2_ITER}$${b64(salt)}$${b64(bits)}`;
}
async function verifyPassword(password, stored) {
  const [, , salt, hash] = String(stored).split('$');
  if (!salt || !hash) return false; // usuario invitado que aún no ha creado su clave
  const again = await hashPassword(password, salt);
  const a = again.split('$')[3];
  if (a.length !== hash.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}

const num = (v, def = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};
const str = (v, max = 2000) => (v === undefined || v === null ? null : String(v).trim().slice(0, max) || null);
const round2 = (n) => Math.round(n * 100) / 100;
const today = () => new Date().toISOString().slice(0, 10);
const rd = (n) => 'RD$ ' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Aviso cuando un material baja del mínimo por lo que se acaba de gastar
async function checkLowStock(env, items, user) {
  const ids = [...new Set(items.filter((i) => (i.item_type === 'producto' || i.item_type === 'interno') && i.ref_id).map((i) => i.ref_id))];
  if (!ids.length) return;
  const used = {}; items.forEach((i) => { if (i.ref_id) used[i.ref_id] = (used[i.ref_id] || 0) + num(i.qty); });
  const { results } = await env.DB.prepare(`SELECT id, name, stock, min_stock, unit FROM products WHERE id IN (${ids.map(() => '?').join(',')}) AND min_stock > 0 AND stock <= min_stock`).bind(...ids).all();
  const crossed = results.filter((p) => p.stock + (used[p.id] || 0) > p.min_stock);
  if (!crossed.length) return;
  notify(env, 'inventario_bajo', {
    title: crossed.length === 1 ? `Se está agotando: ${crossed[0].name}` : `${crossed.length} materiales se están agotando`,
    body: crossed.map((p) => `${p.name}: quedan ${p.stock} ${p.unit || ''}`.trim()).join(' · '), url: '/#/inventario', tag: 'inventario',
  });
}
const invUrl = (id) => `/#/facturas/${id}`;

function getCookie(req, name) {
  const c = req.headers.get('cookie') || '';
  const m = c.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}

async function logActivity(env, user, action, entity, entityId, detail) {
  await env.DB.prepare(
    'INSERT INTO activity (user_id, user_name, action, entity, entity_id, detail) VALUES (?,?,?,?,?,?)'
  ).bind(user?.id ?? null, user?.name ?? 'sistema', action, entity, entityId ?? null, detail ?? null).run();
}

// ---------- sesión ----------
async function currentUser(req, env) {
  const token = getCookie(req, 'sid');
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.name, u.role, u.active FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > datetime('now')`
  ).bind(token).first();
  if (!row || !row.active) return null;
  return row;
}

function sessionCookie(token, maxAge) {
  return `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function createSession(env, userId) {
  const token = randomToken(32);
  await env.DB.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', ?))`)
    .bind(token, userId, `+${SESSION_DAYS} days`).run();
  await env.DB.prepare(`DELETE FROM sessions WHERE expires_at < datetime('now')`).run();
  return token;
}

// ---------- CRUD genérico ----------
const TABLES = {
  products: {
    label: 'producto',
    fields: { name: str, sku: str, category: str, unit: str, cost: num, price: num, stock: num, min_stock: num, notes: str, kind: (v) => (v === 'gastable' ? 'gastable' : 'venta') },
    required: ['name'],
    order: 'name COLLATE NOCASE',
  },
  // Mobiliario, herramientas y equipos de la empresa (lo invertido; no se venden)
  assets: {
    label: 'mobiliario/herramienta',
    fields: {
      name: str, category: str, location: str, serial: str, notes: str, purchase_date: str,
      kind: (v) => (['herramienta', 'mobiliario', 'equipo', 'vehiculo'].includes(v) ? v : 'herramienta'),
      qty: (v) => (v === '' || v === null ? 1 : Math.max(0, num(v, 1))), unit_cost: num,
      condition: (v) => (['bueno', 'regular', 'danado'].includes(v) ? v : 'bueno'),
    },
    required: ['name'],
    order: 'kind, name COLLATE NOCASE',
    owner: true,
  },
  services: {
    label: 'servicio',
    fields: {
      name: str, category: str, description: str, price: num,
      offer_price: (v) => (v === '' || v === null || v === undefined ? null : num(v)),
      offer_until: str, cost: num, active: (v) => (v === false || v === 0 || v === '0' ? 0 : 1),
    },
    required: ['name'],
    order: 'active DESC, name COLLATE NOCASE',
  },
  clients: {
    label: 'cliente',
    fields: {
      name: str, phone: str, email: str, rnc: str, address: str, notes: str, category: str,
      lat: (v) => (v === '' || v === null || v === undefined ? null : num(v, null)),
      lng: (v) => (v === '' || v === null || v === undefined ? null : num(v, null)),
    },
    required: ['name'],
    order: 'name COLLATE NOCASE',
  },
  expenses: {
    label: 'gasto',
    fields: { date: str, category: str, description: str, amount: num },
    required: ['description', 'date'],
    order: 'date DESC, id DESC',
    owner: true,
  },
  maintenances: {
    label: 'mantenimiento',
    fields: { client_id: (v) => (v ? num(v) : null), title: str, notes: str, due_date: str, every_months: (v) => Math.max(0, Math.round(num(v))), status: str, notified_at: str },
    required: ['title', 'due_date'],
    order: "CASE status WHEN 'pendiente' THEN 0 ELSE 1 END, due_date",
    owner: true,
    select: `SELECT m.*, c.name AS client_name, c.phone AS client_phone, c.address AS client_address FROM maintenances m LEFT JOIN clients c ON c.id = m.client_id`,
  },
};

function pick(def, body, partial) {
  const out = {};
  for (const [k, fn] of Object.entries(def.fields)) {
    if (body[k] !== undefined) out[k] = fn(body[k]);
    else if (!partial && (fn === num)) out[k] = 0;
  }
  for (const r of def.required) {
    if (!partial && (out[r] === null || out[r] === undefined || out[r] === '')) throw new HttpError(400, `Falta el campo: ${r}`);
  }
  return out;
}

async function crud(req, env, user, table, id) {
  const def = TABLES[table];
  const method = req.method;
  if (method === 'GET' && !id) {
    const base = def.select || `SELECT * FROM ${table}`;
    const { results } = await env.DB.prepare(`${base} ORDER BY ${def.order}`).all();
    return json(results);
  }
  if (method === 'GET') {
    const base = def.select ? `${def.select} WHERE m.id = ?` : `SELECT * FROM ${table} WHERE id = ?`;
    const row = await env.DB.prepare(base).bind(id).first();
    return row ? json(row) : err('No encontrado', 404);
  }
  if (method === 'POST') {
    const data = pick(def, await req.json(), false);
    if (def.owner) data.created_by = user.id;
    const keys = Object.keys(data);
    const res = await env.DB.prepare(
      `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')}) RETURNING id`
    ).bind(...keys.map((k) => data[k])).first();
    await logActivity(env, user, 'creó', def.label, res.id, data.name || data.title || data.description);
    return json({ id: res.id }, 201);
  }
  if ((method === 'PUT' || method === 'DELETE') && id && table === 'expenses') {
    const ex = await env.DB.prepare('SELECT petty_id FROM expenses WHERE id = ?').bind(id).first();
    if (ex && ex.petty_id) return err('Este gasto viene de la caja chica: cámbialo o elimínalo en Caja chica');
  }
  if (method === 'PUT' && id) {
    const data = pick(def, await req.json(), true);
    const keys = Object.keys(data);
    if (!keys.length) return err('Nada que actualizar');
    const before = await env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first();
    if (!before) return err('No encontrado', 404);
    if (table === 'maintenances' && data.due_date && data.due_date !== before.due_date && data.notified_at === undefined) { data.notified_at = null; keys.push('notified_at'); }
    await env.DB.prepare(
      `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`
    ).bind(...keys.map((k) => data[k]), id).run();
    const changes = keys.filter((k) => String(before[k] ?? '') !== String(data[k] ?? ''))
      .map((k) => `${k}: ${before[k] ?? '—'} → ${data[k] ?? '—'}`).join('; ');
    await logActivity(env, user, 'editó', def.label, id, `${before.name || before.title || before.description}${changes ? ' (' + changes + ')' : ''}`);

    // Mantenimiento periódico: al marcarlo hecho se programa el siguiente
    if (table === 'maintenances' && data.status === 'hecho' && before.status !== 'hecho') {
      await env.DB.prepare(`UPDATE maintenances SET done_at = datetime('now') WHERE id = ?`).bind(id).run();
      if (before.every_months > 0) {
        const next = new Date(before.due_date + 'T12:00:00Z');
        next.setUTCMonth(next.getUTCMonth() + before.every_months);
        await env.DB.prepare(
          `INSERT INTO maintenances (client_id, title, notes, due_date, every_months, created_by) VALUES (?,?,?,?,?,?)`
        ).bind(before.client_id, before.title, before.notes, next.toISOString().slice(0, 10), before.every_months, user.id).run();
      }
    }
    return json({ ok: true });
  }
  if (method === 'DELETE' && id) {
    const before = await env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first();
    if (!before) return err('No encontrado', 404);
    await env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
    await logActivity(env, user, 'eliminó', def.label, id, before.name || before.title || before.description);
    return json({ ok: true });
  }
  return err('Método no permitido', 405);
}

// ---------- facturas y cotizaciones ----------
async function nextNumber(env, kind) {
  const prefix = kind === 'cotizacion' ? 'COT' : 'FAC';
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n, MAX(id) AS m FROM invoices WHERE kind = ?`).bind(kind).first();
  const last = await env.DB.prepare(`SELECT number FROM invoices WHERE kind = ? ORDER BY id DESC LIMIT 1`).bind(kind).first();
  const lastN = last ? parseInt(String(last.number).replace(/\D/g, ''), 10) || row.n : 0;
  return `${prefix}-${String(lastN + 1).padStart(5, '0')}`;
}

function cleanItems(items) {
  if (!Array.isArray(items) || !items.some((i) => i.item_type !== 'interno')) throw new HttpError(400, 'Agrega al menos un servicio o línea para el cliente');
  return items.map((it) => ({
    item_type: ['servicio', 'producto', 'otro', 'interno'].includes(it.item_type) ? it.item_type : 'otro',
    ref_id: it.ref_id ? num(it.ref_id) : null,
    description: str(it.description, 500) || 'Sin descripción',
    qty: num(it.qty, 1),
    unit_price: it.item_type === 'interno' ? 0 : num(it.unit_price),
    unit_cost: num(it.unit_cost),
  }));
}

function totals(items, discount, taxRate) {
  const subtotal = round2(items.reduce((s, i) => s + i.qty * i.unit_price, 0));
  const disc = round2(Math.min(num(discount), subtotal));
  const tax = round2((subtotal - disc) * (num(taxRate) / 100));
  const total = round2(subtotal - disc + tax);
  const cost = round2(items.reduce((s, i) => s + i.qty * i.unit_cost, 0));
  return { subtotal, discount: disc, tax, total, cost_total: cost };
}

// Ajusta el inventario: sign = -1 descuenta, +1 devuelve
function stockStatements(env, items, sign) {
  return items
    .filter((i) => (i.item_type === 'producto' || i.item_type === 'interno') && i.ref_id)
    .map((i) => env.DB.prepare(`UPDATE products SET stock = stock + ?, updated_at = datetime('now') WHERE id = ?`).bind(sign * i.qty, i.ref_id));
}
const affectsStock = (inv) => inv.kind === 'factura' && inv.status !== 'anulada';

async function loadInvoice(env, id) {
  const inv = await env.DB.prepare(
    `SELECT i.*, c.name AS client_name, c.phone AS client_phone, c.email AS client_email, c.address AS client_address, c.rnc AS client_rnc, u.name AS created_by_name
     FROM invoices i LEFT JOIN clients c ON c.id = i.client_id LEFT JOIN users u ON u.id = i.created_by WHERE i.id = ?`
  ).bind(id).first();
  if (!inv) return null;
  const { results } = await env.DB.prepare(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id`).bind(id).all();
  inv.items = results;
  return inv;
}

// El técnico no ve costos: el servidor pone el costo real de cada servicio o material
async function fillCosts(env, items) {
  for (const it of items) {
    it.unit_cost = 0;
    if (!it.ref_id) continue;
    const table = it.item_type === 'servicio' ? 'services' : (it.item_type === 'producto' || it.item_type === 'interno') ? 'products' : null;
    if (!table) continue;
    const r = await env.DB.prepare(`SELECT cost FROM ${table} WHERE id = ?`).bind(it.ref_id).first();
    it.unit_cost = r ? num(r.cost) : 0;
  }
  return items;
}
const hideCosts = (inv) => { for (const it of inv.items || []) delete it.unit_cost; delete inv.cost_total; return inv; };
// ¿El técnico puede ver/usar esta factura? Solo las de sus trabajos o las que él creó
async function techCanSee(env, user, inv) {
  if (inv.created_by === user.id) return true;
  if (!inv.job_id) return false;
  const j = await env.DB.prepare('SELECT assigned_to FROM jobs WHERE id = ?').bind(inv.job_id).first();
  return !!j && j.assigned_to === user.id;
}

async function invoices(req, env, user, id, action) {
  const url = new URL(req.url);
  const tech = !isStaff(user);
  if (req.method === 'GET' && !id) {
    const kind = url.searchParams.get('kind') || 'factura';
    const { results } = await env.DB.prepare(
      `SELECT i.id, i.kind, i.number, i.date, i.due_date, i.status, i.total, i.paid_at, i.client_id, i.job_id, c.name AS client_name, c.phone AS client_phone
       FROM invoices i LEFT JOIN clients c ON c.id = i.client_id WHERE i.kind = ?
       ${tech ? 'AND (i.created_by = ? OR i.job_id IN (SELECT id FROM jobs WHERE assigned_to = ?))' : ''} ORDER BY i.date DESC, i.id DESC`
    ).bind(kind, ...(tech ? [user.id, user.id] : [])).all();
    return json(results);
  }
  if (req.method === 'GET') {
    const inv = await loadInvoice(env, id);
    if (!inv || (tech && !(await techCanSee(env, user, inv)))) return err('No encontrada', 404);
    return json(tech ? hideCosts(inv) : inv);
  }

  if (req.method === 'POST' && !id) {
    const body = await req.json();
    const kind = body.kind === 'cotizacion' ? 'cotizacion' : 'factura';
    let items = cleanItems(body.items);
    let job = null;
    if (body.job_id) {
      job = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(num(body.job_id)).first();
      if (!job) return err('Trabajo no encontrado', 404);
    }
    if (tech) {
      if (!job || job.assigned_to !== user.id) return err('Solo puedes facturar tus trabajos asignados', 403);
      body.client_id = job.client_id;
      items = await fillCosts(env, items);
    }
    const t = totals(items, body.discount, body.tax_rate);
    const number = await nextNumber(env, kind);
    const status = kind === 'factura' && body.status === 'cobrada' ? 'cobrada' : 'pendiente';
    const res = await env.DB.prepare(
      `INSERT INTO invoices (kind, number, client_id, date, due_date, status, subtotal, discount, tax_rate, tax, total, cost_total, notes, public_token, paid_at, created_by, job_id, show_rnc)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`
    ).bind(kind, number, body.client_id ? num(body.client_id) : null, str(body.date) || today(), str(body.due_date), status,
      t.subtotal, t.discount, num(body.tax_rate), t.tax, t.total, t.cost_total, str(body.notes), randomToken(16),
      status === 'cobrada' ? today() : null, user.id, job ? job.id : null, body.show_rnc === false ? 0 : 1).first();
    const stmts = items.map((i) => env.DB.prepare(
      `INSERT INTO invoice_items (invoice_id, item_type, ref_id, description, qty, unit_price, unit_cost) VALUES (?,?,?,?,?,?,?)`
    ).bind(res.id, i.item_type, i.ref_id, i.description, i.qty, i.unit_price, i.unit_cost));
    if (kind === 'factura') stmts.push(...stockStatements(env, items, -1));
    await env.DB.batch(stmts);
    await logActivity(env, user, 'creó', kind === 'factura' ? 'factura' : 'cotización', res.id, `${number} · RD$ ${t.total}`);
    {
      const cl = body.client_id ? await env.DB.prepare('SELECT name FROM clients WHERE id = ?').bind(num(body.client_id)).first() : null;
      const who = `${cl ? cl.name : 'Sin cliente'} · ${rd(t.total)} · por ${user.name}`;
      if (kind === 'factura') {
        notify(env, 'factura_nueva', { title: `Nueva factura ${number}`, body: who, url: invUrl(res.id), except: user.id, tag: 'fac-' + res.id });
        if (status === 'cobrada') notify(env, 'factura_cobrada', { title: `Cobrada: ${number}`, body: who, url: invUrl(res.id), except: user.id, tag: 'cob-' + res.id });
        await checkLowStock(env, items, user);
      } else notify(env, 'cotizacion_nueva', { title: `Nueva cotización ${number}`, body: who, url: invUrl(res.id), except: user.id, tag: 'cot-' + res.id });
    }
    return json({ id: res.id, number }, 201);
  }

  const inv = await loadInvoice(env, id);
  if (!inv || (tech && !(await techCanSee(env, user, inv)))) return err('No encontrada', 404);
  const label = inv.kind === 'factura' ? 'factura' : 'cotización';

  // Cambiar estado (pendiente / cobrada / anulada)
  if (req.method === 'POST' && action === 'status') {
    const { status } = await req.json();
    if (!['pendiente', 'cobrada', 'anulada'].includes(status)) return err('Estado inválido');
    if (tech && status === 'anulada') return err('Solo el administrador o el gerente pueden anular', 403);
    const stmts = [env.DB.prepare(`UPDATE invoices SET status = ?, paid_at = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(status, status === 'cobrada' ? (inv.paid_at || today()) : null, id)];
    const before = affectsStock(inv), after = affectsStock({ ...inv, status });
    if (before && !after) stmts.push(...stockStatements(env, inv.items, +1));
    if (!before && after) stmts.push(...stockStatements(env, inv.items, -1));
    await env.DB.batch(stmts);
    await logActivity(env, user, 'cambió estado', label, id, `${inv.number}: ${inv.status} → ${status}`);
    if (status === 'cobrada' && inv.status !== 'cobrada' && inv.kind === 'factura') {
      notify(env, 'factura_cobrada', { title: `Cobrada: ${inv.number}`, body: `${inv.client_name || 'Sin cliente'} · ${rd(inv.total)} · por ${user.name}`, url: invUrl(id), except: user.id, tag: 'cob-' + id });
    }
    return json({ ok: true });
  }

  // Convertir cotización en factura
  if (req.method === 'POST' && action === 'convert') {
    if (inv.kind !== 'cotizacion') return err('Solo las cotizaciones se pueden convertir');
    const number = await nextNumber(env, 'factura');
    const res = await env.DB.prepare(
      `INSERT INTO invoices (kind, number, client_id, date, status, subtotal, discount, tax_rate, tax, total, cost_total, notes, public_token, created_by, job_id, show_rnc)
       VALUES ('factura',?,?,?,'pendiente',?,?,?,?,?,?,?,?,?,?,?) RETURNING id`
    ).bind(number, inv.client_id, today(), inv.subtotal, inv.discount, inv.tax_rate, inv.tax, inv.total, inv.cost_total,
      inv.notes ? `${inv.notes} (de ${inv.number})` : `De la cotización ${inv.number}`, randomToken(16), user.id, inv.job_id ?? null, inv.show_rnc ?? 1).first();
    const stmts = inv.items.map((i) => env.DB.prepare(
      `INSERT INTO invoice_items (invoice_id, item_type, ref_id, description, qty, unit_price, unit_cost) VALUES (?,?,?,?,?,?,?)`
    ).bind(res.id, i.item_type, i.ref_id, i.description, i.qty, i.unit_price, i.unit_cost));
    stmts.push(...stockStatements(env, inv.items, -1));
    await env.DB.batch(stmts);
    await logActivity(env, user, 'convirtió', 'cotización', id, `${inv.number} → ${number}`);
    notify(env, 'factura_nueva', { title: `Nueva factura ${number}`, body: `${inv.client_name || 'Sin cliente'} · ${rd(inv.total)} · de la cotización ${inv.number}`, url: invUrl(res.id), except: user.id, tag: 'fac-' + res.id });
    await checkLowStock(env, inv.items, user);
    return json({ id: res.id, number }, 201);
  }

  if (req.method === 'PUT') {
    const body = await req.json();
    let items = cleanItems(body.items);
    if (tech) {
      if (inv.status === 'cobrada') return err('Esta factura ya está cobrada. Pide al administrador o gerente que la cambie.', 403);
      items = await fillCosts(env, items);
      body.client_id = inv.client_id;
    }
    const t = totals(items, body.discount, body.tax_rate);
    const stmts = [];
    if (affectsStock(inv)) stmts.push(...stockStatements(env, inv.items, +1));
    stmts.push(env.DB.prepare(
      `UPDATE invoices SET client_id = ?, date = ?, due_date = ?, subtotal = ?, discount = ?, tax_rate = ?, tax = ?, total = ?, cost_total = ?, notes = ?, show_rnc = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(body.client_id ? num(body.client_id) : null, str(body.date) || inv.date, str(body.due_date), t.subtotal, t.discount,
      num(body.tax_rate), t.tax, t.total, t.cost_total, str(body.notes), body.show_rnc === false ? 0 : (body.show_rnc === undefined ? (inv.show_rnc ?? 1) : 1), id));
    stmts.push(env.DB.prepare(`DELETE FROM invoice_items WHERE invoice_id = ?`).bind(id));
    stmts.push(...items.map((i) => env.DB.prepare(
      `INSERT INTO invoice_items (invoice_id, item_type, ref_id, description, qty, unit_price, unit_cost) VALUES (?,?,?,?,?,?,?)`
    ).bind(id, i.item_type, i.ref_id, i.description, i.qty, i.unit_price, i.unit_cost)));
    if (affectsStock(inv)) stmts.push(...stockStatements(env, items, -1));
    await env.DB.batch(stmts);
    await logActivity(env, user, 'editó', label, id, `${inv.number} · RD$ ${inv.total} → RD$ ${t.total}`);
    return json({ ok: true });
  }

  if (req.method === 'DELETE') {
    if (user.role !== 'admin') return err('Solo un administrador puede eliminar facturas', 403);
    const stmts = [];
    if (affectsStock(inv)) stmts.push(...stockStatements(env, inv.items, +1));
    stmts.push(env.DB.prepare(`DELETE FROM invoice_items WHERE invoice_id = ?`).bind(id));
    stmts.push(env.DB.prepare(`DELETE FROM invoices WHERE id = ?`).bind(id));
    await env.DB.batch(stmts);
    await logActivity(env, user, 'eliminó', label, id, `${inv.number} · RD$ ${inv.total}`);
    return json({ ok: true });
  }
  return err('Método no permitido', 405);
}

// ---------- trabajos asignados ----------
const JOB_SELECT = `SELECT j.*, c.name AS client_name, c.phone AS client_phone, c.address AS client_address, c.lat AS client_lat, c.lng AS client_lng,
  u.name AS assigned_name, cb.name AS created_by_name,
  (SELECT i.id FROM invoices i WHERE i.job_id = j.id ORDER BY i.id DESC LIMIT 1) AS invoice_id,
  (SELECT i.number FROM invoices i WHERE i.job_id = j.id ORDER BY i.id DESC LIMIT 1) AS invoice_number,
  (SELECT i.status FROM invoices i WHERE i.job_id = j.id ORDER BY i.id DESC LIMIT 1) AS invoice_status,
  (SELECT i.total FROM invoices i WHERE i.job_id = j.id ORDER BY i.id DESC LIMIT 1) AS invoice_total
  FROM jobs j LEFT JOIN clients c ON c.id = j.client_id LEFT JOIN users u ON u.id = j.assigned_to LEFT JOIN users cb ON cb.id = j.created_by`;

async function jobs(req, env, user, id) {
  const staff = isStaff(user);
  const getJob = (jid) => env.DB.prepare(`${JOB_SELECT} WHERE j.id = ?`).bind(jid).first();
  if (req.method === 'GET' && !id) {
    const { results } = staff
      ? await env.DB.prepare(`${JOB_SELECT} ORDER BY CASE j.status WHEN 'pendiente' THEN 0 WHEN 'en_atencion' THEN 1 ELSE 2 END, j.created_at`).all()
      : await env.DB.prepare(`${JOB_SELECT} WHERE j.assigned_to = ? ORDER BY CASE j.status WHEN 'pendiente' THEN 0 WHEN 'en_atencion' THEN 1 ELSE 2 END, j.created_at`).bind(user.id).all();
    return json(results);
  }
  if (req.method === 'GET') {
    const j = await getJob(id);
    if (!j || (!staff && j.assigned_to !== user.id)) return err('No encontrado', 404);
    return json(j);
  }
  const body = req.method === 'DELETE' ? {} : await req.json();
  const assigned = body.assigned_to ? num(body.assigned_to) : null;
  if (assigned) {
    const u = await env.DB.prepare(`SELECT id FROM users WHERE id = ? AND active = 1 AND role != 'pendiente'`).bind(assigned).first();
    if (!u) return err('Ese técnico no existe o está desactivado');
  }
  if (req.method === 'POST' && !id) {
    if (!staff) return err('Solo el administrador o el gerente pueden crear trabajos', 403);
    if (!str(body.title)) return err('Escribe qué trabajo hay que hacer');
    const res = await env.DB.prepare(
      `INSERT INTO jobs (title, description, client_id, address, assigned_to, priority, scheduled_date, created_by, segment) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id`
    ).bind(str(body.title, 200), str(body.description), body.client_id ? num(body.client_id) : null, str(body.address),
      assigned, body.priority === 'urgente' ? 'urgente' : 'normal', str(body.scheduled_date), user.id, str(body.segment, 60)).first();
    const j = await getJob(res.id);
    await logActivity(env, user, 'creó', 'trabajo', res.id, `${j.title}${j.assigned_name ? ' → ' + j.assigned_name : ''}`);
    if (j.assigned_to) notify(env, 'trabajo_asignado', { title: `${j.priority === 'urgente' ? '🔴 URGENTE · ' : ''}Te asignaron un trabajo`, body: `${j.title}${j.client_name ? ' · ' + j.client_name : ''}${j.address || j.client_address ? ' · ' + (j.address || j.client_address) : ''}`, url: `/#/trabajos/${j.id}`, users: [j.assigned_to], except: user.id, tag: 'job-' + j.id });
    return json({ id: res.id }, 201);
  }
  const before = id ? await getJob(id) : null;
  if (!before || (!staff && before.assigned_to !== user.id)) return err('No encontrado', 404);
  if (req.method === 'PUT') {
    const sets = [], vals = [];
    const set = (k, v) => { sets.push(`${k} = ?`); vals.push(v); };
    if (staff) {
      if (body.title !== undefined) { if (!str(body.title)) return err('Escribe qué trabajo hay que hacer'); set('title', str(body.title, 200)); }
      if (body.description !== undefined) set('description', str(body.description));
      if (body.client_id !== undefined) set('client_id', body.client_id ? num(body.client_id) : null);
      if (body.address !== undefined) set('address', str(body.address));
      if (body.assigned_to !== undefined) set('assigned_to', assigned);
      if (body.priority !== undefined) set('priority', body.priority === 'urgente' ? 'urgente' : 'normal');
      if (body.scheduled_date !== undefined) set('scheduled_date', str(body.scheduled_date));
      if (body.segment !== undefined) set('segment', str(body.segment, 60));
    }
    if (body.tech_notes !== undefined) set('tech_notes', str(body.tech_notes));
    let statusChange = '';
    if (body.status !== undefined && body.status !== before.status) {
      if (!JOB_STATUS.includes(body.status)) return err('Estado inválido');
      set('status', body.status);
      if (body.status === 'en_atencion' && !before.started_at) sets.push(`started_at = datetime('now')`);
      if (body.status === 'resuelto') sets.push(`resolved_at = datetime('now')`);
      else sets.push('resolved_at = NULL');
      statusChange = `${JOB_STATUS_NAMES[before.status]} → ${JOB_STATUS_NAMES[body.status]}`;
    }
    if (!sets.length) return json({ ok: true });
    await env.DB.prepare(`UPDATE jobs SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ?`).bind(...vals, id).run();
    const after = await getJob(id);
    const detail = [statusChange, before.assigned_to !== after.assigned_to ? `asignado a ${after.assigned_name || 'nadie'}` : ''].filter(Boolean).join(', ');
    await logActivity(env, user, statusChange ? 'cambió estado' : 'editó', 'trabajo', id, `${after.title}${detail ? ' (' + detail + ')' : ''}`);
    if (after.assigned_to && before.assigned_to !== after.assigned_to) {
      notify(env, 'trabajo_asignado', { title: `${after.priority === 'urgente' ? '🔴 URGENTE · ' : ''}Te asignaron un trabajo`, body: `${after.title}${after.client_name ? ' · ' + after.client_name : ''}`, url: `/#/trabajos/${id}`, users: [after.assigned_to], except: user.id, tag: 'job-' + id });
    }
    if (statusChange) notify(env, 'trabajo_estado', { title: `Trabajo ${JOB_STATUS_NAMES[after.status].toLowerCase()}: ${after.title}`, body: `${statusChange} · por ${user.name}${after.client_name ? ' · ' + after.client_name : ''}`, url: `/#/trabajos/${id}`, except: user.id, tag: 'job-' + id });
    return json({ ok: true });
  }
  if (req.method === 'DELETE') {
    if (user.role !== 'admin') return err('Solo un administrador puede eliminar trabajos', 403);
    await env.DB.prepare('UPDATE invoices SET job_id = NULL WHERE job_id = ?').bind(id).run();
    await env.DB.prepare('DELETE FROM jobs WHERE id = ?').bind(id).run();
    await logActivity(env, user, 'eliminó', 'trabajo', id, before.title);
    return json({ ok: true });
  }
  return err('Método no permitido', 405);
}

// ---------- compras de materiales y caja chica ----------
// Comprar materiales no es un gasto: suben el inventario. Se vuelven costo cuando se usan en un trabajo o factura.
async function purchases(req, env, user) {
  if (req.method === 'GET') {
    const { results } = await env.DB.prepare(`SELECT p.*, u.name AS created_by_name FROM purchases p LEFT JOIN users u ON u.id = p.created_by ORDER BY p.date DESC, p.id DESC LIMIT 300`).all();
    return json(results);
  }
  if (req.method !== 'POST') return err('Método no permitido', 405);
  const b = await req.json();
  const prod = await env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(num(b.product_id)).first();
  if (!prod) return err('Elige el material');
  const qty = num(b.qty), unit = num(b.unit_cost);
  if (qty <= 0) return err('Escribe la cantidad comprada');
  const total = round2(qty * unit), date = str(b.date) || today();
  const stockBefore = Math.max(0, num(prod.stock));
  const newCost = stockBefore + qty > 0 ? round2((stockBefore * num(prod.cost) + qty * unit) / (stockBefore + qty)) : unit;
  const fromPetty = b.paid_from === 'caja';
  const res = await env.DB.prepare(
    `INSERT INTO purchases (date, product_id, product_name, qty, unit_cost, total, supplier, paid_from, created_by) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id`
  ).bind(date, prod.id, prod.name, qty, unit, total, str(b.supplier, 120), fromPetty ? 'caja' : 'otra', user.id).first();
  const stmts = [env.DB.prepare(`UPDATE products SET stock = stock + ?, cost = ?, updated_at = datetime('now') WHERE id = ?`).bind(qty, newCost, prod.id)];
  if (fromPetty) {
    const pc = await env.DB.prepare(
      `INSERT INTO petty_cash (date, type, amount, category, description, job_id, purchase_id, created_by) VALUES (?, 'gasto', ?, 'Compra de materiales', ?, ?, ?, ?) RETURNING id`
    ).bind(date, total, `${qty} ${prod.unit || ''} de ${prod.name}${b.supplier ? ' (' + str(b.supplier, 120) + ')' : ''}`.replace(/\s+/g, ' '), b.job_id ? num(b.job_id) : null, res.id, user.id).first();
    stmts.push(env.DB.prepare('UPDATE purchases SET petty_id = ? WHERE id = ?').bind(pc.id, res.id));
  }
  await env.DB.batch(stmts);
  await logActivity(env, user, 'compró', 'material', prod.id, `${qty} ${prod.unit || ''} de ${prod.name} · RD$ ${total}${fromPetty ? ' (caja chica)' : ''}`);
  notify(env, 'compra_material', { title: `Compra de material: ${prod.name}`, body: `${qty} ${prod.unit || ''} · ${rd(total)}${fromPetty ? ' (de caja chica)' : ''} · por ${user.name}`.replace(/\s+/g, ' '), url: '/#/inventario', except: user.id });
  return json({ id: res.id, cost: newCost }, 201);
}

const PETTY_SELECT = `SELECT pc.*, j.title AS job_title, u.name AS created_by_name FROM petty_cash pc LEFT JOIN jobs j ON j.id = pc.job_id LEFT JOIN users u ON u.id = pc.created_by`;
async function pettyCash(req, env, user, id) {
  if (req.method === 'GET') {
    const { results } = await env.DB.prepare(`${PETTY_SELECT} ORDER BY pc.date, pc.id`).all();
    return json(results);
  }
  const b = req.method === 'DELETE' ? {} : await req.json();
  const clean = () => {
    const type = b.type === 'deposito' ? 'deposito' : 'gasto';
    const amount = round2(num(b.amount));
    if (amount <= 0) throw new HttpError(400, 'Escribe el monto');
    if (type === 'gasto' && !str(b.description)) throw new HttpError(400, 'Escribe en qué se usó el dinero');
    return { type, amount, date: str(b.date) || today(), category: type === 'deposito' ? 'Depósito' : (str(b.category, 60) || 'Otros'),
      description: str(b.description, 300) || (type === 'deposito' ? 'Depósito a caja chica' : ''), job_id: b.job_id ? num(b.job_id) : null };
  };
  const expDesc = (d) => `Caja chica: ${d.description}`;
  if (req.method === 'POST' && !id) {
    const d = clean();
    const res = await env.DB.prepare(`INSERT INTO petty_cash (date, type, amount, category, description, job_id, created_by) VALUES (?,?,?,?,?,?,?) RETURNING id`)
      .bind(d.date, d.type, d.amount, d.category, d.description, d.job_id, user.id).first();
    if (d.type === 'gasto') {
      // Un gasto de caja chica también cuenta como gasto de la empresa (para la ganancia real)
      const ex = await env.DB.prepare(`INSERT INTO expenses (date, category, description, amount, created_by, petty_id) VALUES (?,?,?,?,?,?) RETURNING id`)
        .bind(d.date, d.category, expDesc(d), d.amount, user.id, res.id).first();
      await env.DB.prepare('UPDATE petty_cash SET expense_id = ? WHERE id = ?').bind(ex.id, res.id).run();
    }
    await logActivity(env, user, d.type === 'deposito' ? 'depositó en' : 'registró gasto de', 'caja chica', res.id, `${d.description} · RD$ ${d.amount}`);
    notify(env, 'caja_chica', { title: d.type === 'deposito' ? `Depósito a caja chica: ${rd(d.amount)}` : `Gasto de caja chica: ${rd(d.amount)}`, body: `${d.category} · ${d.description} · por ${user.name}`, url: '/#/caja', except: user.id });
    return json({ id: res.id }, 201);
  }
  const before = id ? await env.DB.prepare('SELECT * FROM petty_cash WHERE id = ?').bind(id).first() : null;
  if (!before) return err('No encontrado', 404);
  if (before.purchase_id) return err('Este movimiento es una compra de material. Se registró en Inventario y no se puede cambiar aquí.');
  if (req.method === 'PUT') {
    const d = clean();
    if (d.type !== before.type) return err('No se puede cambiar un depósito por un gasto. Elimínalo y regístralo de nuevo.');
    await env.DB.prepare(`UPDATE petty_cash SET date = ?, amount = ?, category = ?, description = ?, job_id = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(d.date, d.amount, d.category, d.description, d.job_id, id).run();
    if (before.expense_id) await env.DB.prepare(`UPDATE expenses SET date = ?, category = ?, description = ?, amount = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(d.date, d.category, expDesc(d), d.amount, before.expense_id).run();
    await logActivity(env, user, 'editó', 'caja chica', id, `${d.description} · RD$ ${before.amount} → RD$ ${d.amount}`);
    return json({ ok: true });
  }
  if (req.method === 'DELETE') {
    if (user.role !== 'admin') return err('Solo un administrador puede eliminar movimientos de caja chica', 403);
    const stmts = [env.DB.prepare('DELETE FROM petty_cash WHERE id = ?').bind(id)];
    if (before.expense_id) stmts.push(env.DB.prepare('DELETE FROM expenses WHERE id = ?').bind(before.expense_id));
    await env.DB.batch(stmts);
    await logActivity(env, user, 'eliminó', 'caja chica', id, `${before.description} · RD$ ${before.amount}`);
    return json({ ok: true });
  }
  return err('Método no permitido', 405);
}

// ---------- reportes ----------
async function stats(req, env) {
  const url = new URL(req.url);
  const from = url.searchParams.get('from') || today().slice(0, 8) + '01';
  const to = url.searchParams.get('to') || today();

  const inv = await env.DB.prepare(
    `SELECT COUNT(*) AS count, COALESCE(SUM(total),0) AS billed, COALESCE(SUM(tax),0) AS tax,
            COALESCE(SUM(subtotal - discount),0) AS net, COALESCE(SUM(cost_total),0) AS cost,
            COALESCE(SUM(CASE WHEN status='cobrada' THEN total END),0) AS collected,
            COALESCE(SUM(CASE WHEN status='pendiente' THEN total END),0) AS pending
     FROM invoices WHERE kind='factura' AND status != 'anulada' AND date BETWEEN ? AND ?`
  ).bind(from, to).first();
  const exp = await env.DB.prepare(`SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE date BETWEEN ? AND ?`).bind(from, to).first();
  const { results: topServices } = await env.DB.prepare(
    `SELECT it.description, SUM(it.qty) AS qty, SUM(it.qty*it.unit_price) AS income
     FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
     WHERE i.kind='factura' AND i.status!='anulada' AND it.item_type='servicio' AND i.date BETWEEN ? AND ?
     GROUP BY it.description ORDER BY income DESC LIMIT 8`
  ).bind(from, to).all();

  const { results: topProfit } = await env.DB.prepare(
    `SELECT MAX(it.description) AS description, it.item_type, SUM(it.qty) AS qty, SUM(it.qty*it.unit_price) AS income,
            SUM(it.qty*(it.unit_price - it.unit_cost)) AS profit
     FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
     WHERE i.kind='factura' AND i.status!='anulada' AND it.item_type != 'interno' AND i.date BETWEEN ? AND ?
     GROUP BY it.item_type, COALESCE(CAST(it.ref_id AS TEXT), it.description) ORDER BY profit DESC LIMIT 30`
  ).bind(from, to).all();

  // serie: últimas 8 semanas y últimos 12 meses (ganancia neta)
  const { results: weekly } = await env.DB.prepare(
    `SELECT strftime('%Y-%W', date) AS k, MIN(date) AS start, SUM(subtotal - discount - cost_total) AS profit, SUM(total) AS billed
     FROM invoices WHERE kind='factura' AND status!='anulada' AND date >= date('now','-56 days') GROUP BY k ORDER BY k`
  ).all();
  const { results: weeklyExp } = await env.DB.prepare(
    `SELECT strftime('%Y-%W', date) AS k, SUM(amount) AS amount FROM expenses WHERE date >= date('now','-56 days') GROUP BY k`
  ).all();
  const { results: monthly } = await env.DB.prepare(
    `SELECT strftime('%Y-%m', date) AS k, SUM(subtotal - discount - cost_total) AS profit, SUM(total) AS billed
     FROM invoices WHERE kind='factura' AND status!='anulada' AND date >= date('now','start of month','-11 months') GROUP BY k ORDER BY k`
  ).all();
  const { results: monthlyExp } = await env.DB.prepare(
    `SELECT strftime('%Y-%m', date) AS k, SUM(amount) AS amount FROM expenses WHERE date >= date('now','start of month','-11 months') GROUP BY k`
  ).all();
  const sub = (rows, exps) => rows.map((r) => ({ ...r, profit: round2(r.profit - (exps.find((e) => e.k === r.k)?.amount || 0)) }));

  return json({
    from, to,
    invoices: inv,
    expenses: exp.total,
    profit: round2(inv.net - inv.cost - exp.total),
    topServices,
    topProfit,
    weekly: sub(weekly, weeklyExp),
    monthly: sub(monthly, monthlyExp),
  });
}

async function dashboard(env) {
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b);
  const rdToday = new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);
  const monthStart = rdToday.slice(0, 8) + '01';
  // resolved_at se guarda en hora UTC: el mes de RD empieza a las 04:00 UTC del día 1
  const monthStartUtc = monthStart + ' 04:00:00';
  const [month, lowStock, maint, recent, counts, expRow, jobsDone, jobsDoneN, reqs, pending, jobsOpen] = await env.DB.batch([
    q(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS billed, COALESCE(SUM(subtotal-discount),0) AS net, COALESCE(SUM(cost_total),0) AS cost FROM invoices WHERE kind='factura' AND status!='anulada' AND date >= ?`, monthStart),
    q(`SELECT id, name, stock, min_stock, unit FROM products WHERE stock <= min_stock ORDER BY stock - min_stock LIMIT 6`),
    q(`SELECT m.id, m.title, m.due_date, c.name AS client_name FROM maintenances m LEFT JOIN clients c ON c.id=m.client_id WHERE m.status='pendiente' AND m.due_date <= date('now','+14 days') ORDER BY m.due_date LIMIT 6`),
    q(`SELECT * FROM activity ORDER BY id DESC LIMIT 8`),
    q(`SELECT (SELECT COUNT(*) FROM clients) AS clients, (SELECT COUNT(*) FROM services WHERE active=1) AS services, (SELECT COUNT(*) FROM products) AS products`),
    q(`SELECT COALESCE(SUM(amount),0) AS t FROM expenses WHERE date >= ?`, monthStart),
    q(`SELECT j.id, j.title, j.segment, j.resolved_at, c.name AS client_name, u.name AS tech_name FROM jobs j LEFT JOIN clients c ON c.id=j.client_id LEFT JOIN users u ON u.id=j.assigned_to
       WHERE j.status='resuelto' AND j.resolved_at >= ? ORDER BY j.resolved_at DESC LIMIT 8`, monthStartUtc),
    q(`SELECT COUNT(*) AS n FROM jobs WHERE status='resuelto' AND resolved_at >= ?`, monthStartUtc),
    q(`SELECT COUNT(*) AS n FROM users WHERE role = 'pendiente' AND active = 1`),
    // Se siguen mandando para la versión anterior de la pantalla (celulares que aún no se actualizan)
    q(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS amount FROM invoices WHERE kind='factura' AND status='pendiente'`),
    q(`SELECT COALESCE(SUM(status='pendiente'),0) AS pendiente, COALESCE(SUM(status='en_atencion'),0) AS en_atencion FROM jobs`),
  ]);
  const m = month.results[0];
  const expenses = expRow.results[0].t;
  const margin = m.net - m.cost; // lo que dejan los trabajos después de materiales
  const goal = num((await getSettings(env)).monthly_goal, 0);
  return json({
    month: {
      invoices: m.n,
      billed: round2(m.billed),
      net: round2(m.net),
      materials: round2(m.cost),
      expenses: round2(expenses),
      spent: round2(m.cost + expenses),
      profit: round2(margin - expenses),
      goal,
      // Punto de equilibrio: % de los gastos del mes que ya cubre lo que dejan los trabajos (100% = ni se gana ni se pierde)
      breakeven: expenses > 0 ? round2((margin / expenses) * 100) : null,
      breakevenSales: expenses > 0 && margin > 0 && m.net > 0 ? round2(expenses / (margin / m.net)) : null,
      deviation: goal > 0 ? round2(m.billed - goal) : null,
    },
    jobsDone: { n: jobsDoneN.results[0].n, list: jobsDone.results },
    lowStock: lowStock.results,
    maintenances: maint.results,
    activity: recent.results,
    counts: counts.results[0],
    pendingUsers: reqs.results[0].n,
    pending: pending.results[0],
    jobs: jobsOpen.results[0],
  });
}

// ---------- ajustes y usuarios ----------
const SETTING_KEYS = ['company_name', 'company_rnc', 'company_phone', 'company_email', 'company_address', 'tax_rate', 'invoice_footer', 'offer_message', 'alert_days', 'maint_message', 'petty_fund', 'warranty_text', 'monthly_goal'];
async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  const s = {
    company_name: 'SEGEMAT S.R.L.', company_rnc: '', company_phone: '', company_email: '', company_address: '',
    tax_rate: '18', invoice_footer: 'Gracias por preferirnos.',
    offer_message: '¡Hola {cliente}! En SEGEMAT tenemos estas ofertas para usted:',
    alert_days: '7',
    monthly_goal: '0',
    petty_fund: '10000',
    warranty_text: 'Garantía SEGEMAT: Respaldamos la calidad de nuestros servicios con una garantía de 15 días sobre la mano de obra en los trabajos realizados. Esta garantía cubre cualquier incidencia relacionada directamente con nuestra intervención técnica. No aplica para daños causados por fluctuaciones eléctricas, uso inadecuado, falta de mantenimiento, intervenciones de terceros, fenómenos naturales, defectos de fabricación o materiales suministrados por el cliente. Nuestro compromiso es brindar un servicio confiable, profesional y una respuesta oportuna a nuestros clientes.',
    maint_message: 'Hola {cliente}, le saluda {empresa}. Le recordamos que ya le toca el mantenimiento de "{servicio}" ({fecha}). ¿Le agendamos la visita?',
  };
  for (const r of results) s[r.key] = r.value;
  return s;
}

// El celular y el correo sirven para entrar: no pueden repetirse entre usuarios
async function checkUnique(env, phone, email, exceptId) {
  const digits = String(phone || '').replace(/\D/g, '').slice(-10);
  const mail = String(email || '').trim().toLowerCase();
  if (!digits && !mail) return;
  const { results } = await env.DB.prepare('SELECT id, name, phone, email FROM users WHERE id != ?').bind(exceptId || 0).all();
  for (const x of results) {
    if (digits.length >= 7 && String(x.phone || '').replace(/\D/g, '').slice(-10) === digits) throw new HttpError(400, `Ese celular ya lo tiene ${x.name}`);
    if (mail && String(x.email || '').toLowerCase() === mail) throw new HttpError(400, `Ese correo ya lo tiene ${x.name}`);
  }
}

async function users(req, env, user, id, action) {
  if (user.role !== 'admin') return err('Solo un administrador puede gestionar usuarios', 403);
  if (req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT id, username, name, phone, cedula, email, address, segment, role, active, created_at, password_hash != '!' AS has_password FROM users ORDER BY name`
    ).all();
    return json(results);
  }
  // Nuevo enlace de acceso (para invitar o para que cree una clave nueva)
  if (req.method === 'POST' && id && action === 'invite') {
    const target = await env.DB.prepare('SELECT id, username FROM users WHERE id = ?').bind(id).first();
    if (!target) return err('No encontrado', 404);
    const token = randomToken(20);
    await env.DB.prepare(`UPDATE users SET invite_token = ?, invite_expires = datetime('now', '+7 days') WHERE id = ?`).bind(token, id).run();
    await logActivity(env, user, 'generó enlace de acceso', 'usuario', id, target.username);
    return json({ invite_token: token });
  }
  const body = await req.json().catch(() => ({}));
  const role = ROLES.includes(body.role) ? body.role : 'tecnico';
  if (req.method === 'POST') {
    const username = str(body.username, 60)?.toLowerCase();
    if (!username || !/^[a-z0-9._-]{2,40}$/.test(username)) return err('El usuario debe tener solo letras, números, punto o guion (sin espacios)');
    if (!str(body.name)) return err('Escribe el nombre');
    if (body.password && String(body.password).length < 6) return err('La clave debe tener al menos 6 caracteres');
    const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
    if (exists) return err('Ese usuario ya existe');
    await checkUnique(env, body.phone, body.email);
    const token = randomToken(20);
    const res = await env.DB.prepare(
      `INSERT INTO users (username, name, phone, cedula, email, address, segment, password_hash, role, invite_token, invite_expires) VALUES (?,?,?,?,?,?,?,?,?,?, datetime('now', '+7 days')) RETURNING id`
    ).bind(username, str(body.name), str(body.phone, 40), str(body.cedula, 40), str(body.email, 120), str(body.address, 300), str(body.segment, 60),
      body.password ? await hashPassword(String(body.password)) : '!', role, token).first();
    await logActivity(env, user, 'creó', 'usuario', res.id, `${username} (${ROLE_NAMES[role]})`);
    return json({ id: res.id, invite_token: token }, 201);
  }
  if (req.method === 'PUT' && id) {
    const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    if (!target) return err('No encontrado', 404);
    const active = body.active === false || body.active === 0 ? 0 : 1;
    if (Number(id) === user.id && (!active || role !== 'admin')) return err('No puedes quitarte tu propio acceso de administrador');
    const keep = (k, max) => (body[k] !== undefined ? str(body[k], max) : target[k]);
    await checkUnique(env, keep('phone', 40), keep('email', 120), target.id);
    if (body.username !== undefined && String(body.username).trim().toLowerCase() !== target.username) {
      const nu = String(body.username).trim().toLowerCase();
      if (!/^[a-z0-9._-]{2,40}$/.test(nu)) return err('El usuario debe tener solo letras, números, punto o guion (sin espacios)');
      if (await env.DB.prepare('SELECT id FROM users WHERE username = ? AND id != ?').bind(nu, id).first()) return err('Ese usuario ya existe');
      await env.DB.prepare('UPDATE users SET username = ? WHERE id = ?').bind(nu, id).run();
    }
    await env.DB.prepare('UPDATE users SET name = ?, phone = ?, cedula = ?, email = ?, address = ?, segment = ?, role = ?, active = ? WHERE id = ?')
      .bind(str(body.name) || target.name, keep('phone', 40), keep('cedula', 40), keep('email', 120), keep('address', 300), keep('segment', 60), role, active, id).run();
    if (role !== target.role) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
    if (body.password) {
      if (String(body.password).length < 6) return err('La clave debe tener al menos 6 caracteres');
      await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(String(body.password)), id).run();
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
    }
    if (!active) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run();
    await logActivity(env, user, role !== target.role ? 'asignó rol' : 'editó', 'usuario', id, `${target.username}: ${ROLE_NAMES[role]}${active ? '' : ', desactivado'}${body.password ? ', clave cambiada' : ''}`);
    return json({ ok: true });
  }
  return err('Método no permitido', 405);
}

// ---------- router ----------
async function api(req, env) {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const [resource, id, action] = parts;

  // CSRF básico: las escrituras deben venir del mismo origen
  if (req.method !== 'GET') {
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) return err('Origen no permitido', 403);
  }

  // Públicos
  if (resource === 'setup') {
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    if (req.method === 'GET') return json({ needsSetup: count.n === 0 });
    if (count.n > 0) return err('La app ya está configurada', 403);
    const body = await req.json();
    const username = str(body.username, 60)?.toLowerCase();
    if (!username || !str(body.name) || !body.password || String(body.password).length < 6) return err('Usuario, nombre y una clave de al menos 6 caracteres son obligatorios');
    const res = await env.DB.prepare(`INSERT INTO users (username, name, password_hash, role) VALUES (?,?,?,'admin') RETURNING id`)
      .bind(username, str(body.name), await hashPassword(String(body.password))).first();
    if (str(body.company_name)) await env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('company_name', ?)`).bind(str(body.company_name)).run();
    const token = await createSession(env, res.id);
    await logActivity(env, { id: res.id, name: str(body.name) }, 'configuró', 'app', null, 'Primer administrador creado');
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }
  if (resource === 'register' && req.method === 'POST') {
    // La persona llena sus datos; entra "sin rol" hasta que el administrador le asigne uno
    const body = await req.json();
    const username = str(body.username, 60)?.toLowerCase();
    if (!str(body.name)) return err('Escribe tu nombre completo');
    if (!str(body.cedula)) return err('Escribe tu cédula');
    if (!str(body.phone)) return err('Escribe tu teléfono');
    if (!username || !/^[a-z0-9._-]{2,40}$/.test(username)) return err('El usuario debe tener solo letras, números, punto o guion (sin espacios)');
    if (!body.password || String(body.password).length < 6) return err('La clave debe tener al menos 6 caracteres');
    const rip = 'reg:' + (req.headers.get('cf-connecting-ip') || 'local');
    const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM login_fails WHERE key = ? AND at > datetime('now', '-1 hour')`).bind(rip).first();
    if (recent.n >= 5) return err('Ya se enviaron varias solicitudes desde esta conexión. Intenta más tarde.', 429);
    await env.DB.prepare('INSERT INTO login_fails (key) VALUES (?)').bind(rip).run();
    const waiting = await env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'pendiente'`).first();
    if (waiting.n >= 30) return err('Hay muchas solicitudes esperando. Pide al administrador que revise las que ya llegaron.', 429);
    if (await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first()) return err('Ese usuario ya existe, elige otro');
    await checkUnique(env, body.phone, body.email);
    const res = await env.DB.prepare(
      `INSERT INTO users (username, name, phone, cedula, email, address, segment, password_hash, role) VALUES (?,?,?,?,?,?,?,?,'pendiente') RETURNING id`
    ).bind(username, str(body.name), str(body.phone, 40), str(body.cedula, 40), str(body.email, 120), str(body.address, 300), str(body.segment, 60), await hashPassword(String(body.password))).first();
    const nu = { id: res.id, name: str(body.name) };
    await logActivity(env, nu, 'solicitó acceso', 'usuario', res.id, `${username} · espera que le asignen un rol`);
    notify(env, 'solicitud_acceso', { title: 'Alguien pide acceso a la app', body: `${str(body.name)} (@${username})${body.segment ? ' · ' + str(body.segment, 60) : ''}. Asígnale un rol en Usuarios.`, url: '/#/usuarios', roles: ['admin'], tag: 'solicitud' });
    const token = await createSession(env, res.id);
    return json({ ok: true }, 201, { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }
  if (resource === 'invite' && id) {
    const u = await env.DB.prepare(`SELECT id, name, username, active, phone, cedula, email, address FROM users WHERE invite_token = ? AND invite_expires > datetime('now')`).bind(id).first();
    if (!u || !u.active) return err('Este enlace ya se usó o venció. Pide uno nuevo al administrador.', 404);
    if (req.method === 'GET') return json({ name: u.name, username: u.username, phone: u.phone, cedula: u.cedula, email: u.email, address: u.address });
    const body = await req.json();
    if (!body.password || String(body.password).length < 6) return err('La clave debe tener al menos 6 caracteres');
    const keep = (k, max) => (str(body[k], max) ?? u[k]);
    await env.DB.prepare('UPDATE users SET password_hash = ?, invite_token = NULL, invite_expires = NULL, name = ?, phone = ?, cedula = ?, email = ?, address = ? WHERE id = ?')
      .bind(await hashPassword(String(body.password)), str(body.name) || u.name, keep('phone', 40), keep('cedula', 40), keep('email', 120), keep('address', 300), u.id).run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id).run();
    const token = await createSession(env, u.id);
    await logActivity(env, u, 'creó su clave y entró', null, u.id, null);
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }
  if (resource === 'login' && req.method === 'POST') {
    const body = await req.json();
    const uname = String(body.username || '').trim().toLowerCase().slice(0, 60);
    // Freno contra quien intente adivinar claves: 8 fallos por usuario o 25 por conexión en 15 minutos
    const ip = req.headers.get('cf-connecting-ip') || 'local';
    const fails = await env.DB.prepare(`SELECT COALESCE(SUM(key LIKE 'u:%'),0) AS byUser, COALESCE(SUM(key LIKE 'ip:%'),0) AS byIp FROM login_fails WHERE key IN (?, ?) AND at > datetime('now', '-15 minutes')`).bind('u:' + uname, 'ip:' + ip).first();
    if (fails.byUser >= 8 || fails.byIp >= 25) return err('Demasiados intentos fallidos. Espera 15 minutos y vuelve a intentar.', 429);
    // Se puede entrar con el usuario, el correo o el celular
    let candidates = [];
    const byUser = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(uname).first();
    if (byUser) candidates = [byUser];
    else if (uname.includes('@')) candidates = (await env.DB.prepare('SELECT * FROM users WHERE lower(email) = ? LIMIT 5').bind(uname).all()).results;
    else {
      const digits = uname.replace(/\D/g, '');
      if (digits.length >= 7) {
        const { results } = await env.DB.prepare(`SELECT * FROM users WHERE phone IS NOT NULL AND phone != ''`).all();
        candidates = results.filter((x) => String(x.phone).replace(/\D/g, '').slice(-10) === digits.slice(-10)).slice(0, 5);
      }
    }
    let u = null;
    for (const c of candidates) if (c.active && (await verifyPassword(String(body.password || ''), c.password_hash))) { u = c; break; }
    if (!u) {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO login_fails (key) VALUES (?), (?)').bind('u:' + uname, 'ip:' + ip),
        env.DB.prepare(`DELETE FROM login_fails WHERE at < datetime('now', '-1 day')`),
      ]);
      await new Promise((r) => setTimeout(r, 400));
      return err('Usuario o clave incorrectos', 401);
    }
    await env.DB.prepare('DELETE FROM login_fails WHERE key = ?').bind('u:' + uname).run();
    const token = await createSession(env, u.id);
    await logActivity(env, u, 'inició sesión', null, u.id, null);
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }

  const user = await currentUser(req, env);
  if (!user) return err('Inicia sesión', 401);

  // Sin rol: solo puede ver su propia cuenta (espera aprobación)
  if (user.role === 'pendiente' && !['me', 'logout', 'settings'].includes(resource)) return err('Tu cuenta está esperando que el administrador te asigne un rol', 403);
  if (user.role === 'pendiente' && resource === 'settings' && req.method !== 'GET') return err('Sin permiso', 403);
  // Técnico: solo sus trabajos asignados y facturar/cobrar esos trabajos (sin ganancias ni costos)
  if (user.role === 'tecnico') {
    const allowed = ['me', 'logout', 'settings', 'jobs', 'invoices', 'whatsapp-log', 'services', 'products', 'push'];
    if (!allowed.includes(resource)) return err('Tu rol de técnico solo tiene acceso a tus trabajos asignados', 403);
    if (['settings', 'services', 'products'].includes(resource) && req.method !== 'GET') return err('Sin permiso', 403);
    if (resource === 'invoices' && req.method === 'DELETE') return err('Sin permiso', 403);
    if (resource === 'services' || resource === 'products') {
      const { results } = await env.DB.prepare(resource === 'services'
        ? 'SELECT id, name, category, description, price, offer_price, offer_until, active FROM services WHERE active = 1 ORDER BY name COLLATE NOCASE'
        : 'SELECT id, name, unit, price, stock, kind FROM products ORDER BY name COLLATE NOCASE').all();
      return json(results);
    }
  }

  switch (resource) {
    case 'push': return pushApi(req, env, user, id);
    case 'logout': {
      await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(getCookie(req, 'sid')).run();
      return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
    }
    case 'me':
      // Cada usuario cambia sus propios datos (nombre, celular, correo, dirección)
      if (req.method === 'PUT' && id === 'profile') {
        const body = await req.json();
        const me = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
        const keep = (k, max) => (body[k] !== undefined ? str(body[k], max) : me[k]);
        await checkUnique(env, keep('phone', 40), keep('email', 120), user.id);
        await env.DB.prepare('UPDATE users SET name = ?, phone = ?, email = ?, address = ? WHERE id = ?')
          .bind(str(body.name) || me.name, keep('phone', 40), keep('email', 120), keep('address', 300), user.id).run();
        await logActivity(env, user, 'actualizó sus datos', null, user.id, null);
        return json({ ok: true });
      }
      if (req.method === 'PUT') {
        const body = await req.json();
        const full = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
        if (!(await verifyPassword(String(body.current || ''), full.password_hash))) return err('La clave actual no es correcta');
        if (!body.password || String(body.password).length < 6) return err('La clave nueva debe tener al menos 6 caracteres');
        await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(await hashPassword(String(body.password)), user.id).run();
        await logActivity(env, user, 'cambió su clave', null, user.id, null);
        return json({ ok: true });
      }
      {
        const extra = await env.DB.prepare('SELECT phone, email, address, cedula, segment FROM users WHERE id = ?').bind(user.id).first();
        return json({ user: { ...user, ...extra }, settings: await getSettings(env) });
      }
    case 'settings':
      if (req.method === 'GET') return json(await getSettings(env));
      if (user.role !== 'admin') return err('Solo un administrador puede cambiar los ajustes', 403);
      {
        const body = await req.json();
        const stmts = SETTING_KEYS.filter((k) => body[k] !== undefined)
          .map((k) => env.DB.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(k, String(body[k] ?? '')));
        if (stmts.length) await env.DB.batch(stmts);
        await logActivity(env, user, 'editó', 'ajustes', null, 'Datos de la empresa');
        return json({ ok: true });
      }
    case 'users':
      return users(req, env, user, id, action);
    case 'dashboard':
      return dashboard(env);
    case 'stats':
      return stats(req, env);
    case 'activity': {
      const limit = Math.min(500, num(url.searchParams.get('limit'), 200));
      const who = url.searchParams.get('user');
      const stmt = who
        ? env.DB.prepare('SELECT * FROM activity WHERE user_id = ? ORDER BY id DESC LIMIT ?').bind(who, limit)
        : env.DB.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT ?').bind(limit);
      const { results } = await stmt.all();
      return json(results);
    }
    case 'invoices':
      return invoices(req, env, user, id, action);
    case 'jobs':
      return jobs(req, env, user, id);
    case 'purchases':
      return purchases(req, env, user);
    case 'petty':
      return pettyCash(req, env, user, id);
    case 'technicians': {
      // Personas a las que se les puede asignar un trabajo
      const { results } = await env.DB.prepare(`SELECT id, name, role, phone, segment FROM users WHERE active = 1 AND role IN ('tecnico','gerente','admin') ORDER BY CASE role WHEN 'tecnico' THEN 0 ELSE 1 END, name`).all();
      return json(results);
    }
    case 'map': {
      // Clientes con sus tipos de servicio (de sus facturas y mantenimientos) y si ya les toca mantenimiento
      const days = num((await getSettings(env)).alert_days, 7);
      const [cl, cats, maint, invs, jobsOpen] = await env.DB.batch([
        env.DB.prepare('SELECT id, name, phone, address, lat, lng, category FROM clients ORDER BY name'),
        env.DB.prepare(`SELECT i.client_id, COALESCE(s.category, '') AS category, it.description, SUM(it.qty*it.unit_price) AS income
          FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id LEFT JOIN services s ON s.id = it.ref_id AND it.item_type = 'servicio'
          WHERE it.item_type = 'servicio' AND i.client_id IS NOT NULL AND i.status != 'anulada' GROUP BY i.client_id, s.category, it.description`),
        env.DB.prepare(`SELECT client_id, title, due_date, status FROM maintenances WHERE client_id IS NOT NULL`),
        env.DB.prepare(`SELECT client_id, COUNT(*) AS n, COALESCE(SUM(CASE WHEN status='pendiente' THEN total END),0) AS owed FROM invoices WHERE kind='factura' AND status != 'anulada' AND client_id IS NOT NULL GROUP BY client_id`),
        env.DB.prepare(`SELECT client_id, COUNT(*) AS n FROM jobs WHERE status != 'resuelto' AND client_id IS NOT NULL GROUP BY client_id`),
      ]);
      const limit = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
      const clients = cl.results.map((c) => ({ ...c, alert: false, rows: [], next_due: null, invoices: 0, owed: 0, open_jobs: 0 }));
      const byId = Object.fromEntries(clients.map((c) => [c.id, c]));
      for (const r of cats.results) if (byId[r.client_id]) byId[r.client_id].rows.push({ text: r.category || r.description, weight: r.income });
      for (const m of maint.results) {
        const c = byId[m.client_id]; if (!c) continue;
        c.rows.push({ text: m.title, weight: 1 });
        if (m.status !== 'hecho' && m.due_date <= limit) c.alert = true;
        if (m.status !== 'hecho' && (!c.next_due || m.due_date < c.next_due)) c.next_due = m.due_date;
      }
      for (const r of invs.results) if (byId[r.client_id]) { byId[r.client_id].invoices = r.n; byId[r.client_id].owed = r.owed; }
      for (const r of jobsOpen.results) if (byId[r.client_id]) byId[r.client_id].open_jobs = r.n;
      for (const c of clients) { c.rows.sort((a, b) => b.weight - a.weight); c.texts = c.rows.map((r) => r.text); delete c.rows; }
      return json({ clients });
    }
    case 'whatsapp-log': {
      // Registra el envío por WhatsApp (el envío real lo hace el teléfono)
      const body = await req.json();
      await logActivity(env, user, 'envió por WhatsApp', str(body.entity, 40) || 'mensaje', body.entity_id ? num(body.entity_id) : null, str(body.detail, 300));
      return json({ ok: true });
    }
    default:
      if (TABLES[resource]) {
        if (req.method === 'DELETE' && user.role !== 'admin' && resource !== 'maintenances') return err('Solo un administrador puede eliminar', 403);
        return crud(req, env, user, resource, id);
      }
      return err('No encontrado', 404);
  }
}

// Servicios de notificación permitidos (Chrome/Android, Firefox, Edge/Windows, Apple)
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
async function pushApi(req, env, user, action) {
  if (req.method === 'GET') {
    const vapid = await getVapid(env);
    const row = await env.DB.prepare('SELECT notify_prefs FROM users WHERE id = ?').bind(user.id).first();
    const u = { ...user, notify_prefs: row?.notify_prefs };
    const subs = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?').bind(user.id).first();
    const events = Object.entries(PUSH_EVENTS).filter(([, e]) => e.roles.includes(user.role)).map(([key, e]) => ({ key, label: e.label, on: wants(u, key) }));
    return json({ publicKey: vapid.pub, events, devices: subs.n });
  }
  const body = await req.json();
  if (req.method === 'POST' && action === 'subscribe') {
    let host;
    try { const eu = new URL(String(body.endpoint)); if (eu.protocol !== 'https:') throw 0; host = eu.hostname; } catch (e) { return err('Suscripción inválida'); }
    if (!PUSH_HOSTS.test(host)) return err('Servicio de notificaciones no reconocido');
    const p256dh = str(body.keys?.p256dh, 200), auth = str(body.keys?.auth, 100);
    if (!p256dh || !auth) return err('Suscripción inválida');
    const mine = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?').bind(user.id).first();
    if (mine.n >= 10) await env.DB.prepare('DELETE FROM push_subs WHERE id = (SELECT id FROM push_subs WHERE user_id = ? ORDER BY id LIMIT 1)').bind(user.id).run();
    await env.DB.prepare(`INSERT INTO push_subs (user_id, endpoint, p256dh, auth, device) VALUES (?,?,?,?,?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device`)
      .bind(user.id, String(body.endpoint).slice(0, 1000), p256dh, auth, str(body.device, 120)).run();
    await env.DB.prepare(`INSERT OR REPLACE INTO secrets (key, value) VALUES ('origin', ?)`).bind(new URL(req.url).origin).run();
    return json({ ok: true });
  }
  if (req.method === 'POST' && action === 'unsubscribe') {
    await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(String(body.endpoint || ''), user.id).run();
    return json({ ok: true });
  }
  if (req.method === 'PUT' && action === 'prefs') {
    const prefs = {};
    for (const k of Object.keys(PUSH_EVENTS)) if (body[k] !== undefined) prefs[k] = !!body[k];
    await env.DB.prepare('UPDATE users SET notify_prefs = ? WHERE id = ?').bind(JSON.stringify(prefs), user.id).run();
    return json({ ok: true });
  }
  if (req.method === 'POST' && action === 'test') {
    const { results } = await env.DB.prepare('SELECT * FROM push_subs WHERE user_id = ?').bind(user.id).all();
    if (!results.length) return err('Primero activa las notificaciones en este equipo');
    const st = await Promise.all(results.map((s) => sendPush(env, s, { title: '¡Las notificaciones funcionan! 🔔', body: 'Así te van a llegar los avisos de SEGEMAT.', url: '/#/ajustes', tag: 'prueba' }).catch(() => 0)));
    return json({ sent: st.filter((x) => x >= 200 && x < 300).length, total: st.length });
  }
  return err('Método no permitido', 405);
}

// Cada mañana (8:00 a. m. en República Dominicana): clientes a los que les toca mantenimiento
async function dailyNotices(env) {
  await ensureSchema(env);
  const days = num((await getSettings(env)).alert_days, 7);
  const lim = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(
    `SELECT m.title, m.due_date, c.name AS client_name FROM maintenances m LEFT JOIN clients c ON c.id = m.client_id
     WHERE m.status != 'hecho' AND m.due_date <= ? ORDER BY m.due_date LIMIT 50`).bind(lim).all();
  if (!results.length) return;
  const late = results.filter((m) => m.due_date < today()).length;
  await notify(env, 'mantenimiento', {
    title: `${results.length} ${results.length === 1 ? 'cliente necesita' : 'clientes necesitan'} mantenimiento`,
    body: `${late ? late + ' vencido' + (late === 1 ? '' : 's') + '. ' : ''}${results.slice(0, 4).map((m) => m.client_name || m.title).join(', ')}${results.length > 4 ? '…' : ''}`,
    url: '/#/mantenimientos', tag: 'mantenimiento',
  });
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(dailyNotices(env).catch((e) => console.error('cron', e)));
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        await ensureSchema(env);
        // Los avisos se mandan en segundo plano, sin hacer esperar a quien usa la app
        if (ctx) { env = Object.create(env); env.bg = (p) => ctx.waitUntil(p); }
        return await api(req, env);
      } catch (e) {
        if (e instanceof HttpError) return err(e.message, e.status);
        if (e instanceof SyntaxError) return err('Datos inválidos');
        console.error(e);
        return err('Error interno: ' + e.message, 500);
      }
    }
    return env.ASSETS.fetch(req);
  },
};
