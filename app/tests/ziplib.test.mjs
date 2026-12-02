import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeZip, extractZip, listZip, verifyZip, readEntry, crc32, safeEntryName } from '../scripts/ziplib.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ziplib-'));

test('CRC32 표준 값', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('왕복: 한글 이름·NFD 이름은 NFC 로 저장되고 내용이 같다', () => {
  const d = tmp();
  const nfd = '한글폴더/가나다.txt'.normalize('NFD');
  const big = Buffer.alloc(100000, 'abc');
  const z = path.join(d, 'a.zip');
  writeZip(z, [
    { name: nfd, data: Buffer.from('안녕 한글') },
    { name: 'app/큰파일.bin', data: big },
    { name: 'app/빈파일.txt', data: Buffer.alloc(0) },
    { name: 'run.command', data: Buffer.from('#!/bin/bash\n'), mode: 0o755 },
  ]);
  const list = listZip(z);
  for (const e of list) { assert.equal(e.name, e.name.normalize('NFC')); assert.equal(e.utf8Flag, true); }
  assert.ok(list.some((e) => e.name === '한글폴더/가나다.txt'.normalize('NFC')));
  assert.equal(verifyZip(z).length, 4);
  const out = path.join(d, 'out');
  extractZip(z, out);
  assert.equal(fs.readFileSync(path.join(out, '한글폴더/가나다.txt'.normalize('NFC')), 'utf8'), '안녕 한글');
  assert.ok(fs.readFileSync(path.join(out, 'app/큰파일.bin')).equals(big));
  assert.equal(fs.statSync(path.join(out, 'app/빈파일.txt')).size, 0);
  if (process.platform !== 'win32') assert.ok(fs.statSync(path.join(out, 'run.command')).mode & 0o100, '실행 권한 유지'); // 윈도우에는 실행 권한이 없다
  assert.equal(readEntry(z, list[0]).toString(), '안녕 한글');
});

test('ditto/unzip 같은 다른 도구로도 풀린다 (맥)', { skip: process.platform !== 'darwin' }, async () => {
  const { spawnSync } = await import('node:child_process');
  const d = tmp();
  const z = path.join(d, 'a.zip');
  writeZip(z, [{ name: '폴더/한글.txt'.normalize('NFD'), data: Buffer.from('hi') }]);
  const r = spawnSync('ditto', ['-x', '-k', z, path.join(d, 'o')]);
  assert.equal(r.status, 0);
  assert.equal(fs.readFileSync(path.join(d, 'o', '폴더', '한글.txt'.normalize('NFC')), 'utf8') , 'hi');
});

function evilZip(d, evilName) {
  const z = path.join(d, 'evil.zip');
  const marker = 'a'.repeat(evilName.length);
  writeZip(z, [{ name: marker, data: Buffer.from('x') }]);
  const buf = fs.readFileSync(z);
  fs.writeFileSync(z, Buffer.from(buf.toString('latin1').split(marker).join(evilName), 'latin1'));
  return z;
}

test('경로 탈출(..)·절대 경로는 거부하고 아무것도 쓰지 않는다', () => {
  for (const evil of ['../x.txt', '/etc/x.txt', 'C:/x.txt', 'a/../../x.txt'.padEnd(13, '/')]) {
    const d = tmp();
    const z = evilZip(d, evil);
    const out = path.join(d, 'out');
    assert.throws(() => extractZip(z, out), /zip|경로|폴더/, evil);
    assert.equal(fs.existsSync(path.join(d, 'x.txt')), false);
  }
});

test('safeEntryName', () => {
  assert.equal(safeEntryName('a\\b/c.txt'), 'a/b/c.txt');
  assert.throws(() => safeEntryName('../a'));
  assert.throws(() => safeEntryName('/a'));
  assert.throws(() => safeEntryName('D:\\a'));
});

test('내용이 망가지면 CRC 로 잡는다', () => {
  const d = tmp();
  const z = path.join(d, 'a.zip');
  writeZip(z, [{ name: 'a.txt', data: Buffer.from('hello world hello world') }]);
  const buf = fs.readFileSync(z);
  buf[30 + 5 + 3] ^= 0xff; // 본문 한 바이트 훼손
  fs.writeFileSync(z, buf);
  assert.throws(() => verifyZip(z));
});

test('zip 이 아닌 파일은 오류', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'x.zip'), 'not a zip at all, just text');
  assert.throws(() => listZip(path.join(d, 'x.zip')), /zip/);
});
