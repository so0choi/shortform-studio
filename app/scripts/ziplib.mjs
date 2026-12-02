// 아주 작은 zip 읽기·쓰기 도구. Node 내장 모듈만 쓴다 (npm 부품 없음).
// 읽기: 중앙 디렉터리 해석 · inflateRaw · CRC32 확인 · UTF-8 이름 · 이름을 NFC 로 통일 · 절대경로/.. 거부
// 쓰기: UTF-8 플래그 · NFC 이름 · 유닉스 권한(실행 권한 유지)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// ── CRC32 (표를 직접 만든다) ──
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf, start = 0) {
  let c = (start ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;

// 이름을 안전한 상대 경로로 바꾼다. 위험하면 오류.
export function safeEntryName(raw) {
  let name = String(raw).normalize('NFC').replace(/\\/g, '/');
  if (name.includes('\0')) throw new Error(`zip 안의 이름이 이상해요: ${JSON.stringify(raw)}`);
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) throw new Error(`zip 안에 절대 경로가 있어요: ${raw}`);
  const parts = name.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.includes('..')) throw new Error(`zip 안에 상위 폴더(..) 경로가 있어요: ${raw}`);
  return parts.join('/') + (name.endsWith('/') && parts.length ? '/' : '');
}

function readExact(fd, length, position) {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const n = fs.readSync(fd, buf, done, length - done, position + done);
    if (n <= 0) throw new Error('zip 파일이 중간에 끊겼어요');
    done += n;
  }
  return buf;
}

// zip 의 목록(중앙 디렉터리)을 읽는다
export function listZip(file) {
  const fd = fs.openSync(file, 'r');
  try {
    return parseCentral(fd, fs.fstatSync(fd).size);
  } finally {
    fs.closeSync(fd);
  }
}

function parseCentral(fd, size) {
  const tailLen = Math.min(size, 22 + 0xffff);
  const tail = readExact(fd, tailLen, size - tailLen);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === SIG_END) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip 파일이 아니거나 망가졌어요');
  const total = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOffset = tail.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error('너무 큰 zip(zip64)은 지원하지 않아요');
  const cd = readExact(fd, cdSize, cdOffset);
  const entries = [];
  let p = 0;
  for (let i = 0; i < total; i++) {
    if (cd.readUInt32LE(p) !== SIG_CENTRAL) throw new Error('zip 목록이 망가졌어요');
    const madeBy = cd.readUInt16LE(p + 4);
    const flags = cd.readUInt16LE(p + 8);
    const method = cd.readUInt16LE(p + 10);
    const crc = cd.readUInt32LE(p + 16);
    const csize = cd.readUInt32LE(p + 20);
    const usize = cd.readUInt32LE(p + 24);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const external = cd.readUInt32LE(p + 38);
    const offset = cd.readUInt32LE(p + 42);
    const rawName = cd.subarray(p + 46, p + 46 + nameLen);
    // 플래그가 없어도 요즘 zip 은 거의 UTF-8 이다. 그대로 UTF-8 로 읽는다.
    const name = rawName.toString('utf8');
    const unixMode = (madeBy >> 8) === 3 ? (external >>> 16) & 0xffff : 0;
    entries.push({
      name,
      safeName: safeEntryName(name),
      utf8Flag: (flags & 0x800) !== 0,
      encrypted: (flags & 1) !== 0,
      method, crc, csize, size: usize, offset, unixMode,
      isDir: name.endsWith('/'),
      isSymlink: (unixMode & 0o170000) === 0o120000,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function entryData(fd, e) {
  if (e.encrypted) throw new Error(`암호가 걸린 zip 은 지원하지 않아요: ${e.name}`);
  const lh = readExact(fd, 30, e.offset);
  if (lh.readUInt32LE(0) !== SIG_LOCAL) throw new Error(`zip 안의 파일 위치가 이상해요: ${e.name}`);
  const start = e.offset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
  const comp = readExact(fd, e.csize, start);
  let data;
  if (e.method === 0) data = comp;
  else if (e.method === 8) data = zlib.inflateRawSync(comp);
  else throw new Error(`지원하지 않는 압축 방식이에요(${e.method}): ${e.name}`);
  if (data.length !== e.size) throw new Error(`크기가 맞지 않아요: ${e.name}`);
  if (crc32(data) !== e.crc) throw new Error(`내용이 망가졌어요(CRC 불일치): ${e.name}`);
  return data;
}

// 한 파일의 내용을 꺼낸다 (확인 포함)
export function readEntry(file, entry) {
  const fd = fs.openSync(file, 'r');
  try { return entryData(fd, entry); } finally { fs.closeSync(fd); }
}

// zip 전체를 검사한다: 모든 파일의 CRC·크기를 확인하고 목록을 돌려준다
export function verifyZip(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const entries = parseCentral(fd, fs.fstatSync(fd).size);
    for (const e of entries) if (!e.isDir) entryData(fd, e);
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

// 폴더로 푼다. 목적지 밖으로 나가는 경로는 거부한다. 풀린 파일 이름 목록을 돌려준다.
export function extractZip(file, destDir, { filter } = {}) {
  const dest = path.resolve(destDir);
  const fd = fs.openSync(file, 'r');
  const written = [];
  try {
    const entries = parseCentral(fd, fs.fstatSync(fd).size);
    for (const e of entries) {
      if (e.isSymlink) throw new Error(`바로가기(심볼릭 링크)는 풀지 않아요: ${e.name}`);
      const rel = e.safeName;
      if (!rel) continue;
      if (filter && !filter(rel)) continue;
      const out = path.resolve(dest, ...rel.split('/'));
      if (out !== dest && !out.startsWith(dest + path.sep)) throw new Error(`목적지 밖으로 나가는 경로예요: ${e.name}`);
      if (e.isDir) { fs.mkdirSync(out, { recursive: true }); continue; }
      const data = entryData(fd, e);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, data);
      if (e.unixMode) { try { fs.chmodSync(out, (e.unixMode & 0o777) | 0o600); } catch {} }
      written.push(rel);
    }
  } finally {
    fs.closeSync(fd);
  }
  return written;
}

// ── 쓰기 ──
function dosDateTime(d) {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

// entries: [{ name, data?: Buffer, file?: 경로, mode?: 8진수 권한 }]  — 이름은 NFC 로 저장한다
export function writeZip(outFile, entries) {
  const names = new Set();
  const fd = fs.openSync(outFile, 'w');
  let pos = 0;
  const central = [];
  const put = (buf) => { fs.writeSync(fd, buf); pos += buf.length; };
  try {
    for (const e of entries) {
      const name = safeEntryName(e.name);
      if (!name || name.endsWith('/')) continue;
      if (names.has(name)) throw new Error(`zip 에 같은 이름이 두 번 들어가요: ${name}`);
      names.add(name);
      const data = e.data ?? fs.readFileSync(e.file);
      const mtime = e.mtime ?? (e.file ? fs.statSync(e.file).mtime : new Date());
      const mode = e.mode ?? (e.file ? fs.statSync(e.file).mode & 0o777 : 0o644);
      const crc = crc32(data);
      let method = 8;
      let comp = data.length ? zlib.deflateRawSync(data, { level: 6 }) : Buffer.alloc(0);
      if (!data.length || comp.length >= data.length) { method = 0; comp = data; }
      const nameBuf = Buffer.from(name, 'utf8');
      const { time, date } = dosDateTime(mtime);
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(SIG_LOCAL, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(method, 8);
      lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14);
      lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
      const offset = pos;
      if (offset > 0xfffffff0 || comp.length > 0xfffffff0) throw new Error('zip 이 너무 커요(4GB 미만만 지원)');
      put(lh); put(nameBuf); put(comp);
      central.push({ nameBuf, method, time, date, crc, csize: comp.length, size: data.length, offset, mode });
    }
    const cdStart = pos;
    for (const c of central) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(SIG_CENTRAL, 0); h.writeUInt16LE((3 << 8) | 20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x800, 8);
      h.writeUInt16LE(c.method, 10); h.writeUInt16LE(c.time, 12); h.writeUInt16LE(c.date, 14); h.writeUInt32LE(c.crc, 16);
      h.writeUInt32LE(c.csize, 20); h.writeUInt32LE(c.size, 24); h.writeUInt16LE(c.nameBuf.length, 28);
      h.writeUInt32LE((((0o100000 | (c.mode & 0o777)) << 16) >>> 0), 38); h.writeUInt32LE(c.offset, 42);
      put(h); put(c.nameBuf);
    }
    const cdSize = pos - cdStart;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(SIG_END, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(cdStart, 16);
    put(end);
  } finally {
    fs.closeSync(fd);
  }
  return central.length;
}
