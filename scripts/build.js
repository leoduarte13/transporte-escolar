/* Gera dist/index.html (arquivo único) e worker.js para a Cloudflare.
 * Uso: node scripts/build.js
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

const worker = 'const HTML = ' + JSON.stringify(html) + ';\n' +
  'export default {\n' +
  '  async fetch(request) {\n' +
  '    return new Response(HTML, { headers: { "content-type": "text/html;charset=utf-8", "cache-control": "no-cache" } });\n' +
  '  }\n' +
  '};\n';
fs.writeFileSync(path.join(root, 'worker.js'), worker);
console.log('dist/index.html:', Buffer.byteLength(html), 'bytes');
console.log('worker.js:', Buffer.byteLength(worker), 'bytes');
