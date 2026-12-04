#!/usr/bin/env python3
"""한글 자모 빈도 조사 (가락글 규칙 개선용 자료)

한국어 위키백과에서 무작위 문서의 본문을 모아, 완성형 글자를 초성·중성·종성으로 나눠 빈도를 센다.
표준 라이브러리만 쓴다 (Python 3.9 이상).

    python garak-geul/tools/jamo_freq.py              수집 + 집계 (기본)
    python garak-geul/tools/jamo_freq.py collect      수집만: garak-geul/tools/corpus/<문서 id>.txt 로 저장
    python garak-geul/tools/jamo_freq.py count        집계만: 저장된 텍스트로 jamo_freq.json / jamo_freq.md 를 다시 만든다

수집은 이어받기가 된다: 이미 받은 문서는 건너뛰고 --pages 개가 될 때까지만 더 받는다.
옵션은 --help 참고.
"""
import argparse
import gzip
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

# ───────────── 한글 분해용 테이블 (유니코드 순서) ─────────────
INITIALS = list('ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ')
MEDIALS = list('ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ')
FINALS = [''] + list('ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ')
HANGUL_FIRST = 0xAC00                      # 가. 완성형 11,172자는 가 ~ 힣
SYLLABLE = re.compile('[가-힣]')
NO_FINAL = '(없음)'

# ───────────── 설정 ─────────────
API = 'https://ko.wikipedia.org/w/api.php'
SOURCE = '한국어 위키백과(ko.wikipedia.org) 무작위 문서 본문'
HERE = Path(__file__).resolve().parent
BATCH = 50              # 요청 하나로 받는 문서 수. 위키 문법 원문은 한 번에 50개까지 준다
MAX_RETRIES = 6
# 위키미디어는 봇의 User-Agent 에 연락처를 넣기를 권한다. 필요하면 --user-agent 나 JAMO_FREQ_UA 로 바꾼다.
DEFAULT_UA = os.environ.get('JAMO_FREQ_UA') or 'jamo-freq-script/1.0 (hangul jamo frequency counter)'


class ApiError(Exception):
    """다시 시도해도 소용없는 실패."""


# ───────────── 수집 ─────────────
def api_get(params, user_agent):
    """API 를 한 번 부른다. 일시적인 실패(요청 제한, 서버 과부하, 네트워크 오류)는 간격을 늘려 가며 다시 시도한다."""
    url = API + '?' + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={'User-Agent': user_agent, 'Accept-Encoding': 'gzip'})
    for attempt in range(MAX_RETRIES + 1):
        wait, retry_after = min(60, 2 ** attempt), None
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
                body = res.read()
                if res.headers.get('Content-Encoding') == 'gzip':
                    body = gzip.decompress(body)
                retry_after = res.headers.get('Retry-After')
            data = json.loads(body)
            error = data.get('error')
            if not error:
                return data
            if error.get('code') != 'maxlag':
                raise ApiError(f"API 오류: {error.get('info')}")
            why = '서버 지연(maxlag)'
        except urllib.error.HTTPError as e:
            if e.code != 429 and e.code < 500:
                raise ApiError(f'HTTP {e.code} {e.reason}') from None
            why, retry_after = f'HTTP {e.code}', e.headers.get('Retry-After')
        except (OSError, ValueError) as e:          # 연결 실패·시간 초과, 깨진 응답
            why = str(e) or type(e).__name__
        if retry_after and retry_after.isdigit():
            wait = max(wait, int(retry_after))
        if attempt == MAX_RETRIES:
            raise ApiError(f'요청이 계속 실패했습니다 ({why})')
        print(f'  잠시 대기 후 재시도: {why}, {wait}초', flush=True)
        time.sleep(wait)


def fetch_random_pages(limit, user_agent):
    """무작위 문서 여러 개의 위키 문법 원문. 응답이 너무 크면 일부 문서는 본문 없이 온다(호출한 쪽에서 건너뜀)."""
    data = api_get({
        'action': 'query', 'format': 'json', 'formatversion': '2', 'maxlag': '5',
        'generator': 'random', 'grnnamespace': '0', 'grnfilterredir': 'nonredirects', 'grnlimit': str(limit),
        'prop': 'revisions|pageprops', 'rvprop': 'content', 'rvslots': 'main', 'ppprop': 'disambiguation',
    }, user_agent)
    return data.get('query', {}).get('pages', [])


# 내용을 통째로 버리는 태그 (각주, 수식, 코드 등)
_DROP_TAGS = 'ref|references|gallery|math|chem|syntaxhighlight|source|nowiki|pre|code|timeline|score|imagemap|templatestyles'
_RE_COMMENT = re.compile(r'<!--.*?-->', re.S)
_RE_TAG_SELF = re.compile(rf'<(?:{_DROP_TAGS})\b[^<>]*/>', re.I)
_RE_TAG_PAIR = re.compile(rf'<({_DROP_TAGS})\b[^<>]*>.*?</\1\s*>', re.S | re.I)
_RE_TEMPLATE = re.compile(r'\{\{[^{}]*\}\}')                                  # 가장 안쪽 {{틀}}
_RE_TABLE = re.compile(r'\{\|(?:(?!\{\|).)*?\|\}', re.S)                      # 가장 안쪽 {| 표 |}
_RE_MEDIA = re.compile(r'\[\[\s*(?:파일|그림|이미지|File|Image|분류|Category)\s*:[^\[\]]*(?:\[\[[^\[\]]*\]\][^\[\]]*)*\]\]', re.I)
_RE_LINK = re.compile(r'\[\[(?:[^\[\]|]*\|)?([^\[\]]*)\]\]')                  # [[문서|보이는 글]] → 보이는 글
_RE_EXTLINK = re.compile(r'\[(?:https?:)?//[^\s\]]+\s*([^\]]*)\]')            # [주소 설명] → 설명
_RE_URL = re.compile(r'(?:https?:)?//\S+')
_RE_HTML_TAG = re.compile(r'<[^<>]+>')
_RE_HEADING = re.compile(r'^\s*=+.*=+\s*$', re.M)
_RE_LIST_MARK = re.compile(r'^[*#:;]+\s*', re.M)
_RE_MAGIC = re.compile(r'__[A-Z]+__')
_RE_BLANK = re.compile(r'\n{3,}')


def strip_wikitext(src):
    """위키 문법 원문에서 읽히는 글만 남긴다.

    틀({{…}}: 정보 상자, 각주 틀 등)과 표, 각주, 파일·분류 링크, 문단 제목 줄은 버리고 링크는 보이는 글만 남긴다.
    문단 제목("같이 보기", "각주" …)은 문서마다 반복되어 빈도를 치우치게 하므로 뺀다.
    """
    s = _RE_COMMENT.sub('', src)
    s = _RE_TAG_SELF.sub('', s)
    s = _RE_TAG_PAIR.sub('', s)
    for _ in range(30):                     # 틀과 표는 겹쳐 있으므로 안쪽부터 반복해서 지운다
        t = _RE_TABLE.sub('', _RE_TEMPLATE.sub('', s))
        if t == s:
            break
        s = t
    s = _RE_MEDIA.sub('', s)
    s = _RE_LINK.sub(r'\1', s)
    s = _RE_EXTLINK.sub(r'\1', s)
    s = _RE_URL.sub('', s)
    s = _RE_HTML_TAG.sub('', s)
    s = _RE_HEADING.sub('', s)
    s = _RE_LIST_MARK.sub('', s)
    s = _RE_MAGIC.sub('', s)
    s = html.unescape(s).replace("'''", '').replace("''", '')
    return _RE_BLANK.sub('\n\n', s).strip()


def corpus_files(corpus):
    return sorted(p for p in corpus.glob('*.txt') if p.stem.isdigit()) if corpus.is_dir() else []


def collect(opt):
    corpus = opt.corpus
    corpus.mkdir(parents=True, exist_ok=True)
    have = {p.stem for p in corpus_files(corpus)}
    start = len(have)
    if start >= opt.pages:
        print(f'수집: 이미 {start}개가 있어 더 받지 않습니다 (--pages {opt.pages})')
        return
    print(f'수집: {start}개 있음 → {opt.pages}개까지 받습니다 ({corpus})', flush=True)

    index_path = corpus / 'index.tsv'                                   # 문서 id, 제목, 한글 글자 수
    max_requests = ((opt.pages - start) // BATCH + 1) * 4 + 5           # 건너뛰는 문서가 많아도 끝없이 돌지 않게
    requests = skipped = syllables = 0
    try:
        with index_path.open('a', encoding='utf-8') as index:
            while len(have) < opt.pages and requests < max_requests:
                if requests:
                    time.sleep(opt.delay)
                requests += 1
                for page in fetch_random_pages(min(BATCH, opt.pages - len(have) + 5), opt.user_agent):
                    if len(have) >= opt.pages:
                        break
                    pid = str(page.get('pageid', ''))
                    revisions = page.get('revisions')
                    # 본문이 빠진 문서, 이미 받은 문서, 동음이의 문서(다른 문서로 가는 목록)는 건너뛴다
                    if not pid or not revisions or pid in have or 'disambiguation' in page.get('pageprops', {}):
                        skipped += 1
                        continue
                    text = strip_wikitext(revisions[0].get('slots', {}).get('main', {}).get('content', ''))
                    n = len(SYLLABLE.findall(text))
                    if n == 0:                                          # 한글이 없는 문서
                        skipped += 1
                        continue
                    (corpus / f'{pid}.txt').write_text(text + '\n', encoding='utf-8')
                    index.write(f"{pid}\t{page.get('title', '')}\t{n}\n")
                    have.add(pid)
                    syllables += n
                print(f'  {len(have)} / {opt.pages}', flush=True)
    finally:
        print(f'수집: 새로 {len(have) - start}개 (한글 {syllables:,}자), 건너뜀 {skipped}개, 요청 {requests}번')
    if len(have) < opt.pages:
        print(f'  주의: 요청 횟수 한도에 걸려 {len(have)}개까지만 받았습니다. 다시 실행하면 이어서 받습니다.')


# ───────────── 집계 ─────────────
def tally(corpus):
    """저장된 텍스트 전체에서 초성·중성·종성 횟수를 센다."""
    files = corpus_files(corpus)
    chars = Counter()
    for p in files:
        chars.update(SYLLABLE.findall(p.read_text(encoding='utf-8')))
    initial, medial, final = [0] * len(INITIALS), [0] * len(MEDIALS), [0] * len(FINALS)
    for ch, n in chars.items():
        c = ord(ch) - HANGUL_FIRST
        initial[c // 588] += n              # 588 = 중성 21 × 종성 28
        medial[c % 588 // 28] += n
        final[c % 28] += n
    return {'pages': len(files), 'syllables': sum(chars.values()), 'initial': initial, 'medial': medial, 'final': final}


def rank(jamos, counts, total):
    """횟수 → 많은 순서의 표. 한 번도 안 나온 자모도 0 으로 남긴다."""
    rows, cumulative = [], 0
    for i, (jamo, n) in enumerate(sorted(zip(jamos, counts), key=lambda x: -x[1]), 1):
        cumulative += n
        rows.append({'rank': i, 'jamo': jamo, 'count': n,
                     'ratio': round(n / total, 6) if total else 0,
                     'cumulative': round(cumulative / total, 6) if total else 0})
    return rows


def build_stats(corpus):
    t = tally(corpus)
    total = t['syllables']
    with_final = total - t['final'][0]
    final = rank(FINALS, t['final'], total)
    for row in final:
        # 받침이 있는 글자만 놓고 본 비율 ("없음" 행은 해당 없음)
        row['ratioAmongFinals'] = round(row['count'] / with_final, 6) if row['jamo'] and with_final else None
        row['jamo'] = row['jamo'] or NO_FINAL
    return {
        'generatedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'source': SOURCE,
        'pages': t['pages'],
        'syllables': total,
        'withFinal': {'count': with_final, 'ratio': round(with_final / total, 6) if total else 0},
        'initial': rank(INITIALS, t['initial'], total),
        'medial': rank(MEDIALS, t['medial'], total),
        'final': final,
    }


def pct(r):
    return f'{r * 100:.2f}%'


def md_table(rows, extra=None):
    """extra = (열 제목, 행 → 칸 내용) 을 주면 누적 뒤에 열을 하나 더 넣는다."""
    top = rows[0]['ratio'] if rows else 0
    head = ['순위', '자모', '횟수', '비율', '누적'] + ([extra[0]] if extra else []) + ['분포']
    align = ['---:', ':---:', '---:', '---:', '---:'] + (['---:'] if extra else []) + [':---']
    lines = ['| ' + ' | '.join(head) + ' |', '| ' + ' | '.join(align) + ' |']
    for r in rows:
        bar = '█' * (round(r['ratio'] / top * 24) if top else 0)
        cells = [str(r['rank']), r['jamo'], f"{r['count']:,}", pct(r['ratio']), pct(r['cumulative'])]
        lines.append('| ' + ' | '.join(cells + ([extra[1](r)] if extra else []) + [bar]) + ' |')
    return '\n'.join(lines)


def to_markdown(s):
    among = ('받침 중', lambda r: '–' if r['ratioAmongFinals'] is None else pct(r['ratioAmongFinals']))
    return f"""# 한글 자모 빈도

- 출처: {s['source']}
- 문서 {s['pages']:,}개, 한글 완성형 글자 {s['syllables']:,}자
- 받침이 있는 글자: {s['withFinal']['count']:,}자 ({pct(s['withFinal']['ratio'])})
- 만든 때: {s['generatedAt']}

비율은 전체 한글 글자 수에 대한 값이고, 누적은 그 순위까지 더한 값입니다.

## 초성 ({len(s['initial'])}개)

{md_table(s['initial'])}

## 중성 ({len(s['medial'])}개)

{md_table(s['medial'])}

## 종성 (받침 없음 포함 {len(s['final'])}개)

"받침 중"은 받침이 있는 글자만 놓고 본 비율입니다.

{md_table(s['final'], among)}
"""


def count(opt):
    stats = build_stats(opt.corpus)
    if not stats['pages']:
        raise ApiError(f'집계할 텍스트가 없습니다: {opt.corpus}\n  먼저 collect 를 실행하세요.')
    opt.out.parent.mkdir(parents=True, exist_ok=True)
    json_path, md_path = opt.out.with_suffix('.json'), opt.out.with_suffix('.md')
    json_path.write_text(json.dumps(stats, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    md_path.write_text(to_markdown(stats), encoding='utf-8')
    print(f"집계: 문서 {stats['pages']:,}개, 한글 {stats['syllables']:,}자")
    for label, key in (('초성', 'initial'), ('중성', 'medial'), ('종성', 'final')):
        print(f'  {label}  ' + '  '.join(f"{r['jamo']} {pct(r['ratio'])}" for r in stats[key][:5]))
    print(f'  결과: {json_path}\n  결과: {md_path}')


# ───────────── 실행 ─────────────
def parse_args(argv):
    def at_least(minimum, kind):
        def parse(s):
            v = kind(s)
            if v < minimum:
                raise argparse.ArgumentTypeError(f'{minimum} 이상이어야 합니다')
            return v
        return parse

    p = argparse.ArgumentParser(description='한국어 위키백과 텍스트로 한글 초성·중성·종성 빈도를 센다.')
    p.add_argument('command', nargs='?', default='all', choices=['collect', 'count', 'all'],
                   help='collect: 수집만 / count: 집계만 / all: 둘 다 (기본)')
    p.add_argument('--pages', type=at_least(1, int), default=2000, help='모을 문서 수, 이미 받은 문서 포함 (기본 2000)')
    p.add_argument('--delay', type=at_least(0, float), default=1.0, help='요청 사이에 쉬는 시간(초, 기본 1.0)')
    p.add_argument('--corpus', type=Path, default=HERE / 'corpus', help='텍스트 저장 폴더 (기본 garak-geul/tools/corpus)')
    p.add_argument('--out', type=Path, default=HERE / 'jamo_freq', help='결과 파일 경로, 확장자 제외 (기본 tools/jamo_freq)')
    p.add_argument('--user-agent', default=DEFAULT_UA, help='요청에 쓸 User-Agent (환경 변수 JAMO_FREQ_UA 로도 지정 가능)')
    return p.parse_args(argv)


def main(argv=None):
    opt = parse_args(argv)
    try:
        if opt.command in ('collect', 'all'):
            collect(opt)
        if opt.command in ('count', 'all'):
            count(opt)
    except ApiError as e:
        print(e, file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print('중단했습니다. 받은 문서는 남아 있으니 다시 실행하면 이어서 받습니다.', file=sys.stderr)
        return 130
    return 0


if __name__ == '__main__':
    sys.exit(main())
