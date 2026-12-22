/* Testes do Transporte Escolar (Node) — roda com: node test/test.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const A = require('../app.js');

function parseTLV(code) {
  const out = {};
  let i = 0;
  while (i + 4 <= code.length) {
    const id = code.slice(i, i + 2);
    const len = parseInt(code.slice(i + 2, i + 4), 10);
    const val = code.slice(i + 4, i + 4 + len);
    out[id] = val;
    i += 4 + len;
    if (id === '63') break;
  }
  return out;
}

(async () => {
  // 1. Pix: payload válido com valor preenchido
  const pix = A.buildPixPayload({ key: '08221035912', keyType: 'cpf', receiver: 'Leonardo Vasconcelos', city: 'Londrina', amount: 250, txid: 'TE123' });
  assert.ok(pix.ok, 'pix deve gerar: ' + pix.error);
  const tlv = parseTLV(pix.code);
  assert.equal(tlv['00'], '01');
  assert.equal(tlv['01'], '11', 'campo 01 deve ser 11 (estático)');
  assert.equal(tlv['53'], '986');
  assert.equal(tlv['54'], '250.00', 'campo 54 deve ter o valor preenchido');
  assert.equal(tlv['58'], 'BR');
  assert.ok(tlv['26'].includes('br.gov.bcb.pix'), 'GUI Pix presente');
  assert.ok(tlv['26'].includes('08221035912'), 'chave CPF presente');
  assert.equal(tlv['63'], A.crc16ccitt(pix.code.slice(0, -4)), 'CRC16 confere');
  // telefone normalizado com +55
  const pixTel = A.buildPixPayload({ key: '(11) 99999-9999', keyType: 'telefone', receiver: 'Teste', city: 'São Paulo', amount: 10, txid: 'TE1' });
  assert.ok(pixTel.ok && pixTel.key === '+5511999999999', 'telefone normalizado para +55');
  // e-mail minúsculo
  const pixMail = A.buildPixPayload({ key: 'Teste@Email.com', keyType: 'email', receiver: 'Teste', city: 'Londrina', amount: 10, txid: 'TE1' });
  assert.ok(pixMail.ok && pixMail.key === 'teste@email.com');
  // valor zero não gera código
  const pixZero = A.buildPixPayload({ key: '08221035912', keyType: 'cpf', receiver: 'Teste', city: 'Londrina', amount: 0, txid: 'TE1' });
  assert.ok(!pixZero.ok, 'R$ 0,00 não gera Pix');
  // chave inválida
  assert.ok(!A.validatePixKey('123', 'cpf').ok, 'CPF curto é inválido');
  assert.ok(A.validatePixKey('082.210.359-12', 'cpf').ok, 'CPF pontuado é aceito e normalizado');

  // 2. Fluxo completo
  const st = A.emptyState();
  let r = await A.createAdmin(st, 'admin', 'senha123');
  assert.ok(r.ok);
  assert.ok(!(await A.adminLogin(st, 'admin', 'errada')).ok, 'senha errada rejeitada');
  assert.ok((await A.adminLogin(st, 'admin', 'senha123')).ok);
  st.settings = { pixKey: '08221035912', pixKeyType: 'cpf', receiverName: 'Leonardo Vasconcelos', city: 'Londrina', defaultAmount: 250, dueDay: 10 };
  const mom = await A.parentRegister(st, { name: 'Maria Silva', phone: '(11) 98888-7777', cpf: '12345678909', password: 'mae123', confirmPassword: 'mae123' });
  assert.ok(mom.ok, mom.error);
  const dad2 = await A.parentRegister(st, { name: 'Outro Pai', phone: '(11) 97777-6666', cpf: '98765432100', password: 'pai123', confirmPassword: 'pai123' });
  assert.ok(dad2.ok);
  assert.ok(!(await A.parentLogin(st, '12345678909', 'errada')).ok);
  const login = await A.parentLogin(st, '11988887777', 'mae123');
  assert.ok(login.ok, 'login por telefone funciona');
  const stu = A.createStudent(st, mom.parent.id, { name: 'João Silva', school: 'Escola Central', shift: 'Manhã', pickup: 'Rua A, 100', dropoff: 'Rua B, 200' });
  assert.ok(stu.ok, stu.error);
  // admin edita e vê o aluno
  assert.ok(A.updateStudent(st, stu.student.id, { shift: 'Tarde' }).ok);
  assert.equal(A.updateStudent(st, stu.student.id, { shift: 'Tarde' }).student.shift, 'Tarde');
  // contrato + assinatura desenhada
  const ct = A.createContract(st, stu.student.id, 'Cláusulas de teste.');
  assert.ok(ct.ok);
  assert.ok(!A.signContract(st, ct.contract.id, mom.parent.id, '', 'Maria Silva', '12345678909').ok, 'assinatura em branco bloqueada');
  const signed = A.signContract(st, ct.contract.id, mom.parent.id, 'data:image/png;base64,iVBORw0KGgo=', 'Maria Silva', '12345678909');
  assert.ok(signed.ok, signed.error);
  assert.equal(signed.contract.status, 'assinado');
  assert.ok(signed.contract.signature.startsWith('data:image'));
  // outro responsável não assina nem vê
  const ct2 = A.createContract(st, stu.student.id, 'Segundo contrato.');
  assert.ok(!A.signContract(st, ct2.contract.id, dad2.parent.id, 'data:image/png;base64,x', 'Outro', '98765432100').ok, 'isolamento entre famílias');

  // 3. Faturas e fluxo de pagamento
  const inv = A.createInvoice(st, stu.student.id, 250, '2026-12-10', 'Mensalidade 12/2026');
  assert.ok(inv.ok);
  const batch = A.createMonthlyInvoices(st, 'Mensalidade 01/2027', '2027-01-10');
  assert.equal(batch.length, 1, 'lote cria 1 fatura para o aluno ativo');
  const zero = A.createInvoice(st, stu.student.id, 0, '2026-12-10', 'Zero');
  assert.ok(!A.getPixForInvoice(st, zero.invoice.id, mom.parent.id).ok, 'fatura R$ 0 não gera Pix');
  const pixInv = A.getPixForInvoice(st, inv.invoice.id, mom.parent.id);
  assert.ok(pixInv.ok, pixInv.error);
  assert.equal(parseTLV(pixInv.code)['54'], '250.00');
  assert.ok(!A.getPixForInvoice(st, inv.invoice.id, dad2.parent.id).ok, 'outro pai não gera Pix da fatura');
  // copiar o Pix nunca marca como pago: o status só muda por reportPayment/confirmPayment
  assert.equal(inv.invoice.status, 'pendente');
  const rep = A.reportPayment(st, inv.invoice.id, mom.parent.id);
  assert.ok(rep.ok && rep.invoice.status === 'aguardando', 'Já paguei -> Aguardando confirmação');
  assert.ok(!A.confirmPayment(st, zero.invoice.id).ok, 'não confirma fatura pendente');
  const conf = A.confirmPayment(st, inv.invoice.id);
  assert.ok(conf.ok && conf.invoice.status === 'pago', 'admin confirma -> Pago');
  // caminho "Não recebi"
  const inv2 = A.createInvoice(st, stu.student.id, 100, '2026-12-10', 'Extra');
  A.reportPayment(st, inv2.invoice.id, mom.parent.id);
  assert.ok(A.rejectPayment(st, inv2.invoice.id).ok);
  assert.equal(inv2.invoice.status, 'pendente');

  // 4. UI (skills frontend-design / ui-ux-pro-max / webapp-testing):
  //    sem emoji como ícone, faixa de indicadores, filtro, foco visível,
  //    movimento reduzido, alvos de 44px, erro junto ao campo e Voltar.
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const ui = fs.readFileSync(path.join(root, 'ui.js'), 'utf8');
  assert.ok(!/[👁🙈⚠🚌]/.test(html + ui), 'nenhum emoji usado como ícone na interface');
  assert.ok(html.includes('id="admin-stats"'), 'faixa de indicadores do admin presente');
  assert.ok(ui.includes('renderAdminStats'), 'indicadores renderizados (total, pendentes, aguardando, pagas)');
  assert.ok(html.includes('id="student-filter"'), 'filtro de alunos presente');
  assert.ok(/:focus-visible/.test(css), 'foco visível no teclado');
  assert.ok(/prefers-reduced-motion/.test(css), 'respeita prefers-reduced-motion');
  assert.ok(/min-height:\s*44px/.test(css), 'alvos de toque de no mínimo 44px');
  assert.ok(ui.includes('function fieldError') && ui.includes('function submitForm') && ui.includes('function withBusy'), 'erro junto ao campo e botão com carregamento');
  assert.ok(html.includes('id="back-home-admin-setup"') && html.includes('id="back-home-admin-login"') && html.includes('id="back-home-parent"'), 'botão Voltar nas telas de login');
  // decisões aprovadas pelo usuário NÃO mudam
  assert.ok(/#1d4ed8/.test(css) && /#eab308/.test(css), 'cores azul e amarelo mantidas');
  assert.ok(html.includes('assets/educas-transportes.jpg') || css.includes('educas-transportes.jpg'), 'imagem EDUCAS na página inicial');

  // 5. Skills desta rodada: motion/gsap, onboarding, copy, seo/schema, brand/tokens
  assert.ok(/--color-primary:\s*var\(--blue-700\)/.test(css) && /--button-bg:/.test(css), 'tokens em 3 camadas (primitivo/semantico/componente)');
  assert.ok(!/#f59e0b/.test(css + ui), 'sem laranja fora da marca');
  assert.ok(/@keyframes panel-in/.test(css) && /--ease-entrance/.test(css), 'motion: entrada orquestrada com easing assinatura');
  assert.ok(ui.includes('function animateCount') && ui.includes('prefersReducedMotion'), 'indicadores contando, respeitando movimento reduzido');
  assert.ok(html.includes('id="setup-checklist"') && ui.includes('function renderSetupChecklist'), 'onboarding: checklist de primeiros passos');
  assert.ok(ui.includes('function emptyBox'), 'telas vazias com proximo passo (emptyBox, sem colidir com emptyState do app.js)');
  assert.ok(/<meta name="description"/.test(html) && /property="og:image"/.test(html) && /twitter:card/.test(html), 'meta description + Open Graph/Twitter');
  assert.ok(html.includes('application/ld+json') && html.includes('EDUCAS Transportes'), 'schema JSON-LD da organizacao');
  assert.ok(/rel="icon"/.test(html) && /name="theme-color" content="#1d4ed8"/.test(html), 'favicon e theme-color azul');
  assert.ok(html.includes('Passo 1 de 3'), 'copy direta na primeira configuracao');


  // 6. Regressão 2026-12-22: aparelho SEM cache (primeira visita) não pode
  //    quebrar ao criar/entrar como admin. A colisão emptyState (fábrica de
  //    estado do app.js x tela vazia do ui.js) fazia `state` virar string e
  //    setHasAdmin lançar "Cannot create property 'admin' on string...".
  {
    const vm = require('vm');
    const store = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} });
    const sandbox = {
      console, setTimeout, clearTimeout, Promise, JSON, Math, Date,
      localStorage: store(), sessionStorage: store(),
      document: { addEventListener: () => {}, getElementById: () => null, querySelectorAll: () => [] },
      fetch: () => Promise.reject(new Error('sem rede no teste')),
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    const appSrc = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    vm.runInContext(appSrc + '\n' + ui + `
      ;globalThis.__t = { get state() { return state; }, setHasAdmin, emptyState, emptyBox, applyAdminData };`, sandbox);
    const t = sandbox.__t;
    assert.equal(typeof t.state, 'object', 'state inicial (sem cache) e objeto, nao string HTML');
    assert.ok(t.state.settings && Array.isArray(t.state.students), 'state inicial tem settings e listas');
    t.setHasAdmin(false);
    assert.equal(t.state.admin, null);
    // fluxo pos-criacao do admin com codigo correto (resposta simulada da API):
    t.setHasAdmin(true);
    assert.ok(t.state.admin, 'setHasAdmin(true) nao quebra e marca admin');
    t.applyAdminData({ settings: t.state.settings, parents: [], students: [], contracts: [], invoices: [] });
    assert.ok(Array.isArray(t.state.students), 'applyAdminData funciona no aparelho novo');
    assert.ok(t.emptyBox('Titulo', 'Texto').includes('class="empty"'), 'emptyBox gera a tela vazia');
    assert.equal(typeof t.emptyState(), 'object', 'emptyState continua sendo a fabrica de estado');
  }
  // trava de seguranca do setup continua no servidor (sem codigo em claro aqui)
  const apiSrc = fs.readFileSync(path.join(root, 'functions/api/[[route]].js'), 'utf8');
  assert.ok(apiSrc.includes('SETUP_CODE_HASH') && apiSrc.includes('Código de instalação incorreto'), 'codigo de instalacao obrigatorio no servidor');
  assert.ok(/MIN_PASSWORD\s*=\s*8/.test(apiSrc), 'senha minima de 8 no servidor');

  console.log('TODOS OS TESTES PASSARAM');
  console.log('Exemplo de código Pix:', pix.code);
})().catch((e) => { console.error('FALHA:', e.message); process.exit(1); });
