/* Transporte Escolar — interface (navegador)
 * Os dados vivem no servidor (API /api, D1). O localStorage guarda só a
 * última cópia recebida do servidor, como cache offline. Nunca é a fonte
 * principal: toda leitura e escrita passa pela API quando há conexão.
 */
'use strict';

var LS_KEY = 'transporte-escolar-v1'; // cache offline (última cópia do servidor)
var SS_KEY = 'transporte-escolar-sessao';
var TOKEN_KEY = 'te-token';
var state = loadState(); // cache; substituído pelos dados do servidor a cada GET
var session = loadSession(); // { role: 'admin' } | { role: 'parent', parentId } | null
var hasAdmin = !!(state && state.admin);
var online = true;

/* ---------- cache local (só a última cópia do servidor) ---------- */
function loadState() {
  try {
    var raw = localStorage.getItem(LS_KEY);
    if (raw) { var s = JSON.parse(raw); if (s && s.settings) return sanitizeCache(s); }
  } catch (e) {}
  return emptyState();
}
/* O cache offline nunca guarda CPF nem assinatura (dados sensíveis ficam
   só no servidor). A cópia em memória, com a sessão aberta, não muda. */
function sanitizeCache(s) {
  var copy = JSON.parse(JSON.stringify(s));
  (copy.parents || []).forEach(function (p) { delete p.cpf; });
  (copy.contracts || []).forEach(function (c) { delete c.signature; delete c.signerCpf; delete c.signer_cpf; });
  return copy;
}
/* saveState() agora só atualiza o cache com o que veio do servidor. */
function saveState() { try { localStorage.setItem(LS_KEY, JSON.stringify(sanitizeCache(state))); } catch (e) {} }
function loadSession() {
  try { return JSON.parse(sessionStorage.getItem(SS_KEY) || 'null'); } catch (e) { return null; }
}
function saveSession(s) {
  session = s;
  try { s ? sessionStorage.setItem(SS_KEY, JSON.stringify(s)) : sessionStorage.removeItem(SS_KEY); } catch (e) {}
}
function getToken() { try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
function setToken(t) {
  try { t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
}
function setHasAdmin(v) { hasAdmin = !!v; if (!state || typeof state !== 'object') state = emptyState(); state.admin = hasAdmin ? (state.admin || { username: '' }) : null; }

/* ---------- cliente da API ---------- */
function api(path, opts) {
  opts = opts || {};
  var headers = { 'Content-Type': 'application/json' };
  var token = getToken();
  if (opts.auth !== false && token) headers['Authorization'] = 'Bearer ' + token;
  // Todas as chamadas passam o caminho já com "/api/..." (ex.: '/api/status').
  // Sem normalizar, o fetch iria para "/api/api/status" e o servidor
  // responderia 404 "Rota não encontrada" — que o init tratava como offline.
  var p = String(path || '');
  if (p.indexOf('/api/') === 0) p = p.slice(4);
  if (p.charAt(0) !== '/') p = '/' + p;
  return fetch('/api' + p, {
    method: opts.method || 'GET',
    headers: headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  }).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (data) {
      if (!res.ok || data.ok === false) {
        var err = new Error((data && data.error) || ('Erro do servidor (' + res.status + ')'));
        err.status = res.status;
        throw err;
      }
      setOffline(false);
      return data;
    });
  }).catch(function (e) {
    // Falha de rede (servidor fora do ar): entra o modo offline com o cache.
    if (e && (e.name === 'TypeError' || /fetch|network|Failed to fetch/i.test(e.message || '')) && !e.status) {
      setOffline(true);
      var off = new Error('Sem conexão com o servidor.');
      off.offline = true;
      throw off;
    }
    throw e;
  });
}
function apiErrorMessage(e) { return (e && e.message) || 'Erro ao falar com o servidor.'; }

/* ---------- aviso offline + bloqueio de alterações ---------- */
function offlineBanner() {
  var b = document.getElementById('offline-banner');
  if (!b) {
    b = document.createElement('div');
    b.id = 'offline-banner';
    b.className = 'offline-banner';
    b.textContent = 'Sem conexão. Você está vendo a última cópia salva neste aparelho.';
    document.body.insertBefore(b, document.body.firstChild);
  }
  return b;
}
function setOffline(v) {
  online = !v;
  var b = offlineBanner();
  b.style.display = v ? 'block' : 'none';
}
function requireOnline() {
  if (!online) { toast('Sem conexão. Conecte-se e tente de novo.', false); return false; }
  return true;
}

/* ---------- sincronização com o servidor ---------- */
/* O servidor devolve colunas do banco (parent_id, due_date...); a tela usa
   camelCase (parentId, dueDate...). Normaliza na entrada. */
function normalizeRows(rows) {
  return (rows || []).map(function (r) {
    var o = {};
    Object.keys(r || {}).forEach(function (k) {
      o[k.replace(/_([a-z])/g, function (_, c) { return c.toUpperCase(); })] = r[k];
    });
    return o;
  });
}
function applyAdminData(d) {
  state.settings = d.settings || state.settings;
  state.parents = normalizeRows(d.parents);
  state.students = normalizeRows(d.students);
  state.contracts = normalizeRows(d.contracts);
  state.invoices = normalizeRows(d.invoices);
  setHasAdmin(true);
  saveState(); // atualiza o cache com a cópia do servidor
}
function applyParentData(d) {
  if (d.parent) state.parents = [d.parent];
  state.students = normalizeRows(d.students);
  state.contracts = normalizeRows(d.contracts);
  state.invoices = normalizeRows(d.invoices);
  if (d.settings) state.settings = Object.assign({}, state.settings, d.settings);
  saveState(); // atualiza o cache com a cópia do servidor
}
function refreshData() {
  if (!session) return Promise.resolve();
  if (session.role === 'admin') return api('/api/admin/data').then(applyAdminData);
  if (session.role === 'parent') return api('/api/parent/data').then(applyParentData);
  return Promise.resolve();
}
function logout() {
  var p = api('/api/logout', { method: 'POST' }).catch(function () {});
  setToken('');
  saveSession(null);
  // Apaga a cópia local inteira: nada de dados de alunos/pais fica no aparelho.
  try { localStorage.removeItem(LS_KEY); } catch (e) {}
  var hadAdmin = hasAdmin;
  state = emptyState();
  setHasAdmin(hadAdmin);
  return p;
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

/* ---------- erros junto ao campo + botão com carregamento ----------
 * O botão de enviar fica habilitado e a validação acontece ao clicar.
 * O erro aparece junto ao campo (nunca só no topo, nunca em toast), sem
 * limpar o que foi digitado. O botão só desabilita enquanto a requisição
 * está no ar, com o texto "Enviando…". */
function fieldError(input, msg) {
  if (!input) return;
  clearFieldError(input);
  input.setAttribute('aria-invalid', 'true');
  var p = document.createElement('p');
  p.className = 'field-error';
  p.setAttribute('role', 'alert');
  p.textContent = msg;
  var id = input.id + '-error';
  p.id = id;
  input.setAttribute('aria-describedby', id);
  var wrap = input.closest('.passwrap') || input;
  wrap.parentNode.insertBefore(p, wrap.nextSibling);
}
function clearFieldError(input) {
  if (!input) return;
  input.removeAttribute('aria-invalid');
  input.removeAttribute('aria-describedby');
  var p = document.getElementById(input.id + '-error');
  if (p) p.remove();
}
function clearFormErrors(form) {
  if (!form) return;
  form.querySelectorAll('.field-error').forEach(function (p) { p.remove(); });
  form.querySelectorAll('[aria-invalid]').forEach(function (el) { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); });
}
/* Escolhe o campo do erro pela mensagem (ex.: "senha" -> campo de senha). */
function errorFieldFor(form, msg) {
  var m = String(msg || '').toLowerCase();
  var byId = function (id) { return form.querySelector('#' + id); };
  if (/código de instalação|codigo de instalacao/.test(m)) return byId('setup-code');
  if (/nova senha/.test(m)) return byId('new-pass');
  if (/não conferem/.test(m)) return byId('reg-pass2');
  if (/conta não encontrada|não encontrada/.test(m)) return byId('parent-login-id');
  if (/já foi criado|já existe/.test(m)) return byId('setup-user') || byId('reg-phone');
  if (/senha/.test(m)) return form.querySelector('input[type="password"]');
  if (/usuário|usuario/.test(m)) return byId('setup-user') || byId('admin-user');
  if (/telefone/.test(m)) return byId('reg-phone') || byId('parent-login-id');
  if (/cpf/.test(m)) return byId('reg-cpf') || byId('parent-login-id');
  if (/nome/.test(m)) return byId('reg-name') || byId('st-name') || byId('edit-name');
  if (/chave pix|chave/.test(m)) return byId('set-pix-key');
  if (/valor/.test(m)) return byId('invoice-amount') || byId('set-amount');
  if (/vencimento/.test(m)) return byId('invoice-due');
  if (/aluno/.test(m)) return byId('st-name') || byId('edit-name');
  return form.querySelector('input[type="password"]') || form.querySelector('input, select, textarea');
}
function showFormError(form, msg) {
  var f = errorFieldFor(form, msg);
  if (f) { fieldError(f, msg); return; }
  var p = document.createElement('p');
  p.className = 'field-error';
  p.setAttribute('role', 'alert');
  p.textContent = msg;
  var btn = form.querySelector('button[type="submit"]');
  if (btn) form.insertBefore(p, btn); else form.appendChild(p);
}
function withBusy(form, promise) {
  var btn = form ? form.querySelector('button[type="submit"]') : null;
  var orig = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
  return Promise.resolve(promise).then(function (r) {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
    return r;
  }, function (e) {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
    throw e;
  });
}
/* Envolve o envio de um formulário: limpa erros antigos, desabilita o
 * botão só durante a requisição e mostra o erro junto ao campo. */
function submitForm(form, fn) {
  clearFormErrors(form);
  return withBusy(form, Promise.resolve().then(fn)).catch(function (e) {
    showFormError(form, apiErrorMessage(e));
    toast(apiErrorMessage(e), false);
  });
}
/* Ícones SVG (nunca emoji como ícone). Olho de mostrar/ocultar senha. */
var EYE_SVG = '<svg class="ic" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
var EYE_OFF_SVG = '<svg class="ic" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.6 10.6 0 0 1 12 19c-6.5 0-10-7-10-7a17.6 17.6 0 0 1 4.06-4.94"/><path d="M9.9 4.24A10.5 10.5 0 0 1 12 5c6.5 0 10 7 10 7a17.7 17.7 0 0 1-2.16 3.19"/><path d="M14.12 14.12A3 3 0 1 1 9.88 9.88"/><line x1="2" y1="2" x2="22" y2="22"/></svg>';
function setEye(btn, shown) {
  btn.innerHTML = (shown ? EYE_OFF_SVG : EYE_SVG) + '<span>' + (shown ? 'Ocultar' : 'Mostrar') + '</span>';
  btn.setAttribute('aria-label', (shown ? 'Ocultar senha' : 'Mostrar senha'));
}
/* Botão de olho em todos os campos de senha */
function bindEyes(root) {
  (root || document).querySelectorAll('.eye').forEach(function (btn) {
    if (btn._bound) return; btn._bound = true;
    btn.addEventListener('click', function () {
      var input = document.getElementById(btn.getAttribute('data-for'));
      if (!input) return;
      input.type = input.type === 'password' ? 'text' : 'password';
      setEye(btn, input.type === 'text');
    });
  });
}
function parentOf(id) { return state.parents.find(function (p) { return p.id === id; }); }
function studentOf(id) { return state.students.find(function (s) { return s.id === id; }); }
function statusLabel(st) {
  return { pendente: 'Pendente', aguardando: 'Aguardando confirmação', pago: 'Pago' }[st] || st;
}

/* ---------- motion (motion-design/gsap-core, vanilla) ----------
 * Contagem dos indicadores com easing power3.out (desacelera no fim),
 * cascata curta entre cartões. Quem prefere movimento reduzido vê o
 * número final direto, sem animação. */
function prefersReducedMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
function animateCount(el, target, delay) {
  if (!el) return;
  if (prefersReducedMotion() || !target) { el.textContent = target; return; }
  var duration = 600, start = null;
  function frame(now) {
    if (start === null) start = now;
    var t = Math.min(1, (now - start) / duration);
    var eased = 1 - Math.pow(1 - t, 3); // power3.out
    el.textContent = Math.round(target * eased);
    if (t < 1) requestAnimationFrame(frame);
  }
  setTimeout(function () { requestAnimationFrame(frame); }, delay || 0);
}
/* Tela vazia que ensina o próximo passo (onboarding), nunca um beco.
   NÃO chamar de emptyState: esse nome é a fábrica de estado do app.js
   (objeto com settings/admin/listas). A colisão fazia `state` virar a
   string HTML da tela vazia num aparelho sem cache, e setHasAdmin
   quebrava com "Cannot create property 'admin' on string...". */
function emptyBox(title, text) {
  return '<div class="empty"><b>' + esc(title) + '</b><p>' + text + '</p></div>';
}

/* ---------- página inicial: só o admin; responsável só por texto ---------- */
function renderHome() {
  show('view-home');
  $('admin-setup').classList.toggle('hidden', !!hasAdmin);
  $('admin-login-form').classList.toggle('hidden', !hasAdmin);
  bindEyes(document);
}

/* ---------- login dos pais (sem caminho de volta ao admin) ---------- */
function renderParentLogin() { show('view-parent-login'); bindEyes(document); }

/* ---------- ADMIN ---------- */
var adminTab = 'overview';
/* Faixa de indicadores no topo do painel (App Shell): contagens que o
   admin vê de relance, sem abrir cada aba. */
function renderAdminStats() {
  var el = $('admin-stats'); if (!el) return;
  var total = state.students.length;
  var pend = state.invoices.filter(function (v) { return v.status === 'pendente'; }).length;
  var wait = state.invoices.filter(function (v) { return v.status === 'aguardando'; }).length;
  var paid = state.invoices.filter(function (v) { return v.status === 'pago'; }).length;
  el.innerHTML =
    '<div class="stat"><b data-count="' + total + '">0</b><span>Total de alunos</span></div>' +
    '<div class="stat"><b data-count="' + pend + '">0</b><span>Faturas pendentes</span></div>' +
    '<div class="stat warn"><b data-count="' + wait + '">0</b><span>Aguardando confirmação</span></div>' +
    '<div class="stat"><b data-count="' + paid + '">0</b><span>Faturas pagas</span></div>';
  el.querySelectorAll('[data-count]').forEach(function (b, i) {
    animateCount(b, Number(b.getAttribute('data-count')) || 0, i * 50);
  });
}
/* Primeira configuração guiada (onboarding): 3 passos, progresso visível,
 * some sozinha quando tudo está pronto. O passo 1 já vem concluído. */
function renderSetupChecklist() {
  var el = $('setup-checklist'); if (!el) return;
  var steps = [
    { done: true, text: 'Criar o administrador', tab: null, action: '' },
    { done: !!(state.settings && state.settings.pixKey), text: 'Cadastrar a chave Pix para receber as mensalidades', tab: 'settings', action: 'Cadastrar chave Pix' },
    { done: state.students.length > 0, text: 'Primeiros alunos: peça aos pais para cadastrar os filhos na Área dos Pais', tab: 'students', action: 'Ver alunos' }
  ];
  var doneCount = steps.filter(function (x) { return x.done; }).length;
  if (doneCount === steps.length) { el.innerHTML = ''; return; }
  var pct = Math.round(doneCount / steps.length * 100);
  el.innerHTML = '<div class="setup" role="region" aria-label="Primeiros passos">' +
    '<h2>Primeiros passos</h2><p class="muted">' + doneCount + ' de ' + steps.length + ' prontos. Falta pouco para começar a receber.</p>' +
    '<div class="progress" aria-hidden="true"><i style="width:' + pct + '%"></i></div><ol>' +
    steps.map(function (x, i) {
      return '<li class="' + (x.done ? 'done' : '') + '"><span class="step-mark">' + (x.done ? '✓' : (i + 1)) + '</span>' +
        '<span class="step-text">' + esc(x.text) + '</span>' +
        (!x.done && x.tab ? '<button type="button" data-goto-tab="' + x.tab + '">' + esc(x.action) + '</button>' : '') + '</li>';
    }).join('') + '</ol></div>';
  el.querySelectorAll('[data-goto-tab]').forEach(function (b) {
    b.onclick = function () { adminTab = b.getAttribute('data-goto-tab'); renderAdmin(); };
  });
}
function renderAdmin() {
  show('view-admin');
  renderSetupChecklist();
  renderAdminStats();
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
    '<p class="hint">O Pix não confirma sozinho. Confira o extrato do banco e confirme cada pagamento na aba Faturas.</p>';
}
function renderAdminStudents() {
  var q = ($('student-search').value || '').toLowerCase();
  var f = ($('student-filter') && $('student-filter').value) || 'all';
  var list = state.students.filter(function (s) {
    if (f === 'active' && !s.active) return false;
    if (f === 'inactive' && s.active) return false;
    return !q || s.name.toLowerCase().includes(q) || (parentOf(s.parentId) || {}).name.toLowerCase().includes(q) || (s.school || '').toLowerCase().includes(q);
  });
  $('admin-students').innerHTML = list.length ? list.map(function (s) {
    var p = parentOf(s.parentId) || {};
    return '<div class="row"><div><b>' + esc(s.name) + '</b><br><span class="muted">' + esc(s.school || '') + ' • ' + esc(s.shift || '') +
      '<br>Responsável: ' + esc(p.name || '') + ' • ' + esc(p.phone || '') +
      '<br>Embarque: ' + esc(s.pickup || '') + ' • Desembarque: ' + esc(s.dropoff || '') + '</span></div>' +
      '<div class="rowbtns"><button data-edit="' + s.id + '">Editar</button>' +
      (p.id ? '<button data-resetpass="' + p.id + '" data-parentname="' + esc(p.name || '') + '">Redefinir senha do responsável</button>' : '') +
      '<button class="danger" data-del="' + s.id + '">Excluir</button></div></div>';
  }).join('') : (state.students.length
      ? emptyBox('Nenhum aluno encontrado', 'Confira a busca ou mude o filtro de status.')
      : emptyBox('Nenhum aluno ainda', 'Peça aos pais para cadastrar os filhos na Área dos Pais. Eles aparecem aqui na hora.'));
  $('admin-students').querySelectorAll('[data-edit]').forEach(function (b) {
    b.onclick = function () { openStudentEditor(b.dataset.edit); };
  });
  $('admin-students').querySelectorAll('[data-resetpass]').forEach(function (b) {
    b.onclick = function () {
      var nova = prompt('Nova senha para ' + (b.dataset.parentname || 'o responsável') + ' (ao menos 8 caracteres). Passe a senha para ele(a) entrar e trocar depois:');
      if (nova === null) return;
      if (nova.length < 8) { toast('A nova senha deve ter ao menos 8 caracteres.', false); return; }
      if (!requireOnline()) return;
      api('/api/admin/parents/' + encodeURIComponent(b.dataset.resetpass) + '/reset-password', { method: 'POST', body: { newPassword: nova } })
        .then(function () { toast('Senha do responsável redefinida.'); })
        .catch(function (e) { toast(apiErrorMessage(e), false); });
    };
  });
  $('admin-students').querySelectorAll('[data-del]').forEach(function (b) {
    b.onclick = function () {
      if (!confirm('Excluir este aluno, seus contratos e suas faturas?')) return;
      if (!requireOnline()) return;
      api('/api/admin/students/' + encodeURIComponent(b.dataset.del), { method: 'DELETE' })
        .then(function () { return refreshData(); })
        .then(function () { renderAdminStudents(); toast('Aluno excluído.'); })
        .catch(function (e) { toast(apiErrorMessage(e), false); });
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
  }).join('') : emptyBox('Nenhum contrato ainda', state.students.length ? 'Escolha um aluno acima e toque em Criar contrato. O responsável assina na Área dos Pais.' : 'Primeiro os pais cadastram os alunos. Depois você cria o contrato aqui.');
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
        : (v.status === 'pendente'
          ? '<div class="rowbtns"><button data-confirm-direct="' + v.id + '">Confirmar recebimento</button>' + (v.amount <= 0 ? '<button data-fix="' + v.id + '">Corrigir valor</button>' : '') + '</div>'
          : (v.amount <= 0 ? '<div class="rowbtns"><button data-fix="' + v.id + '">Corrigir valor</button></div>' : ''))) +
      '</div>';
  }
  $('admin-invoices').innerHTML =
    (waiting.length ? '<h3>Aguardando confirmação</h3>' + waiting.map(row).join('') : '') +
    '<h3>Todas as faturas</h3>' + (all.length ? all.map(row).join('') : emptyBox('Nenhuma fatura ainda', state.students.length ? 'Crie uma fatura avulsa acima ou gere as mensalidades de todos os alunos de uma vez.' : 'Quando houver alunos cadastrados, você cria as mensalidades aqui.'));
  $('admin-invoices').querySelectorAll('[data-confirm]').forEach(function (b) {
    b.onclick = function () {
      if (!requireOnline()) return;
      api('/api/admin/invoices/' + encodeURIComponent(b.dataset.confirm) + '/confirm', { method: 'POST' })
        .then(function () { return refreshData(); })
        .then(function () { renderAdminInvoices(); renderOverview(); toast('Pagamento confirmado como Pago.'); })
        .catch(function (e) { toast(apiErrorMessage(e), false); });
    };
  });
  $('admin-invoices').querySelectorAll('[data-confirm-direct]').forEach(function (b) {
    b.onclick = function () {
      if (!confirm('O responsável não avisou pelo app. Você conferiu no extrato do banco que o pagamento caiu? Só confirme se o dinheiro entrou.')) return;
      if (!requireOnline()) return;
      api('/api/admin/invoices/' + encodeURIComponent(b.dataset.confirmDirect) + '/confirm', { method: 'POST' })
        .then(function () { return refreshData(); })
        .then(function () { renderAdminInvoices(); renderOverview(); toast('Pagamento confirmado como Pago.'); })
        .catch(function (e) { toast(apiErrorMessage(e), false); });
    };
  });
  $('admin-invoices').querySelectorAll('[data-reject]').forEach(function (b) {
    b.onclick = function () {
      if (!requireOnline()) return;
      api('/api/admin/invoices/' + encodeURIComponent(b.dataset.reject) + '/reject', { method: 'POST' })
        .then(function () { return refreshData(); })
        .then(function () { renderAdminInvoices(); toast('Fatura voltou para Pendente.'); })
        .catch(function (e) { toast(apiErrorMessage(e), false); });
    };
  });
  $('admin-invoices').querySelectorAll('[data-fix]').forEach(function (b) {
    b.onclick = function () {
      var val = prompt('Novo valor da fatura (ex.: 250):');
      if (val === null) return;
      var amount = Number(String(val).replace(',', '.')) || 0;
      if (!requireOnline()) return;
      api('/api/admin/invoices/' + encodeURIComponent(b.dataset.fix) + '/amount', { method: 'PUT', body: { amount: amount } })
        .then(function () { return refreshData(); })
        .then(function () { renderAdminInvoices(); toast('Valor corrigido.'); })
        .catch(function (e) { toast(apiErrorMessage(e), false); });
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
  $('pix-warning').textContent = check && !check.ok ? check.error : (check ? 'Chave válida (' + check.normalized + ').' : 'Cadastre a chave Pix. Sem ela, os pais não conseguem pagar.');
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
  }).join('') : emptyBox('Cadastre seu filho', 'Preencha o formulário abaixo. Leva menos de um minuto.');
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
  }).join('') : emptyBox('Nenhum contrato para assinar', 'Quando o administrador criar o contrato do seu filho, ele aparece aqui para você assinar com o dedo.');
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
  }).join('') : emptyBox('Nenhuma fatura no momento', 'Quando a mensalidade for lançada, ela aparece aqui com o Pix para pagar.');
  $('parent-invoices').querySelectorAll('[data-pix]').forEach(function (b) {
    b.onclick = function () { showPix(b.dataset.pix); };
  });
  $('parent-invoices').querySelectorAll('[data-report]').forEach(function (b) {
    b.onclick = function () {
      if (!requireOnline()) return;
      api('/api/parent/invoices/' + encodeURIComponent(b.dataset.report) + '/report', { method: 'POST' })
        .then(function () { return refreshData(); })
        .then(function () {
          renderParentInvoices();
          toast('Pronto! O administrador vai conferir o extrato e confirmar o pagamento.');
        })
        .catch(function (e) { toast(apiErrorMessage(e), false); });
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
    '<p class="hint"><b>1.</b> Copie o código e pague no app do seu banco. <b>2.</b> Volte aqui e toque em "Já paguei no banco". ' +
    'Copiar o código não marca a fatura como paga. Se pagar só com a chave, digite ' + formatBRL(inv.amount) + ' na mão no app do banco.</p>';
  try {
    var qr = qrcode(0, 'M'); qr.addData(r.code); qr.make();
    $('qr-' + invoiceId).innerHTML = qr.createSvgTag(4, 4);
  } catch (e) { $('qr-' + invoiceId).textContent = 'QR Code indisponível — copie o código abaixo.'; }
  $('copy-' + invoiceId).onclick = function () { navigator.clipboard && navigator.clipboard.writeText(r.code); toast('Código copiado. Pague no banco e toque em Já paguei no banco.'); };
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

/* ---------- inicialização: status da API decide a tela inicial ---------- */
function init() {
  return api('/api/status', { auth: false })
    .then(function (st) { setOffline(false); setHasAdmin(!!st.hasAdmin); })
    .catch(function (e) {
      // Só falha de rede de verdade (e.offline, sem resposta do servidor)
      // é "sem conexão". Um erro HTTP (401/404/500) significa que o
      // servidor respondeu — não mostra o aviso de offline por isso.
      if (e && e.offline) setOffline(true);
      else setOffline(false);
      setHasAdmin(!!(state && state.admin));
      if (e && e.status === 401) { setToken(''); saveSession(null); }
    })
    .then(function () {
      if (!session || !session.role) { renderHome(); return; }
      return refreshData().then(function () {
        if (session.role === 'admin') renderAdmin();
        else if (session.role === 'parent' && session.parentId) renderParent();
        else renderHome();
      }).catch(function (e) {
        if (e && e.status === 401) { setToken(''); saveSession(null); renderHome(); return; }
        // Offline: renderiza a partir do cache.
        if (session.role === 'admin' && state.admin) renderAdmin();
        else if (session.role === 'parent' && parentOf(session.parentId)) renderParent();
        else renderHome();
      });
    });
}

/* ---------- eventos ---------- */
document.addEventListener('DOMContentLoaded', function () {
  // Loading: sai sozinha após carregar (mín. 1,2s para a logo ser vista) ou ao tocar.
  var loading = $('loading-screen');
  if (loading) loading.addEventListener('click', hideLoading);
  setTimeout(hideLoading, 1400);
  // Página inicial
  $('goto-parent').addEventListener('click', renderParentLogin);
  // Voltar: só nas telas de login, antes de entrar (não há voltar para o
  // admin dentro da área dos pais já logada).
  ['back-home-admin-setup', 'back-home-admin-login', 'back-home-parent'].forEach(function (id) {
    var b = $(id); if (b) b.addEventListener('click', renderHome);
  });
  $('admin-setup-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!requireOnline()) return;
    submitForm(e.target, function () {
      return api('/api/admin/setup', { method: 'POST', body: { username: $('setup-user').value, password: $('setup-pass').value, setupCode: $('setup-code').value }, auth: false })
        .then(function (r) {
          setToken(r.token); setHasAdmin(true);
          saveSession({ role: 'admin' });
          return refreshData();
        })
        .then(function () { adminTab = 'overview'; toast('Administrador criado. Agora cadastre a chave Pix.'); renderAdmin(); });
    });
  });
  $('admin-login-form-inner').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!requireOnline()) return;
    submitForm(e.target, function () {
      return api('/api/admin/login', { method: 'POST', body: { username: $('admin-user').value, password: $('admin-pass').value }, auth: false })
        .then(function (r) {
          setToken(r.token); setHasAdmin(true);
          saveSession({ role: 'admin' });
          return refreshData();
        })
        .then(function () { adminTab = 'overview'; renderAdmin(); });
    });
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
  $('parent-login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!requireOnline()) return;
    submitForm(e.target, function () {
      return api('/api/parents/login', { method: 'POST', body: { login: $('parent-login-id').value, password: $('parent-login-pass').value }, auth: false })
        .then(function (r) {
          setToken(r.token);
          saveSession({ role: 'parent', parentId: r.parent.id });
          return refreshData();
        })
        .then(function () { renderParent(); });
    });
  });
  $('parent-register-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!requireOnline()) return;
    submitForm(e.target, function () {
      return api('/api/parents/register', {
        method: 'POST',
        body: {
          name: $('reg-name').value, phone: $('reg-phone').value, cpf: $('reg-cpf').value,
          password: $('reg-pass').value, confirmPassword: $('reg-pass2').value
        },
        auth: false
      })
        .then(function (r) {
          setToken(r.token);
          saveSession({ role: 'parent', parentId: r.parent.id });
          return refreshData();
        })
        .then(function () { toast('Conta criada! Agora cadastre seu filho abaixo.'); renderParent(); });
    });
  });
  // Sair (cada área volta só para o próprio login)
  $('admin-logout').addEventListener('click', function () { logout().then(function () { renderHome(); }); });
  $('parent-logout').addEventListener('click', function () { logout().then(function () { renderParentLogin(); }); });
  // Abas do admin
  document.querySelectorAll('#view-admin .tab').forEach(function (b) {
    b.addEventListener('click', function () { adminTab = b.dataset.tab; renderAdmin(); });
  });
  $('student-search').addEventListener('input', renderAdminStudents);
  $('student-filter').addEventListener('change', renderAdminStudents);
  $('student-editor-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!requireOnline()) return;
    submitForm(e.target, function () {
      return api('/api/admin/students/' + encodeURIComponent($('edit-student-id').value), {
        method: 'PUT',
        body: {
          name: $('edit-name').value, school: $('edit-school').value, shift: $('edit-shift').value,
          pickup: $('edit-pickup').value, dropoff: $('edit-dropoff').value, active: $('edit-active').checked
        }
      })
        .then(function () { return refreshData(); })
        .then(function () { $('student-editor').classList.add('hidden'); renderAdminStudents(); toast('Dados do aluno atualizados.'); });
    });
  });
  $('student-editor-cancel').addEventListener('click', function () { $('student-editor').classList.add('hidden'); });
  // Contratos (admin cria; pais assinam)
  $('contract-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!requireOnline()) return;
    submitForm(e.target, function () {
      return api('/api/admin/contracts', { method: 'POST', body: { studentId: $('contract-student').value, clauses: $('contract-clauses').value } })
        .then(function () { return refreshData(); })
        .then(function () { renderAdminContracts(); toast('Contrato criado. O responsável vai assiná-lo na Área dos Pais.'); });
    });
  });
  // Faturas (admin)
  $('invoice-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!requireOnline()) return;
    submitForm(e.target, function () {
      return api('/api/admin/invoices', {
        method: 'POST',
        body: {
          studentId: $('invoice-student').value,
          amount: Number(String($('invoice-amount').value).replace(',', '.')),
          dueDate: $('invoice-due').value, reference: $('invoice-ref').value
        }
      })
        .then(function () { return refreshData(); })
        .then(function () { renderAdminInvoices(); toast('Fatura criada.'); });
    });
  });
  $('batch-invoices').addEventListener('click', function () {
    if (!requireOnline()) return;
    var reference = $('batch-ref').value.trim();
    var dueDate = $('batch-due').value;
    if (!reference || !dueDate) { toast('Preencha a referência e o vencimento antes de gerar.', false); return; }
    var actives = state.students.filter(function (x) { return x.active; });
    var dupIds = {};
    state.invoices.forEach(function (v) { if (v.reference === reference) dupIds[v.studentId] = true; });
    var toCreate = actives.filter(function (x) { return !dupIds[x.id]; }).length;
    var skipped = actives.length - toCreate;
    if (!toCreate) { toast('Nada a gerar: todos os alunos ativos já têm fatura com esta referência.', false); return; }
    if (!confirm('Serão criadas ' + toCreate + ' fatura(s) de "' + reference + '"' +
      (skipped ? ' (' + skipped + ' aluno(s) já têm esta referência e serão pulados)' : '') + '. Continuar?')) return;
    var btn = $('batch-invoices');
    var orig = btn.textContent;
    btn.disabled = true; btn.textContent = 'Gerando…';
    api('/api/admin/invoices/batch', { method: 'POST', body: { reference: reference, dueDate: dueDate } })
      .then(function (r) { return refreshData().then(function () { return r; }); })
      .then(function (r) {
        renderAdminInvoices();
        toast('Mensalidades geradas: ' + (r.count || 0) + ' criada(s)' + (r.skipped ? ', ' + r.skipped + ' pulada(s) por já existir' : '') + '.');
      })
      .then(function () { btn.disabled = false; btn.textContent = orig; }, function (err) { btn.disabled = false; btn.textContent = orig; throw err; })
      .catch(function (err) { toast(apiErrorMessage(err), false); });
  });
  // Configurações (admin)
  $('settings-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!requireOnline()) return;
    var type = $('set-pix-type').value, key = $('set-pix-key').value;
    if (key) {
      var check = validatePixKey(key, type);
      if (!check.ok) { clearFormErrors(e.target); fieldError($('set-pix-key'), check.error); return; }
    }
    submitForm(e.target, function () {
      return api('/api/admin/settings', {
        method: 'PUT',
        body: {
          pixKeyType: type, pixKey: key ? normalizePixKey(key, type) : '',
          receiverName: $('set-receiver').value, city: $('set-city').value,
          defaultAmount: Number(String($('set-amount').value).replace(',', '.')) || 0,
          dueDay: Number($('set-dueday').value) || 10
        }
      })
        .then(function () { return refreshData(); })
        .then(function () { renderSettings(); toast('Configurações salvas.'); });
    });
  });
  $('change-pass-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!requireOnline()) return;
    submitForm(e.target, function () {
      return api('/api/admin/change-password', { method: 'POST', body: { currentPassword: $('cur-pass').value, newPassword: $('new-pass').value } })
        .then(function () {
          toast('Senha do administrador alterada.');
          $('cur-pass').value = ''; $('new-pass').value = '';
        });
    });
  });
  // Cadastro de aluno (só pelos pais)
  $('student-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!requireOnline()) return;
    var form = e.target;
    submitForm(form, function () {
      return api('/api/parent/students', {
        method: 'POST',
        body: {
          name: $('st-name').value, school: $('st-school').value, shift: $('st-shift').value,
          pickup: $('st-pickup').value, dropoff: $('st-dropoff').value
        }
      })
        .then(function () { return refreshData(); })
        .then(function () { renderParentStudents(); toast('Aluno cadastrado!'); form.reset(); });
    });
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
    if (!requireOnline()) return;
    var btn = $('sign-confirm');
    var orig = btn.textContent;
    btn.disabled = true; btn.textContent = 'Enviando…';
    var canvas = $('sign-canvas');
    api('/api/parent/contracts/' + encodeURIComponent(signContractId) + '/sign', {
      method: 'POST',
      body: { signature: canvas.toDataURL('image/png'), signerName: $('sign-name').value, signerCpf: $('sign-cpf').value }
    })
      .then(function () { return refreshData(); })
      .then(function () { closeSignPad(); renderParentContracts(); toast('Contrato assinado!'); })
      .then(function () { btn.disabled = false; btn.textContent = orig; }, function (err) { btn.disabled = false; btn.textContent = orig; throw err; })
      .catch(function (err) { toast(apiErrorMessage(err), false); });
  });
  bindEyes(document);
  // Inicializa via API (status decide "Criar o administrador" x login) e
  // restaura a sessão a partir dos dados do servidor (ou do cache, offline).
  init();
});
