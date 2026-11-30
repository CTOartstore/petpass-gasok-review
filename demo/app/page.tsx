"use client";

import { useMemo, useState } from "react";

type DemoTab = "pet-id" | "stablepay";
type PetStage = "ready" | "consent" | "verified";
type SettlementStage = "ready" | "funded" | "delivered" | "settled";
type ConsentType = "once" | "24h";
type LogItem = { label: string; value: string; tone: "coral" | "teal" | "blue" };

type PetRecord = {
  id: string;
  category: string;
  detail: string;
  date: string;
  issuer: string;
};

const records: PetRecord[] = [
  { id: "registration", category: "등록", detail: "RFID 등록 · 개체정보", date: "2025.03.18", issuer: "FDM 등록대행" },
  { id: "vaccination", category: "예방접종", detail: "종합백신 5차", date: "2026.05.11", issuer: "하나동물병원" },
  { id: "treatment", category: "진료", detail: "피부 알레르기 경과", date: "2026.07.22", issuer: "하나동물병원" },
  { id: "medication", category: "투약", detail: "항히스타민 7일분", date: "2026.07.22", issuer: "하나동물병원" },
  { id: "lab", category: "검사", detail: "혈액검사 결과", date: "2026.07.22", issuer: "FDM 연계검사실" },
  { id: "lifestyle", category: "생활·구매", detail: "저알레르기 사료", date: "2026.07.27", issuer: "FDM 천안점" },
];

const registryExplorerUrl =
  "https://sepolia-explorer.giwa.io/address/0x8Fa3cbF11b972B759C29D6B4F7e60cCDD7d12b46#code";
const settlementExplorerUrl =
  "https://sepolia-explorer.giwa.io/address/0xaC19922b9a433227e6fe7F7bE8F933Ad4e5E45c9#code";

const shortHash = (value: string) =>
  value.length > 24 ? `${value.slice(0, 13)}…${value.slice(-8)}` : value;

async function makeHash(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `0x${Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")}`;
}

export default function Home() {
  const [activeTab, setActiveTab] = useState<DemoTab>("pet-id");
  const [petStage, setPetStage] = useState<PetStage>("ready");
  const [settlementStage, setSettlementStage] = useState<SettlementStage>("ready");
  const [selectedRecords, setSelectedRecords] = useState(
    records.filter((record) => record.id !== "lifestyle").map((record) => record.id),
  );
  const [consentType, setConsentType] = useState<ConsentType>("once");
  const [petIdHash, setPetIdHash] = useState("");
  const [recordBundleHash, setRecordBundleHash] = useState("");
  const [consentReceipt, setConsentReceipt] = useState("");
  const [verificationReceipt, setVerificationReceipt] = useState("");
  const [orderAmount, setOrderAmount] = useState("2,500");
  const [orderHash, setOrderHash] = useState("");
  const [settlementReceipt, setSettlementReceipt] = useState("");
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<LogItem[]>([
    { label: "NETWORK", value: "GIWA Sepolia · chain 91342", tone: "blue" },
    { label: "PET_ID_READY", value: "FDM Super App · 보호자 관리", tone: "teal" },
  ]);

  const consentLabel = consentType === "once" ? "일회성 열람" : "24시간 열람";
  const selectedData = records.filter((record) => selectedRecords.includes(record.id));

  const qrCells = useMemo(() => {
    const seed = consentReceipt || "FDM-PET-PASS-CONSENT";
    return Array.from({ length: 81 }, (_, index) => {
      const code = seed.charCodeAt(index % seed.length);
      const finder =
        (index < 21 && index % 9 < 3) ||
        (index < 27 && index % 9 > 5) ||
        (index > 53 && index % 9 < 3);
      return finder || (code + index * 7) % 5 < 2;
    });
  }, [consentReceipt]);

  const addLog = (item: LogItem) =>
    setLogs((current) => [item, ...current].slice(0, 6));

  const toggleRecord = (id: string) => {
    if (petStage !== "ready") return;
    setSelectedRecords((current) =>
      current.includes(id)
        ? current.filter((recordId) => recordId !== id)
        : [...current, id],
    );
  };

  const issueConsent = async () => {
    if (!selectedRecords.length) return;
    setBusy(true);
    const selected = selectedData.map((record) => `${record.id}:${record.date}:${record.issuer}`).join("|");
    const [identity, bundle, receipt] = await Promise.all([
      makeHash("FDM-PET-ID|CHEONAN-2026-0729|콩이"),
      makeHash(`FDM-RECORD-BUNDLE|${selected}|v1.4`),
      makeHash(`FDM-CONSENT|새봄동물병원|${consentType}|${selected}`),
    ]);
    setPetIdHash(identity);
    setRecordBundleHash(bundle);
    setConsentReceipt(receipt);
    setVerificationReceipt("");
    setPetStage("consent");
    addLog({ label: "CONSENT_ISSUED", value: `${consentLabel} · ${receipt}`, tone: "coral" });
    setBusy(false);
  };

  const verifyAtHospital = async () => {
    setBusy(true);
    const receipt = await makeHash(
      `${consentReceipt}|새봄동물병원|${recordBundleHash}|VERIFIED`,
    );
    setVerificationReceipt(receipt);
    setPetStage("verified");
    addLog({ label: "RECORDS_VERIFIED", value: `새봄동물병원 · ${receipt}`, tone: "teal" });
    setBusy(false);
  };

  const fundEscrow = async () => {
    setBusy(true);
    const hash = await makeHash(`FDM-B2B-ORDER|${orderAmount}|FDM-CHEONAN|mUSDC`);
    setOrderHash(hash);
    setSettlementStage("funded");
    addLog({ label: "ESCROW_FUNDED", value: `${orderAmount} mUSDC · ${hash}`, tone: "teal" });
    setBusy(false);
  };

  const markDelivered = async () => {
    setBusy(true);
    const proof = await makeHash(`${orderHash}|DELIVERED|3PL-PROOF`);
    setSettlementStage("delivered");
    addLog({ label: "DELIVERY_PROVED", value: proof, tone: "blue" });
    setBusy(false);
  };

  const releaseSettlement = async () => {
    setBusy(true);
    const receipt = await makeHash(`${orderHash}|SETTLED|${orderAmount}`);
    setSettlementReceipt(receipt);
    setSettlementStage("settled");
    addLog({ label: "SETTLEMENT_RELEASED", value: receipt, tone: "coral" });
    setBusy(false);
  };

  const resetPetDemo = () => {
    setPetStage("ready");
    setPetIdHash("");
    setRecordBundleHash("");
    setConsentReceipt("");
    setVerificationReceipt("");
    setSelectedRecords(records.filter((record) => record.id !== "lifestyle").map((record) => record.id));
    setConsentType("once");
  };

  const resetAll = () => {
    resetPetDemo();
    setSettlementStage("ready");
    setOrderHash("");
    setSettlementReceipt("");
    setLogs([
      { label: "NETWORK", value: "GIWA Sepolia · chain 91342", tone: "blue" },
      { label: "PET_ID_READY", value: "FDM Super App · 보호자 관리", tone: "teal" },
    ]);
  };

  return (
    <main>
      <header className="topbar">
        <a className="brand" href="#top" aria-label="FDM 반려동물 민증 홈">
          <span className="brand-mark">F</span>
          <span>FDM Pet Pass</span>
        </a>
        <nav aria-label="페이지 내 이동">
          <a href="#demo">Consent demo</a>
          <a href="#architecture">Trust architecture</a>
        </nav>
        <span className="network-pill"><i /> GIWA Sepolia · verified contracts</span>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <p className="eyebrow">GASOK MVP · FDM SUPER APP × GIWA</p>
          <h1>반려동물 민증 하나로,<br />새 병원에서도 이어지는 기록.</h1>
          <p className="hero-description">
            FDM 슈퍼앱의 등록·예방접종·진료·투약·검사·생활·구매 기록을
            보호자가 직접 선택하고 동의합니다. 새 병원은 일회성 또는 기한형 QR로
            필요한 기록의 진위와 최신 버전만 확인합니다.
          </p>
          <div className="hero-actions">
            <a className="primary-button" href="#demo">동의·검증 시연하기</a>
            <button className="text-button" onClick={resetAll}>데모 초기화</button>
          </div>
          <div className="proof-row" aria-label="FDM 운영 기반">
            <div><strong>SUPER APP</strong><span>반려생활 기록 통합</span></div>
            <div><strong>RFID</strong><span>국가동물등록 대행</span></div>
            <div><strong>B2B</strong><span>생산·구매·3PL 운영</span></div>
          </div>
          <div className="collaboration-note">
            <b>메리츠화재 마케팅 협업</b>
            <span>보험 인수·심사·청구 자동화 또는 의료·개인정보 제공 파트너십을 의미하지 않습니다.</span>
          </div>
        </div>

        <aside className="pet-id-card" aria-label="반려동물 민증 미리보기">
          <div className="pet-id-top">
            <span>FDM SUPER APP</span>
            <b>PET PASS</b>
          </div>
          <div className="pet-profile">
            <div className="pet-avatar" aria-hidden="true">콩</div>
            <div>
              <small>반려동물 민증</small>
              <h2>콩이</h2>
              <p>말티푸 · 2022.04.09 · 중성화 완료</p>
            </div>
          </div>
          <dl>
            <div><dt>Pet ID</dt><dd>FDM-CN-0729</dd></div>
            <div><dt>RFID</dt><dd>•••• •••• 4821</dd></div>
            <div><dt>기록 버전</dt><dd>v1.4 · 2026.07.27</dd></div>
            <div><dt>관리 주체</dt><dd>보호자</dd></div>
          </dl>
          <div className="record-chips" aria-label="통합 기록 종류">
            {records.map((record) => <span key={record.id}>{record.category}</span>)}
          </div>
          <div className="pet-id-bottom">
            <span><i /> 원문은 FDM 보안 저장소</span>
            <code>{petIdHash ? shortHash(petIdHash) : "0x PET ID HASH READY"}</code>
          </div>
        </aside>
      </section>

      <section className="demo-section" id="demo">
        <div className="section-heading">
          <p className="eyebrow">OWNER-CONTROLLED DATA ACCESS</p>
          <h2>필요한 기록만, 필요한 시간만.</h2>
          <p>아래 정보는 흐름을 설명하기 위한 가명 데이터이며 브라우저 밖으로 전송되지 않습니다.</p>
        </div>

        <div className="demo-tabs" role="tablist" aria-label="MVP 시연 선택">
          <button
            id="pet-id-tab"
            role="tab"
            aria-selected={activeTab === "pet-id"}
            aria-controls="pet-id-panel"
            className={activeTab === "pet-id" ? "active" : ""}
            onClick={() => setActiveTab("pet-id")}
          >
            <span>PRIMARY</span> 반려동물 민증 확인
          </button>
          <button
            id="stablepay-tab"
            role="tab"
            aria-selected={activeTab === "stablepay"}
            aria-controls="stablepay-panel"
            className={activeTab === "stablepay" ? "active" : ""}
            onClick={() => setActiveTab("stablepay")}
          >
            <span>SECONDARY</span> StablePay 공급망 정산
          </button>
        </div>

        {activeTab === "pet-id" ? (
          <div id="pet-id-panel" role="tabpanel" aria-labelledby="pet-id-tab" className="pet-demo-grid">
            <article className="record-panel">
              <div className="panel-kicker"><span>01</span><b>보호자가 공유 범위 선택</b></div>
              <h3>FDM 슈퍼앱 통합 기록</h3>
              <p>새봄동물병원에 보여 줄 기록을 선택하세요.</p>
              <div className="record-list">
                {records.map((record) => {
                  const selected = selectedRecords.includes(record.id);
                  return (
                    <button
                      className={selected ? "record-item selected" : "record-item"}
                      onClick={() => toggleRecord(record.id)}
                      aria-pressed={selected}
                      disabled={petStage !== "ready"}
                      key={record.id}
                    >
                      <span className="check">{selected ? "✓" : ""}</span>
                      <span className="record-copy"><b>{record.category}</b><small>{record.detail}</small></span>
                      <span className="record-meta">{record.date}<small>{record.issuer}</small></span>
                    </button>
                  );
                })}
              </div>
            </article>

            <article className="consent-panel">
              <div className="panel-kicker"><span>02</span><b>보호자 동의 발급</b></div>
              <h3>새봄동물병원 열람 요청</h3>
              <div className="request-summary">
                <div><span>요청 기관</span><b>새봄동물병원</b></div>
                <div><span>선택 기록</span><b>{selectedRecords.length}개</b></div>
              </div>
              <fieldset disabled={petStage !== "ready"}>
                <legend>동의 유효기간</legend>
                <label className={consentType === "once" ? "consent-option selected" : "consent-option"}>
                  <input type="radio" name="consent" checked={consentType === "once"} onChange={() => setConsentType("once")} />
                  <span><b>일회성 QR</b><small>한 번 확인하면 즉시 만료</small></span>
                </label>
                <label className={consentType === "24h" ? "consent-option selected" : "consent-option"}>
                  <input type="radio" name="consent" checked={consentType === "24h"} onChange={() => setConsentType("24h")} />
                  <span><b>24시간 QR</b><small>진료 당일 재확인 가능</small></span>
                </label>
              </fieldset>
              <button className="action-button" onClick={issueConsent} disabled={busy || !selectedRecords.length || petStage !== "ready"}>
                보호자 동의 QR 발급
              </button>
              <button className="reset-inline" onClick={resetPetDemo} disabled={petStage === "ready"}>선택 다시 하기</button>
            </article>

            <article className="hospital-panel">
              <div className="panel-kicker"><span>03</span><b>새 병원에서 검증</b></div>
              <h3>{petStage === "verified" ? "필요 기록 확인 완료" : "동의 QR 스캔 대기"}</h3>
              <div className={petStage === "ready" ? "qr-card muted" : "qr-card"}>
                <div className="qr-grid" aria-label="시연용 동의 QR">
                  {qrCells.map((filled, index) => <i className={filled ? "filled" : ""} key={index} />)}
                </div>
                <div>
                  <b>{consentLabel}</b>
                  <small>{petStage === "ready" ? "보호자 발급 전" : `새봄동물병원 · ${selectedRecords.length}개 기록`}</small>
                  <code>{consentReceipt ? shortHash(consentReceipt) : "consent receipt pending"}</code>
                </div>
              </div>
              <button className="action-button coral-action" onClick={verifyAtHospital} disabled={busy || petStage !== "consent"}>
                병원에서 기록 검증
              </button>
              <div className={petStage === "verified" ? "verification-result visible" : "verification-result"} aria-live="polite">
                <span className="verified-icon">✓</span>
                <div>
                  <b>원문 변조 없음 · 최신 v1.4</b>
                  <small>병원에는 동의한 기록만 복호화되어 표시됩니다.</small>
                  <code>{verificationReceipt ? shortHash(verificationReceipt) : ""}</code>
                </div>
              </div>
            </article>
          </div>
        ) : (
          <div id="stablepay-panel" role="tabpanel" aria-labelledby="stablepay-tab" className="stablepay-panel">
            <div className="stablepay-intro">
              <p className="eyebrow">SEPARATE SETTLEMENT RAIL</p>
              <h3>증명된 공급망 이벤트에 맞춰<br />대금을 조건부 정산합니다.</h3>
              <p>Pet Pass의 의료·생활 기록과 분리된 B2B 주문 흐름입니다. 시연에서는 허가형 테스트 토큰 mUSDC만 사용합니다.</p>
              <div className="stablepay-guard"><b>FDM은 스테이블코인을 발행하지 않습니다.</b><span>상용화 시 규제 검토를 마친 제3자 자산만 allowlist로 허용합니다.</span></div>
            </div>
            <div className="settlement-steps">
              <div className={settlementStage !== "ready" ? "settlement-step done" : "settlement-step"}>
                <span>1</span><div><b>발주·에스크로</b><small>FDM 천안점 → 공급사</small></div>
              </div>
              <label>테스트 정산액<div className="amount-input"><input value={orderAmount} onChange={(event) => setOrderAmount(event.target.value)} /><span>mUSDC</span></div></label>
              <button className="action-button" onClick={fundEscrow} disabled={busy || settlementStage !== "ready"}>에스크로 잠금</button>
              <div className={settlementStage === "delivered" || settlementStage === "settled" ? "settlement-step done" : "settlement-step"}>
                <span>2</span><div><b>3PL 배송 증명</b><small>주문 해시와 납품 상태 연결</small></div>
              </div>
              <button className="secondary-action" onClick={markDelivered} disabled={busy || settlementStage !== "funded"}>배송 완료 증명</button>
              <div className={settlementStage === "settled" ? "settlement-step done" : "settlement-step"}>
                <span>3</span><div><b>구매 승인·정산</b><small>판매자 지급과 영수증 생성</small></div>
              </div>
              <button className="action-button coral-action" onClick={releaseSettlement} disabled={busy || settlementStage !== "delivered"}>스테이블코인 정산 실행</button>
              <output className={settlementReceipt ? "settlement-output visible" : "settlement-output"}>
                <small>settlement receipt</small>
                <code>{settlementReceipt ? shortHash(settlementReceipt) : orderHash ? shortHash(orderHash) : "B2B order pending"}</code>
              </output>
            </div>
          </div>
        )}
      </section>

      <section className="architecture" id="architecture">
        <div className="architecture-heading">
          <div>
            <p className="eyebrow">MINIMUM ON-CHAIN, MAXIMUM CONTROL</p>
            <h2>원문은 잠그고,<br />검증값만 연결합니다.</h2>
          </div>
          <p>
            병원이 보는 것은 보호자가 승인한 원문입니다. 블록체인은 그 원문을 보관하지 않고,
            발급기관·버전·동의 이력이 맞는지 검증하는 신뢰 레일로만 작동합니다.
          </p>
        </div>
        <div className="architecture-grid">
          <article className="offchain-card">
            <span>OFF-CHAIN · FDM SECURITY VAULT</span>
            <h3>FDM 슈퍼앱 원문 저장소</h3>
            <ul>
              <li>보호자 개인정보와 연락처</li>
              <li>RFID 원문과 반려동물 상세정보</li>
              <li>진료·투약·검사 파일 원문</li>
              <li>생활·구매 상세 내역</li>
            </ul>
            <b>암호화 · 권한분리 · 동의철회 · 보존정책</b>
          </article>
          <div className="trust-bridge">
            <span>보호자 동의</span><i /><strong>HASH<br />VERIFY</strong><i /><span>기관 확인</span>
          </div>
          <article className="chain-card">
            <span>ON-CHAIN · GIWA TRUST ANCHOR</span>
            <h3>Pet Pass 최소 증명값</h3>
            <ul>
              <li><code>recordHash</code> · 원문 지문</li>
              <li><code>issuer</code> · 발급기관 주소</li>
              <li><code>version</code> · 최신 기록 버전</li>
              <li><code>consentReceipt</code> · 동의 증빙</li>
            </ul>
            <b>원문·PII·RFID 번호는 온체인 저장 금지</b>
          </article>
        </div>

        <div className="audit-console">
          <div className="ledger-head">
            <div><span className="window-dot coral" /><span className="window-dot amber" /><span className="window-dot teal" /></div>
            <span>reviewer console · local UI simulation</span>
          </div>
          <div className="audit-title">
            <b>GIWA EVENT LOG</b>
            <span>2 VERIFIED CONTRACTS</span>
            <a href={registryExplorerUrl} target="_blank" rel="noreferrer">Pet ID Registry ↗</a>
            <a href={settlementExplorerUrl} target="_blank" rel="noreferrer">Stable Settlement ↗</a>
          </div>
          <div className="ledger-list" aria-live="polite">
            {logs.map((log, index) => (
              <div className="ledger-item" key={`${log.label}-${index}`}>
                <span className={`event-dot ${log.tone}`} />
                <div><small>{log.label}</small><code>{shortHash(log.value)}</code></div>
              </div>
            ))}
          </div>
          <div className="ledger-foot"><span>Local UI simulation</span><span>No demo transaction broadcast</span></div>
        </div>

        <div className="collaboration-disclaimer">
          <b>메리츠화재와의 관계 표시 원칙</b>
          <p>현재 관계는 마케팅 협업입니다. 본 MVP는 보험 인수, 위험평가, 청구 자동화, 보상 심사 또는 FDM 데이터의 보험사 제공을 구현하거나 전제하지 않습니다.</p>
        </div>
      </section>

      <footer>
        <div><strong>FDM Pet Pass &amp; StablePay</strong><span>반려동물 민증 기반 GASOK application prototype · 2026.07</span></div>
        <div className="footer-links"><a href="https://docs.giwa.io/get-started/connect-to-giwa" target="_blank" rel="noreferrer">GIWA network docs</a><a href="https://docs.giwa.io/giwa-ecosystem/dojang" target="_blank" rel="noreferrer">Dojang docs</a></div>
      </footer>
    </main>
  );
}
