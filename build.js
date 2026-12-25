const fs = require('fs');
const path = require('path');

const root = __dirname;
const src = path.join(root, 'src');
const dist = path.join(root, 'dist');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
for (const file of ['index.html', 'styles.css', 'game.js']) {
  fs.copyFileSync(path.join(src, file), path.join(dist, file));
}
console.log('Built static game in dist/');
