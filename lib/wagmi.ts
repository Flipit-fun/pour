import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { robinhoodChainMainnet, robinhoodChainTestnet } from "@/config/chains";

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
  chains: [robinhoodChainTestnet, robinhoodChainMainnet],
  ssr: true,
});
