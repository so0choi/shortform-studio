#!/usr/bin/env node
// 캡컷 내보내기 끝-끝 시험 (강사용, 배포판에는 안 들어감).
// 켜져 있는 프로그램에 "캡컷으로 보내기"를 시키고, 만들어진 프로젝트 폴더를 검사한다.
// 캡컷이 없는 컴퓨터(GitHub 의 윈도우)에서도 돌도록 가짜 캡컷 폴더를 쓴다.
//
// 확인하는 것: 캡컷 설정 파일에서 프로젝트 폴더를 찾는지, 한글·빈칸이 든 경로에 파일이 제대로 써지는지,
//             프로젝트 파일에 적힌 소재 경로가 실제 파일을 가리키는지, 자막 한글이 깨지지 않는지.
// 확인 못 하는 것: 캡컷이 그 프로젝트를 실제로 여는지. 이것은 캡컷이 깔린 컴퓨터에서 사람이 봐야 한다.
//
// launcher-e2e.mjs 가 불러 쓴다. 따로 돌릴 수도 있다 (프로그램을 같은 폴더 값으로 켜 둔 뒤):
//   SHORTS_STUDIO_DIR=<작업폴더> SHORTS_CAPCUT_DIR=<가짜캡컷폴더> 로 프로그램을 켜고
//   node scripts/capcut-e2e.mjs --port 3000 --studio <작업폴더> --capcut <가짜캡컷폴더> --ffmpeg <ffmpeg 위치>
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SUBS = [
  { start: 0.2, end: 1.2, text: '첫 번째 자막이에요' },
  { start: 1.4, end: 2.6, text: '두 번째 자막 😀' },
];

// 프로그램을 켜기 "전에" 부른다: 가짜 캡컷 폴더를 만든다.
// 프로젝트 폴더를 기본 위치가 아닌 곳(한글·빈칸 이름)에 두고 설정 파일에 적어, 설정 파일을 읽는 길까지 시험한다.
export function prepareCapcut(capcutDir) {
  const drafts = path.join(capcutDir, '내 캡컷 프로젝트');
  const fallback = path.join(capcutDir, 'Projects', 'com.lveditor.draft');
  fs.mkdirSync(path.join(capcutDir, 'Config'), { recursive: true });
  fs.mkdirSync(fallback, { recursive: true });
  // 이미 있던 프로젝트 하나: 새 프로젝트가 이 컴퓨터의 캡컷 버전 값을 빌려 오는지 본다
  const existing = path.join(drafts, '예전 프로젝트');
  fs.mkdirSync(existing, { recursive: true });
  fs.writeFileSync(path.join(existing, 'draft_info.json'), JSON.stringify({ platform: { os: 'e2e', app_version: '9.9.9' }, new_version: '999.0.0', name: '예전 프로젝트' }));
  // 캡컷은 윈도우에서도 이 값을 슬래시(C:/…)로 적는다
  fs.writeFileSync(path.join(capcutDir, 'Config', 'globalSetting'), `[General]\ncurrentCachePath=${capcutDir.replace(/\\/g, '/')}/Cache\ncurrentCustomDraftPath=${drafts.replace(/\\/g, '/')}\n`);
  return { drafts, fallback };
}

// 프로그램이 켜진 "뒤에" 부른다. check(ok, 설명) 으로 결과를 알린다.
export async function checkCapcut({ port, studio, capcutDir, ffmpeg, check, say = console.log }) {
  const { drafts, fallback } = prepareCapcut(capcutDir);
  const before = new Set(fs.readdirSync(drafts));

  // 1) 시험 영상(세로 3초)과 편집 기록(자막 목록)을 만든다 — 편집을 마친 완성본을 보내는 상황
  const inbox = path.join(studio, '받은파일');
  const metaDir = path.join(studio, '작업', 'meta');
  fs.mkdirSync(inbox, { recursive: true });
  fs.mkdirSync(metaDir, { recursive: true });
  const video = path.join(inbox, '캡컷 시험_편집.mp4');
  const made = spawnSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=1080x1920:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { encoding: 'utf8' });
  if (!check(made.status === 0 && fs.existsSync(video), `시험 영상을 만듦 (${(made.stderr || '').trim().slice(0, 200)})`)) return;
  fs.writeFileSync(path.join(metaDir, `${path.basename(video)}.json`), JSON.stringify({ base: video, subs: SUBS }));

  // 2) 프로그램에 시킨다 (채팅의 홍아린이 부르는 것과 같은 창구)
  say('캡컷으로 보내기를 요청해요');
  let reply = null;
  try {
    const res = await fetch(`http://localhost:${port}/api/tool`, {
      method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ op: 'capcut', file: video }), signal: AbortSignal.timeout(180000),
    });
    reply = await res.json();
  } catch (e) {
    reply = { ok: false, message: String(e) };
  }
  if (!check(reply?.ok === true && /캡컷 프로젝트로 보내/.test(reply.message || ''), `캡컷으로 보내기 성공 (${String(reply?.message).slice(0, 300)})`)) return;

  // 3) 만들어진 프로젝트 폴더를 검사한다
  const created = fs.readdirSync(drafts).filter((n) => !before.has(n));
  if (!check(created.length === 1 && created[0].startsWith('숏폼_캡컷 시험_'), `설정 파일에 적힌 폴더에 프로젝트가 하나 생김 (${created.join(', ') || '없음'})`)) return;
  check(fs.readdirSync(fallback).length === 0, '기본 폴더에는 만들지 않음 (설정 파일의 위치가 먼저)');
  const dir = path.join(drafts, created[0]);
  const read = (name) => { try { return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { return null; } };
  const content = read('draft_content.json');
  const info = read('draft_info.json');
  const meta = read('draft_meta_info.json');
  if (!check(Boolean(content && info && meta), '프로젝트 파일 세 개를 읽을 수 있음')) return;
  check(JSON.stringify(content) === JSON.stringify(info), 'draft_content.json 과 draft_info.json 이 같은 내용');
  check(content.name === created[0] && path.resolve(content.path) === path.resolve(dir), '프로젝트 이름과 위치가 적혀 있음');
  check(content.platform?.app_version === '9.9.9' && content.new_version === '999.0.0', '이 컴퓨터의 캡컷 버전 값을 빌려 옴');
  check(content.duration > 2_500_000 && content.duration <= 3_000_000 && meta.tm_duration === content.duration, `길이가 3초쯤 (${content.duration})`);

  const byType = Object.fromEntries(content.tracks.map((t) => [t.type, t]));
  check(content.tracks.length === 2 && byType.video?.segments.length === 1 && byType.text?.segments.length === SUBS.length, '영상 트랙 1조각 + 자막 트랙 ' + SUBS.length + '조각');
  const texts = (content.materials.texts || []).map((t) => { try { return JSON.parse(t.content).text; } catch { return null; } });
  check(JSON.stringify(texts) === JSON.stringify(SUBS.map((s) => s.text)), `자막 글자가 깨지지 않음 (${texts.join(' / ')})`);

  const material = content.materials.videos?.[0];
  const local = path.join(dir, 'materials', 'video.mp4');
  check(fs.existsSync(local) && fs.statSync(local).size === fs.statSync(video).size, '영상을 프로젝트 폴더 안(materials)으로 복사함');
  check(Boolean(material) && fs.existsSync(material.path) && path.resolve(material.path) === path.resolve(local), `프로젝트에 적힌 영상 경로가 그 파일을 가리킴 (${material?.path})`);
  check(material?.width === 1080 && material?.height === 1920, '영상 크기 1080×1920');
  const entry = meta.draft_materials?.find((g) => g.type === 0)?.value?.[0];
  check(Boolean(entry) && entry.id === material?.local_material_id && fs.existsSync(entry.file_Path), '소재 등록 목록이 같은 영상을 가리킴');
  const cover = path.join(dir, 'draft_cover.jpg');
  check(fs.existsSync(cover) && fs.statSync(cover).size > 0, '표지(draft_cover.jpg)를 만듦');
}

// 따로 돌릴 때
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
  const need = ['studio', 'capcut', 'ffmpeg'].filter((n) => !opt(n));
  if (need.length) { console.error(`필요한 값이 없어요: ${need.map((n) => '--' + n).join(' ')}`); process.exit(2); }
  const problems = [];
  const check = (ok, what) => { console.log(`${ok ? '통과' : '실패'}: ${what}`); if (!ok) problems.push(what); return ok; };
  await checkCapcut({ port: Number(opt('port', '3000')), studio: path.resolve(opt('studio')), capcutDir: path.resolve(opt('capcut')), ffmpeg: opt('ffmpeg'), check });
  console.log(problems.length ? `\n실패 ${problems.length}개` : '\n모두 통과했어요.');
  process.exit(problems.length ? 1 : 0);
}
