// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title FDM Stable Settlement
/// @notice B2B escrow for hashed FDM commerce orders using allowlisted,
///         third-party ERC-20 payment assets.
/// @dev This contract neither mints nor issues a token and does not process
///      insurance underwriting, claims, or benefit payments. It is intended
///      for conventional, non-rebasing and non-fee-on-transfer ERC-20 tokens.
contract FdmStableSettlement is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");
    bytes32 public constant TOKEN_MANAGER_ROLE = keccak256("TOKEN_MANAGER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant MAX_FEE_BPS = 300;
    uint64 public constant MIN_REVIEW_PERIOD = 1 hours;
    uint64 public constant MAX_REVIEW_PERIOD = 30 days;
    uint64 public constant MAX_DELIVERY_WINDOW = 365 days;

    bytes32 public constant DELIVERY_TIMEOUT_REASON =
        keccak256("FDM_DELIVERY_TIMEOUT");

    enum EscrowStatus {
        None,
        Funded,
        Delivered,
        Disputed,
        Released,
        Refunded
    }

    struct Order {
        IERC20 token;
        address buyer;
        address merchant;
        uint256 amount;
        uint256 feeAmount;
        uint64 fundedAt;
        uint64 deliveryDeadline;
        uint64 reviewPeriod;
        uint64 deliveredAt;
        uint64 reviewDeadline;
        EscrowStatus status;
        bytes32 deliveryProofHash;
        bytes32 disputeHash;
    }

    mapping(bytes32 orderHash => Order) private _orders;
    mapping(address token => bool) public allowedTokens;
    mapping(address token => uint256) public lockedBalance;

    address public treasury;
    uint16 public feeBps;
    uint64 public reviewPeriod;

    event TokenAllowlistUpdated(
        address indexed token,
        bool allowed,
        address indexed operator
    );
    event FeeUpdated(uint16 previousFeeBps, uint16 newFeeBps);
    event TreasuryUpdated(
        address indexed previousTreasury,
        address indexed newTreasury
    );
    event ReviewPeriodUpdated(
        uint64 previousReviewPeriod,
        uint64 newReviewPeriod
    );
    event EscrowFunded(
        bytes32 indexed orderHash,
        address indexed buyer,
        address indexed merchant,
        address token,
        uint256 amount,
        uint256 feeAmount,
        uint64 deliveryDeadline
    );
    event DeliveryProven(
        bytes32 indexed orderHash,
        bytes32 indexed deliveryProofHash,
        address indexed submitter,
        uint64 reviewDeadline
    );
    event EscrowReleased(
        bytes32 indexed orderHash,
        address indexed merchant,
        uint256 merchantAmount,
        uint256 feeAmount,
        address indexed triggeredBy
    );
    event EscrowRefunded(
        bytes32 indexed orderHash,
        address indexed buyer,
        uint256 amount,
        bytes32 indexed reasonHash,
        address triggeredBy
    );
    event DisputeOpened(
        bytes32 indexed orderHash,
        bytes32 indexed disputeHash,
        address indexed buyer
    );
    event DisputeResolved(
        bytes32 indexed orderHash,
        bool releaseToMerchant,
        bytes32 indexed resolutionHash,
        address indexed operator
    );

    error ZeroAddress();
    error EmptyHash();
    error ZeroAmount();
    error InvalidMerchant();
    error InvalidToken(address token);
    error TokenNotAllowed(address token);
    error OrderAlreadyExists(bytes32 orderHash);
    error OrderNotFound(bytes32 orderHash);
    error InvalidStatus(EscrowStatus expected, EscrowStatus actual);
    error InvalidDeliveryDeadline();
    error InvalidReviewPeriod(uint64 value);
    error FeeAboveMaximum(uint16 value);
    error UnauthorizedBuyer(address caller);
    error UnauthorizedDeliverySubmitter(address caller);
    error DeliveryDeadlinePassed(uint64 deadline);
    error TimeoutNotReached(uint64 deadline);
    error DisputeWindowClosed(uint64 deadline);
    error UnsupportedTokenTransfer(uint256 expected, uint256 received);

    constructor(
        address admin,
        address initialOperator,
        address initialTreasury,
        uint64 initialReviewPeriod
    ) {
        if (
            admin == address(0) ||
            initialOperator == address(0) ||
            initialTreasury == address(0)
        ) {
            revert ZeroAddress();
        }
        _validateReviewPeriod(initialReviewPeriod);

        treasury = initialTreasury;
        reviewPeriod = initialReviewPeriod;
        feeBps = 0;

        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(OPERATOR_ROLE, initialOperator);
        _grantRole(TOKEN_MANAGER_ROLE, admin);
        _grantRole(PAUSER_ROLE, admin);
    }

    /// @notice Locks an exact token amount against a unique off-chain order hash.
    function fundEscrow(
        bytes32 orderHash,
        address tokenAddress,
        address merchant,
        uint256 amount,
        uint64 deliveryDeadline
    ) external nonReentrant whenNotPaused {
        _requireHash(orderHash);
        if (_orders[orderHash].status != EscrowStatus.None) {
            revert OrderAlreadyExists(orderHash);
        }
        if (tokenAddress == address(0)) revert ZeroAddress();
        if (!allowedTokens[tokenAddress]) revert TokenNotAllowed(tokenAddress);
        if (merchant == address(0) || merchant == msg.sender) {
            revert InvalidMerchant();
        }
        if (amount == 0) revert ZeroAmount();

        uint256 timestamp = block.timestamp;
        if (
            deliveryDeadline <= timestamp ||
            deliveryDeadline > timestamp + MAX_DELIVERY_WINDOW
        ) {
            revert InvalidDeliveryDeadline();
        }

        IERC20 token = IERC20(tokenAddress);
        uint256 balanceBefore = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = token.balanceOf(address(this)) - balanceBefore;
        if (received != amount) {
            revert UnsupportedTokenTransfer(amount, received);
        }

        uint256 feeAmount = Math.mulDiv(amount, feeBps, BPS_DENOMINATOR);
        uint64 fundedAt = uint64(timestamp);
        _orders[orderHash] = Order({
            token: token,
            buyer: msg.sender,
            merchant: merchant,
            amount: amount,
            feeAmount: feeAmount,
            fundedAt: fundedAt,
            deliveryDeadline: deliveryDeadline,
            reviewPeriod: reviewPeriod,
            deliveredAt: 0,
            reviewDeadline: 0,
            status: EscrowStatus.Funded,
            deliveryProofHash: bytes32(0),
            disputeHash: bytes32(0)
        });
        lockedBalance[tokenAddress] += amount;

        emit EscrowFunded(
            orderHash,
            msg.sender,
            merchant,
            tokenAddress,
            amount,
            feeAmount,
            deliveryDeadline
        );
    }

    /// @notice A per-order merchant or an operator can anchor a delivery proof.
    function submitDeliveryProof(
        bytes32 orderHash,
        bytes32 deliveryProofHash
    ) external whenNotPaused {
        _requireHash(orderHash);
        _requireHash(deliveryProofHash);
        Order storage order = _requireOrder(orderHash);
        _requireStatus(order, EscrowStatus.Funded);

        if (
            msg.sender != order.merchant &&
            !hasRole(OPERATOR_ROLE, msg.sender)
        ) {
            revert UnauthorizedDeliverySubmitter(msg.sender);
        }
        if (block.timestamp > order.deliveryDeadline) {
            revert DeliveryDeadlinePassed(order.deliveryDeadline);
        }

        uint64 deliveredAt = uint64(block.timestamp);
        uint64 deadline = deliveredAt + order.reviewPeriod;
        order.status = EscrowStatus.Delivered;
        order.deliveryProofHash = deliveryProofHash;
        order.deliveredAt = deliveredAt;
        order.reviewDeadline = deadline;

        emit DeliveryProven(
            orderHash,
            deliveryProofHash,
            msg.sender,
            deadline
        );
    }

    /// @notice Buyer accepts the delivery and releases the escrow.
    function releaseEscrow(
        bytes32 orderHash
    ) external nonReentrant whenNotPaused {
        Order storage order = _requireOrder(orderHash);
        _requireBuyer(order);
        _requireStatus(order, EscrowStatus.Delivered);
        _release(orderHash, order, msg.sender);
    }

    /// @notice Anyone may trigger the deterministic release after buyer review.
    function releaseAfterReviewTimeout(
        bytes32 orderHash
    ) external nonReentrant whenNotPaused {
        Order storage order = _requireOrder(orderHash);
        _requireStatus(order, EscrowStatus.Delivered);
        if (block.timestamp <= order.reviewDeadline) {
            revert TimeoutNotReached(order.reviewDeadline);
        }
        _release(orderHash, order, msg.sender);
    }

    /// @notice Anyone may return funds to the buyer after missed delivery.
    function refundAfterDeliveryTimeout(
        bytes32 orderHash
    ) external nonReentrant whenNotPaused {
        Order storage order = _requireOrder(orderHash);
        _requireStatus(order, EscrowStatus.Funded);
        if (block.timestamp <= order.deliveryDeadline) {
            revert TimeoutNotReached(order.deliveryDeadline);
        }
        _refund(
            orderHash,
            order,
            DELIVERY_TIMEOUT_REASON,
            msg.sender
        );
    }

    function openDispute(
        bytes32 orderHash,
        bytes32 disputeHash
    ) external whenNotPaused {
        _requireHash(disputeHash);
        Order storage order = _requireOrder(orderHash);
        _requireBuyer(order);
        _requireStatus(order, EscrowStatus.Delivered);
        if (block.timestamp > order.reviewDeadline) {
            revert DisputeWindowClosed(order.reviewDeadline);
        }

        order.status = EscrowStatus.Disputed;
        order.disputeHash = disputeHash;
        emit DisputeOpened(orderHash, disputeHash, msg.sender);
    }

    /// @notice An operator resolves a dispute to either side with a proof hash.
    function resolveDispute(
        bytes32 orderHash,
        bool releaseToMerchant,
        bytes32 resolutionHash
    ) external onlyRole(OPERATOR_ROLE) nonReentrant whenNotPaused {
        _requireHash(resolutionHash);
        Order storage order = _requireOrder(orderHash);
        _requireStatus(order, EscrowStatus.Disputed);

        emit DisputeResolved(
            orderHash,
            releaseToMerchant,
            resolutionHash,
            msg.sender
        );
        if (releaseToMerchant) {
            _release(orderHash, order, msg.sender);
        } else {
            _refund(orderHash, order, resolutionHash, msg.sender);
        }
    }

    /// @notice During a pause, the admin can return an active escrow to its buyer.
    function emergencyRefund(
        bytes32 orderHash,
        bytes32 reasonHash
    ) external onlyRole(DEFAULT_ADMIN_ROLE) nonReentrant whenPaused {
        _requireHash(reasonHash);
        Order storage order = _requireOrder(orderHash);
        EscrowStatus status = order.status;
        if (
            status != EscrowStatus.Funded &&
            status != EscrowStatus.Delivered &&
            status != EscrowStatus.Disputed
        ) {
            revert InvalidStatus(EscrowStatus.Funded, status);
        }
        _refund(orderHash, order, reasonHash, msg.sender);
    }

    function setTokenAllowed(
        address token,
        bool allowed
    ) external onlyRole(TOKEN_MANAGER_ROLE) {
        if (token == address(0)) revert ZeroAddress();
        if (token.code.length == 0) revert InvalidToken(token);
        allowedTokens[token] = allowed;
        emit TokenAllowlistUpdated(token, allowed, msg.sender);
    }

    function setFeeBps(
        uint16 newFeeBps
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newFeeBps > MAX_FEE_BPS) {
            revert FeeAboveMaximum(newFeeBps);
        }
        uint16 previousFeeBps = feeBps;
        feeBps = newFeeBps;
        emit FeeUpdated(previousFeeBps, newFeeBps);
    }

    function setTreasury(
        address newTreasury
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newTreasury == address(0)) revert ZeroAddress();
        address previousTreasury = treasury;
        treasury = newTreasury;
        emit TreasuryUpdated(previousTreasury, newTreasury);
    }

    function setReviewPeriod(
        uint64 newReviewPeriod
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _validateReviewPeriod(newReviewPeriod);
        uint64 previousReviewPeriod = reviewPeriod;
        reviewPeriod = newReviewPeriod;
        emit ReviewPeriodUpdated(previousReviewPeriod, newReviewPeriod);
    }

    function getOrder(bytes32 orderHash) external view returns (Order memory) {
        return _requireOrder(orderHash);
    }

    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    function _release(
        bytes32 orderHash,
        Order storage order,
        address triggeredBy
    ) private {
        order.status = EscrowStatus.Released;
        lockedBalance[address(order.token)] -= order.amount;

        uint256 merchantAmount = order.amount - order.feeAmount;
        order.token.safeTransfer(order.merchant, merchantAmount);
        if (order.feeAmount != 0) {
            order.token.safeTransfer(treasury, order.feeAmount);
        }

        emit EscrowReleased(
            orderHash,
            order.merchant,
            merchantAmount,
            order.feeAmount,
            triggeredBy
        );
    }

    function _refund(
        bytes32 orderHash,
        Order storage order,
        bytes32 reasonHash,
        address triggeredBy
    ) private {
        order.status = EscrowStatus.Refunded;
        lockedBalance[address(order.token)] -= order.amount;
        order.token.safeTransfer(order.buyer, order.amount);

        emit EscrowRefunded(
            orderHash,
            order.buyer,
            order.amount,
            reasonHash,
            triggeredBy
        );
    }

    function _requireOrder(
        bytes32 orderHash
    ) private view returns (Order storage order) {
        _requireHash(orderHash);
        order = _orders[orderHash];
        if (order.status == EscrowStatus.None) {
            revert OrderNotFound(orderHash);
        }
    }

    function _requireStatus(
        Order storage order,
        EscrowStatus expected
    ) private view {
        if (order.status != expected) {
            revert InvalidStatus(expected, order.status);
        }
    }

    function _requireBuyer(Order storage order) private view {
        if (msg.sender != order.buyer) {
            revert UnauthorizedBuyer(msg.sender);
        }
    }

    function _validateReviewPeriod(uint64 value) private pure {
        if (value < MIN_REVIEW_PERIOD || value > MAX_REVIEW_PERIOD) {
            revert InvalidReviewPeriod(value);
        }
    }

    function _requireHash(bytes32 value) private pure {
        if (value == bytes32(0)) {
            revert EmptyHash();
        }
    }
}
