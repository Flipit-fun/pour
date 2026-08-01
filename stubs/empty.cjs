// CommonJS stub for optional @x402/* payment modules pulled in transitively by
// @coinbase/cdp-sdk (via wagmi's Base Account connector). Pour never invokes the
// x402 payment flow. A Proxy makes every named import resolve to undefined so the
// bundler can't statically flag a missing export.
module.exports = new Proxy(
  {},
  {
    get: () => undefined,
  }
);
