// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";

import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency, CurrencyLibrary} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";

import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";

import {MockERC20} from "./mocks/MockERC20.sol";
import {PourSwapRouter} from "../src/PourSwapRouter.sol";

import {PourLaunchFactory} from "../src/PourLaunchFactory.sol";
import {PourHook} from "../src/PourHook.sol";
import {PourToken} from "../src/PourToken.sol";
import {LaunchParams, PoolConfig, CustodyMode, PourConstants} from "../src/libraries/PourTypes.sol";

contract PourLaunchTest is Test {
    using StateLibrary for IPoolManager;

    PoolManager manager;
    PourLaunchFactory factory;
    PourHook hook;
    PoolSwapTest swapRouter;
    PoolModifyLiquidityTest lpRouter;

    address treasury = makeAddr("treasury");
    address rewardWallet = makeAddr("reward");

    Currency constant NATIVE = CurrencyLibrary.ADDRESS_ZERO;

    uint160 constant HOOK_FLAGS = uint160(
        Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG
            | Hooks.BEFORE_SWAP_FLAG | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG
    );

    function setUp() public {
        manager = new PoolManager(address(this));
        factory = new PourLaunchFactory(IPoolManager(address(manager)));

        (address hookAddr, bytes32 salt) = HookMiner.find(
            address(this),
            HOOK_FLAGS,
            type(PourHook).creationCode,
            abi.encode(IPoolManager(address(manager)), address(factory), treasury)
        );
        hook = new PourHook{salt: salt}(IPoolManager(address(manager)), address(factory), treasury);
        assertEq(address(hook), hookAddr, "hook address mismatch");
        factory.setHook(hook);

        swapRouter = new PoolSwapTest(IPoolManager(address(manager)));
        lpRouter = new PoolModifyLiquidityTest(IPoolManager(address(manager)));
    }

    // --- helpers ---------------------------------------------------------------

    function _defaultParams() internal view returns (LaunchParams memory p) {
        address[] memory wallets = new address[](1);
        wallets[0] = rewardWallet;
        uint16[] memory shares = new uint16[](1);
        shares[0] = 10_000;

        p = LaunchParams({
            name: "Ember",
            symbol: "EMBR",
            metadataURI: "ipfs://Qmtest",
            totalSupply: 1_000_000_000 ether,
            buyFeeBps: 100, // 1.00%
            sellFeeBps: 100, // 1.00%
            transferTaxBps: 0,
            rewardWallets: wallets,
            rewardShareBps: shares,
            custodyMode: CustodyMode.Unlocked
        });
    }

    function _keyFor(address token) internal view returns (PoolKey memory) {
        return PoolKey({
            currency0: NATIVE,
            currency1: Currency.wrap(token),
            fee: PourConstants.LP_FEE,
            tickSpacing: PourConstants.TICK_SPACING,
            hooks: IHooks(address(hook))
        });
    }

    function _launch(uint256 seed) internal returns (address token, PoolId poolId) {
        (token, poolId) = factory.launchWithEth{value: seed}(_defaultParams());
    }

    // --- tests -----------------------------------------------------------------

    function test_hookPermissionBits() public view {
        assertEq(uint160(address(hook)) & HOOK_FLAGS, HOOK_FLAGS, "flag bits not encoded in address");
        Hooks.Permissions memory perms = hook.getHookPermissions();
        assertTrue(perms.beforeInitialize);
        assertTrue(perms.beforeAddLiquidity);
        assertTrue(perms.beforeRemoveLiquidity);
        assertTrue(perms.beforeSwap);
        assertTrue(perms.beforeSwapReturnDelta);
        assertFalse(perms.afterSwap);
    }

    function test_launch_deploysTokenAndInitializesPool() public {
        (address token, PoolId poolId) = _launch(0.001 ether);

        PourToken t = PourToken(token);
        assertEq(t.totalSupply(), 1_000_000_000 ether, "supply");
        assertEq(t.creator(), address(this), "creator");
        assertEq(t.metadataURI(), "ipfs://Qmtest", "uri");

        IPoolManager mgr = IPoolManager(address(manager));
        (uint160 sqrtPriceX96,,,) = mgr.getSlot0(poolId);
        assertGt(sqrtPriceX96, 0, "pool not initialized");

        uint128 liquidity = mgr.getLiquidity(poolId);
        assertGt(liquidity, 0, "no liquidity seeded");

        // Config is registered on the hook.
        PoolConfig memory cfg = hook.poolConfig(poolId);
        assertTrue(cfg.set);
        assertEq(cfg.buyFeeBps, 100);
        assertEq(cfg.sellFeeBps, 100);
    }

    function test_buySwap_chargesFeeAndSplits() public {
        (address token, PoolId poolId) = _launch(0.001 ether);
        PoolKey memory key = _keyFor(token);

        // Baseline: the launch already ran a dev buy which accrued native-side fees.
        uint256 pBefore = hook.protocolFees(NATIVE);
        uint256 cBefore = hook.creatorFees(poolId, NATIVE);

        uint256 amountIn = 0.0005 ether;
        BalanceDelta delta = swapRouter.swap{value: amountIn}(
            key,
            SwapParams({zeroForOne: true, amountSpecified: -int256(amountIn), sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );

        // Swapper received the launched token.
        assertGt(PourToken(token).balanceOf(address(this)), 0, "no token out");

        // Fee delta from THIS swap: 1% of 0.0005 ETH = 5e12; protocol 0.10% = 5e11; creator = 4.5e12.
        uint256 expectedFee = amountIn * 100 / 10_000;
        uint256 expectedProtocol = amountIn * PourConstants.PROTOCOL_FEE_BPS / 10_000;
        uint256 expectedCreator = expectedFee - expectedProtocol;

        assertEq(hook.protocolFees(NATIVE) - pBefore, expectedProtocol, "protocol accrual");
        assertEq(hook.creatorFees(poolId, NATIVE) - cBefore, expectedCreator, "creator accrual");

        // Distribute the full accrued balances and check recipients.
        uint256 totalProtocol = hook.protocolFees(NATIVE);
        hook.distributeProtocol(NATIVE);
        assertEq(treasury.balance, totalProtocol, "treasury paid");

        uint256 totalCreator = hook.creatorFees(poolId, NATIVE);
        hook.distributeCreator(key, NATIVE);
        assertEq(rewardWallet.balance, totalCreator, "reward wallet paid");

        assertTrue(BalanceDelta.unwrap(delta) != 0);
    }

    function test_sellSwap_chargesFeeInToken() public {
        (address token, PoolId poolId) = _launch(0.001 ether);
        PoolKey memory key = _keyFor(token);

        // First buy to acquire tokens.
        uint256 buyIn = 0.0005 ether;
        swapRouter.swap{value: buyIn}(
            key,
            SwapParams({zeroForOne: true, amountSpecified: -int256(buyIn), sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );

        uint256 tokenBal = PourToken(token).balanceOf(address(this));
        assertGt(tokenBal, 0);

        // Sell half the tokens back; fee is charged on the token input.
        uint256 sellAmount = tokenBal / 2;
        PourToken(token).approve(address(swapRouter), sellAmount);

        Currency tokenCurrency = Currency.wrap(token);
        uint256 pBefore = hook.protocolFees(tokenCurrency);
        uint256 cBefore = hook.creatorFees(poolId, tokenCurrency);

        uint256 ethBefore = address(this).balance;
        swapRouter.swap(
            key,
            SwapParams({
                zeroForOne: false,
                amountSpecified: -int256(sellAmount),
                sqrtPriceLimitX96: TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );

        assertGt(address(this).balance, ethBefore, "no ETH received from sell");

        // Sell fee accrues in the token currency for the creator + protocol.
        uint256 expectedFee = sellAmount * 100 / 10_000;
        uint256 expectedProtocol = sellAmount * PourConstants.PROTOCOL_FEE_BPS / 10_000;
        assertEq(hook.protocolFees(tokenCurrency) - pBefore, expectedProtocol, "token protocol accrual");
        assertEq(hook.creatorFees(poolId, tokenCurrency) - cBefore, expectedFee - expectedProtocol, "token creator accrual");
    }

    function test_exactOutputSwap_chargesFee() public {
        (address token, PoolId poolId) = _launch(0.001 ether);
        PoolKey memory key = _keyFor(token);
        Currency tokenCurrency = Currency.wrap(token);

        uint256 pBefore = hook.protocolFees(tokenCurrency);

        // Exact-output buy: request a fixed amount of token out, pay ETH. Fee is charged on
        // the specified (output = token) currency.
        uint256 wantOut = 1e18;
        swapRouter.swap{value: 0.01 ether}(
            key,
            SwapParams({zeroForOne: true, amountSpecified: int256(wantOut), sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );

        assertGt(hook.protocolFees(tokenCurrency) - pBefore, 0, "exact-output fee not charged");
        assertGt(hook.creatorFees(poolId, tokenCurrency), 0, "exact-output creator fee not charged");
    }

    function test_liquidityIsLocked_nonFactoryCannotAdd() public {
        (address token,) = _launch(0.001 ether);
        PoolKey memory key = _keyFor(token);

        // A non-factory attempting to add liquidity is rejected by the hook.
        vm.expectRevert();
        lpRouter.modifyLiquidity(
            key,
            ModifyLiquidityParams({tickLower: -60, tickUpper: 60, liquidityDelta: 1e18, salt: bytes32(0)}),
            ""
        );
    }

    function test_launch_developerReceivesInitialBuyTokens() public {
        // Creator is address(this); the initial buy should send them tokens.
        (address token,) = _launch(0.01 ether);
        assertGt(PourToken(token).balanceOf(address(this)), 0, "developer got no initial-buy tokens");
    }

    function test_launch_lockedCustody_vestsAndClaims() public {
        LaunchParams memory p = _defaultParams();
        p.custodyMode = CustodyMode.Locked;

        (address token,) = factory.launchWithEth{value: 0.01 ether}(p);

        // Creator holds nothing yet; the factory holds the locked tokens.
        assertEq(PourToken(token).balanceOf(address(this)), 0, "should not be delivered yet");
        assertGt(PourToken(token).balanceOf(address(factory)), 0, "factory should hold locked tokens");

        (address lt, address ben, uint256 amt, , bool claimed) = factory.locks(0);
        assertEq(lt, token);
        assertEq(ben, address(this));
        assertGt(amt, 0);
        assertFalse(claimed);

        // Non-beneficiary cannot claim.
        vm.prank(address(0xBEEF));
        vm.expectRevert(PourLaunchFactory.NotBeneficiary.selector);
        factory.claimLock(0);

        // Beneficiary cannot claim before the cliff.
        vm.expectRevert(PourLaunchFactory.StillLocked.selector);
        factory.claimLock(0);

        // After the cliff, the beneficiary claims the full amount.
        vm.warp(block.timestamp + factory.LOCK_DURATION());
        factory.claimLock(0);
        assertEq(PourToken(token).balanceOf(address(this)), amt, "claimed amount");

        // Cannot double-claim.
        vm.expectRevert(PourLaunchFactory.AlreadyClaimed.selector);
        factory.claimLock(0);
    }

    function test_pourSwapRouter_buyAndSell() public {
        PourSwapRouter router = new PourSwapRouter(IPoolManager(address(manager)));
        (address token,) = _launch(0.01 ether);
        PoolKey memory key = _keyFor(token);

        // Buy: ETH -> token.
        uint256 out = router.swapExactIn{value: 0.001 ether}(key, true, 0.001 ether, 0, address(this));
        assertGt(out, 0, "no token out from router buy");
        assertGt(PourToken(token).balanceOf(address(this)), 0, "buyer has no tokens");

        // Sell: token -> ETH.
        uint256 bal = PourToken(token).balanceOf(address(this));
        PourToken(token).approve(address(router), bal);
        uint256 ethBefore = address(this).balance;
        uint256 out2 = router.swapExactIn(key, false, bal / 2, 0, address(this));
        assertGt(out2, 0, "no ETH out from router sell");
        assertGt(address(this).balance, ethBefore, "seller received no ETH");
    }

    function test_pourSwapRouter_slippageGuard() public {
        PourSwapRouter router = new PourSwapRouter(IPoolManager(address(manager)));
        (address token,) = _launch(0.01 ether);
        PoolKey memory key = _keyFor(token);

        // Absurdly high minAmountOut must revert.
        vm.expectRevert(PourSwapRouter.TooLittleReceived.selector);
        router.swapExactIn{value: 0.001 ether}(key, true, 0.001 ether, type(uint256).max, address(this));
    }

    function test_launch_revertsBelowMinSeed() public {
        vm.expectRevert(PourLaunchFactory.InitialBuyTooSmall.selector);
        factory.launchWithEth{value: 0.0001 ether}(_defaultParams());
    }

    function test_launchWithToken_stockFunded() public {
        // Tokenized stock with non-18 decimals (a common silent-bug source).
        MockERC20 stock = new MockERC20("Apple", "AAPL", 8);
        uint256 fundingAmount = 1_000 * 1e8;
        stock.mint(address(this), fundingAmount);
        stock.approve(address(factory), fundingAmount);

        (address token, PoolId poolId) = factory.launchWithToken(_defaultParams(), address(stock), fundingAmount);

        assertEq(PourToken(token).totalSupply(), 1_000_000_000 ether, "supply");

        IPoolManager mgr = IPoolManager(address(manager));
        (uint160 sqrtPriceX96,,,) = mgr.getSlot0(poolId);
        assertGt(sqrtPriceX96, 0, "pool not initialized");
        assertGt(mgr.getLiquidity(poolId), 0, "no liquidity seeded");

        // Config records the launched token as the fee "token" side.
        PoolConfig memory cfg = hook.poolConfig(poolId);
        assertTrue(cfg.set);
        assertEq(Currency.unwrap(cfg.token), token);
    }

    function test_launchWithToken_revertsOnZeroFunding() public {
        MockERC20 stock = new MockERC20("Apple", "AAPL", 8);
        vm.expectRevert(PourLaunchFactory.FundingAmountZero.selector);
        factory.launchWithToken(_defaultParams(), address(stock), 0);
    }

    receive() external payable {}
}
