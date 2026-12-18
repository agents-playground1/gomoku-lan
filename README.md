# LAN 오목 · 1대1 대국

![Claude Opus 5.5](https://img.shields.io/badge/Claude-Opus%205.5-D97757?logo=anthropic&logoColor=white)
![effort medium](https://img.shields.io/badge/effort-medium-4B8BBE)
![Node.js 18+](https://img.shields.io/badge/Node.js-18%2B-5FA04E?logo=nodedotjs&logoColor=white)
![dependencies 0](https://img.shields.io/badge/dependencies-0-brightgreen)

같은 와이파이(공유기)에 있는 두 사람이 각자 PC나 휴대폰으로 두는 19×19 자유 오목입니다.

![플레이 화면](docs/preview.png)

## 실행

1. 방장 PC에 **Node.js 18 이상**을 설치합니다 (https://nodejs.org, LTS).
2. `오목 시작.bat` 을 더블클릭합니다. 서버 창이 뜨고 브라우저가 자동으로 열립니다.
   - 처음 실행할 때 Windows 방화벽 창이 뜨면 **허용**(개인 네트워크)을 누르세요.
3. 판 위에 나온 주소(예: `192.168.0.12:7777`)를 상대가 같은 와이파이의 브라우저에 입력하면 바로 대국이 시작됩니다.
4. 끝낼 때는 서버 창을 닫습니다.

Mac/Linux: 이 폴더에서 `node server.js`.

## 규칙

- 자유 오목: 금수 없음, 같은 색 5알 이상이 가로·세로·대각선으로 이어지면 승리.
- 한 수에 30초. 시간이 다 되면 그 판은 패배.
- 첫 판은 방장이 흑(선공). **한 판 더**를 두 사람이 모두 누르면 흑백을 바꿔 시작하고 전적이 쌓입니다.
- 연결이 끊기면 시계가 멈춥니다. 새로고침·재접속하면 그대로 이어지고, 60초 안에 돌아오지 않으면 끊긴 쪽이 집니다.
- 세 번째 접속자에게는 "방이 가득 찼어요"가 표시됩니다.

## 조작

| 동작 | PC | 휴대폰 |
|---|---|---|
| 돌 두기 | 클릭 | 같은 자리 두 번 탭 (첫 탭은 미리보기) |
| 자리 고르기 | 방향키 → Enter/Space | – |
| 기권 | 기권 버튼 두 번 | 동일 |
| 소리 켜기/끄기 | M 또는 버튼 | 버튼 |

## 설정 (환경 변수, 선택)

| 변수 | 기본값 | 뜻 |
|---|---|---|
| `PORT` | 7777 | 포트 (사용 중이면 자동으로 다음 번호) |
| `MOVE_TIME_MS` | 30000 | 한 수 제한 시간 |
| `GRACE_MS` | 60000 | 끊긴 뒤 기다리는 시간 |
| `NO_OPEN` | – | `1`이면 브라우저 자동 실행 안 함 |

## 개발

- 외부 패키지 없음. 화면은 `public/`, 서버 `server.js`, 규칙과 방 상태는 `src/`.
- 단위 테스트: `npm test`
- 실기 테스트(브라우저 2개로 실제 대국): `node test/e2e.cjs <playwright-core 경로>` (Chrome 필요)
- 그래픽(나무판, 돌)과 효과음은 모두 코드로 직접 생성했습니다. 외부 자산은 없습니다.
