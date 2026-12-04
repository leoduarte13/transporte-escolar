/* Testes do Transporte Escolar (Node) — roda com: node test/test.js */
const assert = require('assert');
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

  console.log('TODOS OS TESTES PASSARAM');
  console.log('Exemplo de código Pix:', pix.code);
})().catch((e) => { console.error('FALHA:', e.message); process.exit(1); });
