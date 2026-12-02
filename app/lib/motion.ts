// 모션그래픽 컷 만들기.
// 정보 영상에서 캐릭터 사이에 들어가는 설명 장면(삽입 컷)을, 화면 녹화 대신 움직이는 글자·도형으로 만든다.
// 생성 AI 를 쓰지 않고 이 Mac 의 ffmpeg 로 그리기 때문에 크레딧이 들지 않고 몇 초면 끝난다.
// 방식: 자막 파일(ASS)의 도형 그리기·이동·크기 변화 기능으로 장면을 짜고, 움직이는 그라데이션 배경 위에 입힌다.
import fs from 'fs/promises';
import { tool, toolEnv, filterPath, ffCwd } from './platform';
import path from 'path';
import { execFile } from 'child_process';
import { FONTS_DIR, HOME, OUT_DIR, TMP_DIR, ensureStudio, exists, uniquePath, type Attachment } from './paths';

const W = 1080;
const H = 1920;
const FONT = 'Pretendard ExtraBold';
const BODY = 'Pretendard Bold';

export type MotionKind = 'title' | 'list' | 'prompt' | 'compare';

export interface MotionSpec {
  kind: MotionKind;
  badge?: string; // 작은 꼬리표 (예: "방법 1")
  title?: string; // 큰 글자
  lines?: string[]; // title: 아래 설명 줄 / list: 항목들 / prompt: 입력창에 타이핑될 문장 / compare: [나쁜 예, 좋은 예]
  theme?: 'dark' | 'light' | 'warm' | 'cream' | 'charcoal';
  seconds?: number;
}

// 색은 ASS 형식 BBGGRR
const THEMES = {
  dark: { bg0: '0x0F172A', bg1: '0x1E293B', text: 'FFFFFF', sub: 'D1D5DB', accent: 'E4FF00', onAccent: '000000', card: '3B2A1E', cardText: 'FFFFFF' },
  light: { bg0: '0xE0ECFF', bg1: '0xBFD6FF', text: '27180F', sub: '55473F', accent: 'EB6325', onAccent: 'FFFFFF', card: 'FFFFFF', cardText: '27180F' },
  warm: { bg0: '0xFFE8CC', bg1: '0xFDBA74', text: '17191C', sub: '3C4044', accent: '0C58EA', onAccent: 'FFFFFF', card: 'FFFFFF', cardText: '17191C' },
} as const;

const ts = (t: number) => {
  const s = Math.max(0, t);
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};
const clean = (s: string) => s.replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim();

// 한 줄이 너무 길면 단어 단위로 줄을 나눈다 (글자 수 기준)
function wrap(text: string, max: number): string[] {
  const words = clean(text).split(' ');
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > max) {
      out.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) out.push(cur);
  return out;
}

// 둥근 사각형 도형 (왼쪽 위가 0,0)
function roundRect(w: number, h: number, r: number): string {
  const k = Math.round(r * 0.45);
  return `m ${r} 0 l ${w - r} 0 b ${w - k} 0 ${w} ${k} ${w} ${r} l ${w} ${h - r} b ${w} ${h - k} ${w - k} ${h} ${w - r} ${h} l ${r} ${h} b ${k} ${h} 0 ${h - k} 0 ${h - r} l 0 ${r} b 0 ${k} ${k} 0 ${r} 0`;
}

interface Ev {
  start: number;
  end: number;
  style: 'Shape' | 'Big' | 'Body' | 'Small';
  text: string;
}

// 도형: 가운데 기준(cx, cy)에 w×h 둥근 상자. 살짝 커지면서 나타난다.
function box(evs: Ev[], t: number, end: number, cx: number, cy: number, w: number, h: number, color: string, r = 36, alpha = '00') {
  const x = Math.round(cx - w / 2);
  const y = Math.round(cy - h / 2);
  evs.push({
    start: t, end, style: 'Shape',
    text: `{\\an7\\pos(${x},${y})\\1c&H${color}&\\1a&H${alpha}&\\fad(180,0)\\p1}${roundRect(w, h, r)}{\\p0}`,
  });
}

// 글자: 아래에서 위로 살짝 올라오며 나타난다
function rise(evs: Ev[], t: number, end: number, style: Ev['style'], x: number, y: number, text: string, color: string, size?: number, an = 5) {
  evs.push({
    start: t, end, style,
    text: `{\\an${an}\\move(${x},${y + 50},${x},${y},0,280)\\fad(220,0)\\1c&H${color}&${size ? `\\fs${size}` : ''}}${text}`,
  });
}

// 글자: 작았다가 통 하고 커지며 나타난다
function pop(evs: Ev[], t: number, end: number, style: Ev['style'], x: number, y: number, text: string, color: string, size?: number) {
  evs.push({
    start: t, end, style,
    text: `{\\an5\\pos(${x},${y})\\fad(120,0)\\1c&H${color}&${size ? `\\fs${size}` : ''}\\fscx70\\fscy70\\t(0,180,\\fscx106\\fscy106)\\t(180,300,\\fscx100\\fscy100)}${text}`,
  });
}

function build(spec: MotionSpec, seconds: number): { ass: string; theme: (typeof THEMES)[keyof typeof THEMES] } {
  const basicTheme = spec.theme === 'cream' ? 'warm' : spec.theme === 'charcoal' ? 'dark' : spec.theme;
  const c = THEMES[basicTheme && THEMES[basicTheme] ? basicTheme : 'dark'];
  const evs: Ev[] = [];
  const end = seconds;
  const lines = (spec.lines || []).map(clean).filter(Boolean);
  const title = clean(spec.title || '');
  let y = 0;

  // 꼬리표 (위쪽 알약 모양)
  const badge = (cy: number, t = 0.1) => {
    if (!spec.badge) return;
    const label = clean(spec.badge);
    const w = Math.max(260, label.length * 70 + 110);
    box(evs, t, end, W / 2, cy, w, 124, c.accent, 62);
    pop(evs, t + 0.05, end, 'Body', W / 2, cy, label, c.onAccent, 66);
  };

  if (spec.kind === 'list') {
    // 제목 + 번호 붙은 항목이 하나씩 등장
    const items = lines.slice(0, 5);
    const rowH = 240;
    const blockH = (title ? 320 : 0) + items.length * rowH;
    y = Math.round(H / 2 - blockH / 2) - 90; // 아래 자막 자리를 비워 둔다
    badge(y - 130);
    if (title) {
      wrap(title, 9).slice(0, 2).forEach((line, i) => pop(evs, 0.25 + i * 0.1, end, 'Big', W / 2, y + 70 + i * 130, line, c.text, 112));
      y += 320;
    }
    const step = Math.min(0.9, Math.max(0.45, (seconds - 1.6) / Math.max(1, items.length)));
    items.forEach((item, i) => {
      const t = 0.8 + i * step;
      const cy = y + i * rowH + rowH / 2;
      box(evs, t, end, W / 2, cy, 960, 200, c.card, 40);
      box(evs, t + 0.05, end, 160, cy, 120, 120, c.accent, 60);
      pop(evs, t + 0.1, end, 'Body', 160, cy, String(i + 1), c.onAccent, 70);
      rise(evs, t + 0.12, end, 'Body', 250, cy, wrap(item, 10).slice(0, 2).join('\\N'), c.cardText, item.length > 10 ? 58 : 72, 4);
    });
  } else if (spec.kind === 'prompt') {
    // 입력창에 문장이 타이핑되는 장면
    const text = lines.join(' ') || title;
    const wrapped = wrap(text, 10).slice(0, 6);
    const cardH = 260 + wrapped.length * 112;
    const cy = H / 2 - 20;
    badge(cy - cardH / 2 - 330);
    if (title && lines.length) wrap(title, 12).slice(0, 2).forEach((line, i) => pop(evs, 0.2 + i * 0.1, end, 'Big', W / 2, cy - cardH / 2 - 170 + i * 120, line, c.text, 104));
    box(evs, 0.35, end, W / 2, cy, 960, cardH, c.card, 48);
    rise(evs, 0.45, end, 'Small', 110, cy - cardH / 2 + 80, '이렇게 입력하세요', c.accent, 48, 4);
    // 글자가 한 자씩 찍힌다
    const full = wrapped.join('\n');
    const typeStart = 0.8;
    const typeEnd = Math.max(typeStart + 0.8, Math.min(seconds - 1.0, typeStart + full.length * 0.07));
    const chars = [...full];
    const steps = Math.min(chars.length, 48);
    for (let i = 1; i <= steps; i++) {
      const upto = Math.round((chars.length * i) / steps);
      const t0 = typeStart + ((typeEnd - typeStart) * (i - 1)) / steps;
      const t1 = i === steps ? end : typeStart + ((typeEnd - typeStart) * i) / steps;
      const shown = chars.slice(0, upto).join('').replace(/\n/g, '\\N');
      evs.push({
        start: t0, end: t1, style: 'Body',
        text: `{\\an7\\pos(110,${Math.round(cy - cardH / 2 + 140)})\\1c&H${c.cardText}&\\fs78}${shown}${i < steps ? '▌' : ''}`,
      });
    }
  } else if (spec.kind === 'compare') {
    // 나쁜 예(위) → 좋은 예(아래)
    const bad = lines[0] || '';
    const good = lines[1] || '';
    const cy = H / 2 - 30;
    badge(cy - 700);
    if (title) wrap(title, 9).slice(0, 2).forEach((line, i) => pop(evs, 0.2 + i * 0.1, end, 'Big', W / 2, cy - 540 + i * 120, line, c.text, 104));
    const half = Math.max(1.2, seconds * 0.4);
    box(evs, 0.5, end, W / 2, cy - 200, 960, 340, c.card, 44);
    rise(evs, 0.6, end, 'Small', 110, cy - 310, '이렇게 말고', '4040E0', 50, 4);
    rise(evs, 0.7, end, 'Body', 110, cy - 180, wrap(bad, 11).slice(0, 2).join('\\N'), c.cardText, 70, 4);
    box(evs, half, end, W / 2, cy + 200, 960, 340, c.accent, 44);
    rise(evs, half + 0.1, end, 'Small', 110, cy + 90, '이렇게 하세요', c.onAccent, 50, 4);
    rise(evs, half + 0.2, end, 'Body', 110, cy + 220, wrap(good, 11).slice(0, 2).join('\\N'), c.onAccent, 70, 4);
  } else {
    // title: 꼬리표 + 큰 제목 + 밑줄 + 설명 줄
    const big = wrap(title || lines[0] || '', 7).slice(0, 3);
    const sub = (title ? lines : lines.slice(1)).flatMap((l) => wrap(l, 12)).slice(0, 4);
    const blockH = big.length * 190 + (sub.length ? 110 + sub.length * 110 : 0);
    y = Math.round(H / 2 - blockH / 2) - 60;
    badge(y - 170);
    big.forEach((line, i) => pop(evs, 0.25 + i * 0.12, end, 'Big', W / 2, y + 90 + i * 190, line, c.text, big.some((l) => l.length > 6) ? 140 : 170));
    y += big.length * 190 + 30;
    // 밑줄이 가운데에서 양쪽으로 자란다
    evs.push({
      start: 0.55, end, style: 'Shape',
      text: `{\\an5\\pos(${W / 2},${y})\\1c&H${c.accent}&\\fscx0\\t(0,350,\\fscx100)\\p1}m 0 0 l 640 0 640 20 0 20{\\p0}`,
    });
    const step = Math.min(0.6, Math.max(0.3, (seconds - 1.6) / Math.max(1, sub.length)));
    sub.forEach((line, i) => rise(evs, 0.9 + i * step, end, 'Body', W / 2, y + 120 + i * 110, line, c.sub, 76));
  }

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding
Style: Shape,${FONT},20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: Big,${FONT},120,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,60,60,0,1
Style: Body,${BODY},60,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,60,60,0,1
Style: Small,${BODY},40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,60,60,0,1

[Events]
Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
`;
  const body = evs
    .map((e, i) => `Dialogue: ${e.style === 'Shape' ? 0 : 1 + (i % 3)},${ts(e.start)},${ts(Math.max(e.start + 0.05, e.end))},${e.style},,0,0,0,,${e.text}`)
    .join('\n');
  return { ass: `${header}${body}\n`, theme: c };
}


function ffmpeg(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(tool('ffmpeg'), args, { timeout: 180000, maxBuffer: 1024 * 1024 * 8, cwd: ffCwd(), env: toolEnv() }, (error, _stdout, stderr) =>
      resolve({ ok: !error, out: String(stderr || error || '').slice(-600) })
    );
  });
}

// 기본형: ffmpeg 만으로 그리는 단순한 모션그래픽 (고급형을 쓸 수 없을 때의 대비책)
async function renderMotionBasic(spec: MotionSpec, label = ''): Promise<Attachment | { error: string }> {
  await ensureStudio();
  const seconds = Math.min(15, Math.max(2, Number(spec.seconds) || 5));
  const { ass, theme } = build(spec, seconds);
  const assPath = path.join(TMP_DIR, `motion_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.ass`);
  await fs.writeFile(assPath, ass, 'utf-8');
  const stamp = new Date().toLocaleString('sv-SE').slice(5, 16).replace(/[-:]/g, '').replace(' ', '_');
  const output = await uniquePath(OUT_DIR, `모션_${stamp}${label}`, '.mp4');
  const { ok, out } = await ffmpeg([
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `gradients=s=${W}x${H}:c0=${theme.bg0}:c1=${theme.bg1}:x0=0:y0=0:x1=${W}:y1=${H}:speed=0.012:d=${seconds}:r=30`,
    '-vf', `ass=${filterPath(assPath)}:fontsdir=${filterPath(FONTS_DIR)},format=yuv420p`,
    '-t', String(seconds), '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-movflags', '+faststart', output,
  ]);
  await fs.rm(assPath, { force: true });
  if (!ok) return { error: out };
  const stat = await fs.stat(output);
  return { name: path.basename(output), path: output, kind: 'video', size: stat.size, duration: seconds, width: W, height: H };
}

// ───────────────────────── 고급형: HTML 로 그려서 영상으로 (HyperFrames) ─────────────────────────
// 카드·입력창 목업, 부드러운 그림자, 글자 타이핑 같은 디자인은 HTML/CSS 로 그리고
// HyperFrames 가 한 프레임씩 찍어 영상으로 만든다. 크레딧은 들지 않는다.

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// *별표* 로 감싼 낱말은 강조색으로 칠한다
const mark = (t: string) => esc(clean(t)).replace(/\*([^*]+)\*/g, '<b class="hl">$1</b>');
const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

const LOOKS = {
  cream: { bg: '#F4F1EA', dot: 'rgba(26,26,26,0.07)', ink: '#1B1B1A', sub: '#6B6862', card: '#FFFFFF', line: 'rgba(26,26,26,0.08)', field: '#F7F5F0', accent: '#E0613F', onAccent: '#FFFFFF', shadow: '0 30px 80px rgba(60,40,20,0.14), 0 6px 18px rgba(60,40,20,0.08)' },
  charcoal: { bg: '#1B1B1A', dot: 'rgba(255,255,255,0.06)', ink: '#FFFFFF', sub: '#A8A49C', card: '#262624', line: 'rgba(255,255,255,0.09)', field: '#30302E', accent: '#E8704A', onAccent: '#FFFFFF', shadow: '0 30px 90px rgba(0,0,0,0.5), 0 6px 18px rgba(0,0,0,0.35)' },
} as const;

function buildHtml(spec: MotionSpec, seconds: number): string {
  const look = LOOKS[spec.theme === 'charcoal' || spec.theme === 'dark' ? 'charcoal' : 'cream'];
  const lines = (spec.lines || []).map(clean).filter(Boolean);
  const title = clean(spec.title || '');
  const badge = clean(spec.badge || '');
  const D = seconds;
  let body = '';
  let script = '';

  if (spec.kind === 'prompt') {
    const text = lines.join(' ') || title.replace(/\*/g, '');
    const typeEnd = Math.max(1.4, Math.min(D * 0.6, 0.9 + text.length * 0.065));
    body = `
      <div class="card" id="card">
        <div class="bar"><span class="dotc"></span><span class="dotc"></span><span class="dotc"></span><span class="barlabel">새 채팅</span></div>
        <div class="field">
          <div class="hint">이렇게 입력하세요</div>
          <div class="typed"><span id="typed"></span><span id="caret" class="caret"></span></div>
          <div class="fieldrow"><span class="plus">＋</span><span class="send" id="send"><svg viewBox="0 0 24 24" width="44" height="44"><path d="M12 19V6M6 11l6-6 6 6" fill="none" stroke="${look.onAccent}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span></div>
        </div>
      </div>`;
    script = `
      const full = ${json(text)};
      const typed = document.getElementById('typed');
      const state = { n: 0 };
      tl.fromTo('#card', { opacity: 0, y: 70, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.55, ease: 'power3.out' }, 0.3);
      tl.fromTo(state, { n: 0 }, { n: full.length, duration: ${(typeEnd - 0.9).toFixed(2)}, ease: 'none', onUpdate: () => { typed.textContent = full.slice(0, Math.round(state.n)); } }, 0.9);
      tl.fromTo('#caret', { opacity: 1 }, { opacity: 0, duration: 0.01 }, ${(typeEnd + 0.35).toFixed(2)});
      tl.fromTo('#send', { scale: 1 }, { scale: 1.22, duration: 0.14, ease: 'power2.out', yoyo: true, repeat: 1 }, ${(typeEnd + 0.12).toFixed(2)});
      tl.fromTo('#card', { y: 0 }, { y: -14, duration: 0.5, ease: 'sine.inOut', yoyo: true, repeat: 1 }, ${(typeEnd + 0.4).toFixed(2)});`;
  } else if (spec.kind === 'compare') {
    const half = Math.max(1.1, D * 0.36);
    body = `
      <div class="stack">
        <div class="card mini" id="bad"><div class="tag bad">✕ 이렇게 말고</div><div class="cardtext" id="badtext">${esc(lines[0] || '')}<span class="strike" id="strike"></span></div></div>
        <div class="card mini good" id="good"><div class="tag ok">✓ 이렇게 하세요</div><div class="cardtext">${esc(lines[1] || '')}</div></div>
      </div>`;
    script = `
      tl.fromTo('#bad', { opacity: 0, x: -90, rotation: -2 }, { opacity: 1, x: 0, rotation: 0, duration: 0.5, ease: 'power3.out' }, 0.35);
      tl.fromTo('#strike', { scaleX: 0 }, { scaleX: 1, duration: 0.35, ease: 'power2.out' }, ${(half - 0.45).toFixed(2)});
      tl.fromTo('#bad', { opacity: 1 }, { opacity: 0.45, duration: 0.3 }, ${(half - 0.2).toFixed(2)});
      tl.fromTo('#good', { opacity: 0, x: 90, scale: 0.94 }, { opacity: 1, x: 0, scale: 1, duration: 0.55, ease: 'back.out(1.6)' }, ${half.toFixed(2)});
      tl.fromTo('#good', { scale: 1 }, { scale: 1.035, duration: 0.5, ease: 'sine.inOut', yoyo: true, repeat: 1 }, ${(half + 0.7).toFixed(2)});`;
  } else if (spec.kind === 'list') {
    const items = lines.slice(0, 5);
    const step = Math.min(0.7, Math.max(0.22, (D * 0.55 - 0.7) / Math.max(1, items.length)));
    body = `<div class="card" id="card"><div class="rows">${items
      .map((item, i) => `<div class="row" id="row${i}"><span class="num">${i + 1}</span><span class="rowtext">${esc(item)}</span><span class="check" id="chk${i}">✓</span></div>`)
      .join('')}</div></div>`;
    script = `
      tl.fromTo('#card', { opacity: 0, y: 70, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.55, ease: 'power3.out' }, 0.3);
      ${items.map((_, i) => `tl.fromTo('#row${i}', { opacity: 0, x: -50 }, { opacity: 1, x: 0, duration: 0.4, ease: 'power3.out' }, ${(0.7 + i * step).toFixed(2)});
      tl.fromTo('#chk${i}', { scale: 0, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.3, ease: 'back.out(2.4)' }, ${(0.95 + i * step).toFixed(2)});`).join('\n      ')}`;
  } else {
    const sub = lines.slice(0, 3);
    body = `
      <div class="card hero" id="card">
        <div class="heroword" id="heroword">${mark(spec.title || lines[0] || '')}</div>
        <div class="underline" id="underline"></div>
        ${sub.map((l, i) => `<div class="subline" id="sub${i}">${esc(l)}</div>`).join('')}
      </div>`;
    script = `
      tl.fromTo('#card', { opacity: 0, y: 70, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.55, ease: 'power3.out' }, 0.3);
      tl.fromTo('#heroword', { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(1.9)' }, 0.55);
      tl.fromTo('#underline', { scaleX: 0 }, { scaleX: 1, duration: 0.45, ease: 'power3.out' }, 0.95);
      ${sub.map((_, i) => `tl.fromTo('#sub${i}', { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power3.out' }, ${(1.2 + i * Math.min(0.45, Math.max(0.2, (D * 0.55 - 1.2) / Math.max(1, sub.length)))).toFixed(2)});`).join('\n      ')}`;
  }

  // 위쪽 머리글: 꼬리표 + (prompt·compare·list 에서는) 제목
  const showHead = spec.kind !== 'title' && title;
  const head = `
      <div class="head">
        ${badge ? `<div class="badge" id="badge">${esc(badge)}</div>` : ''}
        ${showHead ? `<div class="headline" id="headline">${mark(spec.title || '')}</div>` : ''}
      </div>`;
  const bobs = Math.max(1, Math.floor((D - 1) / 1.2));

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=${W}, height=${H}" />
<script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
<style>
  @font-face { font-family: 'PT'; font-weight: 800; src: url('assets/fonts/Pretendard-ExtraBold.otf'); }
  @font-face { font-family: 'PT'; font-weight: 700; src: url('assets/fonts/Pretendard-Bold.otf'); }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${W}px; height: ${H}px; overflow: hidden; background: ${look.bg}; }
  #root { position: relative; width: 100%; height: 100%; font-family: 'PT', sans-serif; color: ${look.ink};
    background-image: radial-gradient(${look.dot} 2.5px, transparent 2.5px); background-size: 44px 44px; }
  .scene { position: absolute; inset: 0; }
  /* 위 360px 는 영상 제목 자리, 아래 30% 는 자막 자리로 비워 둔다 */
  .stage { position: absolute; left: 70px; right: 70px; top: 360px; height: 880px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 40px; }
  .head { display: flex; flex-direction: column; align-items: center; gap: 30px; text-align: center; }
  .badge { background: ${look.accent}; color: ${look.onAccent}; font-weight: 800; font-size: 50px; padding: 16px 44px; border-radius: 999px; letter-spacing: -0.01em; }
  .headline { font-weight: 800; font-size: 84px; line-height: 1.18; letter-spacing: -0.03em; word-break: keep-all; max-width: 900px; }
  .hl { color: ${look.accent}; font-weight: 800; }
  .card { width: 940px; background: ${look.card}; border-radius: 52px; box-shadow: ${look.shadow}; border: 2px solid ${look.line}; padding: 44px; }
  .bar { display: flex; align-items: center; gap: 14px; margin-bottom: 34px; }
  .dotc { width: 22px; height: 22px; border-radius: 50%; background: ${look.line}; }
  .dotc:first-child { background: ${look.accent}; }
  .barlabel { margin-left: 14px; font-size: 38px; font-weight: 700; color: ${look.sub}; }
  .field { background: ${look.field}; border-radius: 36px; padding: 40px 40px 30px; border: 2px solid ${look.line}; }
  .hint { font-size: 36px; font-weight: 700; color: ${look.accent}; margin-bottom: 20px; }
  .typed { font-size: 66px; font-weight: 800; line-height: 1.3; letter-spacing: -0.025em; word-break: keep-all; min-height: 180px; }
  .caret { display: inline-block; width: 6px; height: 70px; background: ${look.accent}; margin-left: 6px; vertical-align: -10px; }
  .fieldrow { display: flex; justify-content: space-between; align-items: center; margin-top: 26px; }
  .plus { font-size: 52px; color: ${look.sub}; }
  .send { width: 92px; height: 92px; border-radius: 26px; background: ${look.accent}; display: flex; align-items: center; justify-content: center; }
  .stack { display: flex; flex-direction: column; gap: 40px; }
  .card.mini { padding: 44px 48px; position: relative; }
  .card.good { border: 5px solid ${look.accent}; }
  .tag { font-size: 40px; font-weight: 800; margin-bottom: 18px; }
  .tag.bad { color: ${look.sub}; }
  .tag.ok { color: ${look.accent}; }
  .cardtext { position: relative; display: inline-block; font-size: 72px; font-weight: 800; line-height: 1.3; letter-spacing: -0.025em; word-break: keep-all; }
  .strike { position: absolute; left: -8px; right: -8px; top: 52%; height: 8px; background: ${look.accent}; border-radius: 4px; transform-origin: left center; }
  .rows { display: flex; flex-direction: column; gap: 26px; }
  .row { display: flex; align-items: center; gap: 30px; background: ${look.field}; border-radius: 32px; padding: 30px 34px; border: 2px solid ${look.line}; }
  .num { flex: none; width: 96px; height: 96px; border-radius: 28px; background: ${look.accent}; color: ${look.onAccent}; font-size: 58px; font-weight: 800; display: flex; align-items: center; justify-content: center; }
  .rowtext { flex: 1; font-size: 66px; font-weight: 800; letter-spacing: -0.025em; word-break: keep-all; line-height: 1.2; }
  .check { flex: none; font-size: 60px; font-weight: 800; color: ${look.accent}; }
  .card.hero { text-align: center; padding: 80px 50px; }
  .heroword { font-size: 150px; font-weight: 800; line-height: 1.12; letter-spacing: -0.04em; word-break: keep-all; }
  .underline { width: 520px; height: 18px; border-radius: 9px; background: ${look.accent}; margin: 34px auto 30px; }
  .subline { font-size: 60px; font-weight: 700; color: ${look.sub}; line-height: 1.4; word-break: keep-all; }
  /* 작은 도우미 캐릭터 */
  .buddy { position: absolute; left: 50%; margin-left: -70px; top: 1225px; width: 140px; height: 110px; }
  .buddy .b { position: absolute; left: 10px; top: 0; width: 120px; height: 84px; border-radius: 20px; background: ${look.accent}; }
  .buddy .e { position: absolute; top: 28px; width: 16px; height: 22px; border-radius: 6px; background: ${look.bg}; }
  .buddy .e.l { left: 44px; } .buddy .e.r { left: 80px; }
  .buddy .f { position: absolute; top: 80px; width: 18px; height: 26px; border-radius: 6px; background: ${look.accent}; }
  .buddy .a { position: absolute; top: 30px; width: 18px; height: 34px; border-radius: 8px; background: ${look.accent}; }
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${D}" data-width="${W}" data-height="${H}" data-fps="30">
  <div class="scene clip" id="scene" data-start="0" data-duration="${D}" data-track-index="0" data-layout-allow-overflow>
    <div class="stage">${head}${body}</div>
    <div class="buddy" id="buddy"><div class="b"></div><div class="e l"></div><div class="e r"></div><div class="a" style="left:-6px"></div><div class="a" style="left:128px"></div><div class="f" style="left:26px"></div><div class="f" style="left:54px"></div><div class="f" style="left:82px"></div><div class="f" style="left:110px"></div></div>
  </div>
</div>
<script>
  const tl = gsap.timeline({ paused: true });
  ${badge ? `tl.fromTo('#badge', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.4, ease: 'back.out(2)' }, 0.08);` : ''}
  ${showHead ? `tl.fromTo('#headline', { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.45, ease: 'power3.out' }, 0.18);` : ''}
  ${script}
  tl.fromTo('#buddy', { opacity: 0, y: 60, scale: 0.6 }, { opacity: 1, y: 0, scale: 1, duration: 0.45, ease: 'back.out(2.2)' }, 0.6);
  tl.fromTo('#buddy', { y: 0 }, { y: -18, duration: 0.6, ease: 'sine.inOut', yoyo: true, repeat: ${bobs * 2 - 1} }, 1.1);
  tl.fromTo('#scene', { opacity: 1 }, { opacity: 1, duration: ${D} }, 0);
  window.__timelines["main"] = tl;
  tl.seek(0);
</script>
</body>
</html>
`;
}

// 이 Mac 에 설치된 HyperFrames 실행 파일을 찾는다 (프로젝트에 설치한 것 → 예전에 받아 둔 것 순)
async function findHyperframes(): Promise<string | null> {
  const local = path.join(process.cwd(), 'node_modules/hyperframes/bin/hyperframes.mjs');
  if (await exists(local)) return local;
  const cache = path.join(HOME, '.npm/_npx');
  const dirs = await fs.readdir(cache).catch(() => [] as string[]);
  let best: { file: string; time: number } | null = null;
  for (const d of dirs) {
    const file = path.join(cache, d, 'node_modules/hyperframes/bin/hyperframes.mjs');
    const stat = await fs.stat(file).catch(() => null);
    if (stat && (!best || stat.mtimeMs > best.time)) best = { file, time: stat.mtimeMs };
  }
  return best?.file || null;
}

// 모션그래픽 컷 하나를 영상 파일로 만든다 (고급형 → 안 되면 기본형)
export async function renderMotion(spec: MotionSpec, label = ''): Promise<Attachment | { error: string }> {
  await ensureStudio();
  const seconds = Math.min(15, Math.max(2, Number(spec.seconds) || 5));
  const hf = await findHyperframes();
  if (!hf) return renderMotionBasic(spec, label);
  const dir = path.join(TMP_DIR, `hf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  try {
    await fs.mkdir(path.join(dir, 'assets/fonts'), { recursive: true });
    for (const font of ['Pretendard-ExtraBold.otf', 'Pretendard-Bold.otf']) {
      await fs.copyFile(path.join(FONTS_DIR, font), path.join(dir, 'assets/fonts', font)).catch(() => {});
    }
    await fs.writeFile(path.join(dir, 'index.html'), buildHtml(spec, seconds), 'utf-8');
    await fs.writeFile(path.join(dir, 'hyperframes.json'), JSON.stringify({ name: 'motion' }), 'utf-8');
    const stamp = new Date().toLocaleString('sv-SE').slice(5, 16).replace(/[-:]/g, '').replace(' ', '_');
    const output = await uniquePath(OUT_DIR, `모션_${stamp}${label}`, '.mp4');
    const done = await new Promise<{ ok: boolean; out: string }>((resolve) => {
      execFile(
        process.execPath,
        [hf, 'render', dir, '-o', output, '--fps', '30', '--quality', 'looks', '--quiet'],
        { timeout: 240000, maxBuffer: 1024 * 1024 * 16, env: toolEnv() },
        (error, stdout, stderr) => resolve({ ok: !error, out: String(stderr || stdout || error || '').slice(-800) })
      );
    });
    if (!done.ok || !(await exists(output))) {
      console.warn('고급 모션그래픽 렌더 실패, 기본형으로 대신합니다:', done.out);
      return renderMotionBasic(spec, label);
    }
    const stat = await fs.stat(output);
    return { name: path.basename(output), path: output, kind: 'video', size: stat.size, duration: seconds, width: W, height: H };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
