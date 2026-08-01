"use client";

import { useLaunchModal } from "./LaunchModalContext";
import ConnectWallet from "./ConnectWallet";

export default function Header() {
  const { open } = useLaunchModal();

  return (
    <header>
      <div className="bar">
        <a className="brand" href="#">
          <span className="mark">
            <svg viewBox="0 0 16 20" fill="none">
              <path
                d="M8 1C8 1 2 8.2 2 12.4C2 16 4.7 19 8 19C11.3 19 14 16 14 12.4C14 8.2 8 1 8 1Z"
                stroke="#F4EAD9"
                strokeWidth="1.4"
              />
            </svg>
          </span>
          Pour
        </a>
        <nav>
          <a href="#coins">Coins</a>
          <a href="#hook">How it works</a>
          <ConnectWallet />
          <a
            href="#"
            className="launch"
            onClick={(e) => {
              e.preventDefault();
              open();
            }}
          >
            Launch
          </a>
        </nav>
      </div>
    </header>
  );
}
