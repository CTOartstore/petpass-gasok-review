import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const layoutUrl = new URL("../app/layout.tsx", import.meta.url);

test("labels the MVP as a simulation and keeps the evidence boundary visible", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(page, /GIWA Sepolia/);
  assert.match(page, /simulation/i);
  assert.match(page, /Local UI simulation/i);
  assert.match(page, /2 VERIFIED CONTRACTS/i);
  assert.match(page, /0x8Fa3cbF11b972B759C29D6B4F7e60cCDD7d12b46/i);
  assert.match(page, /0xaC19922b9a433227e6fe7F7bE8F933Ad4e5E45c9/i);
  assert.match(page, /sepolia-explorer\.giwa\.io/i);
  assert.match(page, /원문·PII·RFID 번호는 온체인 저장 금지/i);
  assert.match(page, /recordHash/i);
  assert.match(page, /issuer/i);
  assert.match(page, /version/i);
  assert.match(page, /consentReceipt/i);
  assert.doesNotMatch(page, /mainnet is live|production audited/i);
});

test("does not expose developer-local file paths in rendered HTML", async () => {
  const layout = await readFile(layoutUrl, "utf8");
  assert.doesNotMatch(layout, /next\/font/);
  assert.doesNotMatch(layout, /\/Users\//);
  assert.doesNotMatch(layout, /\.vinext\/fonts/);
});

test("contains the Pet Pass consent flow and keeps StablePay secondary", async () => {
  const [page, layout] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(layoutUrl, "utf8"),
  ]);
  assert.match(page, /반려동물 민증/i);
  assert.match(page, /등록·예방접종·진료·투약·검사·생활·구매 기록/i);
  assert.match(page, /일회성 QR/i);
  assert.match(page, /24시간 QR/i);
  assert.match(page, /병원에서 기록 검증/i);
  assert.match(page, /SECONDARY.*StablePay 공급망 정산/is);
  assert.match(page, /에스크로 잠금/i);
  assert.match(page, /배송 완료 증명/i);
  assert.match(page, /스테이블코인 정산 실행/i);
  assert.match(layout, /FDM 반려동물 민증 Pet Pass/i);
});

test("describes Meritz only as a marketing collaboration", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(page, /메리츠화재 마케팅 협업/i);
  assert.match(page, /보험 인수·심사·청구 자동화 또는 의료·개인정보 제공 파트너십을 의미하지 않습니다/i);
  assert.match(page, /현재 관계는 마케팅 협업/i);
});

test("contains no legacy travel-document wording", async () => {
  const [page, layout] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(layoutUrl, "utf8"),
  ]);
  const legacyEnglishTerm = new RegExp(`pass${"port"}`, "i");
  const legacyKoreanTerm = new RegExp(
    String.fromCodePoint(0xc5ec, 0xad8c),
    "i",
  );
  assert.doesNotMatch(`${page}\n${layout}`, legacyEnglishTerm);
  assert.doesNotMatch(`${page}\n${layout}`, legacyKoreanTerm);
});
