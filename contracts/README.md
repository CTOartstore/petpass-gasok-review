# FDM Pet ID × GIWA 기술 PoC

이 프로젝트는 FDM 슈퍼앱의 **반려동물 민증(Pet ID)** 기록을 GIWA에서 위변조 검증하고, 보호자가 새 병원에 필요한 기록 종류만 짧은 기간 동안 열어 줄 수 있음을 보여 주는 Hardhat 3 PoC다. 별도의 `FdmStableSettlement`은 허용된 제3자 ERC-20을 이용한 FDM B2B 상품 주문의 조건부 정산 가능성을 검증한다.

신청·심사용 테스트넷 코드이므로 외부 보안감사와 개인정보·금융 관련 법률 검토 전에는 운영 개인정보나 운영 자금을 취급하면 안 된다.

## 핵심 경계

FDM 슈퍼앱은 반려동물 등록, 진료, 접종, 투약, 건강관찰, 알레르기, 예방관리 기록의 원문을 관리한다. GIWA에는 원문이나 개인식별정보를 기록하지 않는다.

| FDM 암호화 저장소·API에만 보관 | GIWA에 기록 |
|---|---|
| RFID 원문, 국가동물등록번호, 반려동물 이름·사진 | 비밀키 기반 `petIdCommitment` |
| 보호자 이름·연락처·주소·계정 연결정보 | 무작위화한 `proofId` |
| 진단명, 진료메모, 처방, 검사결과, 접종증명 원문 | 타입이 지정된 `proofHash` |
| 병원 문서와 서명, 보호자 동의 화면·약관·감사 로그 | 발행자 주소, 버전, 상태 |
| 암호화 키, salt, pepper, HMAC 키 | 범위·만료시간·상태와 동의영수증 해시 |

`petIdCommitment`, `proofId`, `proofHash`, `consentReceiptHash`는 원문을 단순 `keccak256`한 값이 아니다. 접근 통제된 FDM 서버에서 도메인 구분자, 비밀 HMAC 키 또는 pepper, 충분한 무작위 nonce, 버전이 고정된 canonical JSON/CBOR 규격으로 생성해야 한다. RFID처럼 후보 공간이 작은 값을 단순 해시하면 사전 대입으로 역추론될 수 있다.

블록체인 저장공간과 이벤트는 누구나 읽을 수 있다. 따라서 이 계약의 접근 허가는 원문을 암호학적으로 숨기는 장치가 아니라, **FDM API가 원문 전달을 허용할 때 함께 확인하는 감사 가능한 권한 증명**이다. 실제 원문 전달은 반드시 같은 범위·만료·철회 상태를 FDM API에서 다시 검사하고 접근 로그를 남겨야 한다.

## 구성

| 파일 | 역할 |
|---|---|
| `contracts/FdmPetIdRegistry.sol` | 반려동물 민증 루트, 타입별 기록 증명, 버전 이력, 최소권한·만료형 접근 허가 |
| `contracts/FdmStableSettlement.sol` | 허용된 제3자 ERC-20 기반 B2B 상품 주문 에스크로 |
| `contracts/mocks/MockStablecoin.sol` | 6자리 소수점 로컬 테스트 토큰. 운영 배포 금지 |
| `contracts/mocks/ReentrantTokenMock.sol` | 재진입 방어 테스트용 악성 콜백 토큰. 운영 배포 금지 |
| `scripts/deploy.ts` | 두 운영 계약만 배포하며 토큰을 발행하거나 자동 허용하지 않음 |
| `scripts/verify.ts` | GIWA Sepolia Blockscout 소스 검증 |

## Pet ID 기록 증명

### 타입

`FdmPetIdRegistry.RecordType`은 다음 범위만 허용한다.

| 값 | 타입 | FDM 원문 예시 |
|---:|---|---|
| 1 | `PetIdentity` | 민증 기본 프로필 |
| 2 | `NationalRegistration` | 국가동물등록 확인 |
| 3 | `MedicalEncounter` | 병원 방문·진료 |
| 4 | `Vaccination` | 접종 |
| 5 | `Medication` | 투약 |
| 6 | `HealthObservation` | 체중·활동·건강수첩 관찰 |
| 7 | `Allergy` | 알레르기 |
| 8 | `PreventiveCare` | 구충·예방관리 |

온체인 `RecordProof`에는 `proofHash`, `recordType`, `issuer`, `version`, `status`만 들어간다. `PetIdentity` 증명이 해당 `petIdCommitment`의 루트가 되며, 루트가 활성 상태여야 다른 타입의 증명과 접근 허가를 만들 수 있다.

- `ISSUER_ROLE`은 새 증명을 발행한다.
- 원 발행자만 같은 `proofId`의 다음 버전을 추가할 수 있다.
- 이전 버전은 삭제하지 않고 `Superseded`로 남아 이력을 보존한다.
- `RECORD_ADMIN_ROLE`은 현재 버전을 `Revoked`로 전환할 수 있다.
- 다른 병원은 기존 병원의 기록을 수정하지 않고 자신이 발행한 별도 증명을 만든다.
- 사용한 `proofHash`는 다시 사용할 수 없다.

모든 식별자는 비밀키 기반 또는 무작위화된 32바이트 commitment여야 한다. 이벤트에도 원문, URL, CID, 진단 코드, 자유 텍스트를 넣지 않는다.

## 새 병원 검증 흐름

1. 보호자가 FDM 슈퍼앱에서 새 병원을 선택한다.
2. 앱은 `MedicalEncounter`, `Vaccination`처럼 필요한 기록 타입과 만료시간을 명시한다. 기본적으로 전체 공개를 선택하지 않는다.
3. FDM 백엔드는 보호자 인증, 동의 문구, 타입 범위, 만료시간을 포함한 동의영수증을 암호화 보관하고 무작위화된 `consentReceiptHash`만 만든다.
4. `CONSENT_MANAGER_ROLE`이 병원의 EVM 주소, 타입 bitmask, 최대 30일 만료시간으로 `grantAccess`를 호출한다.
5. FDM API는 병원 인증 후 `isAccessActive`와 타입 범위를 확인하고 허용된 원문만 전달한다.
6. 병원은 받은 canonical 원문과 nonce로 해시를 재계산한 뒤 자신의 주소에서 `verifyProofWithAccess`를 호출한다.
7. 만료되거나 `revokeAccess`가 실행되면 검증과 API 전달을 모두 중단한다. Pet ID 루트가 폐기되어도 모든 허가가 즉시 비활성화된다.

접근 범위는 타입별 bitmask다. 값 `0`, 정의되지 않은 bit, 무제한 권한을 뜻하는 별도 bit는 허용하지 않는다. 계약이 허용하는 최대 기간은 30일이며, 운영 정책에서는 진료 목적에 필요한 더 짧은 기본값을 적용해야 한다.

`CONSENT_MANAGER_ROLE`은 보호자를 대신해 임의 동의를 만드는 권한이 아니다. FDM 앱에서 강한 보호자 인증과 명시적 동의가 완료되었음을 검증한 뒤 트랜잭션을 제출하는 제한된 릴레이 역할이다. 운영 전에는 동의 철회 SLA, 재동의 정책, 보호자·반려동물 관계 검증, 병원 주소 등록·회수 절차를 구현해야 한다.

## B2B 상품 정산의 제한된 역할

`FdmStableSettlement`은 사료·용품 등 FDM B2B 상품 주문을 위해 관리자가 사전 심사한 **기존 제3자 ERC-20 결제 자산**만 잠그고 조건에 따라 판매자 정산 또는 구매자 환불을 실행한다.

- FDM 토큰이나 스테이블코인을 발행·민팅·상환하지 않는다.
- 보험 가입, 인수심사, 보험금 청구 판단·지급을 처리하지 않는다.
- 보험사와의 마케팅 협업 또는 데이터 활용 협의와 이 계약의 자금 흐름은 분리한다.
- `MockStablecoin`은 로컬 테스트 전용이며 운영 주소로 허용하면 안 된다.
- 전송 수수료형·리베이스형 토큰은 지원하지 않는다.

정산 상태는 `None → Funded → Delivered → Released`, `Funded → Refunded`, `Delivered → Disputed → Released/Refunded` 중 하나로만 진행한다. 배송·분쟁·판정 원문은 오프체인에 두고 무작위 nonce를 포함한 해시만 사용한다. 관리자 임의 인출 함수는 없으며, 긴급 중지 중에는 관리자 전액 환불만 가능하다.

배포 시 수수료는 0이고 하드코딩 상한은 300bp다. 주문 생성 시점의 수수료와 검토기간이 스냅샷되며, 환불 때 구매자에게 원금 전액이 돌아간다.

## 역할 분리

| 역할 | 권한 | 운영 권고 |
|---|---|---|
| Pet ID `DEFAULT_ADMIN_ROLE` | 역할 관리 | 타임락 다중서명 |
| Pet ID `ISSUER_ROLE` | 자기 기록 증명 발행·버전 갱신 | FDM·검증된 병원별 별도 키 |
| Pet ID `RECORD_ADMIN_ROLE` | 오류·부정 증명 폐기 | 보안·데이터 거버넌스 다중승인 |
| Pet ID `CONSENT_MANAGER_ROLE` | 앱 동의 확인 후 허가·철회 제출 | 동의 전용 릴레이와 감사 로그 |
| 공통 `PAUSER_ROLE` | 긴급 중지·재개 | 보안 대응 키 |
| 정산 `OPERATOR_ROLE` | 배송 대행 증명·분쟁 판정 | 주문 업무 지갑 |
| 정산 `TOKEN_MANAGER_ROLE` | 제3자 결제 토큰 허용·해제 | 토큰 실사 승인 절차와 분리 |

생성자 호환성을 위해 초기 `OPERATOR_ADDRESS`가 Pet ID의 세 운영 역할을 모두 받는다. 테스트넷 시연 후에는 각 역할을 별도 주소로 이전하고 초기 운영자의 중복 권한을 회수해야 한다.

## 로컬 검증

Node.js 22 이상을 권장한다.

```bash
npm ci
npm run compile
npm test
npx tsc --noEmit
```

테스트는 타입별 기록, 루트 선행조건, 중복·재사용 방지, 원 발행자 갱신, 불변 버전 이력, 폐기, 역할 분리, 동의 범위, 최대 30일 만료, 동의영수증 재사용 방지, 병원 주소 제한, 변조 해시 거부, 만료·철회·루트 폐기에 따른 접근 중단을 포함한다. 정산 계약은 허용목록, 정확 수량 예치, 수수료 상한·스냅샷, 배송, 양방향 타임아웃, 분쟁, 긴급 환불, 재진입 방지를 검증한다.

2026-07-31 패키지 검증 결과:

- Solidity 0.8.28 production profile로 계약 4개 컴파일 성공
- Mocha 테스트 30개 통과
- `FdmPetIdRegistry` line·statement coverage 100%
- 전체 계약 line coverage 96.28%, statement coverage 94.04%
- `npx tsc --noEmit` 통과
- `npm audit --omit=dev` 기준 취약점 0건

## GIWA Sepolia

- Chain ID: `91342`
- RPC: `https://sepolia-rpc.giwa.io`
- Blockscout: `https://sepolia-explorer.giwa.io`

네트워크 값과 Hardhat 3 설정은 [GIWA 체인 연결 공식 문서](https://docs.giwa.io/get-started/connect-to-giwa)와 [GIWA Hardhat 공식 가이드](https://docs.giwa.io/giwa-chain/en/get-started/smart-contract/develop/hardhat)를 기준으로 한다.

```bash
cp .env.example .env
npm run deploy:giwa
```

필수 환경값:

```dotenv
PRIVATE_KEY=0x...
ADMIN_ADDRESS=0x...
OPERATOR_ADDRESS=0x...
TREASURY_ADDRESS=0x...
REVIEW_PERIOD_SECONDS=604800
```

이 저장소는 키를 생성하지 않는다. `PRIVATE_KEY`는 테스트넷 전용 최소 권한·최소 잔액 키를 사용한다. 배포 스크립트는 테스트 토큰을 배포하지 않고 어떤 토큰도 허용목록에 추가하지 않는다.

배포 주소를 입력한 뒤 소스를 검증한다.

```dotenv
REGISTRY_ADDRESS=0x...
SETTLEMENT_ADDRESS=0x...
```

```bash
npm run verify:giwa
```

Explorer URL:

- Pet ID Registry (Verified): `https://sepolia-explorer.giwa.io/address/0x8Fa3cbF11b972B759C29D6B4F7e60cCDD7d12b46#code`
- B2B Settlement (Verified): `https://sepolia-explorer.giwa.io/address/0xaC19922b9a433227e6fe7F7bE8F933Ad4e5E45c9#code`

2026-07-31 새 FDM 전용 지갑으로 GIWA Sepolia에 두 컨트랙트를 배포했다. 두 배포 트랜잭션은 성공했고 Blockscout API와 공개 Explorer에서 소스 검증 상태를 확인했다. 공개 배포값과 생성자 인자는 `deployments/giwa-sepolia-20260731.json`에 기록한다. 테스트 토큰은 배포하지 않았고 allowlist는 비어 있으며 수수료는 0 bps다.

## 운영 전 필수 보완

- 독립 스마트계약 감사, 정적 분석, 퍼징·불변식 테스트
- 병원 DID·사업자 검증, 주소 등록·회수, 키 분실 대응
- FDM API의 계약 상태 동시 검증, 속성별 필드 필터링, 접근 로그·이상탐지
- 오프체인 원문 암호화, 키 회전, 삭제·정정·보존기간·백업 정책
- 보호자 동의 화면, 목적 제한, 철회·재동의, 미성년자·소유권 변경 정책
- 지원 토큰의 관리자 키·동결·블랙리스트·업그레이드·준비금·규제 리스크 실사
- 전자금융, 특정금융정보, 가상자산, 소비자보호, 개인정보, 수의료 관련 법률 검토
- 정산 한도, 모니터링, 경보, 비상 중지·환불 모의훈련

본 코드는 기술 실현 가능성을 보여 주는 테스트넷 PoC다. 해시 자체가 개인정보 익명화를 보장하지 않으며, 계약 배포가 데이터 품질·의료 적합성·결제 자산 가치·상환 가능성·법적 적합성을 보증하지 않는다.
