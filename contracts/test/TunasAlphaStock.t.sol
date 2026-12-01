// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {TunasAlphaStock} from "../src/mocks/TunasAlphaStock.sol";
import {MockWithdrawalQueue} from "../src/mocks/MockWithdrawalQueue.sol";
import {TunasFactory} from "../src/TunasFactory.sol";
import {TunasHook} from "../src/TunasHook.sol";
import {TunasReceiptCore} from "../src/TunasReceipt.sol";
import {ModelWETH} from "./TunasLocal.t.sol";

interface AlphaVm {
    function chainId(uint256 id) external;
    function deal(address account, uint256 balance) external;
    function prank(address actor) external;
    function warp(uint256 timestamp) external;
    function expectRevert() external;
}

contract StockHookFixture {
    TunasFactory public immutable factory;
    address public immutable curator;
    mapping(address => TunasHook.Bid) public bids;
    mapping(address => uint256) public swapFills;

    constructor(TunasFactory f) {
        factory = f;
        curator = msg.sender;
    }

    function setBid(address receipt, uint256 units, uint64 expiry) external {
        bids[receipt] = TunasHook.Bid(0.995 ether, units, units * 995 / 1000, expiry);
    }

    function setFill(address receipt) external {
        swapFills[receipt] = 1;
    }

    function release(address receipt) external {
        TunasHook.Bid storage bid = bids[receipt];
        require(!TunasReceiptCore(payable(receipt)).pending() || block.timestamp >= bid.until, "live bid");
        bid.remaining = 0;
        bid.cash = 0;
    }
}

contract TunasAlphaStockTest {
    AlphaVm private constant vm = AlphaVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant ALICE = address(0xA11CE);
    address private constant BOB = address(0xB0B);
    TunasAlphaStock private stock;
    MockWithdrawalQueue private queue;
    StockHookFixture private hook;
    ModelWETH private weth;

    receive() external payable {}

    function setUp() external {
        vm.chainId(84532);
        vm.warp(2 days);
        vm.deal(address(this), 1 ether);
        stock = new TunasAlphaStock(address(this));
        queue = stock.queue();
        weth = new ModelWETH();
        TunasFactory factory = new TunasFactory(queue, weth);
        hook = new StockHookFixture(factory);
        stock.bind(factory, TunasHook(address(hook)));
    }

    function prepare(bool bid) private returns (uint256 id, address receipt) {
        (id, receipt) = stock.prepare{value: 0.0019 ether}(0.002 ether);
        if (bid) hook.setBid(receipt, 0.001 ether, uint64(block.timestamp + 1 days));
    }

    function test_allocatesOnlyFundedStockOnce() external {
        (uint256 first,) = prepare(true);
        (uint256 second,) = prepare(true);
        (uint256 unfunded,) = prepare(false);
        require(stock.availableIds().length == 2, "available");

        vm.prank(ALICE);
        stock.take(first);
        require(queue.ownerOf(first) == ALICE && stock.requestFor(ALICE) == first, "allocation");

        vm.prank(ALICE);
        vm.expectRevert();
        stock.take(second);
        vm.prank(BOB);
        vm.expectRevert();
        stock.take(first);
        vm.prank(BOB);
        vm.expectRevert();
        stock.take(unfunded);

        vm.prank(BOB);
        stock.take(second);
        require(queue.ownerOf(second) == BOB && stock.availableIds().length == 0, "independent stock");
    }

    function test_finalizesFundedPayoutOnlyAfterFillAndReleasesReserve() external {
        (uint256 id, address receipt) = prepare(true);
        vm.prank(ALICE);
        stock.take(id);
        vm.prank(ALICE);
        queue.approve(receipt, id);
        vm.prank(ALICE);
        TunasReceiptCore(payable(receipt)).wrap();

        vm.expectRevert();
        stock.finalize(id);
        require(address(stock).balance == 0.0019 ether, "escrow");

        hook.setFill(receipt);
        vm.prank(ALICE);
        stock.finalize(id);
        (,, uint256 cash,) = hook.bids(receipt);
        require(cash == 0 && address(stock).balance == 0, "settled accounting");
        vm.expectRevert();
        stock.finalize(id);

        TunasReceiptCore core = TunasReceiptCore(payable(receipt));
        require(core.claim(1) == 0.0019 ether, "queue payout");
        uint256 units = core.balanceOf(ALICE);
        vm.prank(ALICE);
        core.redeem(units, ALICE);
        require(weth.balanceOf(ALICE) == 0.0019 ether && core.totalSupply() == 0, "redemption");
    }

    function test_expiredAllocationCanFinishAndExpiredStockCanBeRetired() external {
        (uint256 taken,) = prepare(true);
        (uint256 unused,) = prepare(true);
        vm.prank(ALICE);
        stock.take(taken);
        vm.expectRevert();
        stock.retire(taken);
        vm.expectRevert();
        stock.retire(unused);
        vm.warp(block.timestamp + 1 days);
        require(stock.availableIds().length == 0, "stale offer");

        vm.prank(ALICE);
        stock.finalize(taken);
        uint256 beforeRefund = address(this).balance;
        stock.retire(unused);
        require(address(this).balance == beforeRefund + 0.0019 ether && address(stock).balance == 0, "refund");
    }

    function test_onlyCuratorCanPrepareStockAndTestnetIsRequired() external {
        vm.deal(BOB, 0.01 ether);
        vm.prank(BOB);
        vm.expectRevert();
        stock.prepare{value: 0.001 ether}(0.002 ether);

        vm.chainId(1);
        vm.expectRevert();
        new TunasAlphaStock(address(this));
    }
}
