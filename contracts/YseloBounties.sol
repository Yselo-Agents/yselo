// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IERC20 {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

/// @title Yselo fix bounties
/// @notice Sponsors lock ETH against a post-quantum fix in an open-source package. A solver claims the bounty by
///         staking $YSELO and linking a pull request. The attester reads the pull request on GitHub and records
///         one verdict per claim:
///           Merged   - the solver receives the bounty (minus a 5% fee to the fee sink) and the stake back
///           Rejected - the stake goes back, the bounty stays open
///           Spam     - the stake is sent to 0x…dEaD
///         Merged fixes lower the stake a solver needs for the next claim; spam verdicts raise it.
///         A claim left without a verdict for 30 days can be withdrawn by the solver, and a sponsor can take the
///         ETH back once the bounty deadline passes without a merged fix.
contract YseloBounties {
    enum BountyStatus { None, Open, Paid, Refunded }
    enum ClaimStatus { None, Active, Merged, Rejected, Spam, Withdrawn }

    struct Bounty {
        address sponsor;
        uint96 amount;
        uint40 deadline;
        BountyStatus status;
        string target;
    }

    struct Claim {
        uint64 bountyId;
        address solver;
        uint96 stake;
        uint40 openedAt;
        ClaimStatus status;
    }

    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant FEE_BPS = 500;
    uint256 public constant BPS = 10_000;
    uint256 public constant CLAIM_TTL = 30 days;
    uint256 public constant MIN_DURATION = 7 days;
    uint256 public constant MAX_DURATION = 180 days;
    uint256 public constant MIN_BOUNTY = 0.001 ether;

    address public immutable feeSink;
    uint256 public immutable baseStake;
    IERC20 public stakeToken;
    address public attester;

    Bounty[] internal _bounties;
    Claim[] internal _claims;
    mapping(address => uint32) public merged;
    mapping(address => uint32) public spam;
    mapping(uint256 => mapping(address => bool)) public hasActiveClaim;

    uint256 public totalPaid;
    uint256 public totalFees;
    uint256 public totalSlashed;
    bool private _locked;

    event TokenBound(address indexed token);
    event AttesterChanged(address indexed previous, address indexed next);
    event BountyFunded(uint256 indexed id, address indexed sponsor, uint256 amount, uint256 deadline, string target);
    event BountyRefunded(uint256 indexed id, uint256 amount);
    event Claimed(uint256 indexed claimId, uint256 indexed bountyId, address indexed solver, uint256 stake, string pullRequest);
    event Resolved(uint256 indexed claimId, uint256 indexed bountyId, address indexed solver, ClaimStatus verdict, string evidence);
    event StakeWithdrawn(uint256 indexed claimId, address indexed solver, uint256 stake);

    modifier onlyAttester() {
        require(msg.sender == attester, "not attester");
        _;
    }

    modifier nonReentrant() {
        require(!_locked, "busy");
        _locked = true;
        _;
        _locked = false;
    }

    constructor(address attester_, address feeSink_, uint256 baseStake_) {
        require(attester_ != address(0) && feeSink_ != address(0), "zero address");
        require(baseStake_ > 0 && baseStake_ < type(uint96).max / 4, "bad stake");
        attester = attester_;
        feeSink = feeSink_;
        baseStake = baseStake_;
        emit AttesterChanged(address(0), attester_);
    }

    /// @notice Sets the stake token once, after the token exists.
    function bindToken(address token) external onlyAttester {
        require(address(stakeToken) == address(0), "already bound");
        require(token.code.length > 0, "not a contract");
        stakeToken = IERC20(token);
        emit TokenBound(token);
    }

    function setAttester(address next) external onlyAttester {
        require(next != address(0), "zero address");
        emit AttesterChanged(attester, next);
        attester = next;
    }

    /// @notice Locks msg.value as a bounty for `target` (for example "npm:jsonwebtoken#sig-node").
    function fund(string calldata target, uint256 duration) external payable returns (uint256 id) {
        require(msg.value >= MIN_BOUNTY && msg.value <= type(uint96).max, "bad amount");
        require(duration >= MIN_DURATION && duration <= MAX_DURATION, "bad duration");
        uint256 len = bytes(target).length;
        require(len > 0 && len <= 200, "bad target");
        id = _bounties.length;
        uint40 deadline = uint40(block.timestamp + duration);
        _bounties.push(Bounty(msg.sender, uint96(msg.value), deadline, BountyStatus.Open, target));
        emit BountyFunded(id, msg.sender, msg.value, deadline, target);
    }

    /// @notice Returns the ETH to the sponsor after the deadline if no fix was merged.
    function refund(uint256 id) external nonReentrant {
        Bounty storage b = _bounty(id);
        require(b.status == BountyStatus.Open, "not open");
        require(block.timestamp > b.deadline, "before deadline");
        b.status = BountyStatus.Refunded;
        emit BountyRefunded(id, b.amount);
        _sendEth(b.sponsor, b.amount);
    }

    /// @notice $YSELO a solver must stake for the next claim.
    function stakeFor(address solver) public view returns (uint256) {
        uint256 discount = uint256(merged[solver]) * 10;
        uint256 pct = discount >= 75 ? 25 : 100 - discount;
        uint256 penalty = 100 + uint256(spam[solver]) * 50;
        return (baseStake * pct * penalty) / 10_000;
    }

    /// @notice Stakes $YSELO and links `pullRequest` to an open bounty. Needs a prior approve().
    function claim(uint256 bountyId, string calldata pullRequest) external nonReentrant returns (uint256 claimId) {
        require(address(stakeToken) != address(0), "token not bound");
        Bounty storage b = _bounty(bountyId);
        require(b.status == BountyStatus.Open && block.timestamp <= b.deadline, "not open");
        require(!hasActiveClaim[bountyId][msg.sender], "already claimed");
        uint256 len = bytes(pullRequest).length;
        require(len > 0 && len <= 200, "bad pull request");

        uint256 stake = stakeFor(msg.sender);
        claimId = _claims.length;
        _claims.push(Claim(uint64(bountyId), msg.sender, uint96(stake), uint40(block.timestamp), ClaimStatus.Active));
        hasActiveClaim[bountyId][msg.sender] = true;
        emit Claimed(claimId, bountyId, msg.sender, stake, pullRequest);
        _pullToken(msg.sender, stake);
    }

    /// @notice Records the verdict for an active claim. `evidence` is the GitHub URL the verdict was read from.
    function resolve(uint256 claimId, ClaimStatus verdict, string calldata evidence) external onlyAttester nonReentrant {
        Claim storage c = _claim(claimId);
        require(c.status == ClaimStatus.Active, "not active");
        require(verdict == ClaimStatus.Merged || verdict == ClaimStatus.Rejected || verdict == ClaimStatus.Spam, "bad verdict");
        Bounty storage b = _bounties[c.bountyId];
        c.status = verdict;
        hasActiveClaim[c.bountyId][c.solver] = false;
        emit Resolved(claimId, c.bountyId, c.solver, verdict, evidence);

        if (verdict == ClaimStatus.Spam) {
            spam[c.solver] += 1;
            totalSlashed += c.stake;
            _sendToken(DEAD, c.stake);
            return;
        }
        _sendToken(c.solver, c.stake);
        if (verdict == ClaimStatus.Rejected) return;

        require(b.status == BountyStatus.Open, "bounty closed");
        b.status = BountyStatus.Paid;
        merged[c.solver] += 1;
        uint256 fee = (uint256(b.amount) * FEE_BPS) / BPS;
        totalFees += fee;
        totalPaid += b.amount - fee;
        _sendEth(feeSink, fee);
        _sendEth(c.solver, b.amount - fee);
    }

    /// @notice Returns the stake when the claim has waited 30 days for a verdict, or the bounty is no longer open.
    function withdrawStake(uint256 claimId) external nonReentrant {
        Claim storage c = _claim(claimId);
        require(c.solver == msg.sender, "not solver");
        require(c.status == ClaimStatus.Active, "not active");
        require(
            block.timestamp >= uint256(c.openedAt) + CLAIM_TTL || _bounties[c.bountyId].status != BountyStatus.Open,
            "verdict pending"
        );
        c.status = ClaimStatus.Withdrawn;
        hasActiveClaim[c.bountyId][msg.sender] = false;
        emit StakeWithdrawn(claimId, msg.sender, c.stake);
        _sendToken(msg.sender, c.stake);
    }

    function bountyCount() external view returns (uint256) {
        return _bounties.length;
    }

    function claimCount() external view returns (uint256) {
        return _claims.length;
    }

    function getBounty(uint256 id) external view returns (Bounty memory) {
        return _bounty(id);
    }

    function getClaim(uint256 id) external view returns (Claim memory) {
        return _claim(id);
    }

    function _bounty(uint256 id) internal view returns (Bounty storage) {
        require(id < _bounties.length, "no bounty");
        return _bounties[id];
    }

    function _claim(uint256 id) internal view returns (Claim storage) {
        require(id < _claims.length, "no claim");
        return _claims[id];
    }

    function _sendEth(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount}("");
        require(ok, "eth transfer failed");
    }

    function _pullToken(address from, uint256 amount) private {
        (bool ok, bytes memory ret) =
            address(stakeToken).call(abi.encodeCall(IERC20.transferFrom, (from, address(this), amount)));
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "stake transfer failed");
    }

    function _sendToken(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok, bytes memory ret) = address(stakeToken).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "token transfer failed");
    }
}
