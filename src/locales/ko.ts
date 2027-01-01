// Korean for every text the editor shows. Only types are taken from the React binding, so a host that does not import this
// file gets none of it, and one that does loads no component with it. A text the editor gains without a Korean entry here
// is a type error.
import type { BlockLabels } from '../react/BlockPanel'
import type { DraftingEditorProps, DraftingLabels, DraftingPromptStep } from '../react/DraftingEditor'
import type { LayerLabels } from '../react/LayerPanel'
import type { DxfExportResult } from '../dxf/DxfExport'
import type { SymbolName } from '../model/Symbols'

const labels: DraftingLabels = {
  select: '선택', measure: '거리 재기', line: '선', polyline: '폴리라인', arc: '호', circle: '원', ellipse: '타원', 'ellipse-by-center': '중심 기준 (c)', 'ellipse-arc': '타원 호 (a)', polygon: '다각형',
  rectangle: '사각형', text: '문자', mtext: '여러 줄 문자', leader: '지시선', xline: '구성선', ray: '광선', point: '점', spline: '스플라인', wipeout: '가리기', 'wipeout-frames': '모든 가리기의 테두리', table: '표', 'table-rows': '행 수', 'table-columns': '열 수', 'table-row': '행', 'table-column': '열', 'table-cell': '칸 글',
  'row-above': '위에 행', 'row-below': '아래에 행', 'column-left': '왼쪽에 열', 'column-right': '오른쪽에 열',
  'delete-row': '행 지우기', 'delete-column': '열 지우기', 'merge-cells': '칸 병합', 'split-cell': '병합 풀기', divide: '등분', 'measure-place': '길이 분할', lengthen: '길이 조정', 'place-count': '등분 수', 'place-length': '간격',
  'place-block': '놓을 것', 'place-points': '점', 'place-align': '경로 방향에 맞춤', 'lengthen-by': '방식', 'lengthen-delta': '증감 길이',
  'lengthen-percent': '백분율', 'lengthen-total': '전체 길이', 'lengthen-value': '값', 'array-path': '경로 배열', 'overkill': '겹침 정리', 'overkill-tolerance': '허용 오차', 'overkill-touching': '맞닿은 선도 잇기', 'overkill-selected': '선택한 {count}개만', 'overkill-found': '중복 {duplicates}개, 길이 0인 선 {empty}개, 합칠 선 {merged}개', 'overkill-show': '지울 것 보기', 'overkill-apply': '정리하기', 'purge': '미사용 정리', 'purge-layers': '도면층', 'purge-blocks': '블록', 'purge-none': '안 쓰는 것이 없습니다', 'purge-apply': '모두 지우기',
  'find': '찾아 바꾸기', 'find-words': '찾을 말', 'find-replace-with': '바꿀 말', 'find-case': '대소문자 구분', 'find-whole': '단어 단위', 'find-select': '찾은 것 선택', 'find-replace-all': '모두 바꾸기', 'find-count': '{objects}개 객체에 {count}곳', 'find-locked': '(잠긴 곳 {count}곳은 두고 갑니다)', 'find-done': '{count}곳을 바꿨습니다', 'find-refused': '{count}곳은 두었습니다: 문자를 비우거나 칸을 넘치게 할 수 없습니다', 'quick': '빠른 선택', 'quick-type': '종류', 'quick-layer': '도면층', 'quick-property': '속성', 'quick-operator': '조건', 'quick-value': '값', 'quick-any': '전부', 'quick-add': '선택에 더하기', 'quick-select': '선택하기', 'quick-done': '{count}개 선택', 'property-color': '색', 'property-text': '글', 'property-block': '블록 이름', 'property-length': '길이', 'property-area': '넓이', 'operator-equals': '같음', 'operator-differs': '다름', 'operator-contains': '포함', 'operator-greater': '보다 큼', 'operator-less': '보다 작음', 'kind-line': '선', 'kind-polyline': '폴리라인', 'kind-polygon': '다각형', 'kind-rectangle': '사각형', 'kind-ellipse': '원·타원', 'kind-freehand': '자유 곡선', 'kind-text': '문자', 'kind-group': '그룹', 'kind-dimension': '치수', 'kind-leader': '지시선', 'kind-table': '표', 'kind-wipeout': '가리기', 'kind-image': '밑그림', 'kind-insert': '블록', 'kind-point': '점', 'kind-xline': '구성선', 'kind-ray': '광선',
  'path-method': '배치 방식', 'path-count': '개수', 'path-distance': '간격', 'refused-value': '길이를 바꾸거나 간격이 되는 숫자를 넣으세요',
  'refused-count': '등분 수는 2 이상이고, 한 번에 5,000곳까지입니다', 'refused-length': '남는 길이가 없거나, 한 바퀴를 넘거나, 대상보다 긴 길이입니다',
  'refused-spline': '스플라인은 늘일 수 없습니다', 'refused-object': '잴 수 없거나 길이를 바꿀 수 없는 도형입니다', 'merge-erased': '왼쪽 위 칸의 글만 남겼습니다. 실행 취소하면 돌아옵니다', 'table-text-too-long': '칸 글은 2,000자까지입니다. 줄여야 넘어갑니다', 'table-too-large': '표의 한도를 넘거나 병합된 칸 밑에 글이 들어가 바꾸지 않았음', 'leader-note': '지시선 글', underlay: '밑그림', 'underlay-add': '그림 넣기 (PNG, JPEG)', 'underlay-replace': '파일 다시 고르기', 'underlay-dim': '진하기', 'underlay-lock': '잠금', 'underlay-scale': '축척 맞추기', 'underlay-remove': '빼기', 'underlay-none': '이 도면에는 밑그림이 없습니다.', 'underlay-unseen': '파일을 보일 수 없습니다.', 'underlay-layer-locked': '잠긴 도면층에 있습니다.', 'underlay-refused': 'PNG와 JPEG 그림만 받습니다.', 'underlay-failed': '파일을 넣지 못했습니다: {reason}', 'leader-balloon': '풍선', 'leader-add-line': '선 더하기', 'leader-remove-line': '선 빼기', 'leader-arrow': '화살표', 'leader-text-size': '지시선 문자 크기',
  'leader-paper-text': '종이의 지시선 문자 (mm)', 'text-lines': '내용', 'text-width': '폭', 'line-spacing': '줄 간격',
  'align-text': '맞춤', 'align-left': '왼쪽', 'align-center': '가운데', 'align-right': '오른쪽', 'apply-text': '적용',
  move: '이동', copy: '복사', rotate: '회전', scale: '축척', mirror: '대칭', matchprop: '특성 일치',
  'select-similar': '유사 선택', 'grid-snap': '격자 맞춤', 'grid-spacing': '격자 간격', 'clip-cut': '잘라내기',
  'clip-copy': '클립보드로 복사', 'clip-base': '기준점 복사', 'clip-paste': '붙여넣기', 'clipboard-empty': '붙여 넣을 것 없음',
  'clipboard-refused': '클립보드에 붙여 넣을 도면 없음', align: '정렬', 'align-scale-yes': '크기 맞춤',
  'align-scale-no': '크기 유지', offset: '간격 띄우기', trim: '자르기', extend: '늘이기', fillet: '모깎기', chamfer: '모따기',
  stretch: '신축', insert: '블록 삽입', break: '끊기', 'array-polar': '원형 배열', 'dimension-linear': '선형 치수',
  'dimension-aligned': '정렬 치수', 'dimension-radius': '반지름', 'dimension-diameter': '지름', 'dimension-ordinate': '좌표 치수', 'ordinate-datum': '기준점 (d)', 'ordinate-x': 'X 값 (x)', 'ordinate-y': 'Y 값 (y)', 'dimension-angle': '각도',
  'dimension-continue': '연속 치수', 'dimension-baseline': '기준선 치수',
  'no-base-dimension': '선형·정렬·각도 치수를 먼저 만들거나 선택', erase: '지우기', undo: '실행 취소', redo: '다시 실행',
  ortho: '직교', distance: '거리', radius: '반지름 값', input: '점 또는 거리', sides: '변의 수', 'text-size': '문자 크기',
  'arc-segment': '호 구간', close: '닫기', finish: '끝내기', 'zoom-in': '확대', 'zoom-out': '축소',
  'zoom-extents': '전체 보기', layers: '도면층', 'to-front': '맨 앞으로', 'to-back': '맨 뒤로', length: '길이', area: '넓이',
  join: '결합', array: '배열', rows: '행', columns: '열', 'row-spacing': '행 간격', 'column-spacing': '열 간격', count: '개수',
  'make-array': '배열 만들기', 'group-select': '선택', 'group-draw': '그리기', 'group-modify': '고치기',
  'group-dimension': '주석·치수', 'group-blocks': '블록·표', 'block-edit-title': '블록 편집: {name}', 'block-edit-save': '저장하고 닫기', 'block-edit-cancel': '취소', 'block-edit-changed': '그 사이에 다른 사람이 이 블록을 고쳤습니다. 저장하면 지금 것으로 바뀝니다.', 'block-edit-empty': '저장하지 않았습니다: 블록에는 무언가 있어야 합니다.', 'block-edit-choose': '블록 하나를 먼저 고르세요.', 'block-edit-cycle': '저장하지 않았습니다: 블록이 자기 자신을 품게 됩니다.', 'block-edit-removed': '다른 사람이 고치던 블록을 지웠습니다.', 'block-edit-removed-open': '다른 사람이 이 블록을 지웠습니다. 저장하면 다시 만듭니다.', 'block-edit-unsaved': '저장하지 않은 것이 있습니다.', 'block-edit-discard': '버리기', 'block-edit-keep': '계속 고치기', properties: '속성', 'prop-none': '고른 것이 없습니다.', 'prop-count': '{count}개 선택', 'prop-several': '여러 값', 'prop-locked': '잠긴 도면층이라 읽기만 됩니다.', 'prop-layer': '도면층', 'prop-no-layer': '없음', 'prop-color': '색', 'prop-bylayer': '도면층 색', 'prop-not-number': '숫자가 아닙니다.', 'prop-not-positive': '0보다 커야 합니다.', 'prop-not-colour': '색이 아닙니다.', 'prop-x': 'X', 'prop-y': 'Y', 'prop-x2': '끝 X', 'prop-y2': '끝 Y', 'prop-length': '길이', 'prop-angle': '각도', 'prop-radius': '반지름', 'prop-radius-x': '가로 반지름', 'prop-radius-y': '세로 반지름', 'prop-width': '너비', 'prop-height': '높이', 'prop-rotation': '회전', 'prop-scale': '배율', 'prop-text-height': '글자 높이', 'prop-area': '넓이', 'layout-model': '모형', 'layout-tabs': '모형과 배치', 'layout-new': '새 배치', 'layout-default': '배치', 'layout-name': '배치 이름', 'layout-delete': '배치 삭제', 'layout-preview': '용지', 'layout-custom': '사용자 지정', 'layout-taken': '같은 이름의 배치가 있습니다.', 'layout-viewport': '뷰포트', 'layout-add-viewport': '뷰포트 추가', 'layout-remove-viewport': '뷰포트 삭제', 'layout-x': '왼쪽 (mm)', 'layout-y': '위 (mm)', 'layout-width': '너비 (mm)', 'layout-height': '높이 (mm)', 'layout-scale': '축척 1:', 'layout-pan': '보기 옮기기', 'layout-lock': '보기 잠금', 'layout-hidden': '이 뷰포트에서 숨김:', 'layout-show-all': '전체 보기', 'layout-print': '인쇄·PDF 저장', 'layout-save-svg': 'SVG 저장', 'layout-title-block': '표제란 넣기', 'layout-clear-paper': '용지 그림 지우기', 'layout-tb-title': '도면명', 'layout-tb-number': '도면번호', 'layout-tb-drawn': '작성', 'layout-tb-date': '날짜', 'layout-tb-scale': '축척', 'layout-tb-as-noted': '표기와 같음', 'group-clipboard': '클립보드', 'group-inspect': '검사·정리', 'layout-draw': '종이에 그리기', 'layout-draw-done': '그리기 마침', 'layout-no-units': '도면에 단위가 없어 축척이 맞지 않습니다. 먼저 단위를 정하세요.',
  toolbar: '명령', tabs: '명령 묶음', osnap: '객체 스냅', 'purge-styles': '치수 스타일', dimstyle: '치수 스타일', 'dimstyle-style': '스타일', 'dimstyle-new': '(새 스타일)', 'dimstyle-name': '이름',
  'dimstyle-textHeight': '종이 위 글자 높이 (mm)', 'dimstyle-arrowSize': '화살표 크기 (mm)', 'dimstyle-extensionOffset': '치수보조선 틈 (mm)', 'dimstyle-extensionBeyond': '치수선 너머 길이 (mm)', 'dimstyle-textGap': '글자 간격 (mm)', 'dimstyle-baselineSpacing': '기준선 간격 (mm)', 'dimstyle-precision': '소수 자리', 'dimstyle-factor': '측정값 배율', 'dimstyle-prefix': '접두어', 'dimstyle-suffix': '접미어', 'dimstyle-upper': '공차 +', 'dimstyle-lower': '공차 −', 'dimstyle-tolerance-precision': '공차 소수 자리', 'dimstyle-limits': '한계값으로 쓰기',
  'dimstyle-arrow': '화살표', 'dimstyle-color': '선 색', 'dimstyle-text-color': '글자 색', 'dimstyle-save': '스타일 저장', 'dimstyle-apply': '선택에 적용', 'dimstyle-delete': '스타일 삭제', 'dimstyle-changes': '저장하면 {count}개가 바뀝니다', 'dimstyle-refused': '겹치지 않는 이름과 0보다 큰 글자 높이가 필요합니다',
  'head-arrow': '화살표', 'head-tick': '빗금', 'head-dot': '점', 'head-none': '없음', 'osnap-on': '객체 스냅 (F3)', 'osnap-track': '스냅점에서 따라가기 (F11)', 'osnap-angle': '추적 각도', 'osnap-next': '다음 점만: {kind}', 'osnap-none': '그곳에 {kind} 점이 없습니다',
  'snap-endpoint': '끝점', 'snap-intersection': '교차점', 'snap-midpoint': '중간점', 'snap-center': '중심', 'snap-quadrant': '사분점', 'snap-perpendicular': '수직점', 'snap-none': '스냅 없음', 'group-view': '보기', 'group-file': '파일', 'open-dxf': 'DXF 열기',
  'grip-vertex': '점', 'grip-edge': '변 가운데', 'grip-corner': '모서리', 'grip-side': '변', 'grip-quadrant': '사분점',
  'grip-offset': '치수선', 'grip-move': '이동', 'remove-vertex': '점 삭제', 'add-vertex': '점 추가', 'to-arc': '호로 바꾸기',
  'to-straight': '직선으로 바꾸기', 'too-many-grips': '보이는 손잡이가 너무 많음: 확대하거나 덜 선택',
  'input-placeholder': 'x,y  @dx,dy  @길이<각도', 'unknown-command': '알 수 없는 명령: {command}',
  'select-first': '대상을 선택한 뒤 Enter', 'dimension-text': '치수 문자 크기', 'dimension-paper-text': '종이의 치수 문자 (mm)',
  hatch: '해치', 'hatch-pattern': '무늬', 'hatch-lines': '선', 'hatch-cross': '교차선', 'hatch-angle': '각도',
  'hatch-spacing': '간격', 'hatch-color': '해치 색', 'hatch-own-color': '선 색', 'apply-hatch': '해치 적용',
  'remove-hatch': '해치 삭제', 'hatch-area': '영역 해치', 'boundary-open': '둘러싼 경계 없음: 가까운 열린 끝을 표시',
  'boundary-none': '둘러싼 경계 없음', 'boundary-islands': '안쪽 도형까지 덮어 해치', print: '인쇄', paper: '용지',
  landscape: '가로', 'paper-scale': '축척 1:', 'sheet-title': '제목', 'print-now': '인쇄 또는 PDF 저장',
  'save-svg': 'SVG 저장', 'scale-field': '축척', 'units-field': '단위', 'date-field': '날짜',
  'cut-off': '이 축척으로는 도면이 용지에 다 들어가지 않습니다.', 'not-read': '읽지 못한 항목', approximated: '근사한 항목',
  'dxf-note-broken': '깨짐', 'dxf-note-empty': '내용 없음', 'dxf-note-partial': '일부', 'dxf-note-mesh': '3D 또는 메시',
  'dxf-note-skewed': '비스듬한 변', 'dxf-note-mirrored': '뒤집힌 것', 'dxf-note-file-separate': '파일 없음(다시 골라야 함)',
  'dxf-note-uneven-scale': '가로세로 배율 다름', 'dxf-note-no-block': '읽을 블록 없음', 'dxf-note-boundaries': '경계 일부 빠짐',
  'dxf-note-curves': '곡선을 직선 조각으로', 'dxf-note-holes': '구멍을 채움', 'dxf-note-text': '파일의 글과 다름', 'dxf-note-arrowhead': '화살표 모양을 보통 화살표로', 'dxf-note-paper': '종이 공간', 'dxf-note-rotated': '돌린 것', 'dxf-note-clipped': '다각형으로 자른 것', 'dxf-note-3d': '3D 시점', 'dxf-note-off': '꺼진 것', 'dxf-note-too-many': '너무 많음', 'dxf-note-inch': '인치 용지', 'dxf-note-plot-scale': '출력 축척', 'dxf-note-plot-origin': '출력 원점',
  'open-failed': '파일을 열지 못했습니다',
  'open-changed': '묻는 동안 도면이 바뀌어 파일을 열지 않았습니다',
  'dxf-file-too-large': '파일이 너무 큽니다.',
  'dxf-too-large': 'DXF 파일이 너무 큽니다: {limit}자 초과.',
  'dxf-too-many-entities': 'DXF 도면의 요소가 {limit}개를 넘습니다.',
  'dxf-binary': '바이너리 DXF는 읽지 못합니다. ASCII DXF로 저장하세요.',
  'dxf-not-dxf': 'DXF 파일이 아니거나 깨졌습니다: {line}번째 줄.',
  'dxf-cut-short': 'DXF 파일이 중간에 끊겼습니다.',
  'dxf-no-sections': 'DXF 파일에 구역이 없습니다.',
  'dxf-unnamed-section': 'DXF 구역에 이름이 없습니다.',
  'dxf-bad-number': 'DXF 파일에 쓸 수 없는 숫자가 있습니다: {value}',
  'dxf-broken-hatch': 'DXF 해치 경계가 깨졌습니다.',
  'line-type': '선 종류', 'line-width': '선 굵기 (mm)', solid: '실선', dashed: '파선', dotted: '점선', dashdot: '일점쇄선',
  'default-width': '기본',
}

const prompts: Record<DraftingPromptStep, string> = {
  datum: '0으로 칠 점', 'leader-end': '지시선 끝(글 자리) (d: 기준점, x, y)', 'next-point': '다음 점 (a: 호, c: 닫기, Enter: 끝)', 'arc-end': '호의 끝점 (l: 선, c: 닫기, Enter: 끝)',
  through: '호가 지나는 점', end: '끝점', center: '중심', radius: '반지름: 누르거나 입력', 'ellipse-first': '축의 끝점 (c: 중심 기준, a: 호)', 'ellipse-center': '타원의 중심 (c: 축 끝점 기준, a: 호)', 'ellipse-other-end': '축의 다른 끝점', 'ellipse-axis-end': '축의 끝점', 'ellipse-distance': '다른 축의 반지름: 누르거나 길이 입력', 'ellipse-start-angle': '호의 시작: 누르거나 각도 입력', 'ellipse-end-angle': '호의 끝 (반시계 방향): 누르거나 각도 입력',
  'opposite-corner': '반대쪽 구석', 'text-position': '문자를 시작할 곳', text: '문자를 입력하고 Enter',
  select: '대상을 누르세요', 'window-first': '옮길 점을 감싸는 상자의 첫 구석', 'window-opposite': '반대쪽 구석',
  'break-second': '두 번째 끊기 점 (@: 첫 점에서)', 'array-center': '배열의 중심', 'insert-at': '블록을 놓을 곳',
  'base-point': '기준점', destination: '옮길 곳', angle: '각도: 누르거나 도 단위로 입력', 'reference-point': '참조점',
  factor: '새 길이: 누르거나 배율 입력', 'mirror-first': '대칭선의 첫 점', 'mirror-second': '대칭선의 둘째 점',
  object: '대상을 누르세요', side: '어느 쪽인지 누르세요', 'second-object': '두 번째 선을 누르세요',
  'first-point': '첫 점', 'second-point': '둘째 점', position: '치수를 놓을 곳', circle: '원이나 호를 누르세요',
  'first-line': '첫 선', 'second-line': '둘째 선', start: '시작점', next: '다음 점 (Esc: 끝)',
  'source-object': '특성을 가져올 대상 누르기', 'match-object': '특성을 줄 대상 누르기 (Enter: 끝)',
  'source-point': '선택한 것의 첫 점', 'target-point': '첫 점을 옮길 곳', 'second-source': '선택한 것의 둘째 점 (Enter: 이동만)',
  'second-target': '둘째 점을 맞출 곳', 'align-scale': '크기도 맞춤? [y/N]', 'text-corner': '문자 상자의 첫 구석',
  'text-across': '반대쪽 구석: 줄의 폭', 'arrow-tip': '화살표가 가리킬 점', 'leader-next': '다음 점 (Enter: 글 쓰기)', 'xline-base': '구성선이 지나는 점', 'ray-start': '광선의 시작점',
  'through-point': '지나는 점 (Enter: 끝)', 'point-position': '점의 위치 (Esc: 끝)', 'fit-first': '스플라인의 첫 점', 'wipeout-first': '가릴 곳의 첫 꼭짓점 (f: 테두리 켜고 끄기)', 'wipeout-next': '다음 꼭짓점 (c나 Enter: 마침)', 'fit-next': '다음 점 (c: 닫기, Enter: 끝)',
  'table-place': '표의 왼쪽 위 모서리 위치 (Esc: 취소)',
  'leader-words': '지시선 글 입력 (Ctrl+Enter: 넣기, 비우면 글 없음, Esc: 지시선 취소)', 'text-words': '내용 입력 (Ctrl+Enter: 넣기, Esc: 취소)', 'copy-base': '복사의 기준점 (Esc: 취소)',
  'paste-point': '붙여 넣을 곳 (Esc: 취소)', 'underlay-corner': '그림의 왼쪽 아래 모서리 위치 (Esc: 취소)', 'underlay-width': '폭: 값을 치거나 반대쪽 모서리 누르기', 'underlay-first': '길이를 아는 선의 첫 점', 'underlay-second': '그 선의 다른 끝점', 'underlay-distance': '실제 길이 입력', 'leader-add': '새 선의 화살촉 자리 (Enter나 Escape: 마침)', 'leader-remove': '뺄 선을 누르세요 (Enter나 Escape: 마침)', 'attribute-point': '속성 글이 시작할 곳 (Esc: 취소)',
  'pick-inside': '해치할 영역의 안쪽 누르기 (Enter: 끝)', 'next-measure': '다음에 잴 점 (Enter: 다른 기준 선택)',
  'select-dimension': '이어 갈 치수 누르기 (Enter: 끝)', grip: '끌거나 눌러 놓기, 또는 점 입력 (Esc: 취소)',
}

const layerLabels: LayerLabels = {
  layers: '도면층', 'add-layer': '도면층 추가', 'new-layer': '도면층 {number}', 'no-layer': '도면층 없음', current: '현재',
  name: '이름', color: '색', 'line-type': '선 종류', 'line-weight': '선 굵기 (mm)', visible: '보이기', locked: '잠금',
  remove: '삭제', solid: '실선', dashed: '파선', dotted: '점선', dashdot: '일점쇄선', 'default-weight': '기본',
}

const blockLabels: BlockLabels = {
  blocks: '블록', place: '놓을 블록', scale: '배율', rotation: '회전', 'block-name': '블록 이름', 'make-block': '블록 만들기',
  explode: '분해', 'edit-block': '블록 편집', attribute: '속성', value: '값', 'add-attribute': '속성 추가', remove: '삭제',
  'define-attribute': '이 블록의 속성 정의', tag: '태그', prompt: '질문', default: '기본값', 'shown-attribute': '보이기',
  'place-attribute': '글 놓기', 'remove-definition': '블록에서 삭제',
}

const symbolNames: Record<SymbolName, string> = {
  tank: '탱크', pump: '펌프', valve: '밸브', motor: '모터', conveyor: '컨베이어', workbench: '작업대', rack: '선반',
  column: '기둥', door: '문',
}

/** What `toDxf` counts in `skipped`; the editor saves no DXF itself, so a host shows these. */
const dxfExportReasons: Record<DxfExportResult['notes'][number]['reason'] | 'drawing-scale' | 'layouts', string> = {
  'left-out': '빠짐', 'hidden-left-out': '숨긴 요소 빠짐', 'group-left-out': '그룹 빠짐', 'arrowhead-left-out': '화살촉 빠짐',
  'opacity-left-out': '투명도 빠짐', 'attribute-name-changed': '속성 이름 바뀜', 'layer-renamed': '도면층 이름 바뀜', 'table-as-block': '표는 선과 글자의 블록으로 씀', 'table-fill-left-out': '표 바탕색 빠짐', 'image-file-separate': '밑그림 파일은 DXF에 없음(함께 전달)',
  'ellipse-as-polyline': '타원을 폴리라인으로', 'hatch-left-out': '해치 빠짐', 'block-exploded': '블록을 분해',
  'drawing-scale': '도면 축척 빠짐', layouts: '배치 빠짐',
}

/**
 * `<DraftingEditor {...ko.editor} />`. To change some words, spread over what is there:
 * `labels={{ ...ko.editor.labels, line: '선분' }}`.
 */
export const ko = {
  editor: {
    labels,
    layerLabels,
    blockLabels,
    symbolNames,
    prompt: (step: DraftingPromptStep) => prompts[step],
  } satisfies Partial<DraftingEditorProps>,
  prompts,
  dxfExportReasons,
}
