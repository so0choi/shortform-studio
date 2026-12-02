// 편집 도구(/api/tool)로 들어온 요청 내용을 글자로 바꾼다.
// 다른 파일을 불러오지 않는 순수 함수라서 단위 시험(tests/)에서 그대로 시험한다.
//
// 윈도우에서 에이전트가 `curl -d '{"title":"한글"}'` 처럼 한글을 명령줄에 넣으면,
// curl 이 받는 순간 한글이 윈도우 한국어 인코딩(CP949)으로 바뀌어 들어온다.
// 그대로 UTF-8 로 읽으면 "스킬 찾기" → "��ų ã��" 처럼 깨지므로,
// UTF-8 로 읽히지 않을 때만 CP949 로 다시 읽어 되살린다.
// (CP949 에 없는 글자 — 이모지 등 — 는 curl 단계에서 이미 '?' 로 사라지고, CP949 확장 글자(똠·펲 등)는 Node 가 몰라서 '�' 가 된다.)

export interface DecodedBody {
  text: string;
  encoding: 'utf-8' | 'cp949' | 'utf-8-lossy';
}

export function decodeBody(bytes: Uint8Array): DecodedBody {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
  } catch {
    // UTF-8 이 아님 → 윈도우 curl 이 CP949 로 바꿔 보낸 것으로 보고 다시 읽는다
  }
  // fatal 을 쓰지 않는다: Node(ICU)의 'euc-kr' 은 흔한 한글 2,350자(KS X 1001)만 알고 CP949 확장 글자
  // (똠·펲·햏 같은 드문 글자 8,822자)는 모른다. 엄격하게 읽으면 드문 글자 하나 때문에 문장 전체가 깨지므로,
  // 느슨하게 읽어서 드문 글자만 '�' 로 남기고 나머지는 되살린다.
  try {
    return { text: new TextDecoder('euc-kr').decode(bytes), encoding: 'cp949' };
  } catch {
    // 이 Node 에 한국어 디코더가 없음(ICU 축소판) → 예전처럼 깨진 글자를 감수하고 읽는다
  }
  return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'utf-8-lossy' };
}
