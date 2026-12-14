# Notidian 개인정보처리방침 / Privacy Policy

시행일 / Effective date: 2026-12-14

## 한국어

Notidian(이하 "확장")은 노션 페이지 사이의 연결을 그래프로 보여 주는 Chrome 확장입니다. 확장은 개발자가 운영하는 서버가 없으며, 아래에 적은 것 외에는 어떤 정보도 모으거나 보내지 않습니다.

### 1. 다루는 정보
| 정보 | 쓰는 곳 | 저장 위치 |
|---|---|---|
| 노션 통합 토큰(사용자가 직접 입력) | 노션 공식 API(`api.notion.com`)에 읽기 요청을 보낼 때 인증에 사용 | 이 브라우저의 `chrome.storage.local`. "브라우저를 닫으면 토큰 지우기"를 켜면 메모리(`chrome.storage.session`)에만 둠 |
| 노션 페이지 제목·주소·수정 시각·상위 페이지·DB 이름, 페이지 사이의 연결(@언급·링크·relation 등) | 연결 그래프와 백링크 목록을 만들 때 | 이 브라우저의 IndexedDB |
| 노션 페이지 본문 글자 | "연결 안 된 언급"(제목이 글자로만 적힌 곳)을 찾을 때 | 이 브라우저의 IndexedDB |
| 지금 열린 노션 탭의 주소(`app.notion.com`) | 옆 패널이 지금 보는 페이지를 따라가 강조할 때 | 저장하지 않거나, 브라우저를 닫으면 사라지는 메모리에만 둠 |
| 보기 설정(색 그룹, 숨긴 제목, 자동 다시 만들기 주기 등) | 화면 설정을 기억할 때 | 이 브라우저의 `chrome.storage.local` |
| 기본 맵에 등록한 페이지 ID | 다음에 같은 맵을 열 때 | 이 브라우저의 확장 localStorage |

### 2. 보내는 곳
- 확장이 접속하는 곳은 `api.notion.com`(노션 공식 API, 기본은 읽기·검색)과 `app.notion.com`(노션 문서에 연결 지도 버튼과 그래프 창을 표시할 때)뿐입니다.
- 위 정보를 개발자나 다른 제3자에게 보내지 않습니다. 통계·광고·분석 도구를 쓰지 않습니다.
- 편집을 켜면 사용자가 선택한 만들기·이동·제목 변경·휴지통·복원을 노션에 보냅니다. 보낼 변경은 이 브라우저의 IndexedDB에 보관합니다.

### 3. 판매·다른 용도 금지
- 사용자 데이터를 팔거나 넘기지 않습니다.
- 확장의 핵심 기능(연결 그래프·백링크·연결 안 된 언급)과 관계없는 용도로 쓰지 않습니다.
- 신용 평가나 대출 판단 용도로 쓰거나 넘기지 않습니다.

### 4. 지우기
- 설정 화면의 **"저장된 데이터 지우기"**: 색인한 노션 정보를 모두 지웁니다.
- 설정 화면의 **"토큰 지우기"**: 저장한 토큰을 지웁니다.
- 확장을 삭제하면 이 브라우저에 저장된 확장 데이터가 모두 지워집니다.
- 노션에서 통합(내부 연결)을 삭제하면 토큰은 더 이상 쓸 수 없습니다.

### 5. 문의
[GitHub 이슈](https://github.com/sikomar00/notidian/issues)로 문의해 주세요. 방침이 바뀌면 이 문서와 시행일을 고칩니다.

---

## English

Notidian ("the extension") is a Chrome extension that shows the links between your Notion pages as a graph. The developer runs no servers, and the extension does not collect or transmit any information other than as described below.

### 1. Data the extension handles
| Data | Purpose | Where it is stored |
|---|---|---|
| Notion integration token (entered by you) | Authenticating read requests to the official Notion API (`api.notion.com`) | `chrome.storage.local` in this browser, or memory only (`chrome.storage.session`) if "브라우저를 닫으면 토큰 지우기" (clear token when the browser closes) is on |
| Notion page titles, URLs, last-edited times, parent pages, database names, and links between pages (mentions, links, relations, etc.) | Building the link graph and backlink lists | IndexedDB in this browser |
| Notion page body text | Finding "unlinked mentions" (places where a page title appears as plain text) | IndexedDB in this browser |
| URL of the currently open Notion tab (`app.notion.com`) | Letting the side panel follow and highlight the page you are viewing | Not stored, or kept only in memory until the browser closes |
| View settings (color groups, ignored titles, auto-refresh interval, etc.) | Remembering your preferences | `chrome.storage.local` in this browser |
| Page IDs added to the default map | Reopen the saved map | Extension localStorage in this browser |

### 2. Where data is sent
- The extension only connects to `api.notion.com` (the official Notion API, read and search by default) and `app.notion.com` (to show the graph window on top of the Notion web app).
- None of this data is sent to the developer or any other third party. No analytics, advertising, or tracking tools are used.
- When editing is enabled, the extension queues edits in local IndexedDB and sends your create, move, rename, trash and restore actions to Notion.

### 3. No sale or unrelated use
- User data is not sold or transferred.
- User data is not used for purposes unrelated to the extension's single purpose (link graph, backlinks, unlinked mentions).
- User data is not used or transferred to determine creditworthiness or for lending purposes.

### 4. Deleting data
- **"저장된 데이터 지우기" (Delete stored data)** in the options page removes all indexed Notion data.
- **"토큰 지우기" (Clear token)** in the options page removes the saved token.
- Uninstalling the extension removes all extension data stored in this browser.
- Deleting the integration in Notion revokes the token.

### 5. Contact
Please open a [GitHub issue](https://github.com/sikomar00/notidian/issues). If this policy changes, this document and its effective date will be updated.
