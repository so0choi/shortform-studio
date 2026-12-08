// 에이전트(Claude)가 부르는 이 Mac 의 편집 도구들.
// 에이전트는 Higgsfield 로 이미지·영상·음성을 직접 만들고, 받은 결과를 이 도구들로 내려받고·편집한다.
// 주소: POST /api/tool  {"op":"…", …}
import fs from 'fs/promises';
import { IS_WIN, tool, toolEnv, filterPath, ffCwd, unzipList, unzipPrint, unzipExtract } from './platform';
import path from 'path';
import { execFile } from 'child_process';
import type { Progress } from './jobs';
import { OUT_DIR, PLAN_DIR, UPLOAD_DIR, FONTS_DIR, STUDIO_PATH, safeName, uniquePath, kindOf, type Attachment, type Reply } from './paths';
import {
  fileFromPath, attach, doApplyEdit, doAnalyzeReference, doSfx, doTighten, SFX_TYPES, doEdit, doCutEdit, doEmphasis, doSubtitle, doMerge, doReel, doTrim, doCapcut, doFixSubtitle, doSilence, doVertical,
  doOverlay, doBgm, doSpeed, doTranscribe, setFont, setDesign, fontFromText, designFromText, type MediaFile,
} from './engine';
import { renderMotion, type MotionSpec } from './motion';
import { typecastSpeech } from './typecast';
import { loadProject, updateProject } from './project';
import { fishSpeech, fishVoices, recommendVoices, fishCloneVoice, browseVoices, saveVoice, savedVoice, VOICE_GROUPS } from './fish';

export interface ToolResult {
  ok: boolean;
  message: string;
  files: Array<{ name: string; path: string; kind: string; duration?: number }>;
}

const done = (message: string, files: Attachment[] = []): ToolResult => ({
  ok: true,
  message,
  files: files.map((f) => ({ name: f.name, path: f.path, kind: f.kind, duration: f.duration })),
});
const fail = (message: string): ToolResult => ({ ok: false, message, files: [] });

// 편집 함수의 답(채팅용 글)을 도구 결과로 바꾼다
function fromReply(reply: Reply): ToolResult {
  const files = reply.files || [];
  const text = reply.content.replace(/[*`]/g, '').replace(/\n{2,}/g, '\n').slice(0, 900);
  return { ok: files.length > 0 || !/못했|실패|없어서|찾지 못/.test(reply.content), message: text, files: files.map((f) => ({ name: f.name, path: f.path, kind: f.kind, duration: f.duration })) };
}

async function need(p: unknown): Promise<MediaFile | null> {
  return typeof p === 'string' && p ? fileFromPath(p) : null;
}

const probeSeconds = (file: string) =>
  new Promise<number>((resolve) => {
    execFile(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], (e, out) => resolve(e ? 0 : Number(out) || 0));
  });

// 윈도우에서는 curl 의 명령줄(-d '…')에 넣은 한글이 CP949 로 바뀌어 깨진다 (예: "스킬 찾기" → "��ų ã��").
// printf 는 Bash 안에서 바로 실행돼 UTF-8 그대로 넘어가므로, 내용을 printf → 파이프(@-)로 보낸다.
// (서버도 CP949 를 되살리지만 이모지처럼 CP949 에 없는 글자는 못 살리므로, 처음부터 깨지지 않게 보낸다.)
// 편집 도구 주소. 실행 파일이 정한 번호(PORT)를 따른다 — 3000번을 다른 프로그램이 쓰고 있어서
// 다른 번호로 켰을 때 3000번으로 요청을 보내면 엉뚱한 프로그램이 받는다.
const TOOL_URL = `http://localhost:${process.env.PORT || '3000'}/api/tool`;
const TOOL_CALL = IS_WIN
  ? `printf '%s' '{"op":"…", …}' | curl -s -m 590 -X POST ${TOOL_URL} -H 'content-type: application/json; charset=utf-8' --data-binary @-
**윈도우라서 꼭 이 모양(printf … | curl … --data-binary @-)으로 불러.** curl 의 -d 에 한글을 넣으면 글자가 깨져.`
  : `curl -s -m 590 -X POST ${TOOL_URL} -H 'content-type: application/json' -d '{"op":"…", …}'`;

export const TOOL_GUIDE = `편집 도구는 Bash 로 이렇게 불러 (오래 걸릴 수 있으니 Bash timeout 은 600000 으로):
${TOOL_CALL}
결과는 {"ok":true|false,"message":"…","files":[{"name","path","kind","duration"}]} 이야. 파일 경로는 항상 전체 경로(/Users/…)로 줘.

- {"op":"save","url":"https://…","name":"컷1"}  Higgsfield 가 만든 이미지·영상·음성 주소를 이 Mac 의 완성본 폴더에 내려받음. **만든 것은 반드시 이걸로 내려받아야** 사용자에게 보여 주고 편집에 쓸 수 있어. name 은 확장자 없이 (예: "캐릭터_컷1", "클링_컷3", "나레이션").
- {"op":"save_all","items":[{"url":"https://…","name":"컷1"},…],"mute":true(선택)}  **여러 결과물을 한 번에** 내려받음 (최대 12개, 동시에). "mute":true 면 영상의 소리도 같이 뺌(_무음 파일로). 결과에 **모아보기 이미지 경로**가 나오니, 컷을 하나씩 열지 말고 그 한 장만 Read 로 열어 확인해. 생성 결과가 2개 이상이면 save 대신 항상 이걸 써.
- {"op":"set_refs","refs":{"모델 사진":P,"제품 사진":P,"로고":P}}  이 영상에 고정으로 쓸 자료를 등록 (값을 "" 로 주면 뺌). 등록한 자료는 매 턴 맨 위에 다시 보여 줌. 사용자가 모델·제품 사진을 정해 주면 바로 불러.
- {"op":"read_doc","file":P}  PPT(.pptx)·워드(.docx)에서 쪽별 글과 안에 든 그림을 꺼냄 (그림은 받은파일의 "<이름>_자료" 폴더에 저장). 사용자가 제품 소개 자료·제안서만 줬을 때 이것으로 읽고 기획해. PDF 는 Read 로 바로 열어.
- {"op":"product_page","url":"https://…"}  쇼핑몰 제품 주소에서 제품명·가격·설명·대표 사진을 가져옴 (사진은 받은파일에 저장). 쿠팡·올리브영처럼 자동 접속을 막는 곳은 ok:false 로 "BLOCKED" 가 돌아와 — 그때는 지어내지 말고 사용자에게 제품 사진과 상세페이지 캡처를 올려 달라고 해.
- {"op":"characters"}  캐릭터 보관함 목록 (이름 · 그림체 · 설명 · 파일 경로, 파일도 같이 보여 줌)
- {"op":"character_save","file":P,"name":"이름","style":"그림체","desc":"한 줄 설명"}  만든 캐릭터 시트를 보관함에 저장 · {"op":"character_delete","name":"이름"}  보관함에서 지우기
- {"op":"mute","file":P}  영상에서 소리를 뺌 (나레이션을 따로 쓸 때, 생성 영상에 섞인 소리 제거)
- {"op":"voice_clone","file":P(녹음 또는 영상),"name":"목소리 이름","desc":"한 줄 설명(선택)"}  사용자가 올린 녹음으로 **내 목소리**를 만듦 (10초 이상 필요, 비공개). 만든 뒤에는 narration 의 voice 에 그 이름을 주면 그 목소리로 읽음.
- {"op":"voice_recommend","format":"영상 형식","gender":"화면 속 인물 성별(여/남, 없으면 비움)","age":"어린이|청년|중년|노년(없으면 비움)","mood":"분위기 낱말","topic":"제품·주제","sample":"들어 볼 한 문장(선택)"}  영상에 어울리는 목소리 3개를 이유와 함께 추천. sample 을 주면 세 목소리로 그 문장을 바로 녹음해 들려줄 파일까지 줌 (크레딧 0, 몇 초).
- {"op":"voice_browse","group":"여성 광고|여성 리뷰|여성 차분|남성 광고|남성 차분|캐릭터|내 목소리","sample":"들려줄 문장(그 영상의 실제 대본 한 줄이 좋음)","from":0}  **목소리 고르기**: 그 갈래의 목소리 5개를 같은 문장으로 녹음해 들려줌 (group 없이 부르면 갈래 목록과 지금 기본 목소리). 더 있으면 from 으로 이어서.
- {"op":"voice_set","voice":"목소리 이름"}  **기본 목소리로 저장** (다음 영상에도 그대로 씀).
- {"op":"narration","text":"읽을 대본","voice":"목소리 이름"(선택),"speed":1.0(선택, 0.8~1.3)}  피시오디오로 나레이션 녹음. voice 를 안 주면 인기 목소리 **"20대 여자_나긋나긋 쇼츠"** (기본, 대부분의 영상에 이걸 써). 사용자가 다른 느낌을 원할 때만 바꿔: 통통 튀는 = "20대여성쇼츠(인플루언서스타일)", 후기 = "20대 여지_내돈내산 쇼츠", 차분한 정보 = "차분한 해설가", 남성 = "쇼츠 제품소개(남)", 사용자 본인 목소리 = "홍아린 숏폼"·"홍아린"·"푸드 쇼핑 음성". 목록은 {"op":"voices"} 로 확인. **대본은 컷마다 끊어 녹음하지 말고 전체를 한 번에** 녹음해 (목소리 톤이 이어지게). 감정은 문장부호(! ? …)와 말투로 조절. 키가 없으면 ok:false 로 돌아오니 그때는 Higgsfield generate_audio 로 녹음해.
- {"op":"motion","cuts":[{"n":2,"kind":"prompt|compare|list|title","badge":"방법 1","title":"*강조*할 제목","lines":["…"],"theme":"cream|charcoal","seconds":4}]}  모션그래픽 컷 (크레딧 0). prompt: 입력창에 lines[0] 이 타이핑됨 / compare: lines=[나쁜 예, 좋은 예] / list: lines=항목 2~5개 / title: 큰 제목+설명 줄
- {"op":"reel","narration":P,"clips":[P,…]}  나레이션 + 클립(영상·이미지)을 컷 순서대로 이어 붙이고 자막까지 (나레이션 무음 정리, 문장에 맞춰 컷 배치). **"weights":[컷마다 읽는 문장의 글자 수] 를 꼭 줘** (예: [22, 31, 20, 15]) — 그래야 각 컷이 자기 문장이 나올 때 화면에 나와. 클립이 자기 차례보다 길면 자동으로 빠르게 돌려 끝까지 보여 줌. "subtitles":false 를 주면 자막 없이 나레이션만 입힘 (나중에 다른 클립과 merge 한 뒤 subtitle 로 한꺼번에 자막을 달 때)
- {"op":"merge","files":[P,…]}  영상 클립을 소리째 이어 붙임 (캐릭터가 직접 말하는 영상)
- {"op":"subtitle","file":P}  말소리를 받아써 자막을 입힘
- {"op":"fix_subtitle","file":P,"replacements":[{"from":"틀린 글자","to":"고칠 글자"}]}  자막 글자 고치기
- {"op":"edit","file":P}  촬영본 원클릭 편집 (무음 컷 → 자막 → 세로)
- {"op":"overlay","file":P,"title":"위 제목","notice":"아래 작은 문구"}  제목·고지 문구. **제목을 빼려면 "title":""** (빈 글자)로 불러 — 자막·음악은 그대로 두고 제목만 사라져. 아래 문구만 빼려면 "notice":"".
- {"op":"bgm","file":P,"music":P,"volume":0.14}  배경음악 깔기 (음악 파일은 Higgsfield 로 만들어 save 한 것이나 사용자가 보낸 것)
- {"op":"endcard","text":"브랜드·제품 이름","sub":"한 줄 문구"(선택),"logo":P(선택),"seconds":2.5}  흰 바탕 마무리 카드. **기본은 이게 아니라 GPT Image 2 로 만든 포스터 이미지로 끝내는 것** — 사용자가 로고 파일만 깔끔하게 보여 달라고 할 때만 써.
- {"op":"logo","file":P,"logo":P,"position":"bottom|top","width":240}  영상 내내 로고 워터마크 (사용자가 로고 파일을 줬을 때만)
- {"op":"sound","file":P,"audio":P,"at":0,"volume":1}  나레이션·효과음을 영상의 원래 소리 위에 **한 번만** 얹음 (at 초부터, 반복 없음). 이미 완성된 영상에 나레이션을 추가하거나, 컷마다 효과음(Higgsfield generate_audio 로 만든 것)을 정확한 시각에 넣을 때. 여러 개면 결과 파일에 이어서 다시 불러. 나레이션을 얹은 뒤 subtitle 로 자막을 달 수 있어.
- {"op":"tighten","clips":[{"file":P,"talk":true},{"file":P,"talk":false,"keep":1.5},…]}  **컷 길이 조이기(템포)**. talk:true 컷은 말이 시작되기 직전~끝난 직후만 남기고, 말 없는 컷은 keep 초(기본 1.6)만 남김. 조인 파일들을 순서대로 돌려주니 그걸 merge 해. **merge 하기 전에 항상 먼저 해.**
- {"op":"finish","clips":[{"file":P,"talk":true,"line":"이 컷에서 하는 말(기획안 그대로)"},{"file":P,"talk":false,"keep":1.4},…컷 순서대로, 포스터 이미지도 그대로 넣어],"sfx":[{"cut":1,"type":"pop"},{"cut":7,"offset":0.3,"type":"ding"}],"subtitle":true,"replacements":[{"from":"틀린 말","to":"맞는 말"}],"notice":"고지 문구(있을 때)","title":"위쪽 제목(있을 때)","music":P(배경음악, 있을 때),"look":{"subAnim":"fade"}}  **마무리 편집을 한 번에** (조이기 → 합치기 → 효과음 → 자막 → 문구 → 배경음악 → 마무리 효과). **6단계 편집은 반드시 이것 하나로 끝내.** tighten·merge·sfx·subtitle·overlay·bgm 을 따로따로 부르면 그때마다 영상을 다시 만들어서 4~5분이 걸려 (사용자가 "영상 편집도 꽤 걸린다"고 했어). **자막은 컷마다 line 에 기획안의 대사·나레이션 문장을 그대로 넣어 줘** — 그러면 받아쓰기를 하지 않고 그 글자 그대로 그 컷이 나오는 동안 자막으로 들어가서 빠르고 틀리지도 않아 (사용자: "영상 넣고, 기획안 자막 넣고, 비지엠 넣는 게 끝이잖아"). 말이 없는 컷은 line 을 빼. line 을 하나도 안 주면 받아쓰기로 자막을 만들어서 느려. 효과음은 "몇 번째 컷"(cut, 1부터)으로 주면 조인 뒤의 시각에 맞춰 들어가. 끝난 뒤 고칠 게 있을 때만 아래 낱개 도구를 써.
- {"op":"sfx","file":P(합친 영상, 자막 넣기 전이 좋음),"cues":[{"at":0.0,"type":"whoosh"},{"at":7.2,"type":"ding","volume":0.6},{"at":4,"type":"wind","seconds":3}]}  **효과음 넣기 (크레딧 0, 바로 됨)**. 종류: ${SFX_TYPES.join(' · ')} — whoosh=컷 전환, pop=제품·글자 등장, ding=반전·깨달음, thud=강조·핀잔, click=버튼, wind=바깥 바람(seconds), riser=반전 직전 긴장(seconds), sparkle=제품 클로즈업. volume 기본 0.5.
- {"op":"look","file":P,"motion":"push|punch|none","transition":"flash|dip|zoom|shake|blur|glitch|none","subAnim":"pop|fade|slide|drop|bounce|zoom|blur|type|none","clean":true}  **마무리 효과** (준 항목만 바뀜, 길이는 그대로). motion=push(컷마다 천천히 다가가기)·punch(컷 시작에 툭 당기기). transition=컷이 바뀌는 순간: flash(흰 번쩍)·dip(검게 잠깐)·zoom(확 당기기)·shake(흔들림)·blur(흐려졌다 또렷)·glitch(지직, 색 번짐). subAnim=자막 등장: pop(톡)·fade(스르륵)·slide(아래에서 올라오기)·drop(위에서 내려오기)·bounce(통통)·zoom(크게 시작)·blur(흐릿하게 시작)·type(한 글자씩). clean=잡음 줄이고 소리 크기 고르게. 편집의 **맨 마지막**(bgm 뒤)에 한 번만. 색감 필터는 없어 (사용자가 뺐어).
- {"op":"analyze","file":P(참고 영상)}  **참고 영상 뜯어 보기**. 컷 구간·컷 평균 길이·들리는 말과, 컷마다 한 장씩 번호·시간을 적은 "컷 모음 그림" 경로를 돌려줌. 그 그림을 Read 로 열어 구도·자막 모양을 직접 봐.
- {"op":"emphasis","file":P(자막 넣은 영상),"lines":[1,6],"words":["24,900원","무료배송"],"clear":false}  **자막 강조**. lines(1부터)=강조 줄(크고 굵게, 강조색, 톡 튀어나옴), words=그 낱말만 강조색. clear:true 면 기존 강조를 지우고 새로 적용.
- {"op":"cut","file":P(완성 영상),"do":"replace|remove|move","index":2,"with":P(새 사진·영상, replace 일 때),"to":1(move 일 때 옮길 자리)}  완성 영상의 **한 컷만** 바꾸기·빼기·순서 옮기기 (index 는 1부터). replace 는 그 컷의 길이와 소리를 그대로 두고 화면만 바꿈. 자막·제목은 그대로 다시 입혀짐.
- {"op":"speed","file":P,"factor":1.2} · {"op":"trim","file":P,"start":0,"end":10} · {"op":"silence","file":P} · {"op":"vertical","file":P,"mode":"crop|blur|fit"}
- {"op":"style","design":"드라마 자막|인플루언서 자막|정보 영상 자막|흰 글씨 테두리|노란 예능 자막|민트 박스|검정 박스|흰 박스|노란 박스|핑크 박스","font":"고딕체|둥근 제목체|굵은 포인트체|명조체|손글씨체|귀여운 손글씨체"}  자막 모양 정하기 (자막을 입히기 전에 먼저 호출). **앞의 세 가지가 사용자의 참고 영상을 본뜬 기본 디자인**이야 (상자 없이 흰 글씨 + 얇은 검정 테두리, 한 줄에 2~3어절씩 짧게, 화면 가운데 아래): 드라마·광고·CF·애니메이션 = "드라마 자막"(굵고 또렷), 인플루언서·룩북·브이로그 = "인플루언서 자막"(굵고 크게 한가운데), 캐릭터·정보 영상 = "정보 영상 자막". 이 세 가지는 글꼴을 "고딕체"로 둬. 상자·노란 자막은 사용자가 예능 느낌을 원할 때만 제안해.
- {"op":"capcut","file":P}  캡컷 프로젝트로 내보내기
- {"op":"listen","file":P}  영상·음성에서 들리는 말을 글로 받아씀. **인물이 말하는 영상을 만든 뒤에는 이걸로 대사가 대본대로 한국어로 나왔는지 직접 확인해** (받아쓰기라 한두 글자는 틀릴 수 있음)
- {"op":"duration","file":P}  길이(초) 확인
- {"op":"note","title":"제목","text":"긴 글"}  기획안·대본을 파일로 저장`;

export async function runTool(body: Record<string, unknown>, progress: Progress): Promise<ToolResult> {
  const op = String(body.op || '');
  const ctx = { progress };
  const file = await need(body.file);

  if (op === 'save') {
    const url = String(body.url || '');
    if (!/^https:\/\//.test(url)) return fail('url 이 https 주소가 아니에요');
    const response = await fetch(url).catch(() => null);
    if (!response?.ok) return fail(`내려받지 못했어요 (응답 ${response?.status ?? '없음'})`);
    const ext = path.extname(new URL(url).pathname).toLowerCase() || '.bin';
    const output = await uniquePath(OUT_DIR, safeName(String(body.name || '생성물')).replace(/\.[a-z0-9]+$/i, ''), ext);
    await fs.writeFile(output, Buffer.from(await response.arrayBuffer()));
    const made = await attach(output);
    return made ? done(`저장했어요: ${output}`, [made]) : fail('저장한 파일을 읽지 못했어요');
  }

  // 이 영상에 고정으로 쓰는 자료(모델 사진·제품 사진·로고)를 적어 둔다. 대화가 길어져도 매번 에이전트에게 다시 보여 준다.
  if (op === 'set_refs') {
    const incoming = (body.refs && typeof body.refs === 'object' ? body.refs : {}) as Record<string, unknown>;
    const current = ((await loadProject())?.refs || {}) as Record<string, string>;
    const next: Record<string, string> = { ...current };
    for (const [label, value] of Object.entries(incoming)) {
      if (!value) delete next[label];
      else {
        const found = await need(value);
        if (!found) return fail(`"${label}" 파일을 찾지 못했어요: ${String(value)}`);
        next[label] = found.path;
      }
    }
    await updateProject({ refs: next });
    return done(`고정 자료로 등록했어요: ${Object.entries(next).map(([k, v]) => `${k} = ${path.basename(v)}`).join(', ') || '(없음)'}`);
  }

  // 발표 자료(PPT)·문서에서 글과 그림을 꺼낸다. 제품 소개 자료만 받아도 기획할 수 있게.
  if (op === 'read_doc') {
    if (!file) return fail('file 을 찾지 못했어요');
    const ext = path.extname(file.path).toLowerCase();
    if (ext === '.pdf') return done(`PDF 는 Read 도구로 바로 열 수 있어요: ${file.path} (pages 로 범위를 정해서 읽어)`);
    if (ext !== '.pptx' && ext !== '.docx') return fail('pptx · docx · pdf 만 읽을 수 있어요. (옛 형식 .ppt 는 파워포인트에서 .pptx 나 PDF 로 저장해 달라고 해)');
    progress('자료에서 글과 그림을 꺼내는 중이에요', 20);
    const stem = safeName(path.parse(file.name).name).slice(0, 40);
    const dir = path.join(UPLOAD_DIR, `${stem}_자료`);
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true });
    const unzip = (c: { cmd: string; args: string[] }) => new Promise<string>((resolve) => execFile(c.cmd, c.args, { maxBuffer: 64 * 1024 * 1024, timeout: 60000 }, (e, out) => resolve(e && !out ? '' : String(out))));
    const listing = await unzip(unzipList(file.path));
    if (!listing) return fail('자료 파일을 열지 못했어요 (암호가 걸려 있거나 깨진 파일일 수 있어요)');
    const names = listing.split('\n').filter(Boolean);
    const strip = (xml: string) => [...xml.matchAll(/<(?:a|w):t[^>]*>([^<]*)<\/(?:a|w):t>/g)].map((m) => m[1]).join(' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
    const parts: string[] = [];
    if (ext === '.pptx') {
      const slides = names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((x, y) => Number(x.match(/\d+/g)!.pop()) - Number(y.match(/\d+/g)!.pop()));
      for (const [i, slide] of slides.slice(0, 60).entries()) {
        const text = strip(await unzip(unzipPrint(file.path, slide)));
        if (text) parts.push(`[${i + 1}쪽] ${text}`);
      }
    } else {
      parts.push(strip(await unzip(unzipPrint(file.path, 'word/document.xml'))));
    }
    const media = names.filter((n) => /^(ppt|word)\/media\/.+\.(png|jpe?g|webp)$/i.test(n)).slice(0, 24);
    if (media.length) {
      await unzip(unzipExtract(file.path, media, dir));
      // 윈도우의 tar 는 안쪽 폴더(ppt/media)째로 풀어서, 그림을 바깥으로 꺼낸다
      for (const m of media) {
        const inner = path.join(dir, ...m.split('/'));
        const flat = path.join(dir, path.basename(m));
        if (inner !== flat && (await fs.stat(inner).catch(() => null))) await fs.rename(inner, flat).catch(() => {});
      }
    }
    const files: Attachment[] = [];
    for (const m of media) {
      const made = await attach(path.join(dir, path.basename(m)));
      // 아이콘 같은 아주 작은 그림은 뺀다
      if (made && made.size > 15000) files.push(made);
    }
    return done(`자료를 읽었어요 (${ext === '.pptx' ? `슬라이드 ${parts.length}쪽` : '문서'}, 그림 ${files.length}장을 ${dir} 에 꺼냈어요 — 제품 사진·모델 사진으로 쓸 만한 것은 Read 로 열어 확인해).\n\n${parts.join('\n').slice(0, 6000)}`, files.slice(0, 10));
  }

  // 제품 페이지 읽기: 쇼핑몰 주소에서 제품 이름·설명·대표 사진을 가져온다.
  // 쿠팡처럼 자동 접속을 막는 곳은 읽을 수 없다(403). 그때는 막혔다고 알려서, 사용자에게 사진·캡처를 받게 한다.
  if (op === 'product_page') {
    const url = String(body.url || '').trim();
    if (!/^https?:\/\//.test(url)) return fail('url 이 주소가 아니에요');
    progress('제품 페이지를 읽는 중이에요', 20);
    const headers = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', 'Accept-Language': 'ko-KR,ko;q=0.9' };
    const response = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) }).catch(() => null);
    const blocked = `BLOCKED: 이 쇼핑몰(${new URL(url).hostname})은 자동으로 읽을 수 없어요 (응답 ${response?.status ?? '없음'}). 우회하려 하지 말고, 사용자에게 ① 제품 대표 사진 ② 상세페이지 캡처(여러 장 가능) 를 채팅에 올려 달라고 하고, 제품 이름과 가격을 한 줄로 적어 달라고 해. 올려 준 캡처는 Read 로 열어 제품 정보를 직접 읽어.`;
    if (!response?.ok) return fail(blocked);
    const html = await response.text();
    const meta = (name: string) => {
      const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']+)["']`, 'i')) || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${name}["']`, 'i'));
      return m ? m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : '';
    };
    const title = meta('og:title') || (html.match(/<title[^>]*>([^<]+)</i)?.[1] || '').trim();
    const description = meta('og:description') || meta('description');
    const price = meta('product:price:amount') || (html.match(/"price"\s*:\s*"?([0-9][0-9,.]{2,})"?/)?.[1] || '');
    // 접속 확인 화면만 돌아온 경우(제목·사진이 없음)도 막힌 것으로 본다
    const images = [meta('og:image'), ...[...html.matchAll(/"image"\s*:\s*"(https?:[^"]+)"/g)].map((m) => m[1])]
      .map((u) => u.replace(/\\u002F/g, '/').replace(/\\\//g, '/'))
      .map((u) => (u.startsWith('//') ? `https:${u}` : u))
      .filter((u, i, arr) => /^https?:\/\//.test(u) && arr.indexOf(u) === i)
      .slice(0, 4);
    if (!title || /access denied|robot|captcha|보안|차단/i.test(title)) return fail(blocked);
    const files: Attachment[] = [];
    const stem = safeName(title).slice(0, 30) || '제품';
    for (let i = 0; i < images.length; i++) {
      const img = await fetch(images[i], { headers, signal: AbortSignal.timeout(15000) }).catch(() => null);
      if (!img?.ok) continue;
      const ext = (path.extname(new URL(images[i]).pathname).toLowerCase().match(/\.(jpe?g|png|webp)/)?.[0]) || '.jpg';
      const out = await uniquePath(UPLOAD_DIR, `${stem}_제품사진${i + 1}`, ext);
      await fs.writeFile(out, Buffer.from(await img.arrayBuffer()));
      const made = await attach(out);
      if (made) files.push(made);
    }
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1500);
    return done(`제품 페이지를 읽었어요.\n제품명: ${title}\n${price ? `가격: ${price}\n` : ''}${description ? `설명: ${description}\n` : ''}사진 ${files.length}장을 받은파일에 저장했어요 (Read 로 열어 제품 모습을 확인해).\n\n본문 일부: ${text}`, files);
  }

  // 캐릭터 보관함: 만든 캐릭터 시트를 이름과 함께 모아 두고, 다음 영상에서 같은 얼굴로 다시 쓴다.
  // 위치: ~/Movies/숏폼스튜디오/캐릭터/ (목록은 캐릭터.json)
  if (op === 'characters' || op === 'character_save' || op === 'character_delete') {
    const dir = path.join(STUDIO_PATH, '캐릭터');
    const listFile = path.join(dir, '캐릭터.json');
    type Saved = { name: string; file: string; style?: string; desc?: string; savedAt: string };
    const load = async (): Promise<Saved[]> => {
      try {
        return JSON.parse(await fs.readFile(listFile, 'utf-8')) as Saved[];
      } catch {
        return [];
      }
    };
    let list = await load();
    if (op === 'character_save') {
      if (!file) return fail('file 을 찾지 못했어요');
      const name = safeName(String(body.name || '').trim() || `캐릭터_${list.length + 1}`).replace(/\.[a-z0-9]+$/i, '');
      await fs.mkdir(dir, { recursive: true });
      const target = path.join(dir, `${name}${path.extname(file.path) || '.png'}`);
      await fs.copyFile(file.path, target);
      list = [{ name, file: target, style: typeof body.style === 'string' ? body.style : undefined, desc: typeof body.desc === 'string' ? body.desc.slice(0, 200) : undefined, savedAt: new Date().toISOString() }, ...list.filter((c) => c.name !== name)];
      await fs.writeFile(listFile, JSON.stringify(list, null, 2), 'utf-8');
      const made = await attach(target);
      return done(`캐릭터 "${name}" 을(를) 보관함에 저장했어요 (${target}). 지금 보관함: ${list.map((c) => c.name).join(', ')}`, made ? [made] : []);
    }
    if (op === 'character_delete') {
      const name = String(body.name || '');
      const hit = list.find((c) => c.name === name);
      if (!hit) return fail(`"${name}" 캐릭터가 보관함에 없어요. 있는 것: ${list.map((c) => c.name).join(', ') || '없음'}`);
      await fs.rm(hit.file, { force: true });
      list = list.filter((c) => c.name !== name);
      await fs.writeFile(listFile, JSON.stringify(list, null, 2), 'utf-8');
      return done(`"${name}" 캐릭터를 보관함에서 지웠어요.`);
    }
    if (list.length === 0) return done('보관함에 저장된 캐릭터가 아직 없어요.');
    const files: Attachment[] = [];
    for (const c of list.slice(0, 12)) {
      const made = await attach(c.file);
      if (made) files.push(made);
    }
    return done(list.map((c) => `- ${c.name}${c.style ? ` (${c.style})` : ''}${c.desc ? `: ${c.desc}` : ''} → ${c.file}`).join('\n'), files);
  }

  // 여러 결과물을 한 번에 내려받는다 (동시에). 영상은 원하면 소리까지 빼고, 한눈에 확인할 모아보기 이미지도 만든다.
  // 하나씩 save·mute·열어 보기를 하면 그때마다 시간이 걸리므로, 생성 결과는 항상 이걸로 받는다.
  if (op === 'save_all') {
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 12) as Array<{ url?: string; name?: string }>;
    if (items.length === 0) return fail('items 가 비었어요');
    progress('만든 것을 내려받는 중이에요', 10);
    const ffmpeg = (args: string[], timeout = 120000) =>
      new Promise<boolean>((resolve) => execFile(tool('ffmpeg'), ['-y', '-v', 'error', ...args], { timeout }, (e) => resolve(!e)));
    const saved = await Promise.all(
      items.map(async (item, i) => {
        const url = String(item.url || '');
        if (!/^https:\/\//.test(url)) return null;
        const response = await fetch(url).catch(() => null);
        if (!response?.ok) return null;
        const ext = path.extname(new URL(url).pathname).toLowerCase() || '.bin';
        const output = await uniquePath(OUT_DIR, safeName(String(item.name || `생성물_${i + 1}`)).replace(/\.[a-z0-9]+$/i, ''), ext);
        await fs.writeFile(output, Buffer.from(await response.arrayBuffer()));
        if (body.mute && kindOf(output) === 'video') {
          const muted = output.replace(/\.[a-z0-9]+$/i, '_무음.mp4');
          if (await ffmpeg(['-i', output, '-an', '-c:v', 'copy', '-movflags', '+faststart', muted])) return muted;
        }
        return output;
      })
    );
    const files: Attachment[] = [];
    for (const out of saved) {
      const made = out ? await attach(out) : null;
      if (made) files.push(made);
    }
    if (files.length === 0) return fail('하나도 내려받지 못했어요');
    // 모아보기: 이미지는 그대로, 영상은 가운데 장면을 한 장씩 뽑아 가로로 붙인다 (이 한 장만 열어 보면 됨)
    let sheet = '';
    const visual = files.filter((f) => f.kind === 'image' || f.kind === 'video');
    if (visual.length > 0) {
      const inputs: string[] = [];
      visual.forEach((f) => inputs.push(...(f.kind === 'video' ? ['-ss', String(Math.max(0.2, (f.duration || 2) / 2))] : []), '-i', f.path));
      const chain = visual.map((_, i) => `[${i}:v]scale=300:534:force_original_aspect_ratio=decrease,pad=300:534:(ow-iw)/2:(oh-ih)/2[v${i}]`).join(';');
      const out = path.join(OUT_DIR, `.모아보기_${Date.now().toString(36)}.jpg`);
      const ok = await ffmpeg([...inputs, '-filter_complex', visual.length > 1 ? `${chain};${visual.map((_, i) => `[v${i}]`).join('')}hstack=inputs=${visual.length}[o]` : `${chain};[v0]null[o]`, '-map', '[o]', '-frames:v', '1', '-q:v', '4', out]);
      if (ok) sheet = out;
    }
    const failed = saved.filter((x) => !x).length;
    return done(`${files.length}개를 저장했어요${failed ? ` (${failed}개 실패)` : ''}.${sheet ? ` 모아보기: ${sheet} — 확인은 이 한 장만 Read 로 열어 봐 (왼쪽부터 items 순서).` : ''}`, files);
  }

  if (op === 'mute') {
    if (!file) return fail('file 을 찾지 못했어요');
    const output = await uniquePath(OUT_DIR, `${path.parse(file.name).name}_무음`, '.mp4');
    const ok = await new Promise<boolean>((resolve) => {
      execFile(tool('ffmpeg'), ['-y', '-v', 'error', '-i', file.path, '-an', '-c:v', 'copy', '-movflags', '+faststart', output], { timeout: 120000 }, (e) => resolve(!e));
    });
    const made = ok ? await attach(output) : null;
    return made ? done('소리를 뺐어요', [made]) : fail('소리를 빼지 못했어요');
  }

  if (op === 'narration') {
    const text = String(body.text || '');
    // 피시오디오(사용자가 만든 목소리)를 먼저 쓰고, 키가 없으면 타입캐스트
    const fish = await fishSpeech(text, { voice: typeof body.voice === 'string' ? body.voice : undefined, speed: Number(body.speed) || undefined }, progress);
    if (fish) return fromReply(fish);
    const reply = await typecastSpeech(text, { emotion: typeof body.emotion === 'string' ? body.emotion : undefined }, progress);
    if (!reply) return fail('나레이션 키가 없어요. Higgsfield generate_audio 로 녹음한 뒤 save 로 내려받아 줘.');
    return fromReply(reply);
  }

  // 내 목소리 만들기: 사용자가 올린 녹음으로 전용 목소리를 만든다
  if (op === 'voice_clone') {
    if (!file || (file.kind !== 'audio' && file.kind !== 'video')) return fail('녹음 파일(file)을 찾지 못했어요');
    const seconds = await probeSeconds(file.path);
    if (seconds && seconds < 8) return fail(`녹음이 너무 짧아요 (${seconds.toFixed(0)}초). 10초 이상, 한 사람이 또렷하게 말한 녹음을 올려 달라고 해.`);
    progress('목소리를 배우는 중이에요', 30);
    // 영상이거나 긴 녹음이면 소리만 꺼내 앞 90초만 쓴다
    const clip = path.join(OUT_DIR, `.목소리학습_${Date.now().toString(36)}.mp3`);
    const cut = await new Promise<boolean>((resolve) => {
      execFile(tool('ffmpeg'), ['-y', '-v', 'error', '-i', file.path, '-vn', '-t', '90', '-ac', '1', '-ar', '44100', '-b:a', '192k', clip], { timeout: 120000 }, (e) => resolve(!e));
    });
    const result = await fishCloneVoice(cut ? clip : file.path, String(body.name || '내 목소리'), typeof body.desc === 'string' ? body.desc : '');
    await fs.rm(clip, { force: true });
    return result.ok ? done(result.message) : fail(result.message);
  }

  // 영상에 맞는 목소리 추천 (+ 원하면 같은 문장으로 들어 볼 샘플까지)
  if (op === 'voice_recommend') {
    const picks = recommendVoices({
      format: typeof body.format === 'string' ? body.format : undefined,
      gender: typeof body.gender === 'string' ? body.gender : undefined,
      age: typeof body.age === 'string' ? body.age : undefined,
      mood: typeof body.mood === 'string' ? body.mood : undefined,
      topic: typeof body.topic === 'string' ? body.topic : undefined,
    });
    const sample = String(body.sample || '').trim();
    const files: Attachment[] = [];
    if (sample) {
      progress('추천 목소리로 샘플을 녹음하는 중이에요', 30);
      const made = await Promise.all(picks.map((v, i) => fishSpeech(sample.slice(0, 80), { voice: v.title, label: `목소리샘플_${i + 1}_${v.title}` }, () => undefined)));
      for (const reply of made) for (const f of reply?.files || []) files.push(f);
    }
    return done(picks.map((v, i) => `${i + 1}. ${v.title} — ${v.reason}`).join('\n') + (files.length ? '\n(샘플 파일은 위 순서대로예요)' : ''), files);
  }

  // 목소리 고르기: 갈래를 주면 그 갈래의 목소리를 같은 문장으로 녹음해 들려준다 (갈래를 안 주면 갈래 목록)
  if (op === 'voice_browse') {
    const group = String(body.group || '').trim();
    const now = await savedVoice();
    if (!group) {
      return done(`목소리 갈래:\n${VOICE_GROUPS.map((g) => `- ${g.key}: ${g.label}`).join('\n')}\n- 내 목소리: 피시오디오 계정에 직접 만든 목소리\n\n지금 기본 목소리: ${now || '20대 여자_나긋나긋 쇼츠 (처음 값)'}`);
    }
    const from = Math.max(0, Number(body.from) || 0);
    const all = await browseVoices(group);
    const page = all.slice(from, from + 5);
    if (page.length === 0) return fail(`"${group}" 갈래에 목소리가 없어요`);
    const sample = String(body.sample || '안녕하세요, 이 목소리로 영상을 읽어 드릴게요.').trim().slice(0, 80);
    progress('목소리를 하나씩 녹음해 들려 드릴게요', 30);
    const made = await Promise.all(page.map((v, i) => fishSpeech(sample, { voice: v.title, label: `목소리_${from + i + 1}_${v.title}` }, () => undefined)));
    const files: Attachment[] = [];
    for (const reply of made) for (const f of reply?.files || []) files.push(f);
    const more = all.length > from + 5 ? `\n(이 갈래에 ${all.length - from - 5}개 더 있어요 — "from":${from + 5} 로 다시 부르면 이어서 들려줘요)` : '';
    return done(page.map((v, i) => `${from + i + 1}. ${v.title} — ${v.description}`).join('\n') + more + '\n(샘플 파일은 위 순서대로예요)', files);
  }

  // 기본 목소리 정하기: 다음부터 목소리를 따로 말하지 않으면 이 목소리로 읽는다
  if (op === 'voice_set') {
    const saved = await saveVoice(String(body.voice || ''));
    return saved ? done(`기본 목소리를 "${saved}" (으)로 정했어요. 이제 narration 에 voice 를 안 주면 이 목소리로 읽어요.`) : fail('그 이름의 목소리를 찾지 못했어요. voices 로 목록을 확인해.');
  }

  if (op === 'voices') {
    const list = await fishVoices();
    if (list.length === 0) return fail('피시오디오 목소리를 불러오지 못했어요');
    return done(list.map((v) => `- ${v.title}: ${v.description}`).join('\n'));
  }

  // 마무리 카드: 흰(또는 지정 색) 바탕에 로고와 브랜드 이름 — CF 끝에 붙인다
  if (op === 'endcard') {
    const seconds = Math.min(6, Math.max(1.5, Number(body.seconds) || 2.5));
    const logo = await need(body.logo);
    const esc = (t: string) => t.replace(/[\\':%]/g, ' ').replace(/[\p{Extended_Pictographic}]/gu, '').trim();
    const title = esc(String(body.text || ''));
    const sub = esc(String(body.sub || ''));
    const bg = /^#?[0-9a-fA-F]{6}$/.test(String(body.color || '')) ? String(body.color).replace('#', '0x') : 'white';
    const dark = bg !== 'white' && parseInt(bg.slice(2, 4), 16) * 0.3 + parseInt(bg.slice(4, 6), 16) * 0.59 + parseInt(bg.slice(6, 8), 16) * 0.11 < 128;
    const ink = dark ? 'white' : '0x1A1A1B';
    const font = filterPath(path.join(FONTS_DIR, 'Pretendard-ExtraBold.otf'));
    const fade = `fade=t=in:st=0:d=0.35:alpha=1`;
    const texts = [
      title ? `drawtext=fontfile='${font}':text='${title}':fontcolor=${ink}:fontsize=150:x=(w-text_w)/2:y=${logo ? 1130 : 840}:alpha='min(1,t/0.4)'` : '',
      sub ? `drawtext=fontfile='${font}':text='${sub}':fontcolor=${ink}@0.7:fontsize=62:x=(w-text_w)/2:y=${logo ? 1320 : 1040}:alpha='min(1,max(0,(t-0.2)/0.4))'` : '',
    ].filter(Boolean).join(',');
    const output = await uniquePath(OUT_DIR, '마무리카드', '.mp4');
    const args = ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${bg}:s=1080x1920:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo`];
    if (logo) args.push('-loop', '1', '-i', logo.path);
    const chain = logo
      ? `[2:v]scale=460:-1,format=rgba,${fade}[lg];[0:v][lg]overlay=(W-w)/2:${title || sub ? 620 : '(H-h)/2'}:shortest=0${texts ? `,${texts}` : ''}[v]`
      : `[0:v]${texts || 'null'}[v]`;
    args.push('-filter_complex', chain, '-map', '[v]', '-map', '1:a', '-t', String(seconds), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-c:a', 'aac', '-movflags', '+faststart', output);
    const err = await new Promise<string>((resolve) => {
      execFile(tool('ffmpeg'), args, { timeout: 120000, cwd: ffCwd(), env: toolEnv() }, (e, _o, se) => resolve(e ? String(se || e).slice(-300) : ''));
    });
    const made = err ? null : await attach(output);
    return made ? done(`마무리 카드를 만들었어요 (${seconds}초)`, [made]) : fail(`마무리 카드를 만들지 못했어요: ${err}`);
  }

  // 로고 워터마크: 영상 내내 아래(또는 위) 가운데에 작게 로고를 올린다
  if (op === 'logo') {
    const logo = await need(body.logo);
    if (!file || !logo) return fail('file 과 logo 를 찾지 못했어요');
    const width = Math.min(500, Math.max(120, Number(body.width) || 240));
    const y = body.position === 'top' ? '150' : 'H-h-190';
    const output = await uniquePath(OUT_DIR, `${path.parse(file.name).name}_로고`, '.mp4');
    const err = await new Promise<string>((resolve) => {
      execFile(tool('ffmpeg'), ['-y', '-v', 'error', '-i', file.path, '-i', logo.path, '-filter_complex', `[1:v]scale=${width}:-1[lg];[0:v][lg]overlay=(W-w)/2:${y}[v]`, '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-c:a', 'copy', '-movflags', '+faststart', output], { timeout: 300000 }, (e, _o, se) => resolve(e ? String(se || e).slice(-300) : ''));
    });
    const made = err ? null : await attach(output);
    return made ? done('로고를 올렸어요', [made]) : fail(`로고를 올리지 못했어요: ${err}`);
  }

  if (op === 'motion') {
    const cuts = Array.isArray(body.cuts) ? (body.cuts as Array<MotionSpec & { n?: number }>).slice(0, 10) : [];
    if (cuts.length === 0) return fail('cuts 가 비었어요');
    const batch = Date.now().toString(36).slice(-4);
    const files: Attachment[] = [];
    for (let i = 0; i < cuts.length; i++) {
      progress(`모션그래픽 컷을 만드는 중이에요 (${i + 1}/${cuts.length})`, (i / cuts.length) * 100);
      const made = await renderMotion(cuts[i], `_${batch}_컷${cuts[i].n || i + 1}`);
      if (!('error' in made)) files.push(made);
    }
    return files.length ? done(`모션그래픽 ${files.length}개를 만들었어요`, files) : fail('모션그래픽을 만들지 못했어요');
  }

  if (op === 'reel') {
    const narration = await need(body.narration);
    const clips: MediaFile[] = [];
    for (const p of Array.isArray(body.clips) ? body.clips : []) {
      const clip = await need(p);
      if (clip) clips.push(clip);
    }
    if (!narration || clips.length === 0) return fail('narration 과 clips 를 찾지 못했어요');
    const weights = Array.isArray(body.weights) ? (body.weights as unknown[]).map(Number) : undefined;
    return fromReply(await doReel(narration, clips, ctx, body.subtitles !== false, weights));
  }

  if (op === 'merge') {
    const clips: MediaFile[] = [];
    for (const p of Array.isArray(body.files) ? body.files : []) {
      const clip = await need(p);
      if (clip) clips.push(clip);
    }
    if (clips.length < 2) return fail('이어 붙일 영상이 2개 이상 필요해요');
    return fromReply(await doMerge(clips, ctx));
  }

  // 한 번에 마무리 편집: 조이기 → 합치기 → 효과음 → 자막 → 문구 → 배경음악 → 마무리 효과를 이어서 돌린다
  // (단계마다 따로 부르면 그때마다 기다려야 해서, 사용자가 "영상 편집도 꽤 걸린다"고 했다)
  if (op === 'finish') {
    const items: Array<{ file: MediaFile; talk: boolean; keep?: number; line?: string }> = [];
    for (const raw of Array.isArray(body.clips) ? body.clips : []) {
      const clip = await need(typeof raw === 'string' ? raw : raw?.file);
      if (clip) items.push({ file: clip, talk: typeof raw === 'object' && Boolean(raw.talk), keep: typeof raw === 'object' && Number(raw.keep) > 0 ? Number(raw.keep) : undefined, line: typeof raw === 'object' && typeof raw.line === 'string' ? raw.line.trim() : undefined });
    }
    if (items.length === 0) return fail('clips 가 비었어요');
    const steps: string[] = [];
    const stage = (from: number, to: number): { progress: Progress } => ({ progress: (text, percent) => progress(text, from + ((percent ?? 50) / 100) * (to - from)) });
    const videoOf = async (reply: Reply): Promise<MediaFile | null> => {
      const made = (reply.files || []).filter((f) => f.kind === 'video').pop();
      return made ? fileFromPath(made.path) : null;
    };

    // 1) 조이기 (이미지 컷은 그대로 둔다)
    const videos = items.filter((it) => it.file.kind === 'video');
    const tight = body.tighten === false || videos.length === 0 ? null : await doTighten(videos, stage(0, 30));
    const tightFiles = (tight?.files || []).filter((f) => f.kind === 'video');
    if (tight && tightFiles.length !== videos.length) return fail(`컷 길이를 조이다가 멈췄어요: ${tight.content.slice(0, 300)}`);
    const ordered: MediaFile[] = [];
    let v = 0;
    for (const it of items) {
      if (it.file.kind === 'image') {
        // 포스터 같은 이미지 컷은 천천히 다가가는 짧은 영상으로 바꿔서 넣는다 (그대로 합치면 한 장면만 스쳐 지나간다)
        const seconds = Math.min(8, Math.max(1.5, it.keep ?? 3));
        const frames = Math.round(seconds * 30);
        const still = await uniquePath(OUT_DIR, `${path.basename(it.file.path, path.extname(it.file.path))}_컷`, '.mp4');
        const made = await new Promise<boolean>((resolve) =>
          execFile(
            tool('ffmpeg'),
            ['-y', '-v', 'error', '-loop', '1', '-i', it.file.path, '-vf', `scale=1296:2304:force_original_aspect_ratio=increase,crop=1296:2304,zoompan=z='1+0.05*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30,format=yuv420p`, '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-an', still],
            { timeout: 120000 },
            (e) => resolve(!e)
          )
        );
        const clip = made ? await fileFromPath(still) : null;
        if (!clip) return fail(`${it.file.name} 을 영상 컷으로 바꾸지 못했어요`);
        ordered.push(clip);
      } else if (it.file.kind !== 'video' || !tight) ordered.push(it.file);
      else {
        const t = await fileFromPath(tightFiles[v++].path);
        if (t) ordered.push(t);
      }
    }
    if (tight) steps.push('컷 길이 조이기');
    // 컷마다 시작 시각 (효과음을 "몇 번째 컷"으로 지정할 수 있게)
    const starts: number[] = [];
    const lengths: number[] = [];
    let clock = 0;
    for (const f of ordered) {
      const d = f.kind === 'video' ? await probeSeconds(f.path) : 3;
      starts.push(clock);
      lengths.push(d);
      clock += d;
    }
    // 기획안의 대사를 그대로 자막으로 쓴다 (받아쓰기를 다시 하지 않아서 빠르고, 글자도 틀리지 않는다)
    const scripted: Array<{ start: number; end: number; text: string }> = [];
    items.forEach((it, i) => {
      if (!it.line || i >= starts.length) return;
      const from = starts[i] + 0.12;
      const to = starts[i] + lengths[i] - 0.15;
      if (to - from < 0.3) return;
      const words = it.line.split(/\s+/).filter(Boolean);
      if (it.line.length <= 16 || words.length < 2) {
        scripted.push({ start: from, end: to, text: it.line });
        return;
      }
      // 긴 대사는 두 줄로 나눠 차례로 보여 준다 (글자 수 비율로 시간 배분)
      // 나누는 자리: 쉼표·마침표 뒤가 있으면 그중 가운데에 가장 가까운 곳, 없으면 가운데에 가장 가까운 띄어쓰기
      const half = it.line.length / 2;
      let best = 1;
      let bestScore = Infinity;
      for (let n = 1; n < words.length; n++) {
        const len = words.slice(0, n).join(' ').length;
        const score = Math.abs(len - half) - (/[,.!?…]$/.test(words[n - 1]) ? 4 : 0);
        if (score < bestScore) {
          bestScore = score;
          best = n;
        }
      }
      const head = words.slice(0, best).join(' ');
      const tail = words.slice(best).join(' ');
      const mid = from + (to - from) * (head.length / (head.length + tail.length));
      scripted.push({ start: from, end: mid, text: head }, { start: mid, end: to, text: tail });
    });

    // 2) 합치기
    let current: MediaFile | null = ordered.length > 1 ? await videoOf(await doMerge(ordered, stage(30, 45))) : ordered[0];
    if (!current) return fail('컷을 이어 붙이지 못했어요');
    steps.push(`컷 ${ordered.length}개 합치기`);

    // 3) 효과음: {cut: 몇 번째 컷(1부터), offset: 그 컷 안에서 몇 초 뒤} 또는 {at: 초}
    const cues = (Array.isArray(body.sfx) ? body.sfx : [])
      .map((c: Record<string, unknown>) => ({
        at: Number.isFinite(Number(c.cut)) && Number(c.cut) >= 1 ? (starts[Number(c.cut) - 1] ?? 0) + (Number(c.offset) || 0) : Number(c.at) || 0,
        type: String(c.type || ''),
        volume: typeof c.volume === 'number' ? c.volume : undefined,
        seconds: typeof c.seconds === 'number' ? c.seconds : undefined,
      }))
      .filter((c: { type: string }) => c.type);
    if (cues.length > 0) {
      const next = await videoOf(await doSfx(current, cues, stage(45, 55)));
      if (next) {
        current = next;
        steps.push(`효과음 ${cues.length}개`);
      }
    }

    // 4) 자막 + 제목·고지 문구 + 마무리 효과
    const title = typeof body.title === 'string' ? body.title : undefined;
    const notice = typeof body.notice === 'string' ? body.notice : undefined;
    const fx = body.look && typeof body.look === 'object' ? (body.look as Record<string, unknown>) : null;
    const fxInput = fx ? { motion: typeof fx.motion === 'string' ? fx.motion : undefined, transition: typeof fx.transition === 'string' ? fx.transition : undefined, subAnim: typeof fx.subAnim === 'string' ? fx.subAnim : undefined, clean: typeof fx.clean === 'boolean' ? fx.clean : undefined } : undefined;
    if (scripted.length > 0 && body.subtitle !== false) {
      // 대사를 받았으면 자막·문구·효과를 한 번에 입힌다
      const next = await videoOf(await doApplyEdit(current, { subs: scripted, title, notice, fx: fxInput }, stage(55, 88)));
      if (!next) return fail('자막을 입히지 못했어요');
      current = next;
      steps.push(`자막 ${scripted.length}줄(기획안 대사 그대로)${title || notice ? ' · 문구' : ''}${fxInput ? ' · 마무리 효과' : ''}`);
    } else {
      if (body.subtitle !== false) {
        const next = await videoOf(await doSubtitle(current, true, stage(55, 72)));
        if (next) {
          current = next;
          steps.push('자막(받아쓰기)');
        }
        const fixes = Array.isArray(body.replacements) ? (body.replacements as Array<Record<string, unknown>>).map((r) => ({ from: String(r.from ?? ''), to: String(r.to ?? '') })).filter((r) => r.from) : [];
        if (fixes.length > 0) {
          const fixed = await videoOf(await doFixSubtitle(current, fixes, stage(72, 76)));
          if (fixed) current = fixed;
        }
      }
      if (title || notice) {
        const next = await videoOf(await doOverlay(current, { title, notice }, stage(76, 82)));
        if (next) {
          current = next;
          steps.push('문구');
        }
      }
      if (fxInput) {
        const next = await videoOf(await doApplyEdit(current, { fx: fxInput }, stage(82, 88)));
        if (next) {
          current = next;
          steps.push('마무리 효과');
        }
      }
    }

    // 6) 배경음악
    const music = await need(body.music);
    if (music) {
      const next = await videoOf(await doBgm(current, music, stage(88, 100), typeof body.volume === 'number' ? body.volume : undefined));
      if (next) {
        current = next;
        steps.push('배경음악');
      }
    }

    const seconds = await probeSeconds(current.path);
    return { ok: true, message: `한 번에 편집을 끝냈어요 (${steps.join(' → ')}). 완성 길이 ${seconds.toFixed(1)}초. 컷 시작 시각: ${starts.map((t, i) => `${i + 1}번 ${t.toFixed(1)}초`).join(', ')}`, files: [{ name: current.name, path: current.path, kind: current.kind, duration: seconds }] };
  }

  // 컷 길이 조이기: 컷마다 말에 맞춰(말 없는 컷은 keep 초만) 잘라서 템포를 빠르게
  if (op === 'tighten') {
    const items: Array<{ file: MediaFile; talk: boolean; keep?: number }> = [];
    for (const raw of Array.isArray(body.clips) ? body.clips : []) {
      const clip = await need(typeof raw === 'string' ? raw : raw?.file);
      if (clip) items.push({ file: clip, talk: typeof raw === 'object' && Boolean(raw.talk), keep: typeof raw === 'object' && Number(raw.keep) > 0 ? Number(raw.keep) : undefined });
    }
    if (items.length === 0) return fail('clips 가 비었어요');
    return fromReply(await doTighten(items, ctx));
  }

  if (op === 'style') {
    const design = typeof body.design === 'string' ? designFromText(body.design) : null;
    const font = typeof body.font === 'string' ? fontFromText(body.font) : null;
    if (design) await setDesign(design.key);
    if (font) await setFont(font.key);
    return done(`자막 모양: ${design?.label || '그대로'} / ${font?.label || '그대로'}`);
  }

  if (op === 'note') {
    await fs.mkdir(PLAN_DIR, { recursive: true });
    const output = await uniquePath(PLAN_DIR, safeName(String(body.title || '기획')), '.md');
    await fs.writeFile(output, String(body.text || ''), 'utf-8');
    return done(`저장했어요: ${output}`, [{ name: path.basename(output), path: output, kind: 'file', size: Buffer.byteLength(String(body.text || '')) }]);
  }

  if (op === 'duration') {
    if (!file) return fail('file 을 찾지 못했어요');
    return done(`${(await probeSeconds(file.path)).toFixed(2)}초`);
  }

  if (!file) return fail(`file 을 찾지 못했어요: ${String(body.file || '(없음)')}. 받은 파일은 ${UPLOAD_DIR}, 만든 파일은 ${OUT_DIR} 에 있어요.`);
  switch (op) {
    case 'listen': {
      // 영상·음성에서 들리는 말을 글로 받아쓴다 (에이전트가 대사를 직접 확인할 수 있게)
      const heard = await doTranscribe(file, ctx);
      const text = heard.content.replace(/[*`]/g, '').replace(/\n{2,}/g, '\n').slice(0, 1200);
      for (const f of heard.files || []) await fs.rm(f.path, { force: true }).catch(() => {});
      return { ok: true, message: text, files: [] };
    }
    case 'edit':
      return fromReply(await doEdit(file, ctx));
    case 'subtitle':
      return fromReply(await doSubtitle(file, true, ctx));
    case 'fix_subtitle':
      return fromReply(
        await doFixSubtitle(file, Array.isArray(body.replacements) ? (body.replacements as Array<Record<string, unknown>>).map((r) => ({ from: String(r.from ?? ''), to: String(r.to ?? '') })) : [], ctx)
      );
    case 'overlay':
      return fromReply(await doOverlay(file, { title: typeof body.title === 'string' ? body.title : undefined, notice: typeof body.notice === 'string' ? body.notice : undefined }, ctx));
    case 'bgm': {
      const music = await need(body.music);
      if (!music) return fail('music 파일을 찾지 못했어요');
      return fromReply(await doBgm(file, music, ctx, typeof body.volume === 'number' ? body.volume : undefined));
    }
    case 'sound': {
      const audio = await need(body.audio);
      if (!audio) return fail('audio 파일을 찾지 못했어요');
      return fromReply(await doBgm(file, audio, ctx, typeof body.volume === 'number' ? body.volume : 1, { at: Number(body.at) || 0 }));
    }
    case 'look':
      // 캡컷식 효과: 색감 · 화면 움직임 · 컷 전환 · 자막 등장 · 소리 정리 (자막·음악은 그대로 다시 입힘)
      return fromReply(
        await doApplyEdit(
          file,
          { fx: { motion: typeof body.motion === 'string' ? body.motion : undefined, transition: typeof body.transition === 'string' ? body.transition : undefined, subAnim: typeof body.subAnim === 'string' ? body.subAnim : undefined, clean: typeof body.clean === 'boolean' ? body.clean : undefined } },
          ctx
        )
      );
    case 'sfx':
      return fromReply(await doSfx(file, Array.isArray(body.cues) ? body.cues : [], ctx));
    case 'analyze':
      return fromReply(await doAnalyzeReference(file, ctx));
    case 'emphasis':
      return fromReply(await doEmphasis(file, { lines: Array.isArray(body.lines) ? body.lines : [], words: Array.isArray(body.words) ? body.words : [], clear: Boolean(body.clear) }, ctx));
    case 'cut': {
      // 완성 영상의 한 컷만 바꾸기·빼기·옮기기 (index 는 1부터)
      const index = (Number(body.index) || 1) - 1;
      if (body.do === 'replace') {
        const media = await need(body.with);
        if (!media) return fail('with 파일(새 사진·영상)을 찾지 못했어요');
        return fromReply(await doCutEdit(file, { op: 'replace', index, media }, {}, ctx));
      }
      if (body.do === 'move') return fromReply(await doCutEdit(file, { op: 'move', index, to: (Number(body.to) || 1) - 1 }, {}, ctx));
      return fromReply(await doCutEdit(file, { op: 'remove', index }, {}, ctx));
    }
    case 'speed':
      return fromReply(await doSpeed(file, Number(body.factor) || 1.2, ctx));
    case 'trim':
      return fromReply(await doTrim(file, Number(body.start) || 0, Number(body.end) || 0, ctx));
    case 'silence':
      return fromReply(await doSilence(file, ctx));
    case 'vertical':
      return fromReply(await doVertical(file, body.mode === 'blur' || body.mode === 'fit' ? body.mode : 'crop', ctx));
    case 'capcut':
      return fromReply(await doCapcut(file, ctx));
    default:
      return fail(`모르는 op 예요: ${op} (kind: ${kindOf(file.name)})`);
  }
}
