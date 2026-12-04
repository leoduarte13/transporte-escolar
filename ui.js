/* Transporte Escolar — interface (navegador) */
'use strict';

var LS_KEY = 'transporte-escolar-v1';
var SS_KEY = 'transporte-escolar-sessao';
var state = loadState();
var session = loadSession(); // { role: 'admin' } | { role: 'parent', parentId } | null

function loadState() {
  try {
    var raw = localStorage.getItem(LS_KEY);
    if (raw) { var s = JSON.parse(raw); if (s && s.settings) return s; }
  } catch (e) {}
  return emptyState();
}
function saveState() { try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {} }
function loadSession() {
  try { return JSON.parse(sessionStorage.getItem(SS_KEY) || 'null'); } catch (e) { return null; }
}
function saveSession(s) {
  session = s;
  try { s ? sessionStorage.setItem(SS_KEY, JSON.stringify(s)) : sessionStorage.removeItem(SS_KEY); } catch (e) {}
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function $(id) { return document.getElementById(id); }
function show(id) {
  ['view-home', 'view-parent-login', 'view-admin', 'view-parent'].forEach(function (v) {
    var el = $(v); if (el) el.classList.toggle('hidden', v !== id);
  });
  window.scrollTo(0, 0);
}
/* Tela de loading: some sozinha depois de carregar, ou ao tocar nela. */
function hideLoading() {
  var el = $('loading-screen'); if (!el) return;
  el.classList.add('done');
  setTimeout(function () { el.style.display = 'none'; }, 600);
}
function toast(msg, ok) {
  var t = $('toast'); if (!t) return;
  t.textContent = msg; t.className = 'toast show ' + (ok === false ? 'err' : 'ok');
  clearTimeout(t._timer); t._timer = setTimeout(function () { t.className = 'toast'; }, 3500);
}
/* Botão de olho em todos os campos de senha */
function bindEyes(root) {
  (root || document).querySelectorAll('.eye').forEach(function (btn) {
    if (btn._bound) return; btn._bound = true;
    btn.addEventListener('click', function () {
      var input = document.getElementById(btn.getAttribute('data-for'));
      if (!input) return;
      input.type = input.type === 'password' ? 'text' : 'password';
      btn.textContent = input.type === 'password' ? '👁 Mostrar' : '🙈 Ocultar';
    });
  });
}
function parentOf(id) { return state.parents.find(function (p) { return p.id === id; }); }
function studentOf(id) { return state.students.find(function (s) { return s.id === id; }); }
function statusLabel(st) {
  return { pendente: 'Pendente', aguardando: 'Aguardando confirmação', pago: 'Pago' }[st] || st;
}

/* ---------- página inicial: só o admin; responsável só por texto ---------- */
function renderHome() {
  show('view-home');
  $('admin-setup').classList.toggle('hidden', !!state.admin);
  $('admin-login-form').classList.toggle('hidden', !state.admin);
  bindEyes(document);
}

/* ---------- login dos pais (sem caminho de volta ao admin) ---------- */
function renderParentLogin() { show('view-parent-login'); bindEyes(document); }

/* ---------- ADMIN ---------- */
var adminTab = 'overview';
function renderAdmin() {
  show('view-admin');
  document.querySelectorAll('#view-admin .tab').forEach(function (b) {
    b.classList.toggle('active', b.dataset.tab === adminTab);
  });
  ['tab-overview', 'tab-students', 'tab-contracts', 'tab-invoices', 'tab-settings'].forEach(function (id) {
    $(id).classList.toggle('hidden', id !== 'tab-' + adminTab);
  });
  if (adminTab === 'overview') renderOverview();
  if (adminTab === 'students') renderAdminStudents();
  if (adminTab === 'contracts') renderAdminContracts();
  if (adminTab === 'invoices') renderAdminInvoices();
  if (adminTab === 'settings') renderSettings();
}
function renderOverview() {
  var students = state.students.filter(function (s) { return s.active; });
  var mk = monthKey(todayISO());
  var received = state.invoices.filter(function (v) { return v.status === 'pago' && monthKey(v.dueDate) === mk; })
    .reduce(function (a, v) { return a + v.amount; }, 0);
  var toReceive = state.invoices.filter(function (v) { return v.status !== 'pago'; })
    .reduce(function (a, v) { return a + v.amount; }, 0);
  var late = state.invoices.filter(function (v) { return v.status === 'pendente' && v.dueDate < todayISO(); }).length;
  var waiting = state.invoices.filter(function (v) { return v.status === 'aguardando'; }).length;
  $('overview').innerHTML =
    '<div class="cards">' +
    '<div class="card"><b>' + students.length + '</b><span>Alunos ativos</span></div>' +
    '<div class="card"><b>' + formatBRL(toReceive) + '</b><span>A receber</span></div>' +
    '<div class="card"><b>' + formatBRL(received) + '</b><span>Recebido no mês</span></div>' +
    '<div class="card"><b>' + late + '</b><span>Faturas atrasadas</span></div>' +
    '<div class="card"><b>' + waiting + '</b><span>Aguardando confirmação</span></div>' +
    '</div>' +
    '<p class="hint">Sem gateway de pagamento conectado: o banco não confirma o Pix automaticamente. A confirmação é manual, após conferir o extrato.</p>';
}
function renderAdminStudents() {
  var q = ($('student-search').value || '').toLowerCase();
  var list = state.students.filter(function (s) {
    return !q || s.name.toLowerCase().includes(q) || (parentOf(s.parentId) || {}).name.toLowerCase().includes(q) || (s.school || '').toLowerCase().includes(q);
  });
  $('admin-students').innerHTML = list.length ? list.map(function (s) {
    var p = parentOf(s.parentId) || {};
    return '<div class="row"><div><b>' + esc(s.name) + '</b><br><span class="muted">' + esc(s.school || '') + ' • ' + esc(s.shift || '') +
      '<br>Responsável: ' + esc(p.name || '') + ' • ' + esc(p.phone || '') +
      '<br>Embarque: ' + esc(s.pickup || '') + ' • Desembarque: ' + esc(s.dropoff || '') + '</span></div>' +
      '<div class="rowbtns"><button data-edit="' + s.id + '">Editar</button>' +
      '<button class="danger" data-del="' + s.id + '">Excluir</button></div></div>';
  }).join('') : '<p class="muted">Nenhum aluno cadastrado ainda. O cadastro é feito pelos próprios pais, na Área dos Pais.</p>';
  $('admin-students').querySelectorAll('[data-edit]').forEach(function (b) {
    b.onclick = function () { openStudentEditor(b.dataset.edit); };
  });
  $('admin-students').querySelectorAll('[data-del]').forEach(function (b) {
    b.onclick = function () {
      if (confirm('Excluir este aluno, seus contratos e suas faturas?')) {
        deleteStudent(state, b.dataset.del); saveState(); renderAdminStudents(); toast('Aluno excluído.');
      }
    };
  });
}
function openStudentEditor(id) {
  var s = studentOf(id); if (!s) return;
  $('edit-student-id').value = s.id;
  $('edit-name').value = s.name; $('edit-school').value = s.school; $('edit-shift').value = s.shift;
  $('edit-pickup').value = s.pickup; $('edit-dropoff').value = s.dropoff; $('edit-active').checked = !!s.active;
  $('student-editor').classList.remove('hidden');
}
function renderAdminContracts() {
  $('admin-contracts').innerHTML = state.contracts.length ? state.contracts.map(function (c) {
    var s = studentOf(c.studentId) || {};
    return '<div class="row"><div><b>Contrato — ' + esc(s.name || '') + '</b><br><span class="muted">' +
      (c.status === 'assinado' ? 'Assinado por ' + esc(c.signerName) + ' em ' + new Date(c.signedAt).toLocaleDateString('pt-BR') : 'Aguardando assinatura do responsável') +
      '</span>' + (c.signature ? '<br><img class="sigimg" src="' + c.signature + '" alt="Assinatura">' : '') + '</div></div>';
  }).join('') : '<p class="muted">Nenhum contrato criado ainda.</p>';
  $('contract-student').innerHTML = state.students.map(function (s) {
    return '<option value="' + s.id + '">' + esc(s.name) + ' — ' + esc((parentOf(s.parentId) || {}).name || '') + '</option>';
  }).join('');
}
function renderAdminInvoices() {
  var waiting = state.invoices.filter(function (v) { return v.status === 'aguardando'; });
  var all = state.invoices.slice().sort(function (a, b) { return String(b.dueDate).localeCompare(String(a.dueDate)); });
  $('invoice-student').innerHTML = state.students.map(function (s) {
    return '<option value="' + s.id + '">' + esc(s.name) + '</option>';
  }).join('');
  function row(v) {
    var s = studentOf(v.studentId) || {};
    var pix = v.amount > 0 ? '' : ' <span class="warn">Sem valor — não gera Pix.</span>';
    return '<div class="row"><div><b>' + esc(s.name || '') + ' — ' + formatBRL(v.amount) + '</b><br><span class="muted">' +
      esc(v.reference || '') + ' • Vencimento: ' + esc(v.dueDate) + ' • ' + statusLabel(v.status) + pix + '</span></div>' +
      (v.status === 'aguardando'
        ? '<div class="rowbtns"><button data-confirm="' + v.id + '">Confirmar recebimento</button><button class="danger" data-reject="' + v.id + '">Não recebi</button></div>'
        : (v.amount <= 0 ? '<div class="rowbtns"><button data-fix="' + v.id + '">Corrigir valor</button></div>' : '')) +
      '</div>';
  }
  $('admin-invoices').innerHTML =
    (waiting.length ? '<h3>Aguardando confirmação</h3>' + waiting.map(row).join('') : '') +
    '<h3>Todas as faturas</h3>' + (all.length ? all.map(row).join('') : '<p class="muted">Nenhuma fatura criada ainda.</p>');
  $('admin-invoices').querySelectorAll('[data-confirm]').forEach(function (b) {
    b.onclick = function () { confirmPayment(state, b.dataset.confirm); saveState(); renderAdminInvoices(); renderOverview(); toast('Pagamento confirmado como Pago.'); };
  });
  $('admin-invoices').querySelectorAll('[data-reject]').forEach(function (b) {
    b.onclick = function () { rejectPayment(state, b.dataset.reject); saveState(); renderAdminInvoices(); toast('Fatura voltou para Pendente.'); };
  });
  $('admin-invoices').querySelectorAll('[data-fix]').forEach(function (b) {
    b.onclick = function () {
      var val = prompt('Novo valor da fatura (ex.: 250):');
      if (val === null) return;
      var inv = state.invoices.find(function (x) { return x.id === b.dataset.fix; });
      if (inv) { inv.amount = Number(String(val).replace(',', '.')) || 0; saveState(); renderAdminInvoices(); toast('Valor corrigido.'); }
    };
  });
}
function renderSettings() {
  var st = state.settings;
  $('set-pix-type').value = st.pixKeyType;
  $('set-pix-key').value = st.pixKey;
  $('set-receiver').value = st.receiverName;
  $('set-city').value = st.city;
  $('set-amount').value = st.defaultAmount;
  $('set-dueday').value = st.dueDay;
  var check = st.pixKey ? validatePixKey(st.pixKey, st.pixKeyType) : null;
  $('pix-warning').textContent = check && !check.ok ? '⚠ ' + check.error : (check ? 'Chave válida (' + check.normalized + ').' : 'Cadastre a chave Pix para gerar os códigos de pagamento.');
  $('pix-warning').className = check && !check.ok ? 'warn' : 'hint';
}

/* ---------- PAIS ---------- */
function myStudents() { return state.students.filter(function (s) { return s.parentId === session.parentId; }); }
function myInvoices() {
  var ids = myStudents().map(function (s) { return s.id; });
  return state.invoices.filter(function (v) { return ids.indexOf(v.studentId) >= 0; });
}
function myContracts() {
  var ids = myStudents().map(function (s) { return s.id; });
  return state.contracts.filter(function (c) { return ids.indexOf(c.studentId) >= 0; });
}
function renderParent() {
  show('view-parent');
  var p = parentOf(session.parentId);
  $('parent-name').textContent = p ? p.name : '';
  renderParentStudents(); renderParentContracts(); renderParentInvoices();
}
function renderParentStudents() {
  var list = myStudents();
  $('parent-students').innerHTML = list.length ? list.map(function (s) {
    return '<div class="row"><div><b>' + esc(s.name) + '</b><br><span class="muted">' + esc(s.school || '') + ' • ' + esc(s.shift || '') +
      '<br>Embarque: ' + esc(s.pickup || '') + ' • Desembarque: ' + esc(s.dropoff || '') + '</span></div></div>';
  }).join('') : '<p class="muted">Você ainda não cadastrou nenhum aluno. Use o formulário abaixo.</p>';
}
function renderParentContracts() {
  var list = myContracts();
  $('parent-contracts').innerHTML = list.length ? list.map(function (c) {
    var s = studentOf(c.studentId) || {};
    return '<div class="row"><div><b>Contrato — ' + esc(s.name || '') + '</b><br><span class="muted">' +
      (c.status === 'assinado' ? 'Assinado em ' + new Date(c.signedAt).toLocaleDateString('pt-BR') : 'Aguardando sua assinatura') + '</span>' +
      (c.clauses ? '<br><span class="muted">' + esc(c.clauses) + '</span>' : '') +
      (c.signature ? '<br><img class="sigimg" src="' + c.signature + '" alt="Assinatura">' : '') + '</div>' +
      (c.status === 'pendente' ? '<div class="rowbtns"><button data-sign="' + c.id + '">Assinar</button></div>' : '') + '</div>';
  }).join('') : '<p class="muted">Nenhum contrato para assinar no momento. O administrador cria o contrato após o cadastro do aluno.</p>';
  $('parent-contracts').querySelectorAll('[data-sign]').forEach(function (b) {
    b.onclick = function () { openSignPad(b.dataset.sign); };
  });
}
function renderParentInvoices() {
  var list = myInvoices().slice().sort(function (a, b) { return String(b.dueDate).localeCompare(String(a.dueDate)); });
  $('parent-invoices').innerHTML = list.length ? list.map(function (v) {
    var s = studentOf(v.studentId) || {};
    return '<div class="row"><div><b>' + esc(s.name || '') + ' — ' + formatBRL(v.amount) + '</b><br><span class="muted">' +
      esc(v.reference || '') + ' • Vencimento: ' + esc(v.dueDate) + ' • ' + statusLabel(v.status) + '</span>' +
      '<div class="pixbox hidden" id="pix-' + v.id + '"></div></div>' +
      '<div class="rowbtns">' +
      (v.status !== 'pago' ? '<button data-pix="' + v.id + '">Pagar via Pix</button>' : '') +
      (v.status === 'pendente' ? '<button data-report="' + v.id + '">Já paguei no banco</button>' : '') +
      '</div></div>';
  }).join('') : '<p class="muted">Nenhuma fatura no momento.</p>';
  $('parent-invoices').querySelectorAll('[data-pix]').forEach(function (b) {
    b.onclick = function () { showPix(b.dataset.pix); };
  });
  $('parent-invoices').querySelectorAll('[data-report]').forEach(function (b) {
    b.onclick = function () {
      var r = reportPayment(state, b.dataset.report, session.parentId);
      if (!r.ok) { toast(r.error, false); return; }
      saveState(); renderParentInvoices();
      toast('Avisado! A fatura ficou "Aguardando confirmação" até o administrador confirmar o recebimento.');
    };
  });
}
function showPix(invoiceId) {
  var box = $('pix-' + invoiceId); if (!box) return;
  var r = getPixForInvoice(state, invoiceId, session.parentId);
  var inv = state.invoices.find(function (x) { return x.id === invoiceId; });
  if (!r.ok) { box.classList.remove('hidden'); box.innerHTML = '<p class="warn">' + esc(r.error) + '</p>'; return; }
  box.classList.remove('hidden');
  box.innerHTML =
    '<p><b>Recebedor:</b> ' + esc(state.settings.receiverName) + '<br><b>Valor:</b> ' + formatBRL(inv.amount) +
    '<br><b>Chave Pix:</b> ' + esc(r.key) + '</p>' +
    '<div class="qr" id="qr-' + invoiceId + '"></div>' +
    '<textarea readonly rows="3">' + esc(r.code) + '</textarea>' +
    '<div class="rowbtns"><button id="copy-' + invoiceId + '">Copiar código Pix</button>' +
    '<button id="copykey-' + invoiceId + '">Copiar só a chave</button></div>' +
    '<p class="hint">Copiar o Pix <b>não</b> marca a fatura como paga. Pague no app do seu banco e depois toque em "Já paguei no banco". ' +
    'Se pagar só com a chave (Pix manual), o valor não vem preenchido: digite ' + formatBRL(inv.amount) + ' na mão no app do banco.</p>';
  try {
    var qr = qrcode(0, 'M'); qr.addData(r.code); qr.make();
    $('qr-' + invoiceId).innerHTML = qr.createSvgTag(4, 4);
  } catch (e) { $('qr-' + invoiceId).textContent = 'QR Code indisponível — copie o código abaixo.'; }
  $('copy-' + invoiceId).onclick = function () { navigator.clipboard && navigator.clipboard.writeText(r.code); toast('Código Pix copiado. Lembre-se: isso ainda não marca como pago.'); };
  $('copykey-' + invoiceId).onclick = function () { navigator.clipboard && navigator.clipboard.writeText(r.key); toast('Chave Pix copiada. No Pix manual, digite o valor na mão.'); };
}

/* ---------- assinatura à mão ---------- */
var signContractId = null, signDrawn = false;
function openSignPad(contractId) {
  signContractId = contractId; signDrawn = false;
  $('sign-modal').classList.remove('hidden');
  var canvas = $('sign-canvas');
  var ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  var drawing = false, last = null;
  function pos(e) {
    var r = canvas.getBoundingClientRect();
    var t = e.touches ? e.touches[0] : e;
    var w = r.width || canvas.width, h = r.height || canvas.height;
    return { x: (t.clientX - r.left) * canvas.width / w, y: (t.clientY - r.top) * canvas.height / h };
  }
  if (!canvas._signBound) {
    canvas._signBound = true;
    canvas.addEventListener('pointerdown', function (e) {
      drawing = true; last = pos(e);
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!drawing) return;
      var p = pos(e); ctx.strokeStyle = '#111'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; signDrawn = true;
    });
    var stop = function () { drawing = false; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    canvas.addEventListener('pointerleave', stop);
  }
}
function closeSignPad() { $('sign-modal').classList.add('hidden'); signContractId = null; }

/* ---------- eventos ---------- */
document.addEventListener('DOMContentLoaded', function () {
  // Loading: sai sozinha após carregar (mín. 1,2s para a logo ser vista) ou ao tocar.
  var loading = $('loading-screen');
  if (loading) loading.addEventListener('click', hideLoading);
  setTimeout(hideLoading, 1400);
  // Página inicial
  $('goto-parent').addEventListener('click', renderParentLogin);
  $('admin-setup-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var r = await createAdmin(state, $('setup-user').value, $('setup-pass').value);
    if (!r.ok) { toast(r.error, false); return; }
    saveState(); toast('Administrador criado! Entre com seu usuário e senha.'); renderHome();
  });
  $('admin-login-form-inner').addEventListener('submit', async function (e) {
    e.preventDefault();
    var r = await adminLogin(state, $('admin-user').value, $('admin-pass').value);
    if (!r.ok) { toast(r.error, false); return; }
    saveSession({ role: 'admin' }); adminTab = 'overview'; renderAdmin();
  });
  // Pais: login / cadastro
  $('parent-tab-login').addEventListener('click', function () {
    $('parent-login-form').classList.remove('hidden'); $('parent-register-form').classList.add('hidden');
    $('parent-tab-login').classList.add('active'); $('parent-tab-register').classList.remove('active');
  });
  $('parent-tab-register').addEventListener('click', function () {
    $('parent-register-form').classList.remove('hidden'); $('parent-login-form').classList.add('hidden');
    $('parent-tab-register').classList.add('active'); $('parent-tab-login').classList.remove('active');
  });
  $('parent-login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var r = await parentLogin(state, $('parent-login-id').value, $('parent-login-pass').value);
    if (!r.ok) { toast(r.error, false); return; }
    saveSession({ role: 'parent', parentId: r.parent.id }); renderParent();
  });
  $('parent-register-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var r = await parentRegister(state, {
      name: $('reg-name').value, phone: $('reg-phone').value, cpf: $('reg-cpf').value,
      password: $('reg-pass').value, confirmPassword: $('reg-pass2').value
    });
    if (!r.ok) { toast(r.error, false); return; }
    saveState(); saveSession({ role: 'parent', parentId: r.parent.id });
    toast('Conta criada! Agora cadastre seu filho.'); renderParent();
  });
  // Sair (cada área volta só para o próprio login)
  $('admin-logout').addEventListener('click', function () { saveSession(null); renderHome(); });
  $('parent-logout').addEventListener('click', function () { saveSession(null); renderParentLogin(); });
  // Abas do admin
  document.querySelectorAll('#view-admin .tab').forEach(function (b) {
    b.addEventListener('click', function () { adminTab = b.dataset.tab; renderAdmin(); });
  });
  $('student-search').addEventListener('input', renderAdminStudents);
  $('student-editor-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var r = updateStudent(state, $('edit-student-id').value, {
      name: $('edit-name').value, school: $('edit-school').value, shift: $('edit-shift').value,
      pickup: $('edit-pickup').value, dropoff: $('edit-dropoff').value, active: $('edit-active').checked
    });
    if (!r.ok) { toast(r.error, false); return; }
    saveState(); $('student-editor').classList.add('hidden'); renderAdminStudents(); toast('Dados do aluno atualizados.');
  });
  $('student-editor-cancel').addEventListener('click', function () { $('student-editor').classList.add('hidden'); });
  // Contratos (admin cria; pais assinam)
  $('contract-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var r = createContract(state, $('contract-student').value, $('contract-clauses').value);
    if (!r.ok) { toast(r.error, false); return; }
    saveState(); renderAdminContracts(); toast('Contrato criado. O responsável vai assiná-lo na Área dos Pais.');
  });
  // Faturas (admin)
  $('invoice-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var r = createInvoice(state, $('invoice-student').value, Number(String($('invoice-amount').value).replace(',', '.')), $('invoice-due').value, $('invoice-ref').value);
    if (!r.ok) { toast(r.error, false); return; }
    saveState(); renderAdminInvoices(); toast('Fatura criada.');
  });
  $('batch-invoices').addEventListener('click', function () {
    var created = createMonthlyInvoices(state, $('batch-ref').value, $('batch-due').value);
    saveState(); renderAdminInvoices();
    toast(created.length ? created.length + ' faturas criadas em lote.' : 'Nenhum aluno ativo para gerar faturas.');
  });
  // Configurações (admin)
  $('settings-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var type = $('set-pix-type').value, key = $('set-pix-key').value;
    if (key) {
      var check = validatePixKey(key, type);
      if (!check.ok) { toast(check.error, false); return; }
    }
    state.settings = {
      pixKeyType: type, pixKey: key ? normalizePixKey(key, type) : '',
      receiverName: $('set-receiver').value, city: $('set-city').value,
      defaultAmount: Number(String($('set-amount').value).replace(',', '.')) || 0,
      dueDay: Number($('set-dueday').value) || 10
    };
    saveState(); renderSettings(); toast('Configurações salvas.');
  });
  $('change-pass-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var r = await changeAdminPassword(state, $('cur-pass').value, $('new-pass').value);
    if (!r.ok) { toast(r.error, false); return; }
    saveState(); toast('Senha do administrador alterada.');
    $('cur-pass').value = ''; $('new-pass').value = '';
  });
  // Cadastro de aluno (só pelos pais)
  $('student-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var r = createStudent(state, session.parentId, {
      name: $('st-name').value, school: $('st-school').value, shift: $('st-shift').value,
      pickup: $('st-pickup').value, dropoff: $('st-dropoff').value
    });
    if (!r.ok) { toast(r.error, false); return; }
    saveState(); renderParentStudents(); toast('Aluno cadastrado!');
    e.target.reset();
  });
  // Assinatura
  $('sign-clear').addEventListener('click', function () {
    var canvas = $('sign-canvas'); var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    signDrawn = false;
  });
  $('sign-cancel').addEventListener('click', closeSignPad);
  $('sign-confirm').addEventListener('click', function () {
    if (!signDrawn) { toast('Desenhe a assinatura no quadro antes de confirmar.', false); return; }
    var canvas = $('sign-canvas');
    var r = signContract(state, signContractId, session.parentId, canvas.toDataURL('image/png'), $('sign-name').value, $('sign-cpf').value);
    if (!r.ok) { toast(r.error, false); return; }
    saveState(); closeSignPad(); renderParentContracts(); toast('Contrato assinado!');
  });
  bindEyes(document);
  // Restaura sessão
  if (session && session.role === 'admin' && state.admin) renderAdmin();
  else if (session && session.role === 'parent' && parentOf(session.parentId)) renderParent();
  else renderHome();
});
