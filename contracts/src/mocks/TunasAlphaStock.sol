// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {MockWithdrawalQueue} from "./MockWithdrawalQueue.sol";
import {TunasFactory} from "../TunasFactory.sol";
import {TunasHook} from "../TunasHook.sol";

/// @notice Pre-funded withdrawal inventory for the public Base Sepolia alpha.
contract TunasAlphaStock {
    struct Slot {
        address receipt;
        address recipient;
        uint128 nominal;
        uint128 payout;
        uint64 expiryAtTake;
        bool finalized;
        bool retired;
    }

    uint256 public constant MAX_STOCK = 16;
    uint256 public constant MAX_NOMINAL = 0.01 ether;

    address public immutable curator;
    MockWithdrawalQueue public immutable queue;
    TunasFactory public factory;
    TunasHook public hook;
    uint256 public lastRequestId;
    uint256 public escrowedPayout;
    mapping(uint256 => Slot) public slots;
    mapping(address => uint256) public requestFor;

    uint256[] private unassigned;
    bool private busy;

    event Prepared(uint256 indexed requestId, address indexed receipt, uint256 nominal, uint256 payout);
    event Taken(uint256 indexed requestId, address indexed recipient);
    event Finalized(uint256 indexed requestId, uint256 payout);
    event Retired(uint256 indexed requestId, uint256 refund);

    modifier onlyCurator() {
        require(msg.sender == curator, "curator");
        _;
    }

    modifier lock() {
        require(!busy, "busy");
        busy = true;
        _;
        busy = false;
    }

    constructor(address operator) {
        require(block.chainid == 84532 && operator != address(0), "Base Sepolia only");
        curator = operator;
        queue = new MockWithdrawalQueue();
    }

    function bind(TunasFactory f, TunasHook h) external onlyCurator {
        require(address(factory) == address(0), "already bound");
        require(address(f.queue()) == address(queue), "queue binding");
        require(address(h.factory()) == address(f) && h.curator() == curator, "hook binding");
        factory = f;
        hook = h;
    }

    function prepare(uint128 nominal)
        external
        payable
        onlyCurator
        lock
        returns (uint256 id, address receipt)
    {
        require(address(hook) != address(0), "unbound");
        require(unassigned.length < MAX_STOCK, "stock full");
        require(
            nominal > 0 && nominal <= MAX_NOMINAL && msg.value > 0 && msg.value <= nominal, "payout bounds"
        );
        id = ++lastRequestId;
        queue.createRequest(id, address(this), nominal);
        receipt = address(factory.create(id));
        slots[id] = Slot(receipt, address(0), nominal, uint128(msg.value), 0, false, false);
        escrowedPayout += msg.value;
        unassigned.push(id);
        emit Prepared(id, receipt, nominal, msg.value);
    }

    function stockIds() external view returns (uint256[] memory) {
        return unassigned;
    }

    function availableIds() external view returns (uint256[] memory ids) {
        uint256[] memory candidates = new uint256[](unassigned.length);
        uint256 count;
        for (uint256 i; i < unassigned.length; ++i) {
            uint256 id = unassigned[i];
            if (_availableUntil(slots[id]) != 0) candidates[count++] = id;
        }

        ids = new uint256[](count);
        for (uint256 i; i < count; ++i) {
            ids[i] = candidates[i];
        }
    }

    function take(uint256 id) external lock {
        require(requestFor[msg.sender] == 0, "wallet already assigned");
        Slot storage slot = slots[id];
        uint64 until = _availableUntil(slot);
        require(until != 0, "bid unavailable");
        slot.recipient = msg.sender;
        slot.expiryAtTake = until;
        requestFor[msg.sender] = id;
        _removeStock(id);
        queue.safeTransferFrom(address(this), msg.sender, id);
        emit Taken(id, msg.sender);
    }

    /// @notice Finalization pays the queue, so any caller can advance an eligible request.
    function finalize(uint256 id) external lock {
        Slot storage slot = slots[id];
        require(slot.recipient != address(0) && !slot.finalized, "not awaiting finalization");
        require(
            hook.swapFills(slot.receipt) != 0 || block.timestamp >= slot.expiryAtTake,
            "sell or wait for expiry"
        );
        slot.finalized = true;
        escrowedPayout -= slot.payout;
        queue.finalize{value: slot.payout}(id);
        (,, uint256 cash,) = hook.bids(slot.receipt);
        if (cash != 0) hook.release(slot.receipt);
        emit Finalized(id, slot.payout);
    }

    function retire(uint256 id) external onlyCurator lock {
        Slot storage slot = slots[id];
        require(slot.receipt != address(0) && slot.recipient == address(0) && !slot.retired, "not unassigned");
        (,, uint256 cash, uint64 until) = hook.bids(slot.receipt);
        require(until <= block.timestamp, "live bid");
        slot.retired = true;
        escrowedPayout -= slot.payout;
        _removeStock(id);
        if (cash != 0) hook.release(slot.receipt);
        (bool refunded,) = payable(curator).call{value: slot.payout}("");
        require(refunded, "refund failed");
        emit Retired(id, slot.payout);
    }

    function _availableUntil(Slot storage slot) private view returns (uint64) {
        if (slot.receipt == address(0) || slot.recipient != address(0) || slot.retired) return 0;
        (uint256 price, uint256 units, uint256 cash, uint64 until) = hook.bids(slot.receipt);
        if (until <= block.timestamp || units == 0 || units >= slot.nominal) return 0;
        uint256 payment = units * price / 1 ether;
        return payment != 0 && cash >= payment ? until : 0;
    }

    function _removeStock(uint256 id) private {
        for (uint256 i; i < unassigned.length; ++i) {
            if (unassigned[i] != id) continue;
            unassigned[i] = unassigned[unassigned.length - 1];
            unassigned.pop();
            return;
        }
        revert("missing stock");
    }
}
