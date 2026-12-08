// 캡컷 프로젝트(초안) 파일의 내용을 만든다. 파이썬(pycapcut) 없이 앱이 직접 쓴다.
// 다른 파일을 건드리지 않는 순수 함수라서 단위 시험(tests/capcutDraft.test.mjs)에서 그대로 시험한다.
// 파일 복사 · 길이 재기 · 표지 만들기는 engine.ts 의 doCapcut 이 한다.
//
// 캡컷이 프로젝트를 열려면 필요한 것 (예전 scripts/capcut_export.py 가 하던 보정과 같다):
//   1) 같은 내용을 draft_content.json 과 draft_info.json 두 이름으로 저장
//   2) 소재(영상·소리)마다 local_material_id
//   3) draft_meta_info.json 의 소재 등록 목록과 tm_duration
//   4) 소재는 프로젝트 폴더 안 materials/ 에 있어야 한다 (맥 캡컷은 샌드박스 앱)
import crypto from 'crypto';

type Json = Record<string, unknown>;

export type DraftClip = {
  path: string; // 프로젝트 폴더 안으로 복사해 둔 파일
  width: number;
  height: number;
  fileSec: number; // 파일 전체 길이
  usableSec: number; // 캡컷에 올릴 수 있는 길이 (영상 줄기 길이에서 프레임 하나만큼 뺀 값)
  wantSec?: number; // 이 컷을 얼마나 쓸지. 없으면 usableSec 전부
  volume: number;
};

export type DraftAudio = { path: string; fileSec: number; usableSec: number };

export type DraftInput = {
  name: string;
  dir: string; // 프로젝트 폴더 (…/com.lveditor.draft/<name>)
  width: number;
  height: number;
  clips: DraftClip[];
  totalSec: number; // 전체 길이. 자막과 나레이션은 이 길이를 넘지 않게 자른다
  subs: Array<{ start: number; end: number; text: string }>;
  narration?: DraftAudio;
  reference?: Json | null; // 이 컴퓨터의 기존 캡컷 프로젝트 (버전·플랫폼 값을 빌려 온다)
  now?: number; // 초 단위 시각 (시험용)
};

export type DraftResult = {
  content: Json;
  meta: Json;
  durationSec: number;
  counts: { video: number; subs: number; narration: number };
};

const MIN_SEC = 0.05; // 이보다 짧은 조각은 넣지 않는다
const hexId = () => crypto.randomUUID().replace(/-/g, '');
const us = (sec: number) => Math.round(sec * 1000) * 1000; // 초 → 마이크로초 (1/1000초 단위로 맞춘다)
const baseName = (p: string) => p.split(/[\\/]/).pop() || p;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

// 기존 프로젝트에서 빌려 오지 않는 값들 (프로젝트마다 다른 내용)
const REFERENCE_SKIP = new Set(['id', 'name', 'path', 'duration', 'tracks', 'materials', 'create_time', 'update_time', 'cover', 'canvas_config', 'fps']);

function segmentBase(materialId: string, startUs: number, durUs: number, sourceUs: number | null, volume: number): Json {
  return {
    enable_adjust: true,
    enable_color_correct_adjust: false,
    enable_color_curves: true,
    enable_color_match_adjust: false,
    enable_color_wheels: true,
    enable_lut: true,
    enable_smart_color_adjust: false,
    last_nonzero_volume: 1.0,
    reverse: false,
    track_attribute: 0,
    track_render_index: 0,
    visible: true,
    id: hexId(),
    material_id: materialId,
    target_timerange: { start: startUs, duration: durUs },
    common_keyframes: [],
    keyframe_refs: [],
    source_timerange: sourceUs === null ? null : { start: 0, duration: sourceUs },
    speed: 1.0,
    volume,
  };
}

const clip = (y: number): Json => ({ alpha: 1.0, flip: { horizontal: false, vertical: false }, rotation: 0.0, scale: { x: 1.0, y: 1.0 }, transform: { x: 0.0, y } });
const speedMaterial = (id: string): Json => ({ curve_speed: null, id, mode: 0, speed: 1.0, type: 'speed' });
const track = (name: string, type: string, segments: Json[]): Json => ({ attribute: 0, flag: 0, id: hexId(), is_default_name: false, name, segments, type });

function videoMaterial(c: DraftClip): Json {
  const id = hexId();
  return {
    audio_fade: null,
    category_id: '',
    category_name: 'local',
    check_flag: 63487,
    crop: { upper_left_x: 0.0, upper_left_y: 0.0, upper_right_x: 1.0, upper_right_y: 0.0, lower_left_x: 0.0, lower_left_y: 1.0, lower_right_x: 1.0, lower_right_y: 1.0 },
    crop_ratio: 'free',
    crop_scale: 1.0,
    duration: us(c.fileSec),
    height: c.height,
    id,
    local_material_id: crypto.randomUUID(),
    material_id: id,
    material_name: baseName(c.path),
    media_path: '',
    path: c.path,
    type: 'video',
    width: c.width,
    source_platform: 0,
  };
}

function audioMaterial(a: DraftAudio): Json {
  const id = hexId();
  return {
    app_id: 0,
    category_id: '',
    category_name: 'local',
    check_flag: 3,
    copyright_limit_type: 'none',
    duration: us(a.fileSec),
    effect_id: '',
    formula_id: '',
    id,
    local_material_id: id,
    music_id: id,
    name: baseName(a.path),
    path: a.path,
    source_platform: 0,
    type: 'extract_music',
    wave_points: [],
  };
}

// 자막 한 줄: 검은 글자 + 민트색 바탕. 캡컷에서 글자·색·위치를 한 줄씩 고칠 수 있다.
function textMaterial(text: string): Json {
  const style = {
    fill: { alpha: 1.0, content: { render_type: 'solid', solid: { alpha: 1.0, color: [0, 0, 0] } } },
    range: [0, [...text].length],
    size: 15.0,
    bold: false,
    italic: false,
    underline: false,
    strokes: [],
  };
  return {
    id: hexId(),
    content: JSON.stringify({ styles: [style], text }),
    typesetting: 0,
    alignment: 1,
    letter_spacing: 0.0,
    line_spacing: 0.02,
    line_feed: 1,
    line_max_width: 0.8,
    force_apply_line_max_width: false,
    check_flag: 23,
    type: 'subtitle',
    global_alpha: 1.0,
    background_style: 1,
    background_color: '#00FFE4',
    background_alpha: 1.0,
    background_round_radius: 0.04,
    background_height: 0.5,
    background_width: 0.3,
    background_horizontal_offset: 0.0,
    background_vertical_offset: 0.0,
  };
}

// draft_meta_info.json 의 소재 등록 한 줄
function metaEntry(id: string, filePath: string, kind: 'video' | 'music', usableSec: number, width: number, height: number, now: number): Json {
  const duration = Math.trunc(usableSec * 1_000_000) || 33333;
  return {
    ai_group_type: '',
    create_time: now,
    duration,
    enter_from: 0,
    extra_info: baseName(filePath),
    file_Path: filePath,
    height,
    id,
    import_time: now,
    import_time_ms: now * 1_000_000,
    item_source: 1,
    material_color_tag: '',
    md5: '',
    metetype: kind,
    roughcut_time_range: { duration, start: 0 },
    sub_time_range: { duration: -1, start: -1 },
    type: 0,
    width,
  };
}

export function buildDraft(input: DraftInput): DraftResult {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const content = clone(CONTENT_TEMPLATE);
  const materials = content.materials as Record<string, Json[]>;
  const entries: Json[] = [];
  let endUs = 0;

  // ── 영상 트랙: 컷을 차례로 이어 붙인다 ──
  const videoSegments: Json[] = [];
  let cursor = 0;
  for (const c of input.clips) {
    const dur = c.wantSec === undefined ? c.usableSec : c.usableSec > 0 ? Math.min(c.wantSec, c.usableSec) : c.wantSec;
    if (dur < MIN_SEC) continue;
    const material = videoMaterial(c);
    const speedId = hexId();
    materials.videos.push(material);
    materials.speeds.push(speedMaterial(speedId));
    videoSegments.push({
      ...segmentBase(material.id as string, us(cursor), us(dur), us(dur), c.volume),
      extra_material_refs: [speedId],
      is_tone_modify: false,
      clip: clip(0.0),
      uniform_scale: { on: true, value: 1.0 },
      hdr_settings: { intensity: 1.0, mode: 1, nits: 1000 },
      render_index: 0,
    });
    entries.push(metaEntry(material.local_material_id as string, c.path, 'video', c.usableSec, c.width, c.height, now));
    endUs = Math.max(endUs, us(cursor) + us(dur));
    cursor += dur;
  }
  const tracks: Json[] = [track('01_영상', 'video', videoSegments)];

  // ── 나레이션 트랙 ──
  let narrationCount = 0;
  if (input.narration) {
    const a = input.narration;
    const dur = a.usableSec > 0 ? Math.min(a.usableSec, input.totalSec) : input.totalSec;
    const material = audioMaterial(a);
    const speedId = hexId();
    materials.audios.push(material);
    materials.speeds.push(speedMaterial(speedId));
    tracks.push(
      track('08_나레이션', 'audio', [
        { ...segmentBase(material.id as string, 0, us(dur), us(dur), 1.0), extra_material_refs: [speedId], is_tone_modify: false, clip: null, hdr_settings: null, render_index: 0 },
      ])
    );
    entries.push(metaEntry(material.id as string, a.path, 'music', a.usableSec, 0, 0, now));
    endUs = Math.max(endUs, us(dur));
    narrationCount = 1;
  }

  // ── 자막 트랙: 한 줄에 조각 하나. 같은 트랙의 조각은 겹치면 안 된다 ──
  const textSegments: Json[] = [];
  let prevEnd = 0;
  for (const sub of input.subs) {
    const start = Math.max(Number(sub.start), prevEnd);
    const end = Math.min(Number(sub.end), input.totalSec);
    if (!(end - start >= MIN_SEC)) continue;
    const material = textMaterial(String(sub.text));
    materials.texts.push(material);
    textSegments.push({
      ...segmentBase(material.id as string, us(start), us(end - start), null, 1.0),
      extra_material_refs: [hexId()],
      clip: clip(-0.492),
      uniform_scale: { on: true, value: 1.0 },
      render_index: 15000,
    });
    endUs = Math.max(endUs, us(start) + us(end - start));
    prevEnd = end;
  }
  if (input.subs.length > 0) tracks.push(track('04_자막', 'text', textSegments));

  content.canvas_config = { width: input.width, height: input.height, ratio: 'original' };
  content.duration = endUs;
  content.tracks = tracks;

  // ── 이 컴퓨터의 캡컷 버전에 맞춘다 ──
  const ref = input.reference;
  if (ref) {
    for (const key of Object.keys(ref)) {
      if (!(key in content) && !REFERENCE_SKIP.has(key)) content[key] = ref[key];
    }
    for (const key of ['platform', 'last_modified_platform']) {
      if (key in ref) content[key] = ref[key];
    }
    content.new_version = ref.new_version ?? '179.0.0';
  }
  content.name = input.name;
  content.path = input.dir;

  const meta = clone(META_TEMPLATE);
  meta.tm_duration = endUs;
  for (const group of meta.draft_materials as Array<{ type: number; value: Json[] }>) {
    if (group.type === 0) group.value = entries;
  }

  return { content, meta, durationSec: endUs / 1e6, counts: { video: videoSegments.length, subs: textSegments.length, narration: narrationCount } };
}

// 기존 캡컷 프로젝트의 draft_info.json 내용이 "버전·플랫폼을 빌려 올 만한지" 본다
export function usableReference(parsed: unknown): parsed is Json {
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) && Boolean((parsed as Json).platform);
}

// 캡컷 설정 파일(Config/globalSetting)에서 프로젝트 폴더 위치를 읽는다. 없으면 null.
// 캡컷 설정에서 "프로젝트 저장 위치"를 바꾼 사람은 기본 폴더가 아닌 곳에 프로젝트가 있다.
// 이 파일은 Qt 설정 형식이라 한글 같은 글자는 \xNNNN, 역슬래시는 \\ 로 적혀 있을 수 있다.
export function parseDraftPath(settingText: string): string | null {
  const line = settingText.split(/\r?\n/).find((l) => l.startsWith('currentCustomDraftPath='));
  if (!line) return null;
  let value = line.slice('currentCustomDraftPath='.length).trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  value = value.replace(/\\(x[0-9a-fA-F]{1,4}|.)/g, (_, esc: string) => (esc.length > 1 ? String.fromCharCode(parseInt(esc.slice(1), 16)) : esc));
  return value || null;
}

// ───────────────────────── 빈 프로젝트 틀 ─────────────────────────
// 캡컷이 읽는 형식 그대로라서 손으로 고치지 않는다 (pycapcut 0.0.4 가 만들던 빈 프로젝트와 같은 내용).
// const 는 끌어올려지지 않지만, buildDraft 는 이 파일을 다 읽은 뒤에야 불리므로 아래에 두어도 된다.

const CONTENT_TEMPLATE: Record<string, unknown> = {
  "canvas_config": {
    "width": 1080,
    "height": 1920,
    "ratio": "original"
  },
  "color_space": 0,
  "config": {
    "adjust_max_index": 1,
    "attachment_info": [],
    "combination_max_index": 1,
    "export_range": null,
    "extract_audio_last_index": 1,
    "lyrics_recognition_id": "",
    "lyrics_sync": true,
    "lyrics_taskinfo": [],
    "maintrack_adsorb": true,
    "material_save_mode": 0,
    "multi_language_current": "none",
    "multi_language_list": [],
    "multi_language_main": "none",
    "multi_language_mode": "none",
    "original_sound_last_index": 1,
    "record_audio_last_index": 1,
    "sticker_max_index": 1,
    "subtitle_keywords_config": null,
    "subtitle_recognition_id": "",
    "subtitle_sync": true,
    "subtitle_taskinfo": [],
    "system_font_list": [],
    "use_float_render": false,
    "video_mute": false,
    "zoom_info_params": null
  },
  "cover": null,
  "create_time": 0,
  "duration": 0,
  "extra_info": null,
  "fps": 30,
  "free_render_index_mode_on": false,
  "group_container": null,
  "id": "91E08AC5-22FB-47e2-9AA0-7DC300FAEA2B",
  "is_drop_frame_timecode": false,
  "keyframe_graph_list": [],
  "keyframes": {
    "adjusts": [],
    "audios": [],
    "effects": [],
    "filters": [],
    "handwrites": [],
    "stickers": [],
    "texts": [],
    "videos": []
  },
  "last_modified_platform": {
    "app_id": 359289,
    "app_source": "cc",
    "app_version": "6.7.0",
    "os": "windows"
  },
  "lyrics_effects": [],
  "materials": {
    "ai_translates": [],
    "audio_balances": [],
    "audio_effects": [],
    "audio_fades": [],
    "audio_track_indexes": [],
    "audios": [],
    "beats": [],
    "canvases": [],
    "chromas": [],
    "common_mask": [],
    "color_curves": [],
    "digital_humans": [],
    "drafts": [],
    "effects": [],
    "flowers": [],
    "green_screens": [],
    "handwrites": [],
    "hsl": [],
    "images": [],
    "log_color_wheels": [],
    "loudnesses": [],
    "manual_deformations": [],
    "masks": [],
    "material_animations": [],
    "material_colors": [],
    "multi_language_refs": [],
    "placeholders": [],
    "plugin_effects": [],
    "primary_color_wheels": [],
    "realtime_denoises": [],
    "shapes": [],
    "smart_crops": [],
    "smart_relights": [],
    "sound_channel_mappings": [],
    "speeds": [],
    "stickers": [],
    "tail_leaders": [],
    "text_templates": [],
    "texts": [],
    "time_marks": [],
    "transitions": [],
    "video_effects": [],
    "video_trackings": [],
    "videos": [],
    "vocal_beautifys": [],
    "vocal_separations": []
  },
  "mutable_config": null,
  "name": "",
  "new_version": "140.0.0",
  "path": "",
  "platform": {
    "app_id": 359289,
    "app_source": "cc",
    "app_version": "6.7.0",
    "os": "windows"
  },
  "relationships": [],
  "render_index_track_mode_on": false,
  "retouch_cover": null,
  "source": "default",
  "static_cover_image_path": "",
  "time_marks": null,
  "tracks": [],
  "update_time": 0,
  "version": 360000
};

const META_TEMPLATE: Record<string, unknown> = {
  "cloud_draft_cover": false,
  "cloud_draft_sync": false,
  "cloud_package_completed_time": "",
  "draft_cloud_capcut_purchase_info": "",
  "draft_cloud_last_action_download": false,
  "draft_cloud_package_type": "",
  "draft_cloud_purchase_info": "",
  "draft_cloud_template_id": "",
  "draft_cloud_tutorial_info": "",
  "draft_cloud_videocut_purchase_info": "",
  "draft_cover": "",
  "draft_deeplink_url": "",
  "draft_enterprise_info": {
    "draft_enterprise_extra": "",
    "draft_enterprise_id": "",
    "draft_enterprise_name": "",
    "enterprise_material": []
  },
  "draft_fold_path": "",
  "draft_id": "792BD5DA-E961-4821-B10E-F51E4683DEC0",
  "draft_is_ae_produce": false,
  "draft_is_ai_packaging_used": false,
  "draft_is_ai_shorts": false,
  "draft_is_ai_translate": false,
  "draft_is_article_video_draft": false,
  "draft_is_cloud_temp_draft": false,
  "draft_is_from_deeplink": "false",
  "draft_is_invisible": false,
  "draft_materials": [
    {
      "type": 0,
      "value": []
    },
    {
      "type": 1,
      "value": []
    },
    {
      "type": 2,
      "value": []
    },
    {
      "type": 3,
      "value": []
    },
    {
      "type": 6,
      "value": []
    },
    {
      "type": 7,
      "value": []
    },
    {
      "type": 8,
      "value": []
    }
  ],
  "draft_materials_copied_info": [],
  "draft_name": "",
  "draft_new_version": "",
  "draft_removable_storage_device": "",
  "draft_root_path": "",
  "draft_segment_extra_info": [],
  "draft_timeline_materials_size_": 8114,
  "draft_type": "",
  "tm_draft_cloud_completed": "",
  "tm_draft_cloud_entry_id": 0,
  "tm_draft_cloud_modified": 0,
  "tm_draft_removed": 0,
  "tm_duration": 0
};
