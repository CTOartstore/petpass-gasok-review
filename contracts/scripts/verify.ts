import "dotenv/config";

import { verifyContract } from "@nomicfoundation/hardhat-verify/verify";
import hre from "hardhat";

const { ethers } = await hre.network.create();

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
const registryAddress = requireAddress("REGISTRY_ADDRESS");
const settlementAddress = requireAddress("SETTLEMENT_ADDRESS");
const reviewPeriod = requireReviewPeriod();

await verifyContract(
  {
    address: registryAddress,
    constructorArgs: [admin, operator],
    provider: "blockscout",
  },
  hre,
);

await verifyContract(
  {
    address: settlementAddress,
    constructorArgs: [admin, operator, treasury, reviewPeriod],
    provider: "blockscout",
  },
  hre,
);

console.log(
  "Blockscout verification submitted for FdmPetIdRegistry and FdmStableSettlement.",
);
