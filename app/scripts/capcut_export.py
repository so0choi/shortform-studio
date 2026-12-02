"""캡컷 프로젝트 내보내기.

사용: python capcut_export.py spec.json
spec = {name, drafts, video, subs:[{start,end,text}], width, height}

영상 1트랙 + 자막을 한 줄씩 개별 세그먼트로 넣어 캡컷에서 바로 고칠 수 있게 한다.
pycapcut 이 만든 초안은 맥 캡컷(9.x)에서 그대로는 안 열려서 네 군데를 보정한다
(달려라홍반장 스킬의 capcut3.py 와 같은 방식):
  1) draft_content.json → draft_info.json 으로도 저장, tm_duration 채우기
  2) 소재마다 local_material_id 생성
  3) draft_meta_info.json 의 소재 등록 목록 채우기
  4) 소재를 프로젝트 폴더 안 materials/ 로 복사 (캡컷은 샌드박스 앱)
마지막 줄에 결과 JSON 한 줄을 출력한다.
"""
import json
import os
import shutil
import subprocess
import sys
import time
import uuid

FF = "/opt/homebrew/bin"
os.environ["PATH"] = FF + ":/usr/local/bin:" + os.environ.get("PATH", "")


def fail(message):
    print(json.dumps({"ok": False, "error": message}, ensure_ascii=False))
    sys.exit(1)


def probe(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,duration",
         "-show_entries", "format=duration", "-of", "json", path],
        capture_output=True, text=True).stdout
    try:
        data = json.loads(out)
    except ValueError:
        return 0, 0, 0.0
    stream = (data.get("streams") or [{}])[0]
    # 파일 전체 길이는 소리 길이까지 포함해서 영상보다 살짝 길 수 있다. 캡컷은 영상 길이를 넘는 구간을 거부하므로
    # 영상 줄기의 길이를 우선 쓰고, 프레임 하나만큼 여유를 뺀다.
    fmt = float(data.get("format", {}).get("duration") or 0)
    try:
        vid = float(stream.get("duration") or 0)
    except (TypeError, ValueError):
        vid = 0.0
    total = min(d for d in (fmt, vid) if d > 0) if (fmt > 0 or vid > 0) else 0.0
    return int(stream.get("width") or 0), int(stream.get("height") or 0), max(0.0, total - 0.04)


def find_reference(drafts, skip_name):
    """기존 캡컷 프로젝트 하나를 골라 버전·플랫폼 값을 빌려 온다."""
    names = ["0813"] + sorted(os.listdir(drafts), reverse=True)
    for name in names:
        if name == skip_name:
            continue
        path = os.path.join(drafts, name, "draft_info.json")
        if not os.path.isfile(path):
            continue
        try:
            ref = json.load(open(path))
        except (ValueError, OSError):
            continue
        if isinstance(ref, dict) and ref.get("platform"):
            return ref
    return None


def main():
    if len(sys.argv) < 2:
        fail("spec 파일 경로가 필요해요")
    spec = json.load(open(sys.argv[1]))
    name, drafts, video = spec["name"], spec["drafts"], spec["video"]
    subs = spec.get("subs") or []
    W, H = int(spec.get("width", 1080)), int(spec.get("height", 1920))

    if not os.path.isdir(drafts):
        fail("캡컷 프로젝트 폴더가 없어요: " + drafts)
    if not os.path.isfile(video):
        fail("영상 파일이 없어요: " + video)

    try:
        import pycapcut as pc
        from pycapcut import trange as _trange, TrackType, VideoSegment, TextSegment
        from pycapcut import TextStyle, TextBackground, ClipSettings
    except ImportError as e:
        fail("pycapcut 을 불러오지 못했어요: %s" % e)

    def trange(start, dur):
        # pycapcut 은 맨숫자를 마이크로초로 읽는다. 초 단위는 문자열로 넘긴다.
        return _trange("%.3fs" % start, "%.3fs" % dur)

    _w, _h, total = probe(video)
    if total <= 0:
        fail("영상 길이를 읽지 못했어요")

    D = os.path.join(drafts, name)
    folder = pc.DraftFolder(drafts)
    script = folder.create_draft(name, W, H, fps=30, allow_replace=True)
    cuts = spec.get("cuts") or []
    narration = spec.get("narration")
    script.add_track(TrackType.video, "01_영상")
    if subs:
        script.add_track(TrackType.text, "04_자막")
    if cuts and narration:
        script.add_track(TrackType.audio, "08_나레이션")

    # 소재는 프로젝트 폴더 안으로 복사 (샌드박스)
    mat_dir = os.path.join(D, "materials")
    os.makedirs(mat_dir, exist_ok=True)

    video_count = 1
    if cuts and narration and os.path.isfile(narration):
        # 나레이션 릴스: 컷을 하나씩 따로 넣고 나레이션은 오디오 트랙으로
        from pycapcut import AudioSegment
        video_count = 0
        cursor = 0.0
        for i, cut in enumerate(cuts):
            local = os.path.join(mat_dir, "cut%02d.mp4" % (i + 1))
            shutil.copy2(cut["path"], local)
            _cw, _ch, real = probe(local)
            dur = min(float(cut["duration"]), real) if real > 0 else float(cut["duration"])
            if dur < 0.05:
                continue
            script.add_segment(VideoSegment(local, trange(cursor, dur), source_timerange=trange(0.0, dur), volume=0.0), "01_영상")
            cursor += dur
            video_count += 1
        local_audio = os.path.join(mat_dir, "narration.wav")
        shutil.copy2(narration, local_audio)
        _aw, _ah, alen = probe(local_audio)
        script.add_segment(AudioSegment(local_audio, trange(0.0, min(alen, total) if alen > 0 else total), volume=1.0), "08_나레이션")
        local_video = os.path.join(mat_dir, "cut01.mp4")
    else:
        local_video = os.path.join(mat_dir, "video.mp4")
        shutil.copy2(video, local_video)
        script.add_segment(VideoSegment(local_video, trange(0.0, total), volume=1.0), "01_영상")

    count = 0
    prev_end = 0.0
    for sub in subs:
        start = max(float(sub["start"]), prev_end)  # 같은 트랙 세그먼트는 겹치면 안 된다
        end = min(float(sub["end"]), total)
        if end - start < 0.05:
            continue
        script.add_segment(
            TextSegment(str(sub["text"]), trange(start, end - start),
                        style=TextStyle(size=15.0, color=(0, 0, 0), align=1,
                                        auto_wrapping=True, max_line_width=0.80),
                        background=TextBackground(color="#00FFE4", alpha=1.0,
                                                  height=0.5, width=0.3, round_radius=0.04),
                        clip_settings=ClipSettings(transform_y=-0.492)), "04_자막")
        prev_end = end
        count += 1

    script.save()

    # ── 맥 캡컷이 읽는 형태로 보정 ──
    content = json.load(open(os.path.join(D, "draft_content.json")))
    ref = find_reference(drafts, name)
    if ref:
        skip = {"id", "name", "path", "duration", "tracks", "materials",
                "create_time", "update_time", "cover", "canvas_config", "fps"}
        for k in ref:
            if k not in content and k not in skip:
                content[k] = ref[k]
        for k in ("platform", "last_modified_platform"):
            if k in ref:
                content[k] = ref[k]
        content["new_version"] = ref.get("new_version", "179.0.0")
    content["name"], content["path"] = name, D

    NS = uuid.UUID("6ba7b810-9dad-11d1-80b4-00c04fd430c8")
    for cat in ("videos", "audios", "images"):
        for m in (content["materials"].get(cat) or []):
            p = m.get("path", "")
            if not p:
                continue
            if not m.get("local_material_id"):
                m["local_material_id"] = str(uuid.uuid5(NS, p))
            m.setdefault("category_name", "local")
            m.setdefault("source_platform", 0)

    for fn in ("draft_info.json", "draft_content.json"):
        json.dump(content, open(os.path.join(D, fn), "w"), ensure_ascii=False)

    meta_path = os.path.join(D, "draft_meta_info.json")
    meta = json.load(open(meta_path))
    meta["tm_duration"] = content["duration"]
    now = int(time.time())
    entries, seen = [], set()
    for cat, mtype in (("videos", None), ("audios", "music"), ("images", "photo")):
        for mm in (content["materials"].get(cat) or []):
            path, mid = mm.get("path", ""), mm.get("local_material_id")
            if not path or not mid or mid in seen:
                continue
            seen.add(mid)
            w, h, dur = probe(path)
            dur_us = int(dur * 1_000_000) or 33333
            kind = mtype or ("photo" if path.lower().endswith((".png", ".jpg", ".jpeg")) else "video")
            entries.append({
                "ai_group_type": "", "create_time": now, "duration": dur_us,
                "enter_from": 0, "extra_info": os.path.basename(path), "file_Path": path,
                "height": h, "id": mid, "import_time": now, "import_time_ms": now * 1_000_000,
                "item_source": 1, "material_color_tag": "", "md5": "", "metetype": kind,
                "roughcut_time_range": {"duration": dur_us, "start": 0},
                "sub_time_range": {"duration": -1, "start": -1}, "type": 0, "width": w,
            })
    for grp in meta.get("draft_materials", []):
        if grp.get("type") == 0:
            grp["value"] = entries
    json.dump(meta, open(meta_path, "w"), ensure_ascii=False)

    subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", "0.5", "-i", local_video, "-vf", "scale=360:-2",
                    "-frames:v", "1", os.path.join(D, "draft_cover.jpg")], check=False)

    tracks = [{"name": "영상 트랙(01_영상)", "count": video_count}]
    if subs:
        tracks.append({"name": "자막 트랙(04_자막)", "count": count})
    if cuts and narration:
        tracks.append({"name": "나레이션 트랙(08_나레이션)", "count": 1})
    print(json.dumps({"ok": True, "draft": D, "duration": content["duration"] / 1e6,
                      "materials": len(entries), "tracks": tracks}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:  # noqa: BLE001 - 어떤 오류든 한 줄 JSON 으로 알려 준다
        fail("%s: %s" % (type(e).__name__, e))
