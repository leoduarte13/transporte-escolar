# Transporte Escolar

App de gerenciamento de alunos de transporte escolar, reconstruído como projeto
próprio e independente (arquivos estáticos, sem backend).

## O que o app faz

- **Página inicial:** só o formulário "Entrar como administrador". Embaixo, separado
  por uma linha, apenas o texto "Entrar como responsável" — só ao clicar nele abre
  a página de credenciais do responsável. Não há caminho de volta ao admin dentro
  da Área dos Pais.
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
  aparece como tela de loading centralizada e contida em fundo limpo (branco,
  com detalhes amarelo e preto), com indicador de carregamento discreto — some
  sozinha após carregar, ou ao tocar. Na página inicial, a logo aparece como
  banner contido no topo, acima do cartão branco de login; nunca vai atrás do
  texto. No celular e no PC a imagem aparece inteira, sem cortar, esticar ou
  distorcer. O build embute a imagem no `dist/index.html` como data URI.

## Como rodar

É um app estático. Basta servir a pasta (por exemplo, `python3 -m http.server`)
e abrir `index.html`. Os dados ficam salvos no navegador (localStorage) — esta
versão começa do zero, sem migrar os dados do app anterior.

## Testes

```bash
node test/test.js        # lógica: Pix (BR Code/CRC16), logins, contratos, faturas
```

## Publicação

- GitHub: https://github.com/leoduarte13/transporte-escolar
- Cloudflare: projeto `transporte-escolar` (Worker servindo `dist/index.html`).

## Licença

Uso pessoal do responsável pelo transporte escolar.
