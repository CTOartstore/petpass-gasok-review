import "dotenv/config";

import { network } from "hardhat";

const { ethers } = await network.create();

function requireAddress(name: string): string {
  const value = process.env[name];
  if (
    value === undefined ||
    !ethers.isAddress(value) ||
    value === ethers.ZeroAddress
  ) {
    throw new Error(`${name} must be an explicit non-zero EVM address`);
  }
  return value;
}

function requireReviewPeriod(): bigint {
  const raw = process.env.REVIEW_PERIOD_SECONDS;
  if (raw === undefined || !/^\d+$/.test(raw)) {
    throw new Error("REVIEW_PERIOD_SECONDS must be an integer in seconds");
  }
  const value = BigInt(raw);
  const oneHour = 60n * 60n;
  const thirtyDays = 30n * 24n * 60n * 60n;
  if (value < oneHour || value > thirtyDays) {
    throw new Error("REVIEW_PERIOD_SECONDS must be between 1 hour and 30 days");
  }
  return value;
}

const admin = requireAddress("ADMIN_ADDRESS");
const operator = requireAddress("OPERATOR_ADDRESS");
const treasury = requireAddress("TREASURY_ADDRESS");
const reviewPeriod = requireReviewPeriod();

console.log(
  "Deploying Pet ID proof and B2B settlement contracts; test tokens are excluded.",
);

const registry = await ethers.deployContract("FdmPetIdRegistry", [
  admin,
  operator,
]);
await registry.waitForDeployment();

const settlement = await ethers.deployContract("FdmStableSettlement", [
  admin,
  operator,
  treasury,
  reviewPeriod,
]);
await settlement.waitForDeployment();

console.log("FdmPetIdRegistry:", await registry.getAddress());
console.log("FdmStableSettlement:", await settlement.getAddress());
console.log("Fee at deployment:", (await settlement.feeBps()).toString(), "bps");
console.log(
  "No payment token was issued, deployed, or allowlisted by this script.",
);
