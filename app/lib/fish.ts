// 피시오디오(Fish Audio) 나레이션 — 사용자가 직접 만든 목소리(홍아린, 푸드 쇼핑 음성 등)로 읽는다.
// 키는 ~/Movies/숏폼스튜디오/tts-keys.json 의 "fish" 값.
import fs from 'fs/promises';
import { tool, toolEnv } from './platform';
import path from 'path';
import { execFile } from 'child_process';
import type { Progress } from './jobs';
import { OUT_DIR, SETTINGS_PATH, STUDIO_PATH, uniquePath, type Reply } from './paths';

const FISH_TTS = 'https://api.fish.audio/v1/tts';
const FISH_MODELS = 'https://api.fish.audio/model?self=true&page_size=40';
const FISH_MODEL = 's2.1-pro-free';
const DEFAULT_VOICE = '20대 여자_나긋나긋 쇼츠';
// 피시오디오에서 많이 쓰이는 공개 한국어 목소리 (2026-11-17 조사: 사용 횟수·좋아요 순으로 고르고, 같은 문장을 녹음해 받아쓰기가 정확한 것만 남김).
// 실존 인물·기존 캐릭터를 흉내 낸 목소리는 넣지 않는다. tags 는 자동 추천에 쓴다.
interface CatalogVoice extends FishVoice {
  gender: '여' | '남';
  age: '어린이' | '청년' | '중년' | '노년';
  tags: string[];
}
const CATALOG: CatalogVoice[] = [
  { id: '4e118bfbb83e401c84699c09b5f08257', title: '20대 여자_나긋나긋 쇼츠', gender: '여', age: '청년', tags: ['기본', '쇼츠', '정보', 'CF', '음식', '나긋', '편안', '일상'], description: '인기 1위. 나긋나긋하고 듣기 편한 20대 여성 (기본)' },
  { id: '4a81bbbb5cd44f22922bf934cb93b369', title: '일반여성2', gender: '여', age: '청년', tags: ['광고', 'CF', '음식', '제품', '밝은', '활기', '쇼츠'], description: '밝고 활기찬 광고 나레이션' },
  { id: '0ccd4dc7f23d4935956e225e158484c9', title: '20대 여성', gender: '여', age: '청년', tags: ['광고', 'CF', '뷰티', '프리미엄', '매끄러운', '차분'], description: '매끄럽고 또렷한 광고 나레이션' },
  { id: '54f52a4d2b994612a30306b4a2a95758', title: '20대여성쇼츠(인플루언서스타일)', gender: '여', age: '청년', tags: ['인플루언서', '룩북', '패션', '뷰티', '통통', '활기', '브이로그'], description: '통통 튀는 인플루언서 말투' },
  { id: '46939387dd944a45a399bd92b8de52cb', title: '20대 여지_내돈내산 쇼츠', gender: '여', age: '청년', tags: ['리뷰', '후기', '내돈내산', '제품', '쇼핑', '친근'], description: '내돈내산 후기 느낌' },
  { id: '120a8fd495b7416db5e6cb59acbb50b7', title: '30대 여성 리뷰톤', gender: '여', age: '중년', tags: ['리뷰', '꿀팁', '살림', '육아', '건강', '제품', '친근'], description: '꿀팁·제품 리뷰를 친근하게' },
  { id: '753e7e75671d4479a7aec0e574fbc353', title: '2030 주부', gender: '여', age: '중년', tags: ['쇼핑', '살림', '주부', '식품', '건강', '활기', '광고'], description: '활기차고 친근한 주부 톤' },
  { id: 'd74f023d1525420797aed41b5d421c05', title: '똑부러지는 긍정 아나운서 여자', gender: '여', age: '청년', tags: ['정보', '뉴스', '교육', '설명', '또렷', '전문'], description: '또렷하고 긍정적인 아나운서 톤' },
  { id: 'ff2945cbfd274c85b440bd39d8cb3729', title: '여자 성우 A', gender: '여', age: '청년', tags: ['드라마', '감성', '위로', '차분', '부드러운', '스토리'], description: '차분하고 부드러운 성우 톤' },
  { id: '2f06c7a428e9431fadd60af4dfe91763', title: '차분한 한국어 내레이션', gender: '여', age: '중년', tags: ['다큐', '드라마', '스토리', '감성', '차분', '깊이'], description: '차분하고 깊이 있는 내레이션' },
  { id: '85ac82e33b014a16abe9d0b4b9b0cb68', title: '애니메이션', gender: '여', age: '청년', tags: ['애니메이션', '캐릭터', '귀여운', '발랄', '동화'], description: '발랄하고 생기 있는 애니메이션 톤' },
  { id: '8db3d004d5024c69abe382d47601f58d', title: '명랑한 소녀', gender: '여', age: '어린이', tags: ['애니메이션', '캐릭터', '소녀', '귀여운', '동화'], description: '밝고 명랑한 소녀' },
  { id: 'e1b08ec6597d4770aff6fec0f1908572', title: '명랑한 어린이', gender: '여', age: '어린이', tags: ['애니메이션', '캐릭터', '어린이', '동물', '귀여운', '교육', '동화'], description: '발랄한 어린이 (동물·아이 캐릭터)' },
  { id: 'b4ca3ca94ade407a9a5fb42e627cd3d6', title: '정겨운 할머니 목소리', gender: '여', age: '노년', tags: ['할머니', '드라마', '정겨운', '전통', '음식'], description: '따뜻하고 정겨운 할머니' },
  { id: '29da56534ac84ccd81092be4359a1639', title: '개인 기본음성 - 나레이션', gender: '남', age: '중년', tags: ['정보', '교육', '설명', '전문', '진지', '기본'], description: '전문적이고 차분한 남성 나레이션 (남성 기본)' },
  { id: '9a50287ddd26414690b538539ad52d61', title: '차분한 해설가', gender: '남', age: '중년', tags: ['정보', '해설', '교육', '차분', '설명'], description: '차분한 해설·정보 전달' },
  { id: 'f6beac22c00545edb0c11b8219cad259', title: '다큐멘터리', gender: '남', age: '중년', tags: ['다큐', '스토리', '깊은', '드라마', '진지'], description: '깊이 있는 다큐멘터리 톤' },
  { id: 'e5dc7fb101ba406c8e9cdbae7067f9ba', title: '중후한 전문가 남자 목소리', gender: '남', age: '중년', tags: ['전문', '프리미엄', '광고', '건강', '금융', '신뢰'], description: '중후하고 신뢰감 있는 전문가' },
  { id: 'd5fb36c677a742f5866126b5116fef2f', title: '활기찬 젊은 남성', gender: '남', age: '청년', tags: ['광고', 'CF', '활기', '제품', '설득'], description: '친근하고 설득력 있는 젊은 남성' },
  { id: 'cf29a0584a4341259729577595fe96a3', title: '20대남성쇼츠', gender: '남', age: '청년', tags: ['쇼츠', '활기', '일상', '리뷰', '캐릭터'], description: '에너지 있는 20대 남성 쇼츠 톤' },
  { id: '6bb94bd3a2414816a913b67dd340ef3a', title: '릴스말투남자', gender: '남', age: '청년', tags: ['릴스', '인플루언서', '활기', '쇼츠', '꿀팁'], description: '릴스 말투의 신나는 남성' },
  { id: '8f554770038046a382259c8871cc325d', title: '2,30대 남성 (정보성 유튜버)', gender: '남', age: '청년', tags: ['정보', '꿀팁', 'AI', 'IT', '유튜브', '설명'], description: '정보성 유튜버 톤' },
  { id: '3fb0982238a342d9b2bac71413a62287', title: '쇼츠 제품소개(남)', gender: '남', age: '중년', tags: ['제품', '쇼핑', '광고', '또렷'], description: '제품 소개용 남성' },
  { id: '61c15a82fe964c76b01313035b81d4ce', title: '쇼핑_남성', gender: '남', age: '중년', tags: ['쇼핑', '제품', '식품', '활기', '광고'], description: '명확하고 활기찬 쇼핑 톤' },
];
const POPULAR_VOICES: FishVoice[] = CATALOG.map((v) => ({ id: v.id, title: v.title, description: `${v.gender}·${v.age}. ${v.description}` }));

// 영상에 어울리는 목소리 고르기: 형식·화면 속 인물(성별·나이)·분위기를 받아 점수를 매긴다.
export function recommendVoices(want: { format?: string; gender?: string; age?: string; mood?: string; topic?: string }, count = 3): Array<{ title: string; reason: string }> {
  const text = [want.format, want.mood, want.topic].filter(Boolean).join(' ');
  const gender = /남/.test(want.gender || '') ? '남' : /여/.test(want.gender || '') ? '여' : '';
  const age = /어린|아이|소년|소녀|동물|캐릭터/.test(want.age || '') ? '어린이' : /노년|할머니|할아버지|60|70/.test(want.age || '') ? '노년' : /중년|30|40|50/.test(want.age || '') ? '중년' : /청년|10|20/.test(want.age || '') ? '청년' : '';
  // 형식 이름을 태그 낱말로 풀어 준다
  const extra =
    (/CF|푸드|음식|음료|카페|디저트/.test(text) ? ' CF 음식 광고' : '') +
    (/정보|꿀팁|설명|AI/.test(text) ? ' 정보 설명' : '') +
    (/드라마|스토리|감성/.test(text) ? ' 드라마 감성 스토리' : '') +
    (/애니|동화|캐릭터|동물/.test(text) ? ' 애니메이션 캐릭터 귀여운' : '') +
    (/인플루언서|룩북|패션|코디/.test(text) ? ' 인플루언서 패션 룩북' : '') +
    (/리뷰|후기|쇼핑|건강기능|영양제/.test(text) ? ' 리뷰 쇼핑 제품 건강' : '');
  const hay = text + extra;
  const scored = CATALOG.map((v, order) => {
    const hits = v.tags.filter((t) => hay.includes(t));
    let score = hits.length * 3;
    if (gender) score += v.gender === gender ? 4 : -6;
    if (age) score += v.age === age ? 4 : age === '어린이' || age === '노년' ? -4 : -1;
    if (!age && (v.age === '어린이' || v.age === '노년')) score -= hits.some((t) => ['애니메이션', '캐릭터', '할머니'].includes(t)) ? 0 : 5;
    const why = [gender && v.gender === gender ? `${gender}성 인물과 맞음` : '', age && v.age === age ? `${age} 느낌` : '', hits.length ? `${hits.slice(0, 3).join('·')}에 어울림` : ''].filter(Boolean).join(', ');
    return { title: v.title, reason: `${v.description}${why ? ` — ${why}` : ''}`, score: score - order * 0.01 };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, count).map(({ title, reason }) => ({ title, reason }));
}
const KEY_FILE = path.join(STUDIO_PATH, 'tts-keys.json');

// ── 목소리 고르기: 갈래별로 모아서 들어 보고 고를 수 있게 ──
export const VOICE_GROUPS: Array<{ key: string; label: string; pick: (v: CatalogVoice) => boolean }> = [
  { key: '여성 광고', label: '여성 · 광고·CF (밝고 또렷)', pick: (v) => v.gender === '여' && v.tags.some((t) => ['광고', 'CF', '프리미엄'].includes(t)) },
  { key: '여성 리뷰', label: '여성 · 리뷰·일상 (친근)', pick: (v) => v.gender === '여' && v.tags.some((t) => ['리뷰', '후기', '쇼츠', '인플루언서', '일상', '살림'].includes(t)) },
  { key: '여성 차분', label: '여성 · 정보·감성 (차분)', pick: (v) => v.gender === '여' && v.tags.some((t) => ['정보', '드라마', '감성', '다큐', '차분'].includes(t)) },
  { key: '남성 광고', label: '남성 · 광고·제품 (활기)', pick: (v) => v.gender === '남' && v.tags.some((t) => ['광고', 'CF', '제품', '쇼핑', '릴스', '쇼츠'].includes(t)) },
  { key: '남성 차분', label: '남성 · 정보·해설 (신뢰)', pick: (v) => v.gender === '남' && v.tags.some((t) => ['정보', '해설', '다큐', '전문', '교육'].includes(t)) },
  { key: '캐릭터', label: '캐릭터 · 어린이 · 어르신', pick: (v) => v.age === '어린이' || v.age === '노년' || v.tags.includes('애니메이션') },
];

// 갈래 안의 목소리 (내 목소리는 계정에서 가져온다)
export async function browseVoices(group: string): Promise<Array<{ title: string; description: string }>> {
  if (/내\s*목소리|내\s*계정|직접\s*만든/.test(group)) {
    return (await fishVoices()).filter((v) => v.description.startsWith('내 목소리')).map((v) => ({ title: v.title, description: v.description }));
  }
  const norm = (t: string) => t.replace(/\s+/g, '');
  const found = VOICE_GROUPS.find((g) => norm(g.key) === norm(group)) || VOICE_GROUPS.find((g) => norm(group).includes(norm(g.key)) || norm(g.label).includes(norm(group)));
  const list = found ? CATALOG.filter(found.pick) : CATALOG;
  return list.map((v) => ({ title: v.title, description: `${v.gender}·${v.age}. ${v.description}` }));
}

// 기본 목소리: 사용자가 "이 목소리로 정할게요"라고 고른 것을 기억해 두고, 목소리를 따로 말하지 않으면 그것으로 읽는다
export async function savedVoice(): Promise<string> {
  try {
    const voice = JSON.parse(await fs.readFile(SETTINGS_PATH, 'utf-8')).voice;
    return typeof voice === 'string' ? voice : '';
  } catch {
    return '';
  }
}
export async function saveVoice(name: string): Promise<string | null> {
  const voice = await pickVoiceExact(name);
  if (!voice) return null;
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(await fs.readFile(SETTINGS_PATH, 'utf-8'));
  } catch {
    // 설정 파일이 없으면 새로 만든다
  }
  await fs.writeFile(SETTINGS_PATH, JSON.stringify({ ...settings, voice: voice.title }), 'utf-8');
  return voice.title;
}

export interface FishVoice {
  id: string;
  title: string;
  description: string;
}

export async function fishKey(): Promise<string> {
  try {
    const key = JSON.parse(await fs.readFile(KEY_FILE, 'utf-8')).fish;
    return typeof key === 'string' ? key.trim() : '';
  } catch {
    return '';
  }
}

let voiceCache: { at: number; list: FishVoice[] } | null = null;

// 내 계정에 있는 목소리 목록 (10분 동안 기억)
export async function fishVoices(): Promise<FishVoice[]> {
  if (voiceCache && Date.now() - voiceCache.at < 600000) return voiceCache.list;
  const key = await fishKey();
  if (!key) return [];
  const withPopular = (mine: FishVoice[]) => [...POPULAR_VOICES, ...mine.filter((v) => !POPULAR_VOICES.some((p) => p.id === v.id))];
  try {
    const res = await fetch(FISH_MODELS, { headers: { Authorization: `Bearer ${key}` } });
    if (!res.ok) return voiceCache?.list || POPULAR_VOICES;
    const data = (await res.json()) as { items?: Array<{ _id: string; title: string; description?: string; state?: string }> };
    const list = (data.items || [])
      .filter((m) => !m.state || m.state === 'trained')
      .map((m) => ({ id: m._id, title: m.title, description: `내 목소리. ${(m.description || '').slice(0, 70)}` }));
    voiceCache = { at: Date.now(), list: withPopular(list) };
    return voiceCache.list;
  } catch {
    return voiceCache?.list || POPULAR_VOICES;
  }
}

// 이름(일부만 맞아도 됨)이나 id 로 목소리를 찾는다
async function pickVoice(want?: string): Promise<FishVoice | null> {
  const list = await fishVoices();
  if (list.length === 0) return null;
  const norm = (t: string) => t.replace(/\s+/g, '').toLowerCase();
  const find = (name: string) => {
    const n = norm(name);
    return list.find((v) => v.id === name) || list.find((v) => norm(v.title) === n) || list.find((v) => norm(v.title).includes(n) || n.includes(norm(v.title)));
  };
  const saved = await savedVoice();
  return (want && find(want)) || (saved && find(saved)) || find(DEFAULT_VOICE) || list[0];
}

// 이름이 분명히 맞을 때만 찾는다 (기본 목소리를 저장할 때 엉뚱한 것으로 바뀌지 않게)
async function pickVoiceExact(name: string): Promise<FishVoice | null> {
  const list = await fishVoices();
  const norm = (t: string) => t.replace(/\s+/g, '').toLowerCase();
  const n = norm(name);
  if (!n) return null;
  return list.find((v) => v.id === name) || list.find((v) => norm(v.title) === n) || list.find((v) => norm(v.title).includes(n)) || null;
}

export async function fishSpeech(text: string, options: { voice?: string; speed?: number; label?: string }, progress: Progress): Promise<Reply | null> {
  const key = await fishKey();
  if (!key) return null; // 키가 없으면 부른 쪽에서 다른 방법을 쓴다
  const script = text.replace(/\s+/g, ' ').trim();
  const voice = await pickVoice(options.voice);
  progress(`피시오디오로 나레이션을 녹음하는 중이에요${voice ? ` (${voice.title})` : ''}`);
  const payload: Record<string, unknown> = { text: script, format: 'mp3', mp3_bitrate: 192, normalize: true };
  if (voice) payload.reference_id = voice.id;
  const speed = Number(options.speed);
  if (speed && speed >= 0.5 && speed <= 2) payload.prosody = { speed, volume: 0 };
  const response = await fetch(FISH_TTS, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json', model: FISH_MODEL },
    body: JSON.stringify(payload),
  }).catch((e) => e as Error);
  if (response instanceof Error) return { content: `피시오디오에 연결하지 못했어요 😢\n\n\`\`\`\n${response.message}\n\`\`\`` };
  if (response.status !== 200) {
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    const hint = response.status === 401 || response.status === 403 ? ' 키가 맞는지 확인해 주세요.' : response.status === 402 || response.status === 429 ? ' 피시오디오 사용량을 확인해 주세요.' : '';
    return { content: `피시오디오에서 오류가 났어요 (${response.status}) 😢${hint}${detail ? `\n\n\`\`\`\n${detail}\n\`\`\`` : ''}` };
  }
  const stamp = new Date().toLocaleString('sv-SE').slice(5, 16).replace(/[-:]/g, '').replace(' ', '_');
  const output = await uniquePath(OUT_DIR, options.label ? options.label.replace(/[\\/:*?"<>|]/g, '_') : `나레이션_${stamp}`, '.mp3');
  await fs.writeFile(output, Buffer.from(await response.arrayBuffer()));
  // 목소리마다 녹음 크기가 달라서(-13 ~ -27dB) 같은 크기로 맞춘다
  const leveled = output.replace(/\.mp3$/, '_n.mp3');
  const okLevel = await new Promise<boolean>((resolve) => {
    execFile(tool('ffmpeg'), ['-y', '-v', 'error', '-i', output, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '44100', '-b:a', '192k', leveled], { timeout: 60000 }, (e) => resolve(!e));
  });
  if (okLevel) await fs.rename(leveled, output).catch(() => null);
  const stat = await fs.stat(output);
  const seconds = await new Promise<number>((resolve) => {
    execFile(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output], (e, out) => resolve(e ? 0 : Number(out) || 0));
  });
  return {
    content: `나레이션 녹음했어요! 🎙️ (피시오디오${voice ? ` · ${voice.title}` : ''}${seconds ? `, 길이 ${seconds.toFixed(1)}초` : ''})\n\n들어 보시고 괜찮으면 컷 이미지나 영상과 함께 "릴스 만들어줘" 라고 말씀해 주세요.`,
    chips: ['다른 목소리로 다시 녹음해줘', '컷 이미지 만들어줘'],
    files: [{ name: path.basename(output), path: output, kind: 'audio', size: stat.size, duration: seconds || undefined }],
  };
}

// 내 목소리 만들기: 녹음 파일(10초~1분 정도, 한 사람이 또렷하게 말한 것)을 피시오디오에 올려 내 계정 전용 목소리를 만든다.
// 만든 목소리는 비공개이고, 다음부터 narration 의 voice 에 그 이름을 주면 그 목소리로 읽는다.
export async function fishCloneVoice(filePath: string, name: string, description = ''): Promise<{ ok: boolean; message: string; id?: string }> {
  const key = await fishKey();
  if (!key) return { ok: false, message: '피시오디오 키가 없어요.' };
  const title = name.trim().slice(0, 40) || '내 목소리';
  const form = new FormData();
  form.append('type', 'tts');
  form.append('title', title);
  form.append('train_mode', 'fast');
  form.append('visibility', 'private');
  form.append('enhance_audio_quality', 'true');
  if (description) form.append('description', description.slice(0, 200));
  const data = await fs.readFile(filePath);
  form.append('voices', new Blob([new Uint8Array(data)]), path.basename(filePath));
  const response = await fetch('https://api.fish.audio/model', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form }).catch((e) => e as Error);
  if (response instanceof Error) return { ok: false, message: `피시오디오에 연결하지 못했어요: ${response.message}` };
  const text = await response.text();
  if (response.status === 403 && /creation limit/i.test(text)) {
    return { ok: false, message: 'LIMIT: 지금 피시오디오 계정으로는 프로그램에서 바로 목소리를 만들 수 없어요 (API 로 만들 수 있는 목소리 수가 0개 — 피시오디오에서 API 크레딧을 충전해야 풀려요). 대신 fish.audio 사이트에 로그인해서 "목소리 만들기"로 녹음을 올리면, 그 목소리가 이 프로그램의 목소리 목록(voices)에 자동으로 나타나요. 사용자에게 이 두 가지 방법을 그대로 알려 주고, 올린 녹음을 그대로 나레이션으로 쓰는 방법도 같이 제안해.' };
  }
  if (!response.ok) return { ok: false, message: `목소리를 만들지 못했어요 (${response.status}): ${text.slice(0, 300)}` };
  let id = '';
  try {
    id = String(JSON.parse(text)._id || '');
  } catch {
    // 응답을 읽지 못해도 목록을 새로 받아 확인한다
  }
  voiceCache = null; // 목록을 새로 받게
  return { ok: true, id, message: `"${title}" 목소리를 만들었어요. 이제 narration 의 voice 에 "${title}" 를 주면 이 목소리로 읽어요.` };
}

export async function fishDeleteVoice(id: string): Promise<boolean> {
  const key = await fishKey();
  if (!key || !/^[0-9a-f]{32}$/.test(id)) return false;
  const response = await fetch(`https://api.fish.audio/model/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${key}` } }).catch(() => null);
  voiceCache = null;
  return Boolean(response?.ok);
}
