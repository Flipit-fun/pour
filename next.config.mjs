/** @type {import('next').NextConfig} */
const nextConfig = {
  turbopack: {
    // @coinbase/cdp-sdk (dragged in by wagmi's Base Account connector) does
    // dynamic imports of optional @x402/* payment packages that aren't installed.
    // Pour never uses x402, so alias them to an empty stub to unblock bundling.
    resolveAlias: {
      "@x402/core/client": "./stubs/empty.cjs",
      "@x402/evm": "./stubs/empty.cjs",
      "@x402/evm/exact/client": "./stubs/empty.cjs",
      "@x402/evm/upto/client": "./stubs/empty.cjs",
      "@x402/svm/exact/client": "./stubs/empty.cjs",
    },
  },
};

export default nextConfig;
