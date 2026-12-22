# Recuperação de senha — Transporte Escolar

## Responsável (pai/mãe) esqueceu a senha

O administrador redefine pelo painel: aba **Alunos** → botão
**"Redefinir senha do responsável"** ao lado do aluno. Informe uma senha
temporária de ao menos 8 caracteres e passe para o responsável entrar.
As sessões antigas dele são derrubadas na hora.

## Administrador esqueceu a senha

Não há "esqueci minha senha" para o admin (de propósito: é a conta que
controla tudo). A recuperação é manual, direto no banco D1
`transporte-escolar`, feita por quem tem acesso à conta Cloudflare:

1. Gere um hash PBKDF2-SHA256 (100 mil iterações, salt de 16 bytes) da nova
   senha, no formato `pbkdf2$100000$<salt em base64>$<hash em base64>`
   (o mesmo formato de `hashPassword` em `functions/api/[[route]].js`).
2. No painel da Cloudflare → D1 → `transporte-escolar` → Console, rode:

   ```sql
   UPDATE admin SET password_hash = '<hash gerado>' WHERE id = 1;
   DELETE FROM sessions WHERE role = 'admin';
   ```

3. Entre no painel com o usuário de sempre e a nova senha, e troque a senha
   em Configurações para uma definitiva.

Nunca guarde a senha nem o hash em arquivo do repositório. Guarde a senha do
administrador num gerenciador de senhas.
