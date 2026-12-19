// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Shield Agent Escrow
/// @notice Minimal escrow for agent-to-agent micropayments: payer locks CELO,
///         releases on proof of work, or reclaims after the deadline.
///         An optional arbiter can resolve disputes either way.
/// @dev Deliberately small and auditable. No custody beyond the escrowed
///      amount, no admin keys, no upgradeability.
/// @author Sahel Finance
contract AgentEscrow {
    enum State {
        Funded,
        Released,
        Refunded,
        Disputed
    }

    struct Escrow {
        address payer;
        address payee; // the agent being paid
        address arbiter; // may be address(0)
        uint256 amount;
        uint64 deadline;
        State state;
        string taskRef;
    }

    Escrow[] public escrows;
    uint256 private _locked = 1;

    event EscrowCreated(
        uint256 indexed id, address indexed payer, address indexed payee, uint256 amount, uint64 deadline, string taskRef
    );
    event EscrowReleased(uint256 indexed id, address indexed to, uint256 amount);
    event EscrowRefunded(uint256 indexed id, address indexed to, uint256 amount);
    event EscrowDisputed(uint256 indexed id, address indexed by);

    error ZeroAmount();
    error BadDeadline();
    error NotParty();
    error WrongState();
    error DeadlineNotReached();
    error TransferFailed();
    error Reentrant();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrant();
        _locked = 2;
        _;
        _locked = 1;
    }

    /// @notice Lock CELO for `payee` until `deadline` (unix seconds).
    function createEscrow(address payee, address arbiter, uint64 deadline, string calldata taskRef)
        external
        payable
        returns (uint256 id)
    {
        if (msg.value == 0) revert ZeroAmount();
        if (deadline <= block.timestamp) revert BadDeadline();
        id = escrows.length;
        escrows.push(
            Escrow({
                payer: msg.sender,
                payee: payee,
                arbiter: arbiter,
                amount: msg.value,
                deadline: deadline,
                state: State.Funded,
                taskRef: taskRef
            })
        );
        emit EscrowCreated(id, msg.sender, payee, msg.value, deadline, taskRef);
    }

    /// @notice Payer (or arbiter) releases funds to the agent.
    function release(uint256 id) external nonReentrant {
        Escrow storage e = escrows[id];
        if (e.state != State.Funded && e.state != State.Disputed) revert WrongState();
        if (msg.sender != e.payer && msg.sender != e.arbiter) revert NotParty();
        e.state = State.Released;
        _pay(e.payee, e.amount);
        emit EscrowReleased(id, e.payee, e.amount);
    }

    /// @notice Payer reclaims after deadline; arbiter can refund anytime in dispute.
    function refund(uint256 id) external nonReentrant {
        Escrow storage e = escrows[id];
        if (e.state != State.Funded && e.state != State.Disputed) revert WrongState();
        bool isArbiter = msg.sender == e.arbiter && e.arbiter != address(0);
        if (msg.sender == e.payer) {
            if (block.timestamp < e.deadline && e.state != State.Disputed) {
                revert DeadlineNotReached();
            }
        } else if (!isArbiter) {
            revert NotParty();
        }
        e.state = State.Refunded;
        _pay(e.payer, e.amount);
        emit EscrowRefunded(id, e.payer, e.amount);
    }

    /// @notice Either party can flag a dispute, freezing the deadline refund
    ///         path until the arbiter (or payer) settles.
    function dispute(uint256 id) external {
        Escrow storage e = escrows[id];
        if (e.state != State.Funded) revert WrongState();
        if (msg.sender != e.payer && msg.sender != e.payee) revert NotParty();
        e.state = State.Disputed;
        emit EscrowDisputed(id, msg.sender);
    }

    function escrowCount() external view returns (uint256) {
        return escrows.length;
    }

    function _pay(address to, uint256 amount) internal {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
