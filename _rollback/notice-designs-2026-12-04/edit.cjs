const fs = require('fs');
module.exports = function edit(path, pairs) {
  let s = fs.readFileSync(path, 'utf8');
  const nl = s.includes('\r\n') ? '\r\n' : '\n';
  for (let [a, b] of pairs) {
    a = a.replace(/\n/g, nl); b = b.replace(/\n/g, nl);
    const n = s.split(a).length - 1;
    if (n !== 1) throw new Error(`${path}: expected 1 got ${n}: ${a.slice(0, 90)}`);
    s = s.replace(a, () => b);
  }
  fs.writeFileSync(path, s);
  console.log('ok', path);
};
