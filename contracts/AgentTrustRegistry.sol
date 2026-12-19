// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Shield Agent Trust Registry
/// @notice On-chain identity + reputation log for AI agents (ERC-8004-aligned
///         concepts: identity, reputation, validation). Agents register a
///         profile; counterparties record attestations after completed work;
///         anyone can read a simple reputation score before paying an agent.
/// @author Sahel Finance
contract AgentTrustRegistry {
    struct Agent {
        address owner;
        string name;
        string metadataURI; // e.g. ipfs://… or https://… agent card
        uint64 registeredAt;
        uint32 completedTasks;
        uint32 failedTasks;
        int64 reputation; // sum of attestation scores, each -5..+5
        bool active;
    }

    struct Attestation {
        address attester;
        address agent;
        int8 score; // -5..+5
        string taskRef; // hash/URI of the completed task or proof
        uint64 timestamp;
    }

    mapping(address => Agent) public agents;
    address[] public agentList;
    Attestation[] public attestations;

    event AgentRegistered(address indexed agent, string name, string metadataURI);
    event AgentUpdated(address indexed agent, string name, string metadataURI, bool active);
    event Attested(address indexed attester, address indexed agent, int8 score, string taskRef);

    error AlreadyRegistered();
    error NotRegistered();
    error NotOwner();
    error InvalidScore();
    error SelfAttestation();

    /// @notice Register the caller as an agent.
    function register(string calldata name, string calldata metadataURI) external {
        if (agents[msg.sender].registeredAt != 0) revert AlreadyRegistered();
        agents[msg.sender] = Agent({
            owner: msg.sender,
            name: name,
            metadataURI: metadataURI,
            registeredAt: uint64(block.timestamp),
            completedTasks: 0,
            failedTasks: 0,
            reputation: 0,
            active: true
        });
        agentList.push(msg.sender);
        emit AgentRegistered(msg.sender, name, metadataURI);
    }

    function updateProfile(string calldata name, string calldata metadataURI, bool active) external {
        Agent storage a = agents[msg.sender];
        if (a.registeredAt == 0) revert NotRegistered();
        a.name = name;
        a.metadataURI = metadataURI;
        a.active = active;
        emit AgentUpdated(msg.sender, name, metadataURI, active);
    }

    /// @notice Record an attestation about an agent after a task.
    /// @dev Score -5..+5. Positive counts as completed, negative as failed.
    function attest(address agent, int8 score, string calldata taskRef) external {
        if (agents[agent].registeredAt == 0) revert NotRegistered();
        if (agent == msg.sender) revert SelfAttestation();
        if (score == 0 || score < -5 || score > 5) revert InvalidScore();
        Agent storage a = agents[agent];
        a.reputation += score;
        if (score > 0) a.completedTasks += 1;
        else a.failedTasks += 1;
        attestations.push(
            Attestation({
                attester: msg.sender,
                agent: agent,
                score: score,
                taskRef: taskRef,
                timestamp: uint64(block.timestamp)
            })
        );
        emit Attested(msg.sender, agent, score, taskRef);
    }

    /// @notice 0-100 trust score: neutral 50 for new agents, moves with
    ///         reputation and completion ratio. Mirrors Shield's off-chain
    ///         philosophy: explainable, bounded, no black box.
    function trustScore(address agent) external view returns (uint256) {
        Agent storage a = agents[agent];
        if (a.registeredAt == 0) return 0;
        uint256 total = uint256(a.completedTasks) + uint256(a.failedTasks);
        if (total == 0) return 50;
        uint256 completion = (uint256(a.completedTasks) * 70) / total; // 0..70
        int256 rep = int256(a.reputation);
        if (rep > 30) rep = 30;
        if (rep < -30) rep = -30;
        int256 score = int256(completion) + 15 + rep / 2; // ~0..100
        if (score < 0) return 0;
        if (score > 100) return 100;
        return uint256(score);
    }

    function agentCount() external view returns (uint256) {
        return agentList.length;
    }

    function attestationCount() external view returns (uint256) {
        return attestations.length;
    }
}
