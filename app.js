/* Transporte Escolar — lógica do app (pt-BR)
 * App estático de arquivo único: os dados ficam no navegador (localStorage).
 * Não há backend nem gateway de pagamento: a confirmação do Pix é manual,
 * feita pelo administrador após conferir o extrato.
 */
'use strict';

/* ---------- utilitários ---------- */
function uid() {
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}
function onlyDigits(s) { return String(s || '').replace(/\D/g, ''); }
function formatBRL(n) {
  return Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function todayISO() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function monthKey(iso) { return String(iso || '').slice(0, 7); } // AAAA-MM

async function hashPassword(password) {
  const text = String(password || '');
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback (Node antigo / ambiente sem WebCrypto): hash simples não criptográfico.
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16) + (h1 >>> 0).toString(16);
}

/* ---------- Pix (BR Code / EMV) ---------- */
function crc16ccitt(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
function emv(id, value) {
  const v = String(value);
  return id + String(v.length).padStart(2, '0') + v;
}
function normalizePixKey(key, type) {
  const k = String(key || '').trim();
  if (type === 'cpf' || type === 'cnpj') return onlyDigits(k);
  if (type === 'telefone') {
    let d = onlyDigits(k);
    if (d && !d.startsWith('55')) d = '55' + d;
    return '+' + d;
  }
  if (type === 'email') return k.toLowerCase();
  return k;
}
function validatePixKey(key, type) {
  const norm = normalizePixKey(key, type);
  if (!norm) return { ok: false, normalized: '', error: 'Informe a chave Pix.' };
  if (type === 'cpf' && norm.length !== 11) return { ok: false, normalized: norm, error: 'CPF inválido: a chave precisa ter 11 dígitos.' };
  if (type === 'cnpj' && norm.length !== 14) return { ok: false, normalized: norm, error: 'CNPJ inválido: a chave precisa ter 14 dígitos.' };
  if (type === 'telefone' && (norm.length < 13 || norm.length > 14)) return { ok: false, normalized: norm, error: 'Telefone inválido: use DDD + número (ex.: 11999998888).' };
  if (type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(norm)) return { ok: false, normalized: norm, error: 'E-mail inválido.' };
  if (type === 'aleatoria' && norm.length < 10) return { ok: false, normalized: norm, error: 'Chave aleatória inválida.' };
  return { ok: true, normalized: norm, error: '' };
}
/* Gera o código Pix copia e cola (BR Code). Exige valor > 0. */
function buildPixPayload(opts) {
  const amount = Number(opts.amount || 0);
  if (!(amount > 0)) return { ok: false, error: 'Cobrança sem valor (R$ 0,00) não gera código Pix. Corrija o valor da fatura.' };
  const keyCheck = validatePixKey(opts.key, opts.keyType);
  if (!keyCheck.ok) return { ok: false, error: keyCheck.error };
  const receiver = String(opts.receiver || '').trim().slice(0, 25);
  if (!receiver) return { ok: false, error: 'Cadastre o nome do recebedor em Configurações.' };
  const city = String(opts.city || '').trim().slice(0, 15) || 'Londrina';
  const txid = String(opts.txid || 'TE' + Date.now().toString(36)).replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || 'TE0001';
  const gui = emv('00', 'br.gov.bcb.pix') + emv('01', keyCheck.normalized);
  let payload = '';
  payload += emv('00', '01');          // Payload Format Indicator
  payload += emv('01', '11');          // Point of Initiation: 11 = estático (código por chave)
  payload += emv('26', gui);           // Merchant Account Information
  payload += emv('52', '0000');        // Merchant Category Code
  payload += emv('53', '986');         // Moeda: BRL
  payload += emv('54', amount.toFixed(2)); // Valor já preenchido
  payload += emv('58', 'BR');          // País
  payload += emv('59', receiver);      // Nome do recebedor
  payload += emv('60', city);          // Cidade
  payload += emv('62', emv('05', txid)); // Identificador da transação
  payload += '6304';
  payload += crc16ccitt(payload);
  return { ok: true, code: payload, txid: txid, key: keyCheck.normalized };
}

/* ---------- estado / regras de negócio (puro, testável) ---------- */
function emptyState() {
  return {
    settings: { pixKey: '', pixKeyType: 'cpf', receiverName: '', city: '', defaultAmount: 0, dueDay: 10 },
    admin: null, // { username, passwordHash }
    parents: [], // { id, name, phone, cpf, passwordHash }
    students: [], // { id, parentId, name, school, shift, pickup, dropoff, active }
    contracts: [], // { id, studentId, clauses, status, signature, signerName, signerCpf, signedAt }
    invoices: [] // { id, studentId, amount, dueDate, reference, status, reportedAt, confirmedAt }
  };
}
function findParentByLogin(state, login) {
  const d = onlyDigits(login);
  return state.parents.find(p => onlyDigits(p.phone) === d || onlyDigits(p.cpf) === d) || null;
}

async function createAdmin(state, username, password) {
  if (state.admin) return { ok: false, error: 'O administrador já foi criado.' };
  if (!String(username || '').trim() || String(password || '').length < 4) return { ok: false, error: 'Informe usuário e uma senha com pelo menos 4 caracteres.' };
  state.admin = { username: String(username).trim(), passwordHash: await hashPassword(password) };
  return { ok: true };
}
async function adminLogin(state, username, password) {
  if (!state.admin) return { ok: false, error: 'Administrador ainda não criado.' };
  if (String(username || '').trim() !== state.admin.username) return { ok: false, error: 'Usuário ou senha incorretos.' };
  if ((await hashPassword(password)) !== state.admin.passwordHash) return { ok: false, error: 'Usuário ou senha incorretos.' };
  return { ok: true };
}
async function changeAdminPassword(state, currentPassword, newPassword) {
  if (!state.admin) return { ok: false, error: 'Administrador ainda não criado.' };
  if ((await hashPassword(currentPassword)) !== state.admin.passwordHash) return { ok: false, error: 'Senha atual incorreta.' };
  if (String(newPassword || '').length < 4) return { ok: false, error: 'A nova senha precisa ter pelo menos 4 caracteres.' };
  state.admin.passwordHash = await hashPassword(newPassword);
  return { ok: true };
}
async function parentRegister(state, data) {
  const name = String(data.name || '').trim();
  const phone = onlyDigits(data.phone);
  const cpf = onlyDigits(data.cpf);
  if (!name) return { ok: false, error: 'Informe o nome do responsável.' };
  if (phone.length < 10) return { ok: false, error: 'Informe um telefone válido com DDD.' };
  if (cpf.length !== 11) return { ok: false, error: 'Informe um CPF válido com 11 dígitos.' };
  if (String(data.password || '').length < 4) return { ok: false, error: 'A senha precisa ter pelo menos 4 caracteres.' };
  if (data.password !== data.confirmPassword) return { ok: false, error: 'As senhas não conferem.' };
  if (state.parents.some(p => onlyDigits(p.phone) === phone || onlyDigits(p.cpf) === cpf)) {
    return { ok: false, error: 'Já existe uma conta com esse telefone ou CPF.' };
  }
  const parent = { id: uid(), name, phone, cpf, passwordHash: await hashPassword(data.password) };
  state.parents.push(parent);
  return { ok: true, parent };
}
async function parentLogin(state, login, password) {
  const parent = findParentByLogin(state, login);
  if (!parent) return { ok: false, error: 'Conta não encontrada. Verifique o telefone ou CPF.' };
  if ((await hashPassword(password)) !== parent.passwordHash) return { ok: false, error: 'Telefone/CPF ou senha incorretos.' };
  return { ok: true, parent };
}
function createStudent(state, parentId, data) {
  const parent = state.parents.find(p => p.id === parentId);
  if (!parent) return { ok: false, error: 'Responsável não encontrado.' };
  const name = String(data.name || '').trim();
  if (!name) return { ok: false, error: 'Informe o nome do aluno.' };
  const student = {
    id: uid(), parentId: parent.id, name,
    school: String(data.school || '').trim(),
    shift: String(data.shift || '').trim(),
    pickup: String(data.pickup || '').trim(),
    dropoff: String(data.dropoff || '').trim(),
    active: true
  };
  state.students.push(student);
  return { ok: true, student };
}
function updateStudent(state, studentId, data) {
  const s = state.students.find(x => x.id === studentId);
  if (!s) return { ok: false, error: 'Aluno não encontrado.' };
  ['name', 'school', 'shift', 'pickup', 'dropoff'].forEach(k => { if (data[k] !== undefined) s[k] = String(data[k]).trim(); });
  if (data.active !== undefined) s.active = !!data.active;
  if (!s.name) return { ok: false, error: 'O nome do aluno é obrigatório.' };
  return { ok: true, student: s };
}
function deleteStudent(state, studentId) {
  const i = state.students.findIndex(x => x.id === studentId);
  if (i < 0) return { ok: false, error: 'Aluno não encontrado.' };
  state.students.splice(i, 1);
  state.contracts = state.contracts.filter(c => c.studentId !== studentId);
  state.invoices = state.invoices.filter(v => v.studentId !== studentId);
  return { ok: true };
}
function createContract(state, studentId, clauses) {
  const s = state.students.find(x => x.id === studentId);
  if (!s) return { ok: false, error: 'Aluno não encontrado.' };
  if (state.contracts.some(c => c.studentId === studentId && c.status === 'pendente')) {
    return { ok: false, error: 'Já existe um contrato aguardando assinatura para este aluno.' };
  }
  const contract = { id: uid(), studentId, clauses: String(clauses || '').trim(), status: 'pendente', signature: null, signerName: '', signerCpf: '', signedAt: null };
  state.contracts.push(contract);
  return { ok: true, contract };
}
function signContract(state, contractId, parentId, signatureDataUrl, signerName, signerCpf) {
  const c = state.contracts.find(x => x.id === contractId);
  if (!c) return { ok: false, error: 'Contrato não encontrado.' };
  const s = state.students.find(x => x.id === c.studentId);
  if (!s || s.parentId !== parentId) return { ok: false, error: 'Este contrato não é do seu filho.' };
  if (c.status === 'assinado') return { ok: false, error: 'Este contrato já foi assinado.' };
  if (!signatureDataUrl || !String(signatureDataUrl).startsWith('data:image')) return { ok: false, error: 'Desenhe a assinatura com o dedo ou o mouse.' };
  if (!String(signerName || '').trim()) return { ok: false, error: 'Informe o nome de quem assina.' };
  c.status = 'assinado';
  c.signature = signatureDataUrl;
  c.signerName = String(signerName).trim();
  c.signerCpf = onlyDigits(signerCpf);
  c.signedAt = new Date().toISOString();
  return { ok: true, contract: c };
}
function createInvoice(state, studentId, amount, dueDate, reference) {
  const s = state.students.find(x => x.id === studentId);
  if (!s) return { ok: false, error: 'Aluno não encontrado.' };
  const value = Number(amount);
  if (!(value >= 0)) return { ok: false, error: 'Informe um valor válido.' };
  const inv = { id: uid(), studentId, amount: value, dueDate: dueDate || todayISO(), reference: String(reference || '').trim(), status: 'pendente', reportedAt: null, confirmedAt: null };
  state.invoices.push(inv);
  return { ok: true, invoice: inv };
}
function createMonthlyInvoices(state, reference, dueDate) {
  const created = [];
  const amount = Number(state.settings.defaultAmount || 0);
  state.students.filter(s => s.active).forEach(s => {
    const r = createInvoice(state, s.id, amount, dueDate || todayISO(), reference || ('Mensalidade ' + monthKey(dueDate || todayISO())));
    if (r.ok) created.push(r.invoice);
  });
  return created;
}
/* Copiar o Pix NUNCA muda o status. O responsável só avisa que pagou. */
function reportPayment(state, invoiceId, parentId) {
  const inv = state.invoices.find(x => x.id === invoiceId);
  if (!inv) return { ok: false, error: 'Fatura não encontrada.' };
  const s = state.students.find(x => x.id === inv.studentId);
  if (!s || s.parentId !== parentId) return { ok: false, error: 'Esta fatura não é do seu filho.' };
  if (inv.status === 'pago') return { ok: false, error: 'Esta fatura já está paga.' };
  inv.status = 'aguardando';
  inv.reportedAt = new Date().toISOString();
  return { ok: true, invoice: inv };
}
function confirmPayment(state, invoiceId) {
  const inv = state.invoices.find(x => x.id === invoiceId);
  if (!inv) return { ok: false, error: 'Fatura não encontrada.' };
  if (inv.status !== 'aguardando') return { ok: false, error: 'Só é possível confirmar faturas em "Aguardando confirmação".' };
  inv.status = 'pago';
  inv.confirmedAt = new Date().toISOString();
  return { ok: true, invoice: inv };
}
function rejectPayment(state, invoiceId) {
  const inv = state.invoices.find(x => x.id === invoiceId);
  if (!inv) return { ok: false, error: 'Fatura não encontrada.' };
  if (inv.status !== 'aguardando') return { ok: false, error: 'Só é possível recusar faturas em "Aguardando confirmação".' };
  inv.status = 'pendente';
  inv.reportedAt = null;
  return { ok: true, invoice: inv };
}
function getPixForInvoice(state, invoiceId, parentId) {
  const inv = state.invoices.find(x => x.id === invoiceId);
  if (!inv) return { ok: false, error: 'Fatura não encontrada.' };
  const s = state.students.find(x => x.id === inv.studentId);
  if (parentId && (!s || s.parentId !== parentId)) return { ok: false, error: 'Esta fatura não é do seu filho.' };
  const st = state.settings;
  if (!st.pixKey) return { ok: false, error: 'Chave Pix não cadastrada. O administrador precisa cadastrá-la em Configurações.' };
  return buildPixPayload({ key: st.pixKey, keyType: st.pixKeyType, receiver: st.receiverName, city: st.city, amount: inv.amount, txid: 'TE' + inv.id.replace(/\D/g, '').slice(-10) });
}

/* Exporta para testes em Node */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    crc16ccitt, emv, buildPixPayload, normalizePixKey, validatePixKey,
    formatBRL, onlyDigits, uid, hashPassword, emptyState,
    createAdmin, adminLogin, changeAdminPassword, parentRegister, parentLogin,
    createStudent, updateStudent, deleteStudent, createContract, signContract,
    createInvoice, createMonthlyInvoices, reportPayment, confirmPayment,
    rejectPayment, getPixForInvoice, findParentByLogin
  };
}
