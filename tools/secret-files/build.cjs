const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '../..');
const pkg = path.join(__dirname, 'node_modules/@toast-ui/editor');
let source = fs.readFileSync(path.join(pkg, 'dist/esm/index.js'), 'utf8');
// Upstream embeds DOMPurify 2.3.3 even in its ESM distribution: an npm
// override alone DOES NOT replace it. Remove the embedded copy explicitly.
const start = source.indexOf('/*! @license DOMPurify 2.3.3');
const marker = 'var purify = createDOMPurify();';
const end = source.indexOf(marker, start);
if (start < 0 || end < start || source.indexOf(marker, end + marker.length) !== -1) {
  throw new Error('Upstream sanitizer layout changed; review before rebuilding.');
}
source = source.slice(0, start) + "import purify from 'dompurify';\n" + source.slice(end + marker.length);
source += '\nwindow.toastui = window.toastui || {}; window.toastui.Editor = ToastUIEditor;\n';
const out = path.join(root, 'docs/vendor/toast-ui');
esbuild.buildSync({
  stdin: { contents: source, resolveDir: __dirname, sourcefile: 'toastui-editor-patched.js' },
  bundle: true, minify: true, format: 'iife', platform: 'browser',
  outfile: path.join(out, 'toastui-editor.js'), legalComments: 'eof',
});
fs.copyFileSync(path.join(pkg, 'dist/toastui-editor.css'), path.join(out, 'toastui-editor.css'));
fs.copyFileSync(path.join(__dirname, 'node_modules/dompurify/LICENSE'), path.join(out, 'DOMPurify-LICENSE'));
const lock = JSON.parse(fs.readFileSync(path.join(__dirname, 'package-lock.json'), 'utf8'));
const notices = [];
for (const [relative, info] of Object.entries(lock.packages)) {
  if (!relative || info.dev) continue;
  const directory = path.join(__dirname, relative);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
  const licenses = fs.readdirSync(directory).filter(name => /^(license|copying)(\.|$)/i.test(name));
  const text = licenses.map(name => fs.readFileSync(path.join(directory, name), 'utf8')).join('\n');
  notices.push(`${manifest.name}@${manifest.version}\n${text || `License: ${manifest.license}; see upstream package.`}`);
}
fs.writeFileSync(path.join(out, 'THIRD-PARTY-LICENSES.txt'), notices.join('\n\n' + '='.repeat(72) + '\n\n') + '\n');
