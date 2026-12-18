# 플레이어 시트 (pf2e-player-sheet)

Foundry VTT v14 / PF2e 8.x. 영웅 점수·커스텀 포인트·아이템을 **플레이어 계정** 단위로 관리합니다.

## 예전 버전(pf2e-player-wallet)에서 올라오기
1. 월드를 백업합니다.
2. 새 폴더를 `Data/modules/pf2e-player-sheet/` 에 둡니다.
3. 월드에서 "플레이어 시트"(pf2e-player-wallet)를 끄고 새 모듈을 켭니다. 두 모듈을 함께 켜지 마세요.
4. GM이 접속하면 점수·보관함·캐릭터 등록·설정·인과 아이템이 자동으로 옮겨집니다.
정상 확인 후 예전 폴더를 지웁니다. (예전 폴더 안에 업로드한 이미지가 있으면 먼저 옮기세요.)

## 설치
`Data/modules/` 에 압축을 풀어 `Data/modules/pf2e-player-sheet/module.json` 이 되게 한 뒤, 월드에서 모듈을 켭니다.
먼저 월드를 백업하세요. 영웅 점수 연동은 켜지는 즉시 캐릭터 시트 값을 맞춥니다.

## 열기
토큰 조작 도구의 신분증 버튼 또는 Alt+W. GM은 플레이어 목록, 플레이어는 자기 시트가 열립니다.

## 플레이어 시트
위에서부터 네 구역입니다.
1. 플레이어 이미지·이름·영웅점·인과
2. 활성 캐릭터와 캐릭터 목록
3. 활성 캐릭터의 장착 칸: 채팅카드 디자인·애니메이션(없으면 기본 채팅카드)·동료. 아이템 목록에서 끌어다 놓아 장착하며, 장착은 캐릭터마다 따로입니다.
4. 플레이어 아이템 목록

- 캐릭터를 시트에 끌어다 놓으면 등록됩니다. 초상화 클릭 = 활성 캐릭터 변경.

## 영웅점
- 플레이 중에는 캐릭터마다 따로 가집니다.
- 플레이어가 로그아웃하면(30초 뒤) 그 플레이어 캐릭터들의 영웅점이 플레이어 시트로 옮겨집니다. GM이 없을 때 나간 플레이어는 GM이 접속할 때 처리합니다.
- 캐릭터에 영웅점이 없으면 판정 카드 우클릭 → "영웅점 재굴림 (플레이어 시트)".

## 인과
인과 아이템을 시트에 끌어다 놓으면 인과가 늘고 아이템은 사라집니다(GM이 아이템 목록에서 놓으면 지급). 판정·피해 카드 우클릭 → "인과 사용".

## 플레이어 아이템 목록 (모듈 전용 아이템)
일반 아이템은 넣을 수 없습니다. 분류: 채팅카드 디자인·애니메이션·동료(캐릭터마다 칸당 하나씩 장착), 아키타입, 기타. 이미지는 가로형이 잘 맞고, 영상(webm/mp4)도 됩니다.
장착은 아직 시트의 미리보기와 연동 함수까지이며, 실제 채팅카드 모양은 채팅카드 모듈이 `getEquipped`를 읽어 적용해야 바뀝니다.
```js
const sheet = game.modules.get("pf2e-player-sheet").api;
sheet.addAccountItem(userId, { category: "chatDesign", key: "frost", name: "서리 카드", img: "..." }); // GM
sheet.getEquipped(actor, "chatDesign");            // 장착 중인 항목 또는 null
await sheet.useAccountItem({ actor, category: "archetype", key: "medic", reason: "NPC 요구" }); // 확인 없이 사용
sheet.registerCategory({ id: "title", label: "칭호", equippable: true }); // 모든 클라이언트에서
```
다른 모듈의 아이템은 `flags["pf2e-player-sheet"].account = { category, key, data }` 를 붙이면 끌어다 놓을 수 있습니다.
훅: `pf2e-player-sheet.changed`(모든 클라이언트), `.equipped`, `.accountItemUsed`, `.spent`(GM).

## 자동 지급
게임 내 시간, 실제 플레이 시간, 전투 종료. GM이 접속해 있어야 사용·차감이 됩니다.

## 저널에 비용 버튼
`@Wallet[포인트 이름|점수]{문구}` — 예: `@Wallet[영웅점|1]{낡은 문 억지로 열기}`

## 포인트 연동
`sheet.request({ actor, type: "인과", amount: 1, reason })` 는 확인 후 차감하고 true를 돌려줍니다.
