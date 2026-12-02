import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { syncGuideFiles, SYNC_FILE } from '../lib/guideSync.ts';

const sha = (s) => createHash('sha256').update(s).digest('hex');
function setup(files) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'guides-'));
  const src = path.join(base, 'src'); const dst = path.join(base, 'dst');
  fs.mkdirSync(src); fs.mkdirSync(dst);
  for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(src, n), c);
  return { src, dst, rec: () => JSON.parse(fs.readFileSync(path.join(dst, SYNC_FILE), 'utf8')), read: (n) => fs.readFileSync(path.join(dst, n), 'utf8') };
}

test('대상 없음 → 복사하고 기록', async () => {
  const t = setup({ '01_기획안.md': 'v1' });
  const r = await syncGuideFiles(t.src, t.dst);
  assert.deepEqual(r.copied, ['01_기획안.md']);
  assert.equal(t.read('01_기획안.md'), 'v1');
  assert.equal(t.rec()['01_기획안.md'], sha('v1'));
});
test('원본이 안 바뀜 → 아무것도 안 함', async () => {
  const t = setup({ 'a.md': 'v1' });
  await syncGuideFiles(t.src, t.dst);
  const before = fs.statSync(path.join(t.dst, 'a.md')).mtimeMs;
  const r = await syncGuideFiles(t.src, t.dst);
  assert.deepEqual(r.same, ['a.md']); assert.deepEqual(r.copied, []);
  assert.equal(fs.statSync(path.join(t.dst, 'a.md')).mtimeMs, before);
});
test('강사가 바꿈 + 수강생은 안 고침 → 덮어쓰고 기록', async () => {
  const t = setup({ 'a.md': 'v1' });
  await syncGuideFiles(t.src, t.dst);
  fs.writeFileSync(path.join(t.src, 'a.md'), 'v2');
  const r = await syncGuideFiles(t.src, t.dst);
  assert.deepEqual(r.copied, ['a.md']);
  assert.equal(t.read('a.md'), 'v2'); assert.equal(t.rec()['a.md'], sha('v2'));
});
test('수강생이 고침 → 원본이 바뀌어도 수강생 파일 유지', async () => {
  const t = setup({ 'a.md': 'v1' });
  await syncGuideFiles(t.src, t.dst);
  fs.writeFileSync(path.join(t.dst, 'a.md'), '내가 고친 것');
  fs.writeFileSync(path.join(t.src, 'a.md'), 'v2');
  const r = await syncGuideFiles(t.src, t.dst);
  assert.deepEqual(r.kept, ['a.md']);
  assert.equal(t.read('a.md'), '내가 고친 것');
  assert.equal(t.rec()['a.md'], sha('v1')); // 기록은 그대로
});
test('수강생이 고쳤고 원본은 안 바뀜 → 유지', async () => {
  const t = setup({ 'a.md': 'v1' });
  await syncGuideFiles(t.src, t.dst);
  fs.writeFileSync(path.join(t.dst, 'a.md'), '내가 고친 것');
  await syncGuideFiles(t.src, t.dst);
  assert.equal(t.read('a.md'), '내가 고친 것');
});
test('기록이 아직 없음(기존 설치) → 원본으로 덮어쓰고 기록', async () => {
  const t = setup({ 'a.md': 'new' });
  fs.writeFileSync(path.join(t.dst, 'a.md'), 'old install');
  const r = await syncGuideFiles(t.src, t.dst);
  assert.deepEqual(r.copied, ['a.md']);
  assert.equal(t.read('a.md'), 'new'); assert.equal(t.rec()['a.md'], sha('new'));
});
test('iCloud 로 비워진 원본(skip)은 건너뛴다', async () => {
  const t = setup({ 'a.md': 'v1', 'b.md': 'v1' });
  const r = await syncGuideFiles(t.src, t.dst, (p) => p.endsWith('b.md'));
  assert.deepEqual(r.copied, ['a.md']);
  assert.equal(fs.existsSync(path.join(t.dst, 'b.md')), false);
});
test('.md 가 아닌 파일은 복사하지 않는다', async () => {
  const t = setup({ 'a.md': 'v1', 'x.txt': 'no' });
  await syncGuideFiles(t.src, t.dst);
  assert.equal(fs.existsSync(path.join(t.dst, 'x.txt')), false);
});
