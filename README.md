# FDM PetPass & StablePay — GASOK 기술 심사

FDM GASOK 신청에 포함된 반려동물 민증 UX 데모와 GIWA Sepolia 스마트 컨트랙트의 심사용 소스입니다.

| 구성 | 확인 방법 |
| --- | --- |
| [Q8 UX 데모](demo/README.md) | 반려동물 기록 선택, 보호자 동의, 병원 검증, StablePay 공급망 정산 흐름 |
| [Q9 컨트랙트](contracts/README.md) | Pet ID 레지스트리와 정산 스마트 컨트랙트, 테스트 및 GIWA Sepolia 배포 정보 |

## 로컬 실행

Node.js 22.13 이상을 사용합니다.

```bash
cd demo
npm ci
npm run dev
```

별도 터미널에서 컨트랙트를 검증할 수 있습니다.

```bash
cd contracts
npm ci
npm run compile
npm test
```

Q8 화면의 상호작용과 해시는 로컬 시뮬레이션입니다. Q9의 다음 컨트랙트는 별도로 GIWA Sepolia에 배포되었으며 Explorer에서 검증된 소스를 확인할 수 있습니다.

- [FdmPetIdRegistry](https://sepolia-explorer.giwa.io/address/0x8Fa3cbF11b972B759C29D6B4F7e60cCDD7d12b46#code)
- [FdmStableSettlement](https://sepolia-explorer.giwa.io/address/0xaC19922b9a433227e6fe7F7bE8F933Ad4e5E45c9#code)
