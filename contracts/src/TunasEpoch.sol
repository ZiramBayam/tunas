// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {TunasHook} from "./TunasHook.sol";
import {ITunasFactory} from "./TunasFactory.sol";
import {TunasReceiptCore} from "./TunasReceipt.sol";
import {IV4PoolManager} from "./interfaces/IV4PoolManager.sol";

/// @notice Closed-end WETH epochs. The hook itself holds the PoolManager claims.
contract TunasEpoch is TunasHook {
    struct Policy {
        uint128 requestLimit;
        uint128 aggregateLimit;
        uint128 cashFloor;
        uint64 minPrice;
        uint64 maxPrice;
        uint64 fundingEnd;
        uint64 tradingEnd;
        uint16 feeBps;
    }

    struct Position {
        uint256 units;
        uint256 cost;
    }

    Policy public policy;
    uint256 public epoch;
    bool public closed;
    uint256 public principal;
    uint256 public outstandingShares;
    uint256 public inventoryCost;
    uint256 public totalSpent;
    uint256 public proceeds;
    uint256 public realizedAssets;
    uint256 public fee;
    mapping(address => uint256) public shares;
    mapping(uint256 => uint256) public requestExposure;
    mapping(address => Position) public positions;

    event EpochOpened(uint256 indexed epoch, Policy terms);
    event Deposited(uint256 indexed epoch, address indexed lp, uint256 amount);
    event Recycled(address indexed receipt, uint256 cost, uint256 payout);
    event EpochClosed(uint256 indexed epoch, uint256 principal, uint256 costs, uint256 proceeds, uint256 fee);
    event Redeemed(uint256 indexed epoch, address indexed lp, uint256 units, uint256 assets);

    constructor(IV4PoolManager pm, ITunasFactory registry, address manager_)
        TunasHook(pm, registry, manager_, address(0))
    {
        require(manager_ != address(0), "curator required");
    }

    function openEpoch(Policy calldata terms) external lock {
        require(
            msg.sender == curator && (epoch == 0 || (closed && outstandingShares == 0)), "epoch owner/state"
        );
        require(terms.fundingEnd > block.timestamp && terms.tradingEnd > terms.fundingEnd, "window");
        require(terms.minPrice > 0 && terms.maxPrice >= terms.minPrice && terms.maxPrice <= 1 ether, "prices");
        require(
            terms.requestLimit > 0 && terms.requestLimit <= terms.aggregateLimit && terms.feeBps <= 1000,
            "policy"
        );
        policy = terms;
        epoch++;
        principal = 0;
        totalSpent = 0;
        proceeds = 0;
        fee = 0;
        closed = false;
        emit EpochOpened(epoch, terms);
    }

    function deposit(uint256 amount) external lock {
        require(
            block.timestamp < policy.fundingEnd && amount > 0 && principal + amount <= type(uint128).max,
            "funding window"
        );
        principal += amount;
        outstandingShares += amount;
        shares[msg.sender] += amount;
        _fund(msg.sender, amount);
        emit Deposited(epoch, msg.sender, amount);
    }

    function _request(address receipt) private view returns (uint256) {
        return TunasReceiptCore(payable(receipt)).requestId();
    }

    function _onCommit(address receipt, uint256 reserve, uint256 price, uint64 until) internal override {
        Policy memory p = policy;
        require(!closed && block.timestamp >= p.fundingEnd && until <= p.tradingEnd, "trading window");
        require(price >= p.minPrice && price <= p.maxPrice, "policy price");
        uint256 id = _request(receipt);
        require(requestExposure[id] + reserve <= p.requestLimit, "request exposure");
        require(totalReserved + inventoryCost + reserve <= p.aggregateLimit, "aggregate exposure");
        require(totalReserved + reserve + p.cashFloor <= principal + proceeds - totalSpent, "reserve floor");
        requestExposure[id] += reserve;
    }

    function _onRelease(address receipt, uint256 cashReleased) internal override {
        requestExposure[_request(receipt)] -= cashReleased;
    }

    function _onFill(address receipt, uint256 units, uint256 cost) internal override {
        require(cost * 1 ether >= units * policy.minPrice, "effective price");
        positions[receipt].units += units;
        positions[receipt].cost += cost;
        inventoryCost += cost;
        totalSpent += cost;
    }

    function _onRecycle(address receipt, uint256 units, uint256 payout) internal override {
        Position memory position = positions[receipt];
        require(position.units == units && units > 0, "recycle entire position");
        delete positions[receipt];
        inventoryCost -= position.cost;
        requestExposure[_request(receipt)] -= position.cost;
        proceeds += payout;
        emit Recycled(receipt, position.cost, payout);
    }

    function realizedPnL() public view returns (int256) {
        return int256(proceeds) - int256(totalSpent - inventoryCost);
    }

    function closeEpoch() external lock {
        require(epoch > 0 && !closed && block.timestamp >= policy.fundingEnd, "epoch state");
        require(msg.sender == curator || block.timestamp >= policy.tradingEnd, "trading window");
        require(totalReserved == 0 && inventoryCost == 0, "outstanding exposure");
        closed = true;
        if (proceeds > totalSpent) fee = (proceeds - totalSpent) * policy.feeBps / 10000;
        realizedAssets = principal + proceeds - totalSpent - fee;
        if (fee > 0) _withdraw(fee, curator);
        emit EpochClosed(epoch, principal, totalSpent, proceeds, fee);
    }

    function redeem() external lock returns (uint256 assets) {
        uint256 units = shares[msg.sender];
        require(closed && units != 0, "redemption state");
        assets = realizedAssets * units / outstandingShares;
        shares[msg.sender] = 0;
        outstandingShares -= units;
        realizedAssets -= assets;
        if (assets != 0) _withdraw(assets, msg.sender);
        emit Redeemed(epoch, msg.sender, units, assets);
    }
}
