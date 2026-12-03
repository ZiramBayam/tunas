// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {PreparedFixture} from "./TunasPrepared.t.sol";
import {MockWithdrawalQueue} from "../src/mocks/MockWithdrawalQueue.sol";
import {IWithdrawalQueue} from "../src/interfaces/ITunasAssets.sol";
import {TunasFactory} from "../src/TunasFactory.sol";
import {TunasReceiptCore} from "../src/TunasReceipt.sol";
import {TunasEpoch} from "../src/TunasEpoch.sol";
import {TunasHook} from "../src/TunasHook.sol";
import {IStETH, forkEthereum} from "./helpers/ForkInterfaces.sol";

contract TunasEpochTest is PreparedFixture {
    TunasEpoch private vault;
    MockWithdrawalQueue private mock;
    uint64 private fundingEnd;
    uint64 private tradingEnd;
    uint64 private constant BID_PRICE = 0.98 ether;

    function setUp() public override {
        forkEthereum(vm);
        vm.deal(address(this), 500 ether);
        mock = new MockWithdrawalQueue();
        queue = IWithdrawalQueue(address(mock));
        factory = new TunasFactory(queue, weth);
        vault = TunasEpoch(address(0x32A88));
        vm.etch(address(vault), address(new TunasEpoch(pm, factory, CURATOR)).code);
        market = TunasHook(address(vault));
        fundingEnd = uint64(block.timestamp + 60);
        tradingEnd = fundingEnd + 1 days;
        _open(25 ether, 60 ether, 41 ether);
        _deposit(CAPITAL, 60 ether);
        _deposit(NEW_OWNER, 40 ether);
        for (uint256 id = 1; id <= 5; id++) {
            mock.createRequest(id, SELLER, 100 ether);
        }
        receipt = factory.create(1);
        vm.warp(fundingEnd);
    }

    function _open(uint128 requestLimit, uint128 total, uint128 floor) private {
        vm.prank(CURATOR);
        vault.openEpoch(
            TunasEpoch.Policy(requestLimit, total, floor, 0.95 ether, BID_PRICE, fundingEnd, tradingEnd, 1000)
        );
    }

    function _deposit(address lp, uint256 amount) private {
        weth.deposit{value: amount}();
        weth.transfer(lp, amount);
        vm.prank(lp);
        weth.approve(address(vault), amount);
        vm.prank(lp);
        vault.deposit(amount);
    }

    function _bid(TunasReceiptCore r, uint256 units) private {
        vm.prank(CURATOR);
        vault.bid(address(r), units, BID_PRICE, tradingEnd);
    }

    function _settle(TunasReceiptCore r, uint256 fullPayout, uint256 units, uint256 hint) private {
        mock.finalize{value: fullPayout}(r.requestId());
        vm.prank(address(0x1234));
        r.claim(hint);
        vault.release(address(r));
        vm.prank(address(0x1234));
        vault.recycle(address(r), units);
    }

    function test_three_markets_router_haircut_recycle_close_and_redeem() public {
        TunasReceiptCore second = factory.create(2);
        TunasReceiptCore third = factory.create(3);
        _bid(receipt, 20 ether);
        _bid(second, 20 ether);
        _bid(third, 20 ether);
        require(vault.totalReserved() == 58.8 ether && vault.freeCash() == 41.2 ether, "committed");
        TunasReceiptCore duplicate = factory.create(1);
        vm.expectRevert();
        _bid(duplicate, 6 ether);

        TunasReceiptCore fourth = factory.create(4);
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "aggregate exposure"));
        _bid(fourth, 2 ether);
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "reserve floor"));
        _bid(fourth, 0.5 ether);

        _wrap(receipt, SELLER);
        _approveRouter(receipt, SELLER);
        vm.expectRevert();
        this.sale(receipt, SELLER, 10 ether, 9.81 ether);
        require(vault.totalSpent() == 0 && vault.totalReserved() == 58.8 ether, "router rollback");
        require(_sell(receipt, SELLER, 10 ether, 9.8 ether) == 9.8 ether, "seller cash");
        require(vault.cash() == 90.2 ether && vault.totalReserved() == 49 ether, "partial fill");
        require(vault.inventoryCost() == 9.8 ether && vault.requestExposure(1) == 19.6 ether, "cost");

        _wrap(second, SELLER);
        vm.prank(SELLER);
        second.approve(address(vault), 5 ether);
        vm.prank(SELLER);
        vault.sellDirect(address(second), 5 ether, 4.9 ether, SELLER);
        require(vault.inventoryCost() == 14.7 ether && vault.requestExposure(2) == 19.6 ether, "direct cost");
        _settle(receipt, 97 ether, 10 ether, 1);
        require(vault.realizedPnL() == -0.1 ether && vault.inventoryCost() == 4.9 ether, "haircut");
        _settle(second, 100 ether, 5 ether, 2);
        require(vault.realizedPnL() == 0 && vault.proceeds() == 14.7 ether, "net results");
        vm.expectRevert();
        vault.closeEpoch();
        vm.warp(tradingEnd);
        vault.release(address(third));
        vault.closeEpoch();
        require(vault.fee() == 0 && vault.realizedAssets() == 100 ether, "aggregate fee");
        vm.prank(CAPITAL);
        require(vault.redeem() == 60 ether, "LP1");
        vm.prank(NEW_OWNER);
        require(vault.redeem() == 40 ether, "LP2");
        require(vault.cash() == 0 && vault.outstandingShares() == 0, "fully redeemed");
    }

    function test_policy_roles_clone_limits_expiry_and_repeated_bid() public {
        vm.expectRevert();
        vault.bid(address(receipt), 1 ether, BID_PRICE, tradingEnd);
        vm.expectRevert();
        _open(25 ether, 60 ether, 40 ether);
        vm.expectRevert();
        vm.prank(CURATOR);
        vault.withdrawCash(1 ether, CURATOR);
        vm.expectRevert();
        vm.prank(CURATOR);
        vault.bid(address(receipt), 10 ether, 0.981 ether, tradingEnd);
        _bid(receipt, 20 ether);
        TunasReceiptCore duplicate = factory.create(1);
        vm.expectRevert();
        _bid(duplicate, 6 ether);
        _bid(duplicate, 5 ether);
        vm.expectRevert();
        _bid(receipt, 1 ether);
        vm.expectRevert();
        vault.release(address(receipt));
        _wrap(receipt, SELLER);
        _approveRouter(receipt, SELLER);
        vm.warp(tradingEnd);
        vm.expectRevert();
        this.sale(receipt, SELLER, 1 ether, 0);
        vault.release(address(receipt));
        vault.release(address(duplicate));
        require(vault.requestExposure(1) == 0, "exposure release");
    }

    function test_epoch_trades_a_real_lido_request_on_ethereum_fork() public {
        IStETH(STETH).submit{value: 101 ether}(address(0));
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 100 ether;
        IStETH(STETH).approve(address(LIDO), amounts[0]);
        uint256[] memory ids = LIDO.requestWithdrawals(amounts, SELLER);
        queue = LIDO;
        factory = new TunasFactory(queue, weth);
        vault = TunasEpoch(address(0x36A88));
        vm.etch(address(vault), address(new TunasEpoch(pm, factory, CURATOR)).code);
        market = TunasHook(address(vault));
        fundingEnd = uint64(block.timestamp + 60);
        tradingEnd = fundingEnd + 1 days;
        _open(25 ether, 60 ether, 40 ether);
        _deposit(CAPITAL, 60 ether);
        _deposit(NEW_OWNER, 40 ether);
        vm.warp(fundingEnd);
        receipt = factory.create(ids[0]);
        _bid(receipt, 10 ether);
        _wrap(receipt, SELLER);
        _approveRouter(receipt, SELLER);
        require(_sell(receipt, SELLER, 10 ether, 9.8 ether) == 9.8 ether, "real Lido route");
        require(queue.ownerOf(ids[0]) == address(receipt), "real NFT custody");
        require(
            vault.inventoryCost() == 9.8 ether && vault.requestExposure(ids[0]) == 9.8 ether, "epoch ledger"
        );
    }

    function test_positive_net_fee_and_redemption_rounding() public {
        _bid(receipt, 1 ether);
        _wrap(receipt, SELLER);
        _approveRouter(receipt, SELLER);
        _sell(receipt, SELLER, 1 ether, 0);
        _settle(receipt, 100 ether + 100, 1 ether, 1);
        vm.prank(CURATOR);
        vault.closeEpoch();
        require(vault.fee() == 0.002 ether, "fee floor");
        vm.prank(CAPITAL);
        require(vault.redeem() == 60.0108 ether, "rounded first");
        vm.prank(NEW_OWNER);
        require(vault.redeem() == 40.0072 ether + 1, "last wei");
        require(vault.cash() == 0, "dust");
    }
}
