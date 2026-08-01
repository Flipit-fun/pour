"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";

/**
 * Custom-rendered connect control so it matches Pour's glass/coffee styling
 * instead of RainbowKit's default button. Handles three states:
 * disconnected, wrong-network, and connected (address + balance).
 */
export default function ConnectWallet() {
  return (
    <ConnectButton.Custom>
      {({
        account,
        chain,
        openAccountModal,
        openChainModal,
        openConnectModal,
        mounted,
      }) => {
        const ready = mounted;
        const connected = ready && account && chain;

        return (
          <div
            className="wallet-slot"
            aria-hidden={!ready}
            style={
              !ready
                ? { opacity: 0, pointerEvents: "none", userSelect: "none" }
                : undefined
            }
          >
            {(() => {
              if (!connected) {
                return (
                  <button
                    type="button"
                    className="wallet-btn"
                    onClick={openConnectModal}
                  >
                    Connect wallet
                  </button>
                );
              }

              if (chain.unsupported) {
                return (
                  <button
                    type="button"
                    className="wallet-btn wallet-btn-warn"
                    onClick={openChainModal}
                  >
                    Wrong network
                  </button>
                );
              }

              return (
                <button
                  type="button"
                  className="wallet-chip"
                  onClick={openAccountModal}
                >
                  <span className="wallet-net" onClick={(e) => {
                    e.stopPropagation();
                    openChainModal();
                  }}>
                    {chain.name}
                  </span>
                  <span className="wallet-addr">
                    {account.displayBalance
                      ? `${account.displayBalance} · `
                      : ""}
                    {account.displayName}
                  </span>
                </button>
              );
            })()}
          </div>
        );
      }}
    </ConnectButton.Custom>
  );
}
