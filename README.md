# Transporte Escolar

App de gerenciamento de alunos de transporte escolar, reconstruído como projeto
próprio e independente, com backend compartilhado na Cloudflare (Pages Functions + D1).

## Backend compartilhado

- Os dados ficam no banco D1 `transporte-escolar` (tabelas settings, admin, parents,
  students, contracts, invoices, sessions) e são os mesmos em qualquer aparelho:
  o admin e os pais veem os mesmos alunos, contratos e faturas.
- API em `functions/api/[[route]].js` (21 endpoints, `GET /api/status` para checar).
  O upload direto pela API da Cloudflare não compila a pasta `functions/`:
  `node scripts/build.js` empacota a API num `_worker.js` na raiz, e o deploy
  envia esse `_worker.js` no formulário de criação do deployment (ele roteia
  `/api/*` para a API e o resto para os assets via `env.ASSETS`).
- Senhas com PBKDF2-SHA256 e sessões com token (30 dias). Pais veem só os
  próprios filhos.

## O que o app faz

- **Página inicial:** só o formulário "Entrar como administrador". Embaixo, separado
  por uma linha, apenas o texto "Entrar como responsável" — só ao clicar nele abre
  a página de credenciais do responsável. Não há caminho de volta ao admin dentro
  da Área dos Pais. As telas de login têm botão "Voltar" para a página inicial.
- **Login e senha de verdade nos dois lados:** o administrador cria usuário/senha na
  primeira entrada e pode trocar depois (Configurações); o responsável cria conta
  com telefone ou CPF + senha. Todos os campos de senha têm botão de olho
  (mostrar/ocultar).
- **Cadastro de aluno só pelos pais:** os responsáveis cadastram os próprios filhos
  na Área dos Pais. No admin só aparecem as informações, com busca, edição
  completa e exclusão.
- **Contratos:** o admin cria o contrato; o responsável assina desenhando à mão
  (canvas, dedo ou mouse, como caneta), com botão limpar e bloqueio de assinatura
  em branco. A assinatura aparece no contrato assinado.
- **Faturas:** o admin cria fatura avulsa ou gera mensalidades em lote. Cobrança de
  R$ 0,00 não gera código Pix.
- **Pix:** QR Code e código copia e cola no formato BR Code/EMV válido, com o valor
  já preenchido (campo 54) sempre que a cobrança tem valor. Chave Pix configurável
  em Configurações (CPF/CNPJ/telefone com +55/e-mail), com validação e aviso quando
  a chave está errada. Pagar só com a chave é Pix manual e pede o valor na mão —
  isso está avisado na tela.
- **"Pago" só com pagamento de verdade:** copiar o Pix nunca marca como pago. O
  responsável toca em "Já paguei no banco" e a fatura fica "Aguardando
  confirmação". Só vira "Pago" quando o administrador confere o extrato e toca em
  "Confirmar recebimento" (ou "Não recebi", para voltar a pendente). Não há
  confirmação automática do banco sem gateway de pagamento.
- **Identidade EDUCAS Transportes:** a logo (`assets/educas-transportes.jpg`)
  cobre a página inicial toda como fundo, com um véu leve por cima e o painel de
  login branco centralizado e bem encaixado. Cores do projeto: azul e amarelo.
  Sem ícone de ônibus na página inicial.

## Como rodar

```bash
node scripts/build.js    # gera dist/index.html (arquivo único)
node test/test.js        # lógica: Pix (BR Code/CRC16), logins, contratos, faturas
```

## Publicação

- GitHub: https://github.com/leoduarte13/transporte-escolar
- Cloudflare Pages: projeto `transporte-escolar`, https://transporte-escolar-4r4.pages.dev
  (assets estáticos + Pages Functions em `functions/` + binding D1 `DB`).

## Licença

Uso pessoal do responsável pelo transporte escolar.

### Alerta de deploy (2026-12-14)

No direct upload, `upsert-hashes` registra os hashes mesmo se o conteúdo
nunca foi enviado — o site responde HTTP 500 nos assets e check-missing
retorna vazio. Antes do phase2, confirme que o upload subiu os arquivos
novos (successful_key_count) e que `missing.json` é da rodada atual,
nunca reaproveitado de deploy anterior.
