# FDM 반려동물 민증 Pet Pass & StablePay — Q8 MVP

GASOK Q8용 로컬 인터랙티브 MVP입니다. FDM 슈퍼앱의 등록·예방접종·진료·투약·검사·생활·구매 기록 중 보호자가 선택한 범위만 새 병원에서 검증하는 흐름을 보여 줍니다. StablePay 공급망 정산은 별도 보조 탭으로 분리했습니다.

## 현재 상태

- 공개 MVP: `https://fdm-petpass-giwa.johnny-095.chatgpt.site`
- 화면 상호작용: `Local UI simulation`
- Q9 trust anchors: GIWA Sepolia source verified
- Pet ID Registry: `0x8Fa3cbF11b972B759C29D6B4F7e60cCDD7d12b46`
- Stable Settlement: `0xaC19922b9a433227e6fe7F7bE8F933Ad4e5E45c9`

화면 상호작용은 로컬 UX 시뮬레이션이며 실제 GIWA 트랜잭션을 발생시키지 않습니다. 데모 hash는 브라우저의 Web Crypto API로 로컬 생성합니다. 별도로 GIWA Sepolia에 배포한 두 trust-anchor 컨트랙트의 공개 Explorer 링크를 표시하되, 데모 hash를 해당 컨트랙트의 실제 트랜잭션으로 주장하지 않습니다.

## 설계 원칙

- Pet Pass는 보호자가 관리하는 ‘반려동물 민증’입니다.
- 보호자 개인정보, RFID 원문, 진료·투약·검사 파일, 생활·구매 상세는 FDM 보안 저장소에 보관합니다.
- Pet Pass 온체인 증명은 `recordHash`, `issuer`, `version`, `consentReceipt`만 사용합니다.
- 새 병원은 보호자의 일회성 또는 24시간 QR 동의를 받은 범위만 확인합니다.
- 메리츠화재와의 관계는 마케팅 협업이며, 보험 인수·심사·청구 자동화 또는 데이터 제공 파트너십을 의미하지 않습니다.
- FDM은 스테이블코인을 발행하지 않습니다.
- 테스트넷은 mock 자산, 상용화는 규제 검토를 마친 제3자 allowlist ERC-20만 사용합니다.
- FDM Credit은 비양도 오프체인 로열티 포인트로 분리합니다.

## 로컬 실행

Node.js 22.13 이상을 권장합니다.

```bash
npm install
npm run dev
```

기본 개발 주소는 터미널 출력에서 확인합니다. 프로덕션 빌드 검증:

```bash
npm test
```

## 데모 순서

1. `반려동물 민증 확인` 탭에서 새 병원에 공유할 기록 범위를 선택합니다.
2. 보호자가 일회성 또는 24시간 동의 QR을 발급합니다.
3. 새봄동물병원이 QR을 스캔해 원문 무결성과 최신 버전을 검증합니다.
4. `StablePay 공급망 정산` 보조 탭에서 발주 예치, 배송 증명, 구매 승인·정산을 시연합니다.

공개 MVP는 로그인 없이 접근할 수 있습니다.

## Production 이전 보완 항목

- Wallet 연결·네트워크 전환·오류 처리
- 인덱서/API와 FDM ERP 대사
- 개인정보·스테이블코인·분쟁 운영 법률 검토
