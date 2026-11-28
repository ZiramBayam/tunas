// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {MockWithdrawalQueue} from "../src/mocks/MockWithdrawalQueue.sol";
import {TunasFactory} from "../src/TunasFactory.sol";
import {TunasReceiptCore} from "../src/TunasReceipt.sol";
import {ModelWETH} from "./TunasLocal.t.sol";
import {Vm} from "./helpers/ForkInterfaces.sol";

contract MockWithdrawalQueueTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant SELLER = address(0x5100);

    function test_wrapClaimAndRedeemBackedPayoutWhileOtherRequestStaysPending() public {
        MockWithdrawalQueue queue = new MockWithdrawalQueue();
        ModelWETH weth = new ModelWETH();
        TunasFactory factory = new TunasFactory(queue, weth);
        queue.createRequest(1, SELLER, 0.01 ether);
        queue.createRequest(2, SELLER, 0.02 ether);
        TunasReceiptCore receipt = factory.create(2);

        vm.prank(SELLER);
        vm.expectRevert();
        receipt.wrap();
        vm.prank(SELLER);
        queue.approve(address(receipt), 2);
        vm.prank(SELLER);
        receipt.wrap();
        require(queue.ownerOf(2) == address(receipt) && queue.getApproved(2) == address(0), "custody");

        vm.expectRevert();
        receipt.claim(1);
        vm.prank(SELLER);
        vm.expectRevert();
        queue.finalize(2);
        vm.deal(address(this), 0.019 ether);
        queue.finalize{value: 0.019 ether}(2);
        uint256[] memory ids = new uint256[](1);
        ids[0] = 2;
        uint256[] memory hints = queue.findCheckpointHints(ids, 1, queue.getLastCheckpointIndex());
        require(hints[0] == 1 && receipt.claim(hints[0]) == 0.019 ether, "claim");
        vm.prank(SELLER);
        require(receipt.redeem(0.02 ether, SELLER) == 0.019 ether, "redeem");
        require(weth.balanceOf(SELLER) == 0.019 ether && receipt.totalSupply() == 0, "settled");

        ids[0] = 1;
        require(!queue.getWithdrawalStatus(ids)[0].isFinalized && queue.ownerOf(1) == SELLER, "pending");
        ids[0] = 2;
        require(queue.getWithdrawalStatus(ids)[0].isClaimed, "claimed");
    }
}
