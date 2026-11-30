import "dotenv/config";

import hardhatToolboxMochaEthersPlugin from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { defineConfig } from "hardhat/config";

const blockscoutBrowserUrl =
  process.env.GIWA_BLOCKSCOUT_BROWSER_URL ??
  "https://sepolia-explorer.giwa.io";
const blockscoutApiUrl =
  process.env.GIWA_BLOCKSCOUT_API_URL ??
  "https://sepolia-explorer.giwa.io/api";

export default defineConfig({
  plugins: [hardhatToolboxMochaEthersPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.28",
      },
      production: {
        version: "0.8.28",
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
    },
  },
  networks: {
    hardhatMainnet: {
      type: "edr-simulated",
      chainType: "l1",
    },
    giwaSepolia: {
      type: "http",
      chainType: "op",
      chainId: 91342,
      url:
        process.env.GIWA_SEPOLIA_RPC_URL ??
        "https://sepolia-rpc.giwa.io",
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    },
  },
  chainDescriptors: {
    91342: {
      name: "GIWA Sepolia",
      chainType: "op",
      blockExplorers: {
        blockscout: {
          name: "GIWA Sepolia Explorer",
          url: blockscoutBrowserUrl,
          apiUrl: blockscoutApiUrl,
        },
      },
    },
  },
  verify: {
    blockscout: {
      enabled: true,
    },
    etherscan: {
      enabled: false,
    },
    sourcify: {
      enabled: false,
    },
  },
});
