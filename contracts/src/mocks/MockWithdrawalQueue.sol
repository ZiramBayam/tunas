// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {IWithdrawalQueue} from "../interfaces/ITunasAssets.sol";

interface IMockQueueReceiver {
    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4);
}

contract MockWithdrawalQueue is IWithdrawalQueue {
    address public immutable controller = msg.sender;
    uint256 public getLastFinalizedRequestId;
    uint256 public getLastCheckpointIndex;
    mapping(uint256 => Status) private requests;
    mapping(uint256 => uint256) private payouts;
    mapping(uint256 => uint256) private checkpoints;
    mapping(uint256 => address) private approvals;
    mapping(address => mapping(address => bool)) public isApprovedForAll;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);

    modifier onlyController() {
        require(msg.sender == controller, "controller");
        _;
    }

    function createRequest(uint256 id, address owner, uint256 nominal) external onlyController {
        require(id > 0 && requests[id].timestamp == 0 && owner != address(0) && nominal > 0, "new request");
        requests[id] = Status(nominal, nominal, owner, block.timestamp, false, false);
        emit Transfer(address(0), owner, id);
    }

    function finalize(uint256 id) external payable onlyController {
        Status storage request = requests[id];
        require(request.owner != address(0) && !request.isFinalized, "pending request");
        request.isFinalized = true;
        payouts[id] = msg.value;
        checkpoints[id] = ++getLastCheckpointIndex;
        if (id > getLastFinalizedRequestId) getLastFinalizedRequestId = id;
    }

    function ownerOf(uint256 id) public view returns (address owner) {
        owner = requests[id].owner;
        require(owner != address(0), "request owner");
    }

    function approve(address spender, uint256 id) external {
        address owner = ownerOf(id);
        require(owner == msg.sender || isApprovedForAll[owner][msg.sender], "approval owner");
        approvals[id] = spender;
        emit Approval(owner, spender, id);
    }

    function getApproved(uint256 id) external view returns (address) {
        ownerOf(id);
        return approvals[id];
    }

    function setApprovalForAll(address spender, bool approved) external {
        isApprovedForAll[msg.sender][spender] = approved;
        emit ApprovalForAll(msg.sender, spender, approved);
    }

    function safeTransferFrom(address from, address to, uint256 id) external {
        require(ownerOf(id) == from && to != address(0), "NFT transfer");
        require(
            msg.sender == from || approvals[id] == msg.sender || isApprovedForAll[from][msg.sender],
            "NFT approval"
        );
        requests[id].owner = to;
        delete approvals[id];
        emit Transfer(from, to, id);
        if (to.code.length != 0) {
            require(
                IMockQueueReceiver(to).onERC721Received(msg.sender, from, id, "")
                    == IMockQueueReceiver.onERC721Received.selector,
                "NFT receiver"
            );
        }
    }

    function getWithdrawalStatus(uint256[] calldata ids) external view returns (Status[] memory statuses) {
        statuses = new Status[](ids.length);
        for (uint256 i; i < ids.length; ++i) {
            statuses[i] = requests[ids[i]];
        }
    }

    function findCheckpointHints(uint256[] calldata ids, uint256 first, uint256 last)
        external
        view
        returns (uint256[] memory hints)
    {
        require(first > 0 && first <= last && last <= getLastCheckpointIndex, "checkpoint range");
        hints = new uint256[](ids.length);
        for (uint256 i; i < ids.length; ++i) {
            uint256 hint = checkpoints[ids[i]];
            if (hint >= first && hint <= last) hints[i] = hint;
        }
    }

    function claimWithdrawals(uint256[] calldata ids, uint256[] calldata hints) external {
        require(ids.length == hints.length, "hints length");
        for (uint256 i; i < ids.length; ++i) {
            uint256 id = ids[i];
            Status storage request = requests[id];
            require(
                request.owner == msg.sender && request.isFinalized && hints[i] == checkpoints[id],
                "claim state"
            );
            request.isClaimed = true;
            request.owner = address(0);
            delete approvals[id];
            uint256 payout = payouts[id];
            delete payouts[id];
            emit Transfer(msg.sender, address(0), id);
            (bool paid,) = msg.sender.call{value: payout}("");
            require(paid, "ETH payout");
        }
    }

    function requestWithdrawals(uint256[] calldata, address) external pure returns (uint256[] memory) {
        revert("use mock controller");
    }
}
