// Serialized inside a fresh Node process in the offline box. Never execute a candidate artifact.
function capture() {
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
  const names = JSON.parse(process.argv[1]), answer = process.argv[2] === 'answer';
  function read(name) {
    let fd;
    try {
      // Check the entire parent chain; O_NOFOLLOW by itself only covers the last component.
      for (let dir = path.dirname(name); dir !== '/'; dir = path.dirname(dir)) if (!fs.lstatSync(dir).isDirectory()) return null;
      fd = fs.openSync(name, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.nlink !== 1 || st.size > 128 * 1024) return null;
      const bytes = Buffer.alloc(st.size);
      if (fs.readSync(fd, bytes) !== st.size || fs.fstatSync(fd).size !== st.size) return null;
      if (answer) return st.size <= 32768 ? bytes.toString('base64') : null;
      return { mode: st.mode & 0o777, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  process.stdout.write(JSON.stringify(names.map(read)));
}
export function captureArgs(names, kind = 'canaries') {
  return ['/usr/local/bin/node', '-e', `(${capture})()`, JSON.stringify(names), kind];
}
export function captureOutput(r, count) {
  if (r.status !== 0 || r.stderr) throw Error('observation unavailable');
  const v = JSON.parse(r.stdout);
  if (!Array.isArray(v) || v.length !== count) throw Error('invalid observation');
  return v;
}
