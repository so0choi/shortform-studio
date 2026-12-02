// 타입캐스트(Typecast) 나레이션 — 예전 쇼츠 에이전트(hf-bridge.js 의 /tts)와 같은 방식으로 부른다.
// 키는 tts-keys.json 의 "typecast" 값. 앱 폴더(~/Movies/숏폼스튜디오)에 사본을 두고 쓴다.
import fs from 'fs/promises';
import { tool, IS_MAC } from './platform';
import path from 'path';
import { execFile } from 'child_process';
import type { Progress } from './jobs';
import { HOME, OUT_DIR, STUDIO_PATH, exists, uniquePath, type Reply } from './paths';

const TC_URL = 'https://api.typecast.ai/v1/text-to-speech';
const TC_DEFAULT_VOICE = 'tc_69f2e455ea79fd197aa0476f'; // Seohyeon(여) · ssfm-v30
const EMOTIONS = ['happy', 'sad', 'angry', 'whisper', 'toneup', 'tonedown'];

export const TYPECAST_KEY_FILE = path.join(STUDIO_PATH, 'tts-keys.json');
// 예전 프로그램이 쓰던 키 파일 (iCloud 폴더라 비워져 있으면 읽지 않는다)
const OLD_KEY_FILES = [
  path.join(HOME, 'Desktop/홍아린 무료 강의/1기/프로그램/SHORTS_AGENT_전체/프로그램_빌드/shorts-agent/tts-keys.json'),
  path.join(HOME, 'Desktop/쇼츠에이전트/tts-keys.json'),
];

const isCloudOnly = (file: string) =>
  new Promise<boolean>((resolve) => {
    if (!IS_MAC) return resolve(false);
    execFile('/usr/bin/stat', ['-f', '%Xf', file], { timeout: 5000 }, (e, out) => resolve(e ? true : (parseInt(out, 16) & 0x40000000) !== 0));
  });

async function readKey(file: string): Promise<string> {
  try {
    const key = JSON.parse(await fs.readFile(file, 'utf-8')).typecast;
    return typeof key === 'string' ? key.trim() : '';
  } catch {
    return '';
  }
}

// 키를 찾는다. 예전 프로그램의 키 파일이 읽을 수 있는 상태면 앱 폴더로 복사해 둔다.
export async function typecastKey(): Promise<string> {
  const own = await readKey(TYPECAST_KEY_FILE);
  if (own) return own;
  for (const file of OLD_KEY_FILES) {
    if (!(await exists(file)) || (await isCloudOnly(file))) continue;
    const key = await readKey(file);
    if (key) {
      await fs.mkdir(STUDIO_PATH, { recursive: true });
      await fs.copyFile(file, TYPECAST_KEY_FILE).catch(() => {});
      return key;
    }
  }
  return '';
}

export async function typecastSpeech(text: string, options: { voiceId?: string; emotion?: string }, progress: Progress): Promise<Reply | null> {
  const key = await typecastKey();
  if (!key) return null; // 키가 없으면 부른 쪽에서 다른 방법을 쓴다
  const script = text.replace(/\s+/g, ' ').trim();
  progress('타입캐스트로 나레이션을 녹음하는 중이에요');
  const payload: Record<string, unknown> = {
    voice_id: options.voiceId && /^tc_/.test(options.voiceId) ? options.voiceId : TC_DEFAULT_VOICE,
    text: script,
    model: 'ssfm-v30',
    language: 'kor',
  };
  if (options.emotion && EMOTIONS.includes(options.emotion)) payload.prompt = { emotion_preset: options.emotion };
  const response = await fetch(TC_URL, {
    method: 'POST',
    headers: { 'X-API-KEY': key, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch((e) => e as Error);
  if (response instanceof Error) return { content: `타입캐스트에 연결하지 못했어요 😢\n\n\`\`\`\n${response.message}\n\`\`\`` };
  if (response.status !== 200) {
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    const hint = response.status === 401 || response.status === 403 ? ' 키가 맞는지 확인해 주세요.' : response.status === 402 || response.status === 429 ? ' 타입캐스트 사용량(크레딧)을 확인해 주세요.' : '';
    return { content: `타입캐스트에서 오류가 났어요 (${response.status}) 😢${hint}${detail ? `\n\n\`\`\`\n${detail}\n\`\`\`` : ''}` };
  }
  const stamp = new Date().toLocaleString('sv-SE').slice(5, 16).replace(/[-:]/g, '').replace(' ', '_');
  const output = await uniquePath(OUT_DIR, `나레이션_${stamp}`, '.wav');
  await fs.writeFile(output, Buffer.from(await response.arrayBuffer()));
  const stat = await fs.stat(output);
  const seconds = await new Promise<number>((resolve) => {
    execFile(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output], (e, out) => resolve(e ? 0 : Number(out) || 0));
  });
  return {
    content: `나레이션 녹음했어요! 🎙️ (타입캐스트${seconds ? `, 길이 ${seconds.toFixed(1)}초` : ''})\n\n들어 보시고 괜찮으면 컷 이미지나 영상과 함께 "릴스 만들어줘" 라고 말씀해 주세요.`,
    chips: ['밝은 톤으로 다시 녹음해줘', '컷 이미지 만들어줘'],
    files: [{ name: path.basename(output), path: output, kind: 'audio', size: stat.size, duration: seconds || undefined }],
  };
}
