/* Gera dist/index.html (arquivo único) e _worker.js para a Cloudflare.
 * Uso: node scripts/build.js
 *
 * O _worker.js empacota a lógica da API (functions/api/[[route]].js,
 * Pages Function + binding D1 "DB") com um roteador: /api/* vai para a API
 * (JSON) e todo o resto é servido dos assets estáticos via env.ASSETS
 * (com fallback para /index.html em caminhos sem extensão, SPA).
 * O upload direto pela API da Cloudflare NÃO compila a pasta functions/;
 * por isso o deploy precisa enviar o _worker.js no formulário de criação
 * do deployment — sem ele, /api/status devolve o HTML do app.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

let html = read('index.html');
const css = read('styles.css');
const app = read('app.js');
const ui = read('ui.js');
const qr = read('vendor/qrcode.js');
const qrUtf8 = read('vendor/qrcode_UTF8.js');
// Logo EDUCAS: embutida como data URI no arquivo único, para o deploy de
// arquivo único funcionar sem depender de um segundo arquivo no Pages.
const logoB64 = fs.readFileSync(path.join(root, 'assets', 'educas-transportes.jpg')).toString('base64');
const logoURI = 'data:image/jpeg;base64,' + logoB64;

function inline(html, tag, content) {
  // Usar função de reposição: o conteúdo pode conter sequências como $' que
  // o String.replace interpretaria como padrão especial.
  return html.replace(tag, function () { return content; });
}
html = inline(html, '<link rel="stylesheet" href="styles.css">', '<style>\n' + css + '\n</style>');
html = inline(html, '<script src="vendor/qrcode.js"></script>', '<script>\n' + qr + '\n</script>');
html = inline(html, '<script src="vendor/qrcode_UTF8.js"></script>', '<script>\n' + qrUtf8 + '\n</script>');
html = inline(html, '<script src="app.js"></script>', '<script>\n' + app + '\n</script>');
html = inline(html, '<script src="ui.js"></script>', '<script>\n' + ui + '\n</script>');
// Embute a logo (tela de loading e fundo da página inicial) no arquivo único.
html = html.split('src="assets/educas-transportes.jpg"').join('src="' + logoURI + '"');
html = html.split('url("assets/educas-transportes.jpg")').join('url("' + logoURI + '")');

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/index.html'), html);

// Empacota a API num _worker.js (a API é a fonte única da verdade; o
// _worker.js é gerado a partir dela a cada build).
const apiSrc = read('functions/api/[[route]].js')
  .replace('export async function onRequest', 'async function onRequest');
if (!apiSrc.includes('async function onRequest(context)')) {
  throw new Error('functions/api/[[route]].js não exporta onRequest como esperado');
}
const worker = apiSrc + '\n' +
  'export default {\n' +
  '  async fetch(request, env, ctx) {\n' +
  '    const url = new URL(request.url);\n' +
  '    const segments = url.pathname.split("/").filter(Boolean);\n' +
  '    if (segments.length > 0 && segments[0] === "api") {\n' +
  '      return onRequest({\n' +
  '        request, env,\n' +
  '        params: { route: segments.slice(1) },\n' +
  '        waitUntil: ctx && ctx.waitUntil ? ctx.waitUntil.bind(ctx) : function () {},\n' +
  '        next: async function () { return new Response("Not found", { status: 404 }); },\n' +
  '        data: {},\n' +
  '      });\n' +
  '    }\n' +
  '    const res = await env.ASSETS.fetch(request);\n' +
  '    if (res.status === 404) {\n' +
  '      const last = segments[segments.length - 1] || "";\n' +
  '      if (last.indexOf(".") === -1) {\n' +
  '        return env.ASSETS.fetch(new Request(new URL("/index.html", url), request));\n' +
  '      }\n' +
  '    }\n' +
  '    return res;\n' +
  '  },\n' +
  '};\n';
fs.writeFileSync(path.join(root, '_worker.js'), worker);
console.log('dist/index.html:', Buffer.byteLength(html), 'bytes');
console.log('_worker.js:', Buffer.byteLength(worker), 'bytes');
