// 캡컷 프로젝트 내용이 예전 파이썬(pycapcut) 결과와 같은지 본다.
// fixtures/capcut/*.json 은 scripts/capcut_export.py + pycapcut 0.0.4 로 만든 기준 결과다 (프로젝트 폴더는 /D 로 바꿔 둠).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildDraft, usableReference, parseDraftPath } from '../lib/capcutDraft.ts';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/capcut/${name}.json`, import.meta.url), 'utf-8'));

// 실행할 때마다 달라지는 값(아이디)을 나온 순서대로 #1, #2 … 로 바꾸고, 자막 내용(글자로 된 JSON)은 풀어서 비교한다
function normalize(value) {
  const seen = new Map();
  const text = JSON.stringify(value, (key, v) => (key === 'content' && typeof v === 'string' ? JSON.parse(v) : v));
  return JSON.parse(
    text.replace(/"([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/g, (_, id) => {
      if (!seen.has(id)) seen.set(id, `"#${seen.size + 1}"`);
      return seen.get(id);
    })
  );
}

const NOW = 1796612021;
const clipOf = (file, sec, extra = {}) => ({ path: `/D/materials/${file}`, width: 1080, height: 1920, fileSec: sec, usableSec: sec - 0.04, volume: 1.0, ...extra });

test('영상 하나 + 자막 두 줄: 파이썬 결과와 같다', () => {
  const made = buildDraft({
    name: 'ref_simple', dir: '/D', width: 1080, height: 1920, now: NOW,
    clips: [clipOf('video.mp4', 6)], totalSec: 5.96,
    subs: [{ start: 0.2, end: 2.0, text: '첫 번째 자막' }, { start: 2.0, end: 4.5, text: '두 번째' }],
  });
  assert.deepEqual(normalize(made.content), normalize(fixture('simple.content')));
  assert.deepEqual(normalize(made.meta), normalize({ ...fixture('simple.meta'), draft_materials: fixture('simple.meta').draft_materials.map((g) => (g.type === 0 ? { ...g, value: g.value.map((e) => ({ ...e, create_time: NOW, import_time: NOW, import_time_ms: NOW * 1e6 })) } : g)) }));
  assert.deepEqual(made.counts, { video: 1, subs: 2, narration: 0 });
  assert.equal(made.durationSec, 5.96);
});

test('나레이션 릴스(컷 두 개 + 나레이션 + 자막): 파이썬 결과와 같다', () => {
  const made = buildDraft({
    name: 'ref_cuts', dir: '/D', width: 1080, height: 1920, now: NOW,
    clips: [clipOf('cut01.mp4', 3, { wantSec: 3, volume: 0.0 }), clipOf('cut02.mp4', 3, { wantSec: 3, volume: 0.0 })],
    narration: { path: '/D/materials/narration.wav', fileSec: 6, usableSec: 5.96 },
    totalSec: 5.96,
    subs: [{ start: 0.2, end: 2.0, text: '첫 번째 자막' }],
  });
  const want = fixture('cuts.meta');
  for (const g of want.draft_materials) for (const e of g.value) Object.assign(e, { create_time: NOW, import_time: NOW, import_time_ms: NOW * 1e6 });
  assert.deepEqual(normalize(made.content), normalize(fixture('cuts.content')));
  assert.deepEqual(normalize(made.meta), normalize(want));
  assert.deepEqual(made.counts, { video: 2, subs: 1, narration: 1 });
});

test('소재와 등록 목록이 같은 아이디로 이어진다', () => {
  const made = buildDraft({ name: 'x', dir: '/D', width: 1080, height: 1920, clips: [clipOf('video.mp4', 6)], totalSec: 5.96, subs: [] });
  const video = made.content.materials.videos[0];
  const entry = made.meta.draft_materials.find((g) => g.type === 0).value[0];
  assert.equal(entry.id, video.local_material_id);
  assert.equal(made.content.tracks[0].segments[0].material_id, video.id);
  assert.equal(made.content.tracks.length, 1); // 자막이 없으면 자막 트랙도 없다
});

test('자막: 겹치면 뒤로 밀고, 영상보다 길면 자르고, 너무 짧으면 뺀다', () => {
  const made = buildDraft({
    name: 'x', dir: '/D', width: 1080, height: 1920, clips: [clipOf('video.mp4', 6)], totalSec: 5.96,
    subs: [{ start: 0, end: 2, text: 'a' }, { start: 1.5, end: 3, text: 'b' }, { start: 3, end: 3.01, text: 'c' }, { start: 5, end: 9, text: 'd' }, { start: 7, end: 8, text: 'e' }],
  });
  const ranges = made.content.tracks[1].segments.map((s) => [s.target_timerange.start, s.target_timerange.duration]);
  assert.deepEqual(ranges, [[0, 2000000], [2000000, 1000000], [5000000, 960000]]);
  assert.equal(made.content.duration, 5960000);
});

test('기존 캡컷 프로젝트가 있으면 버전·플랫폼을 빌려 온다', () => {
  const reference = { platform: { os: 'mac', app_version: '9.8.0' }, last_modified_platform: { os: 'mac' }, new_version: '195.0.0', name: '남의 이름', duration: 1, function_assistant_info: { a: 1 } };
  const made = buildDraft({ name: '내 이름', dir: '/D', width: 1080, height: 1920, clips: [clipOf('video.mp4', 6)], totalSec: 5.96, subs: [], reference });
  assert.equal(made.content.platform.os, 'mac');
  assert.equal(made.content.new_version, '195.0.0');
  assert.deepEqual(made.content.function_assistant_info, { a: 1 });
  assert.equal(made.content.name, '내 이름');
  assert.equal(made.content.duration, 5960000);
  assert.equal(usableReference(reference), true);
  assert.equal(usableReference({ name: 'x' }), false);
  assert.equal(usableReference(null), false);
});

test('윈도우 경로에서도 파일 이름만 뽑는다', () => {
  const made = buildDraft({ name: 'x', dir: 'C:\\D', width: 1080, height: 1920, clips: [{ ...clipOf('v', 6), path: 'C:\\D\\materials\\video.mp4' }], totalSec: 5.96, subs: [] });
  assert.equal(made.content.materials.videos[0].material_name, 'video.mp4');
});

test('캡컷 설정 파일에서 프로젝트 폴더 위치를 읽는다', () => {
  const mac = '[General]\ncurrentCachePath=/Users/sy/Movies/CapCut/User Data/Cache\ncurrentCustomDraftPath=/Users/sy/Movies/CapCut/User Data/Projects/com.lveditor.draft\ncustomMaterialPath=/x\n';
  assert.equal(parseDraftPath(mac), '/Users/sy/Movies/CapCut/User Data/Projects/com.lveditor.draft');
  assert.equal(parseDraftPath('[General]\r\ncurrentCustomDraftPath=D:/CapCut Drafts\r\n'), 'D:/CapCut Drafts');
  assert.equal(parseDraftPath('currentCustomDraftPath=D:\\\\\\xc601\\xc0c1\\\\draft\n'), 'D:\\영상\\draft'); // Qt 형식: 역슬래시는 두 번, 한글은 \\xNNNN
  assert.equal(parseDraftPath('currentCustomDraftPath="D:/a, b/draft"\n'), 'D:/a, b/draft');
  assert.equal(parseDraftPath('currentCustomDraftPath=D:/영상/draft\n'), 'D:/영상/draft');
  assert.equal(parseDraftPath('[General]\nfoo=1\n'), null);
  assert.equal(parseDraftPath('currentCustomDraftPath=\n'), null);
  assert.equal(parseDraftPath(''), null);
});
