// Backend compartilhado do Transporte Escolar — Cloudflare Pages Function + D1.
// Arquivo único: functions/api/[[route]].js — trata todas as rotas /api/*.
// Binding D1: env.DB (nome "DB").
// Senhas: PBKDF2-SHA256, 100k iterações, salt aleatório de 16 bytes,
// formato "pbkdf2$100000$<salt b64>$<hash b64>". Nunca em texto claro.
// Sessões: token aleatório, 30 dias, tabela `sessions`, Authorization: Bearer.
// Regras: pais veem só os próprios filhos; fatura só vira PAGO com
// confirmação do admin; copiar Pix nunca muda status (não há endpoint de
// "pago" pelo pai).

const ITERATIONS = 100000;
const SESSION_DAYS = 30;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json;charset=utf-8" },
  });
}
const ok = (data = {}, status = 200) => json({ ok: true, ...data }, status);
const fail = (error, status = 400) => json({ ok: false, error }, status);

function b64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function unb64(str) {
  const bin = atob(str);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const hash = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256);
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(hash)}`;
}

async function verifyPassword(password, stored) {
  try {
    const parts = stored.split("$");
    if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
    const iterations = parseInt(parts[1], 10);
    const salt = unb64(parts[2]);
    const expected = parts[3];
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const hash = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
    return b64(hash) === expected;
  } catch {
    return false;
  }
}

const nowISO = () => new Date().toISOString();
const digits = (v) => String(v || "").replace(/\D/g, "");
const uid = () => crypto.randomUUID();

async function createSession(db, role, userId) {
  const token = `${uid()}-${uid()}`;
  const created = nowISO();
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000).toISOString();
  await db.prepare(
    "INSERT INTO sessions (token, role, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .bind(token, role, userId, created, expires).run();
  return token;
}

async function auth(request, env, role) {
  const header = request.headers.get("Authorization") || "";
  const m = header.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const row = await env.DB.prepare(
    "SELECT token, role, user_id, expires_at FROM sessions WHERE token = ?")
    .bind(m[1]).first();
  if (!row || row.role !== role) return null;
  if (!row.expires_at || row.expires_at <= nowISO()) return null;
  return row;
}

async function bodyJSON(request) {
  try { return await request.json(); } catch { return {}; }
}

function requireFields(body, fields) {
  for (const f of fields) {
    if (body[f] === undefined || body[f] === null || String(body[f]).trim() === "") {
      return f;
    }
  }
  return null;
}

function publicParent(p) {
  return p ? { id: p.id, name: p.name, phone: p.phone, cpf: p.cpf } : null;
}

function publicSettings(s) {
  if (!s) return { pixKey: "", pixKeyType: "", receiverName: "", city: "" };
  return {
    pixKey: s.pix_key || "", pixKeyType: s.pix_key_type || "",
    receiverName: s.receiver_name || "", city: s.city || "",
  };
}

async function getSettings(db) {
  return db.prepare("SELECT * FROM settings WHERE id = 1").first();
}

// Garante que o aluno pertence ao responsável (ou existe, para o admin).
async function studentOf(db, studentId, parentId) {
  const s = await db.prepare("SELECT * FROM students WHERE id = ?").bind(studentId).first();
  if (!s) return { error: "Aluno não encontrado", status: 404 };
  if (parentId && s.parent_id !== parentId) return { error: "Aluno não pertence a este responsável", status: 403 };
  return { student: s };
}

async function onRequest(context) {
  const { request, env, params } = context;
  if (!env.DB) return fail("Banco de dados não configurado (binding DB)", 500);

  // CORS simples (mesma origem no Pages; liberado para testes locais).
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
        "access-control-allow-headers": "Content-Type, Authorization",
      },
    });
  }

  const segments = Array.isArray(params.route) ? params.route : [params.route].filter(Boolean);
  const method = request.method;
  const db = env.DB;

  try {
    // ---------- GET /api/status ----------
    if (method === "GET" && segments.length === 1 && segments[0] === "status") {
      const admin = await db.prepare("SELECT id FROM admin WHERE id = 1").first();
      return ok({ hasAdmin: !!admin });
    }

    // ---------- POST /api/admin/setup ----------
    if (method === "POST" && segments.join("/") === "admin/setup") {
      const body = await bodyJSON(request);
      const missing = requireFields(body, ["username", "password"]);
      if (missing) return fail(`Campo obrigatório: ${missing}`);
      if (String(body.password).length < 4) return fail("A senha deve ter ao menos 4 caracteres");
      const existing = await db.prepare("SELECT id FROM admin WHERE id = 1").first();
      if (existing) return fail("Administrador já existe", 409);
      const hash = await hashPassword(String(body.password));
      await db.prepare("INSERT INTO admin (id, username, password_hash) VALUES (1, ?, ?)")
        .bind(String(body.username).trim(), hash).run();
      const token = await createSession(db, "admin", "admin");
      return ok({ token }, 201);
    }

    // ---------- POST /api/admin/login ----------
    if (method === "POST" && segments.join("/") === "admin/login") {
      const body = await bodyJSON(request);
      const missing = requireFields(body, ["username", "password"]);
      if (missing) return fail(`Campo obrigatório: ${missing}`);
      const admin = await db.prepare("SELECT * FROM admin WHERE username = ?")
        .bind(String(body.username).trim()).first();
      if (!admin || !(await verifyPassword(String(body.password), admin.password_hash))) {
        return fail("Usuário ou senha inválidos", 401);
      }
      const token = await createSession(db, "admin", "admin");
      return ok({ token });
    }

    // ---------- POST /api/admin/change-password (admin) ----------
    if (method === "POST" && segments.join("/") === "admin/change-password") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const body = await bodyJSON(request);
      const missing = requireFields(body, ["currentPassword", "newPassword"]);
      if (missing) return fail(`Campo obrigatório: ${missing}`);
      if (String(body.newPassword).length < 4) return fail("A nova senha deve ter ao menos 4 caracteres");
      const admin = await db.prepare("SELECT * FROM admin WHERE id = 1").first();
      if (!admin || !(await verifyPassword(String(body.currentPassword), admin.password_hash))) {
        return fail("Senha atual incorreta", 401);
      }
      await db.prepare("UPDATE admin SET password_hash = ? WHERE id = 1")
        .bind(await hashPassword(String(body.newPassword))).run();
      return ok({});
    }

    // ---------- GET /api/admin/data (admin) ----------
    if (method === "GET" && segments.join("/") === "admin/data") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const settings = await getSettings(db);
      const parents = await db.prepare("SELECT id, name, phone, cpf FROM parents ORDER BY name").all();
      const students = await db.prepare("SELECT * FROM students ORDER BY name").all();
      const contracts = await db.prepare("SELECT * FROM contracts ORDER BY created_at DESC").all();
      const invoices = await db.prepare("SELECT * FROM invoices ORDER BY due_date DESC, created_at DESC").all();
      return ok({
        settings: settings ? {
          pixKey: settings.pix_key || "", pixKeyType: settings.pix_key_type || "",
          receiverName: settings.receiver_name || "", city: settings.city || "",
          defaultAmount: settings.default_amount ?? 0, dueDay: settings.due_day ?? 10,
        } : { pixKey: "", pixKeyType: "", receiverName: "", city: "", defaultAmount: 0, dueDay: 10 },
        parents: parents.results || [],
        students: students.results || [],
        contracts: contracts.results || [],
        invoices: invoices.results || [],
      });
    }

    // ---------- PUT /api/admin/settings (admin) ----------
    if (method === "PUT" && segments.join("/") === "admin/settings") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const body = await bodyJSON(request);
      await db.prepare(
        "UPDATE settings SET pix_key = ?, pix_key_type = ?, receiver_name = ?, city = ?, default_amount = ?, due_day = ? WHERE id = 1")
        .bind(
          String(body.pixKey || ""), String(body.pixKeyType || ""),
          String(body.receiverName || ""), String(body.city || ""),
          Number(body.defaultAmount) || 0,
          body.dueDay === undefined || body.dueDay === null ? 10 : parseInt(body.dueDay, 10) || 10,
        ).run();
      return ok({});
    }

    // ---------- PUT /api/admin/students/:id (admin) ----------
    if (method === "PUT" && segments.length === 3 && segments[0] === "admin" && segments[1] === "students") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const body = await bodyJSON(request);
      const s = await db.prepare("SELECT * FROM students WHERE id = ?").bind(segments[2]).first();
      if (!s) return fail("Aluno não encontrado", 404);
      await db.prepare(
        "UPDATE students SET name = ?, school = ?, shift = ?, pickup = ?, dropoff = ?, active = ? WHERE id = ?")
        .bind(
          String(body.name ?? s.name), String(body.school ?? (s.school || "")),
          String(body.shift ?? (s.shift || "")), String(body.pickup ?? (s.pickup || "")),
          String(body.dropoff ?? (s.dropoff || "")),
          body.active === undefined || body.active === null ? s.active : (body.active ? 1 : 0),
          segments[2]).run();
      return ok({});
    }

    // ---------- DELETE /api/admin/students/:id (admin) ----------
    if (method === "DELETE" && segments.length === 3 && segments[0] === "admin" && segments[1] === "students") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const s = await db.prepare("SELECT * FROM students WHERE id = ?").bind(segments[2]).first();
      if (!s) return fail("Aluno não encontrado", 404);
      await db.prepare("DELETE FROM contracts WHERE student_id = ?").bind(segments[2]).run();
      await db.prepare("DELETE FROM invoices WHERE student_id = ?").bind(segments[2]).run();
      await db.prepare("DELETE FROM students WHERE id = ?").bind(segments[2]).run();
      return ok({});
    }

    // ---------- POST /api/admin/contracts (admin) ----------
    if (method === "POST" && segments.join("/") === "admin/contracts") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const body = await bodyJSON(request);
      const missing = requireFields(body, ["studentId", "clauses"]);
      if (missing) return fail(`Campo obrigatório: ${missing}`);
      const s = await db.prepare("SELECT id FROM students WHERE id = ?").bind(body.studentId).first();
      if (!s) return fail("Aluno não encontrado", 404);
      const id = uid();
      await db.prepare(
        "INSERT INTO contracts (id, student_id, clauses, status, signature, signer_name, signer_cpf, signed_at, created_at) VALUES (?, ?, ?, 'pendente', '', '', '', '', ?)")
        .bind(id, body.studentId, String(body.clauses), nowISO()).run();
      return ok({ id }, 201);
    }

    // ---------- POST /api/admin/invoices (admin) ----------
    if (method === "POST" && segments.join("/") === "admin/invoices") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const body = await bodyJSON(request);
      const missing = requireFields(body, ["studentId", "amount", "dueDate"]);
      if (missing) return fail(`Campo obrigatório: ${missing}`);
      const s = await db.prepare("SELECT id FROM students WHERE id = ?").bind(body.studentId).first();
      if (!s) return fail("Aluno não encontrado", 404);
      const amount = Number(body.amount);
      if (!isFinite(amount) || amount <= 0) return fail("Valor inválido");
      const id = uid();
      await db.prepare(
        "INSERT INTO invoices (id, student_id, amount, due_date, reference, status, reported_at, confirmed_at, created_at) VALUES (?, ?, ?, ?, ?, 'pendente', '', '', ?)")
        .bind(id, body.studentId, amount, String(body.dueDate), String(body.reference || ""), nowISO()).run();
      return ok({ id }, 201);
    }

    // ---------- POST /api/admin/invoices/batch (admin) ----------
    if (method === "POST" && segments.join("/") === "admin/invoices/batch") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const body = await bodyJSON(request);
      const missing = requireFields(body, ["reference", "dueDate"]);
      if (missing) return fail(`Campo obrigatório: ${missing}`);
      const settings = await getSettings(db);
      const amount = Number(settings && settings.default_amount) || 0;
      if (!amount || amount <= 0) return fail("Defina o valor padrão nas configurações antes de gerar as faturas");
      const actives = await db.prepare("SELECT id FROM students WHERE active = 1").all();
      const created = nowISO();
      let count = 0;
      for (const st of (actives.results || [])) {
        await db.prepare(
          "INSERT INTO invoices (id, student_id, amount, due_date, reference, status, reported_at, confirmed_at, created_at) VALUES (?, ?, ?, ?, ?, 'pendente', '', '', ?)")
          .bind(uid(), st.id, amount, String(body.dueDate), String(body.reference), created).run();
        count++;
      }
      return ok({ count }, 201);
    }

    // ---------- POST /api/admin/invoices/:id/confirm (admin) ----------
    if (method === "POST" && segments.length === 4 && segments[0] === "admin" && segments[1] === "invoices" && segments[3] === "confirm") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const inv = await db.prepare("SELECT * FROM invoices WHERE id = ?").bind(segments[2]).first();
      if (!inv) return fail("Fatura não encontrada", 404);
      if (inv.status !== "aguardando") return fail("Só faturas aguardando confirmação podem ser marcadas como pagas", 409);
      await db.prepare("UPDATE invoices SET status = 'pago', confirmed_at = ? WHERE id = ?")
        .bind(nowISO(), segments[2]).run();
      return ok({});
    }

    // ---------- POST /api/admin/invoices/:id/reject (admin) ----------
    if (method === "POST" && segments.length === 4 && segments[0] === "admin" && segments[1] === "invoices" && segments[3] === "reject") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const inv = await db.prepare("SELECT * FROM invoices WHERE id = ?").bind(segments[2]).first();
      if (!inv) return fail("Fatura não encontrada", 404);
      if (inv.status !== "aguardando") return fail("Só faturas aguardando podem voltar para pendente", 409);
      await db.prepare("UPDATE invoices SET status = 'pendente', reported_at = '' WHERE id = ?")
        .bind(segments[2]).run();
      return ok({});
    }

    // ---------- PUT /api/admin/invoices/:id/amount (admin) ----------
    if (method === "PUT" && segments.length === 4 && segments[0] === "admin" && segments[1] === "invoices" && segments[3] === "amount") {
      const session = await auth(request, env, "admin");
      if (!session) return fail("Não autorizado", 401);
      const body = await bodyJSON(request);
      const amount = Number(body.amount);
      if (!isFinite(amount) || amount <= 0) return fail("Valor inválido");
      const inv = await db.prepare("SELECT id FROM invoices WHERE id = ?").bind(segments[2]).first();
      if (!inv) return fail("Fatura não encontrada", 404);
      await db.prepare("UPDATE invoices SET amount = ? WHERE id = ?").bind(amount, segments[2]).run();
      return ok({});
    }

    // ---------- POST /api/parents/register ----------
    if (method === "POST" && segments.join("/") === "parents/register") {
      const body = await bodyJSON(request);
      const missing = requireFields(body, ["name", "phone", "cpf", "password", "confirmPassword"]);
      if (missing) return fail(`Campo obrigatório: ${missing}`);
      const phone = digits(body.phone);
      const cpf = digits(body.cpf);
      if (phone.length < 10) return fail("Telefone inválido (mínimo 10 dígitos)");
      if (cpf.length !== 11) return fail("CPF inválido (11 dígitos)");
      if (String(body.password).length < 4) return fail("A senha deve ter ao menos 4 caracteres");
      if (body.password !== body.confirmPassword) return fail("As senhas não conferem");
      const dup = await db.prepare("SELECT id FROM parents WHERE phone = ? OR cpf = ?")
        .bind(phone, cpf).first();
      if (dup) return fail("Já existe um cadastro com este telefone ou CPF", 409);
      const id = uid();
      await db.prepare(
        "INSERT INTO parents (id, name, phone, cpf, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, String(body.name).trim(), phone, cpf, await hashPassword(String(body.password)), nowISO()).run();
      const token = await createSession(db, "parent", id);
      const parent = await db.prepare("SELECT id, name, phone, cpf FROM parents WHERE id = ?").bind(id).first();
      return ok({ token, parent: publicParent(parent) }, 201);
    }

    // ---------- POST /api/parents/login ----------
    if (method === "POST" && segments.join("/") === "parents/login") {
      const body = await bodyJSON(request);
      const missing = requireFields(body, ["login", "password"]);
      if (missing) return fail(`Campo obrigatório: ${missing}`);
      const login = digits(body.login);
      const parent = await db.prepare("SELECT * FROM parents WHERE phone = ? OR cpf = ?")
        .bind(login, login).first();
      if (!parent || !(await verifyPassword(String(body.password), parent.password_hash))) {
        return fail("Login ou senha inválidos", 401);
      }
      const token = await createSession(db, "parent", parent.id);
      return ok({ token, parent: publicParent(parent) });
    }

    // ---------- GET /api/parent/data (parent) ----------
    if (method === "GET" && segments.join("/") === "parent/data") {
      const session = await auth(request, env, "parent");
      if (!session) return fail("Não autorizado", 401);
      const parent = await db.prepare("SELECT id, name, phone, cpf FROM parents WHERE id = ?")
        .bind(session.user_id).first();
      if (!parent) return fail("Responsável não encontrado", 404);
      const students = await db.prepare("SELECT * FROM students WHERE parent_id = ? ORDER BY name")
        .bind(session.user_id).all();
      const list = students.results || [];
      const ids = list.map((s) => s.id);
      let contracts = [];
      let invoices = [];
      if (ids.length) {
        const ph = ids.map(() => "?").join(",");
        contracts = (await db.prepare(`SELECT * FROM contracts WHERE student_id IN (${ph}) ORDER BY created_at DESC`).bind(...ids).all()).results || [];
        invoices = (await db.prepare(`SELECT * FROM invoices WHERE student_id IN (${ph}) ORDER BY due_date DESC, created_at DESC`).bind(...ids).all()).results || [];
      }
      const settings = await getSettings(db);
      return ok({
        parent: publicParent(parent),
        students: list,
        contracts,
        invoices,
        settings: publicSettings(settings),
      });
    }

    // ---------- POST /api/parent/students (parent) ----------
    if (method === "POST" && segments.join("/") === "parent/students") {
      const session = await auth(request, env, "parent");
      if (!session) return fail("Não autorizado", 401);
      const body = await bodyJSON(request);
      const missing = requireFields(body, ["name"]);
      if (missing) return fail(`Campo obrigatório: ${missing}`);
      const id = uid();
      await db.prepare(
        "INSERT INTO students (id, parent_id, name, school, shift, pickup, dropoff, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)")
        .bind(id, session.user_id, String(body.name).trim(), String(body.school || ""),
          String(body.shift || ""), String(body.pickup || ""), String(body.dropoff || ""), nowISO()).run();
      return ok({ id }, 201);
    }

    // ---------- POST /api/parent/contracts/:id/sign (parent) ----------
    if (method === "POST" && segments.length === 4 && segments[0] === "parent" && segments[1] === "contracts" && segments[3] === "sign") {
      const session = await auth(request, env, "parent");
      if (!session) return fail("Não autorizado", 401);
      const body = await bodyJSON(request);
      const missing = requireFields(body, ["signature", "signerName", "signerCpf"]);
      if (missing) return fail(`Campo obrigatório: ${missing}`);
      if (!String(body.signature).startsWith("data:image")) return fail("Assinatura inválida");
      const contract = await db.prepare("SELECT * FROM contracts WHERE id = ?").bind(segments[2]).first();
      if (!contract) return fail("Contrato não encontrado", 404);
      const check = await studentOf(db, contract.student_id, session.user_id);
      if (check.error) return fail(check.error, check.status);
      if (contract.status === "assinado") return fail("Contrato já assinado", 409);
      await db.prepare(
        "UPDATE contracts SET status = 'assinado', signature = ?, signer_name = ?, signer_cpf = ?, signed_at = ? WHERE id = ?")
        .bind(String(body.signature), String(body.signerName).trim(), digits(body.signerCpf), nowISO(), segments[2]).run();
      return ok({});
    }

    // ---------- POST /api/parent/invoices/:id/report (parent) ----------
    if (method === "POST" && segments.length === 4 && segments[0] === "parent" && segments[1] === "invoices" && segments[3] === "report") {
      const session = await auth(request, env, "parent");
      if (!session) return fail("Não autorizado", 401);
      const inv = await db.prepare("SELECT * FROM invoices WHERE id = ?").bind(segments[2]).first();
      if (!inv) return fail("Fatura não encontrada", 404);
      const check = await studentOf(db, inv.student_id, session.user_id);
      if (check.error) return fail(check.error, check.status);
      if (inv.status !== "pendente") return fail("Só faturas pendentes podem ser reportadas como pagas", 409);
      await db.prepare("UPDATE invoices SET status = 'aguardando', reported_at = ? WHERE id = ?")
        .bind(nowISO(), segments[2]).run();
      return ok({});
    }

    // ---------- POST /api/logout (qualquer sessão) ----------
    if (method === "POST" && segments.join("/") === "logout") {
      const header = request.headers.get("Authorization") || "";
      const m = header.match(/^Bearer\s+(.+)$/i);
      if (m) {
        await db.prepare("DELETE FROM sessions WHERE token = ?").bind(m[1]).run();
      }
      return ok({});
    }

    return fail("Rota não encontrada", 404);
  } catch (err) {
    return fail("Erro interno: " + (err && err.message ? err.message : String(err)), 500);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length > 0 && segments[0] === "api") {
      return onRequest({
        request, env,
        params: { route: segments.slice(1) },
        waitUntil: ctx && ctx.waitUntil ? ctx.waitUntil.bind(ctx) : function () {},
        next: async function () { return new Response("Not found", { status: 404 }); },
        data: {},
      });
    }
    const res = await env.ASSETS.fetch(request);
    if (res.status === 404) {
      const last = segments[segments.length - 1] || "";
      if (last.indexOf(".") === -1) {
        return env.ASSETS.fetch(new Request(new URL("/index.html", url), request));
      }
    }
    return res;
  },
};
