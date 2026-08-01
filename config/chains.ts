import { defineChain } from "viem";

/**
 * Robinhood Chain — Arbitrum Orbit L2, ETH gas.
 * Mainnet chainId 4663, testnet chainId 46630.
 * Source: https://docs.robinhood.com/chain/add-network-to-wallet/
 */

export const robinhoodChainMainnet = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://rpc.mainnet.chain.robinhood.com/"] },
  },
  blockExplorers: {
    default: {
      name: "Blockscout",
      url: "https://robinhoodchain.blockscout.com",
      apiUrl: "https://robinhoodchain.blockscout.com/api",
    },
  },
  testnet: false,
});

export const robinhoodChainTestnet = defineChain({
  id: 46630,
  name: "Robinhood Chain Testnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://rpc.testnet.chain.robinhood.com/"] },
  },
  blockExplorers: {
    default: {
      name: "Blockscout",
      url: "https://explorer.testnet.chain.robinhood.com",
      apiUrl: "https://explorer.testnet.chain.robinhood.com/api",
    },
  },
  testnet: true,
});

/**
 * The chain the app targets. Flip via NEXT_PUBLIC_USE_MAINNET.
 * Default to testnet while contracts are still being deployed/tested.
 */
export const useMainnet = process.env.NEXT_PUBLIC_USE_MAINNET === "true";

export const activeChain = useMainnet
  ? robinhoodChainMainnet
  : robinhoodChainTestnet;

export const supportedChains = [
  robinhoodChainMainnet,
  robinhoodChainTestnet,
] as const;
