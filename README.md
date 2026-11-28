# 📟 삐삐 P-2012 · 원조 숫자 전용 레트로 웹 호출기

90년대 삐삐(호출기)를 웹으로 그대로 옮긴 **숫자 전용** 메신저입니다.
로그인 → 내 삐삐 번호 설정 → 친구 번호로 숫자 호출 → 실시간 수신(삑-삑-삑!)까지.

- **원조 방식**: 숫자만 오갑니다. 문자·메모 없음. `486`, `8282`, `1004` 같은 숫자 암호만.
- **진짜 삐삐 본체**: 90년대 호출기 케이스 · 도트 매트릭스 액정 · 물리 키패드 · 스트랩 고리 · 나사 · 스피커 구멍
- **케이스 5종**(블랙·그라파이트·스모크·클리어 블루·클리어 퍼플) / **액정 2종**(초록·앰버)
- **실시간 수신**: WebSocket push · 오프라인이면 DB에 저장됐다가 접속 시 수신함에 표시
- **알림**: Web Audio 로 합성한 호출기 벨(삐-삐-삐-삐!) + 키패드 DTMF 음 + 진동 + LED/백라이트 깜빡임
- **수신함/발신함**: ◀ ▶ 버튼으로 옛 기록 넘겨보기, 안 읽은 호출 수 표시

### 화면

| 로그인 | 삐삐 본체 | 숫자 수신 |
| --- | --- | --- |
| ![로그인](screenshots/login.png) | ![삐삐](screenshots/pager.png) | ![수신](screenshots/received.png) |

| 클리어 블루 + 앰버 액정 | 숫자 암호 스티커 |
| --- | --- |
| ![앰버](screenshots/amber.png) | ![암호](screenshots/codes.png) |

## 라이브

https://retro-pager-online-production.up.railway.app

## 실행

```bash
npm install
npm start            # http://localhost:3000
```

환경 변수

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `PORT` | `3000` | 서버 포트 |
| `DATA_DIR` | `./data` | 계정·호출 기록(JSON) 저장 위치 |

## API

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| `GET` | `/healthz` | 상태 확인 |
| `POST` | `/api/register` | `{username, password}` → `{token, user}` |
| `POST` | `/api/login` | `{username, password}` → `{token, user}` |
| `GET` | `/api/me` | 내 정보 + 수신함 + 발신함 + 안 읽음 수 |
| `POST` | `/api/pager` | 내 삐삐 번호 등록/변경 (숫자 4~11자리, 중복 불가) |
| `GET` | `/api/pager/check?pager=` | 번호 중복 확인 |
| `GET` | `/api/lookup?pager=` | 상대 번호 존재/온라인 확인 |
| `POST` | `/api/send` | `{to, digits}` → 상대에게 숫자 호출 |
| `POST` | `/api/read` | `{id}` 또는 `{all:true}` 읽음 처리 |
| `WS` | `/ws?token=` | 실시간 수신 (`{type:'call', message}`) |

인증은 `Authorization: Bearer <token>`. 비밀번호는 scrypt(salt) 로 저장합니다.

## 테스트

```bash
npm test              # API 39개 (node 내장 fetch + ws)
npm run test:mobile   # 390×844 실브라우저 2인 (puppeteer)
```

## 배포

- Railway / Render / Fly 어디든 `npm start` 로 바로 뜹니다 (`process.env.PORT` 사용, `0.0.0.0` 바인딩).
- 저장은 `DATA_DIR` 의 JSON 파일입니다. 무료 컨테이너는 재배포 시 파일이 초기화되니,
  기록을 오래 보관하려면 볼륨을 `DATA_DIR` 에 붙여 주세요.

## 구조

```
server.js            Node http + ws (의존성: ws 하나)
public/index.html    화면 (로그인 / 번호 설정 / 삐삐 본체)
public/style.css     90년대 호출기 케이스 · 버튼 · 액정 스킨
public/lcd.js        5×7 도트 매트릭스 액정 렌더러 (+초록/앰버)
public/audio.js      Web Audio 삐삐 벨 · DTMF 키음 · 진동
public/app.js        상태머신 (수신함/발신함, 번호 입력, 전송, 실시간 수신)
test/api.js          서버 API 테스트
test/mobile.js       390×844 2인 실브라우저 테스트
```
