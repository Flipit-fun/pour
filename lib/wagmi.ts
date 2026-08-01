import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { activeChain } from "@/config/chains";

/**
 * WalletConnect/Reown project ID. Injected wallets work without it, but the
 * WalletConnect modal and mobile deep-linking need a real ID (see .env.example).
 * A dummy fallback keeps RainbowKit from throwing during local dev/build.
 */
const projectId =
  process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "POUR_DEV_PLACEHOLDER";

export const wagmiConfig = getDefaultConfig({
  appName: "Pour",
  projectId,
  // Only the active chain (mainnet when NEXT_PUBLIC_USE_MAINNET=true) — this is the
  // chain wallets connect to by default, and what network-mismatch prompts switch to.
  chains: [activeChain],
  ssr: true,
});
