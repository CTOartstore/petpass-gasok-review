// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/// @title FDM Pet ID Registry
/// @notice Anchors typed proofs for FDM Pet ID records and short-lived,
///         scope-limited access grants for verified service providers.
/// @dev Raw RFID values, national registration numbers, guardian identifiers,
///      clinical notes, vaccination documents, and every other source record
///      MUST remain in the encrypted, access-controlled FDM off-chain store.
contract FdmPetIdRegistry is AccessControl, Pausable {
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");
    bytes32 public constant RECORD_ADMIN_ROLE =
        keccak256("RECORD_ADMIN_ROLE");
    bytes32 public constant CONSENT_MANAGER_ROLE =
        keccak256("CONSENT_MANAGER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    uint64 public constant MAX_ACCESS_DURATION = 30 days;

    // RecordType values 1 through 8. There is deliberately no unrestricted
    // "all data" bit: every access grant must enumerate a finite type subset.
    uint16 public constant SUPPORTED_SCOPE_MASK = 0x01FE;

    enum RecordType {
        Unset,
        PetIdentity,
        NationalRegistration,
        MedicalEncounter,
        Vaccination,
        Medication,
        HealthObservation,
        Allergy,
        PreventiveCare
    }

    enum RecordStatus {
        None,
        Active,
        Superseded,
        Revoked
    }

    enum AccessStatus {
        None,
        Active,
        Revoked
    }

    /// @dev The record contains only a proof hash and the minimum metadata
    ///      required to interpret it. It never contains source-record fields.
    struct RecordProof {
        bytes32 proofHash;
        RecordType recordType;
        address issuer;
        uint32 version;
        RecordStatus status;
    }

    /// @dev consentReceiptHash commits to the off-chain consent receipt.
    ///      The receipt itself, including any guardian data, stays off-chain.
    struct AccessGrant {
        bytes32 petIdCommitment;
        address grantee;
        uint16 scopeMask;
        uint64 expiresAt;
        bytes32 consentReceiptHash;
        AccessStatus status;
    }

    mapping(bytes32 proofId => bytes32 petIdCommitment)
        public proofPetIdCommitment;
    mapping(bytes32 proofId => uint32 version) public latestVersion;
    mapping(bytes32 proofId => mapping(uint32 version => RecordProof))
        private _proofs;
    mapping(bytes32 proofHash => bool used) public proofHashUsed;
    mapping(bytes32 petIdCommitment => bytes32 proofId)
        public identityProofId;

    mapping(bytes32 grantId => AccessGrant) private _grants;
    mapping(bytes32 consentReceiptHash => bool used)
        public consentReceiptHashUsed;

    event RecordProofRegistered(
        bytes32 indexed petIdCommitment,
        bytes32 indexed proofId,
        bytes32 indexed proofHash,
        RecordType recordType,
        address issuer,
        uint32 version
    );
    event RecordProofUpdated(
        bytes32 indexed proofId,
        bytes32 indexed previousProofHash,
        bytes32 indexed newProofHash,
        RecordType recordType,
        address issuer,
        uint32 previousVersion,
        uint32 newVersion
    );
    event RecordProofRevoked(
        bytes32 indexed proofId,
        bytes32 indexed proofHash,
        RecordType recordType,
        address issuer,
        uint32 version,
        address indexed revokedBy
    );
    event AccessGranted(
        bytes32 indexed grantId,
        bytes32 indexed petIdCommitment,
        address indexed grantee,
        uint16 scopeMask,
        uint64 expiresAt,
        bytes32 consentReceiptHash,
        address consentManager
    );
    event AccessRevoked(
        bytes32 indexed grantId,
        bytes32 indexed petIdCommitment,
        address indexed grantee,
        address consentManager
    );

    error ZeroAddress();
    error EmptyHash();
    error InvalidRecordType();
    error ProofAlreadyExists(bytes32 proofId);
    error ProofNotFound(bytes32 proofId);
    error ProofVersionNotFound(bytes32 proofId, uint32 version);
    error ProofAlreadyRevoked(bytes32 proofId);
    error ProofHashAlreadyUsed(bytes32 proofHash);
    error PetIdentityAlreadyRegistered(bytes32 petIdCommitment);
    error PetIdNotFound(bytes32 petIdCommitment);
    error UnauthorizedIssuer(address caller, address expectedIssuer);
    error InvalidScopeMask(uint16 scopeMask);
    error InvalidGrantExpiry(uint64 expiresAt);
    error GrantAlreadyExists(bytes32 grantId);
    error GrantNotFound(bytes32 grantId);
    error GrantAlreadyRevoked(bytes32 grantId);
    error ConsentReceiptAlreadyUsed(bytes32 consentReceiptHash);

    constructor(address admin, address initialOperator) {
        if (admin == address(0) || initialOperator == address(0)) {
            revert ZeroAddress();
        }

        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ISSUER_ROLE, initialOperator);
        _grantRole(RECORD_ADMIN_ROLE, initialOperator);
        _grantRole(CONSENT_MANAGER_ROLE, initialOperator);
        _grantRole(PAUSER_ROLE, admin);
    }

    /// @notice Registers one versioned proof for a blinded FDM Pet ID record.
    /// @dev proofId and petIdCommitment must be unlinkable commitments generated
    ///      by the FDM backend, not raw or directly hashed identifiers.
    function registerProof(
        bytes32 petIdCommitment,
        bytes32 proofId,
        bytes32 proofHash,
        RecordType recordType
    ) external onlyRole(ISSUER_ROLE) whenNotPaused {
        _requireHash(petIdCommitment);
        _requireHash(proofId);
        _requireHash(proofHash);
        _requireRecordType(recordType);

        if (latestVersion[proofId] != 0) {
            revert ProofAlreadyExists(proofId);
        }
        if (proofHashUsed[proofHash]) {
            revert ProofHashAlreadyUsed(proofHash);
        }

        if (recordType == RecordType.PetIdentity) {
            if (identityProofId[petIdCommitment] != bytes32(0)) {
                revert PetIdentityAlreadyRegistered(petIdCommitment);
            }
            identityProofId[petIdCommitment] = proofId;
        } else {
            _requireActivePetId(petIdCommitment);
        }

        uint32 version = 1;
        proofPetIdCommitment[proofId] = petIdCommitment;
        latestVersion[proofId] = version;
        proofHashUsed[proofHash] = true;
        _proofs[proofId][version] = RecordProof({
            proofHash: proofHash,
            recordType: recordType,
            issuer: msg.sender,
            version: version,
            status: RecordStatus.Active
        });

        emit RecordProofRegistered(
            petIdCommitment,
            proofId,
            proofHash,
            recordType,
            msg.sender,
            version
        );
    }

    /// @notice Appends a corrected proof version without deleting history.
    /// @dev Only the original issuer can update its record. A different provider
    ///      must create a separate proof so provenance remains unambiguous.
    function updateProof(
        bytes32 proofId,
        bytes32 newProofHash
    ) external onlyRole(ISSUER_ROLE) whenNotPaused {
        _requireHash(proofId);
        _requireHash(newProofHash);

        uint32 previousVersion = latestVersion[proofId];
        if (previousVersion == 0) {
            revert ProofNotFound(proofId);
        }

        RecordProof storage previousProof = _proofs[proofId][previousVersion];
        if (previousProof.status == RecordStatus.Revoked) {
            revert ProofAlreadyRevoked(proofId);
        }
        if (msg.sender != previousProof.issuer) {
            revert UnauthorizedIssuer(msg.sender, previousProof.issuer);
        }
        if (proofHashUsed[newProofHash]) {
            revert ProofHashAlreadyUsed(newProofHash);
        }

        previousProof.status = RecordStatus.Superseded;
        uint32 newVersion = previousVersion + 1;
        latestVersion[proofId] = newVersion;
        proofHashUsed[newProofHash] = true;
        _proofs[proofId][newVersion] = RecordProof({
            proofHash: newProofHash,
            recordType: previousProof.recordType,
            issuer: previousProof.issuer,
            version: newVersion,
            status: RecordStatus.Active
        });

        emit RecordProofUpdated(
            proofId,
            previousProof.proofHash,
            newProofHash,
            previousProof.recordType,
            previousProof.issuer,
            previousVersion,
            newVersion
        );
    }

    /// @notice Marks the current version revoked without exposing a reason.
    function revokeProof(
        bytes32 proofId
    ) external onlyRole(RECORD_ADMIN_ROLE) whenNotPaused {
        _requireHash(proofId);
        uint32 version = latestVersion[proofId];
        if (version == 0) {
            revert ProofNotFound(proofId);
        }

        RecordProof storage proof = _proofs[proofId][version];
        if (proof.status == RecordStatus.Revoked) {
            revert ProofAlreadyRevoked(proofId);
        }
        proof.status = RecordStatus.Revoked;

        emit RecordProofRevoked(
            proofId,
            proof.proofHash,
            proof.recordType,
            proof.issuer,
            version,
            msg.sender
        );
    }

    /// @notice Anchors a guardian-approved, short-lived provider capability.
    /// @dev Guardian authentication and consent capture happen in the FDM app.
    ///      Only a salted receipt commitment is supplied to this contract.
    function grantAccess(
        bytes32 grantId,
        bytes32 petIdCommitment,
        address grantee,
        uint16 scopeMask,
        uint64 expiresAt,
        bytes32 consentReceiptHash
    ) external onlyRole(CONSENT_MANAGER_ROLE) whenNotPaused {
        _requireHash(grantId);
        _requireHash(petIdCommitment);
        _requireHash(consentReceiptHash);
        if (grantee == address(0)) revert ZeroAddress();
        _requireActivePetId(petIdCommitment);

        if (_grants[grantId].status != AccessStatus.None) {
            revert GrantAlreadyExists(grantId);
        }
        if (
            scopeMask == 0 ||
            (scopeMask & ~SUPPORTED_SCOPE_MASK) != 0
        ) {
            revert InvalidScopeMask(scopeMask);
        }

        uint256 timestamp = block.timestamp;
        if (
            expiresAt <= timestamp ||
            expiresAt > timestamp + MAX_ACCESS_DURATION
        ) {
            revert InvalidGrantExpiry(expiresAt);
        }
        if (consentReceiptHashUsed[consentReceiptHash]) {
            revert ConsentReceiptAlreadyUsed(consentReceiptHash);
        }

        consentReceiptHashUsed[consentReceiptHash] = true;
        _grants[grantId] = AccessGrant({
            petIdCommitment: petIdCommitment,
            grantee: grantee,
            scopeMask: scopeMask,
            expiresAt: expiresAt,
            consentReceiptHash: consentReceiptHash,
            status: AccessStatus.Active
        });

        emit AccessGranted(
            grantId,
            petIdCommitment,
            grantee,
            scopeMask,
            expiresAt,
            consentReceiptHash,
            msg.sender
        );
    }

    /// @notice Revokes a capability before its scheduled expiry.
    function revokeAccess(
        bytes32 grantId
    ) external onlyRole(CONSENT_MANAGER_ROLE) whenNotPaused {
        _requireHash(grantId);
        AccessGrant storage grant = _grants[grantId];
        if (grant.status == AccessStatus.None) {
            revert GrantNotFound(grantId);
        }
        if (grant.status == AccessStatus.Revoked) {
            revert GrantAlreadyRevoked(grantId);
        }
        grant.status = AccessStatus.Revoked;

        emit AccessRevoked(
            grantId,
            grant.petIdCommitment,
            grant.grantee,
            msg.sender
        );
    }

    /// @notice Allows the granted provider to compare one off-chain record with
    ///         one authorized on-chain proof.
    /// @dev A true result does not disclose or retrieve the source record. FDM's
    ///      off-chain API must separately enforce the same grant and audit access.
    function verifyProofWithAccess(
        bytes32 grantId,
        bytes32 proofId,
        uint32 version,
        bytes32 expectedProofHash
    ) external view returns (bool) {
        if (expectedProofHash == bytes32(0)) return false;

        AccessGrant memory grant = _grants[grantId];
        if (
            paused() ||
            grant.status != AccessStatus.Active ||
            grant.grantee != msg.sender ||
            grant.expiresAt <= block.timestamp ||
            proofPetIdCommitment[proofId] != grant.petIdCommitment ||
            !_hasActivePetId(grant.petIdCommitment)
        ) {
            return false;
        }

        uint32 latest = latestVersion[proofId];
        if (version == 0 || version > latest) return false;

        RecordProof memory proof = _proofs[proofId][version];
        if (
            proof.status == RecordStatus.None ||
            proof.status == RecordStatus.Revoked ||
            proof.proofHash != expectedProofHash
        ) {
            return false;
        }

        return (grant.scopeMask & scopeFor(proof.recordType)) != 0;
    }

    function getProof(
        bytes32 proofId,
        uint32 version
    ) external view returns (RecordProof memory) {
        _requireHash(proofId);
        if (
            version == 0 ||
            version > latestVersion[proofId]
        ) {
            revert ProofVersionNotFound(proofId, version);
        }
        return _proofs[proofId][version];
    }

    function getLatestProof(
        bytes32 proofId
    ) external view returns (RecordProof memory) {
        _requireHash(proofId);
        uint32 version = latestVersion[proofId];
        if (version == 0) {
            revert ProofNotFound(proofId);
        }
        return _proofs[proofId][version];
    }

    function getGrant(
        bytes32 grantId
    ) external view returns (AccessGrant memory) {
        _requireHash(grantId);
        AccessGrant memory grant = _grants[grantId];
        if (grant.status == AccessStatus.None) {
            revert GrantNotFound(grantId);
        }
        return grant;
    }

    function isAccessActive(bytes32 grantId) external view returns (bool) {
        AccessGrant memory grant = _grants[grantId];
        return
            !paused() &&
            grant.status == AccessStatus.Active &&
            grant.expiresAt > block.timestamp &&
            _hasActivePetId(grant.petIdCommitment);
    }

    function scopeFor(
        RecordType recordType
    ) public pure returns (uint16) {
        _requireRecordType(recordType);
        return uint16(1) << uint8(recordType);
    }

    function petIdExists(
        bytes32 petIdCommitment
    ) external view returns (bool) {
        return _hasActivePetId(petIdCommitment);
    }

    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    function _requireActivePetId(bytes32 petIdCommitment) private view {
        if (!_hasActivePetId(petIdCommitment)) {
            revert PetIdNotFound(petIdCommitment);
        }
    }

    function _hasActivePetId(
        bytes32 petIdCommitment
    ) private view returns (bool) {
        bytes32 proofId = identityProofId[petIdCommitment];
        if (proofId == bytes32(0)) return false;
        uint32 version = latestVersion[proofId];
        return
            version != 0 &&
            _proofs[proofId][version].status == RecordStatus.Active;
    }

    function _requireRecordType(RecordType recordType) private pure {
        if (recordType == RecordType.Unset) {
            revert InvalidRecordType();
        }
    }

    function _requireHash(bytes32 value) private pure {
        if (value == bytes32(0)) {
            revert EmptyHash();
        }
    }
}
