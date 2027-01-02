// node dev/csp.js  -> writes the Content-Security-Policy into firebase.json. Run again after editing an inline <script>
// or onload="" in an .html page: the browser only runs those whose hash is listed.
const fs = require('fs'), crypto = require('crypto');
const hash = s => `'sha256-${crypto.createHash('sha256').update(s.replace(/\r\n/g, '\n'), 'utf8').digest('base64')}'`;
const hashes = new Set();
for(const page of fs.readdirSync('.').filter(f => f.endsWith('.html') && !f.startsWith('zz'))){
  const html = fs.readFileSync(page, 'utf8').replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?-->/g, '');
  for(const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) hashes.add(hash(m[1]));
  for(const m of html.matchAll(/\son[a-z]+="([^"]*)"/g)) hashes.add(hash(m[1]));
}
const cdn = 'https://www.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net';
const policy = [
  "default-src 'self'",
  `script-src 'self' ${cdn} 'unsafe-hashes' ${[...hashes].join(' ')}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' data: blob: https://*.googleapis.com ${cdn}`,
  "worker-src 'self' blob: https://cdnjs.cloudflare.com",
  "frame-src 'self' blob: data:",   // data: = the PDF attachment preview
  "object-src 'self' data: blob:", "base-uri 'self'", "form-action 'self'"
].join('; ');
// Enforced. To go back to only reporting, rename the key to ...-Report-Only AND change index.html too (the service
// worker keeps a page's old headers while the file itself is unchanged).
const line = `          { "key": "Content-Security-Policy", "value": "${policy}" },`;
const json = fs.readFileSync('firebase.json', 'utf8');
const old = /^.*"Content-Security-Policy(-Report-Only)?".*$/m;
fs.writeFileSync('firebase.json', old.test(json) ? json.replace(old, () => line) : json.replace(/^.*"X-Content-Type-Options".*$/m, m => line + '\n' + m));
JSON.parse(fs.readFileSync('firebase.json', 'utf8'));
console.log(`${hashes.size} inline hashes, policy ${policy.length} characters`);
