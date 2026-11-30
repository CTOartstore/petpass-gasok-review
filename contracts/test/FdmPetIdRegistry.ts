import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();

const hash = (value: string) => ethers.keccak256(ethers.toUtf8Bytes(value));
const DAY = 24 * 60 * 60;

enum RecordType {
  Unset,
  PetIdentity,
  NationalRegistration,
  MedicalEncounter,
  Vaccination,
  Medication,
  HealthObservation,
  Allergy,
  PreventiveCare,
}

enum RecordStatus {
  None,
  Active,
  Superseded,
  Revoked,
}

enum AccessStatus {
  None,
  Active,
  Revoked,
}

describe("FdmPetIdRegistry", function () {
  async function deployFixture() {
    const [
      admin,
      operator,
      secondIssuer,
      hospital,
      otherHospital,
      outsider,
    ] = await ethers.getSigners();
    const registry = await ethers.deployContract("FdmPetIdRegistry", [
      admin.address,
      operator.address,
    ]);
    await registry.waitForDeployment();

    return {
      admin,
      operator,
      secondIssuer,
      hospital,
      otherHospital,
      outsider,
      registry,
    };
  }

  async function registerPetId(
    fixture: Awaited<ReturnType<typeof deployFixture>>,
    label = "pet-1",
  ) {
    const petIdCommitment = hash(`fdm-pet-id-hmac:${label}`);
    const identityProofId = hash(`identity-proof-id:${label}`);
    const identityProofHash = hash(`identity-canonical-cbor:${label}:v1:salt`);
    await fixture.registry
      .connect(fixture.operator)
      .registerProof(
        petIdCommitment,
        identityProofId,
        identityProofHash,
        RecordType.PetIdentity,
      );
    return { petIdCommitment, identityProofId, identityProofHash };
  }

  async function registerMedicalProof(
    fixture: Awaited<ReturnType<typeof deployFixture>>,
    label = "visit-1",
  ) {
    const pet = await registerPetId(fixture, label);
    const proofId = hash(`medical-proof-id:${label}`);
    const proofHash = hash(`encrypted-medical-record-commitment:${label}:v1`);
    await fixture.registry
      .connect(fixture.operator)
      .registerProof(
        pet.petIdCommitment,
        proofId,
        proofHash,
        RecordType.MedicalEncounter,
      );
    return { ...pet, proofId, proofHash };
  }

  function typeScope(...recordTypes: RecordType[]): number {
    return recordTypes.reduce((mask, recordType) => mask | (1 << recordType), 0);
  }

  it("assigns separated record, consent, and pause roles", async function () {
    const { admin, operator, registry } =
      await networkHelpers.loadFixture(deployFixture);

    expect(
      await registry.hasRole(await registry.DEFAULT_ADMIN_ROLE(), admin.address),
    ).to.equal(true);
    expect(
      await registry.hasRole(await registry.ISSUER_ROLE(), operator.address),
    ).to.equal(true);
    expect(
      await registry.hasRole(
        await registry.RECORD_ADMIN_ROLE(),
        operator.address,
      ),
    ).to.equal(true);
    expect(
      await registry.hasRole(
        await registry.CONSENT_MANAGER_ROLE(),
        operator.address,
      ),
    ).to.equal(true);
    expect(
      await registry.hasRole(await registry.PAUSER_ROLE(), admin.address),
    ).to.equal(true);
  });

  it("rejects zero-address deployment and unauthorized record issuance", async function () {
    const { admin, operator, outsider, registry } =
      await networkHelpers.loadFixture(deployFixture);

    await expect(
      ethers.deployContract("FdmPetIdRegistry", [
        ethers.ZeroAddress,
        operator.address,
      ]),
    ).to.be.revertedWithCustomError(registry, "ZeroAddress");
    await expect(
      ethers.deployContract("FdmPetIdRegistry", [
        admin.address,
        ethers.ZeroAddress,
      ]),
    ).to.be.revertedWithCustomError(registry, "ZeroAddress");
    await expect(
      registry
        .connect(outsider)
        .registerProof(
          hash("pet"),
          hash("proof"),
          hash("record"),
          RecordType.PetIdentity,
        ),
    ).to.be.revertedWithCustomError(
      registry,
      "AccessControlUnauthorizedAccount",
    );
  });

  it("anchors a Pet ID root using only blinded identifiers and typed proof metadata", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { petIdCommitment, identityProofId, identityProofHash } =
      await registerPetId(fixture);
    const proof = await fixture.registry.getLatestProof(identityProofId);

    expect(proof.proofHash).to.equal(identityProofHash);
    expect(proof.recordType).to.equal(RecordType.PetIdentity);
    expect(proof.issuer).to.equal(fixture.operator.address);
    expect(proof.version).to.equal(1);
    expect(proof.status).to.equal(RecordStatus.Active);
    expect(
      await fixture.registry.identityProofId(petIdCommitment),
    ).to.equal(identityProofId);
    expect(await fixture.registry.petIdExists(petIdCommitment)).to.equal(true);
  });

  it("requires an active Pet ID root before medical, vaccination, or health proofs", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const unknownPet = hash("unknown-pet-commitment");

    await expect(
      fixture.registry
        .connect(fixture.operator)
        .registerProof(
          unknownPet,
          hash("medical-proof"),
          hash("medical-record"),
          RecordType.MedicalEncounter,
        ),
    )
      .to.be.revertedWithCustomError(fixture.registry, "PetIdNotFound")
      .withArgs(unknownPet);
  });

  it("records distinct typed proofs for registration, treatment, vaccination, and health data", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { petIdCommitment } = await registerPetId(fixture);
    const records = [
      ["registration", RecordType.NationalRegistration],
      ["medical", RecordType.MedicalEncounter],
      ["vaccination", RecordType.Vaccination],
      ["health", RecordType.HealthObservation],
    ] as const;

    for (const [label, recordType] of records) {
      const proofId = hash(`${label}:proof-id`);
      const proofHash = hash(`${label}:canonical-cbor:v1:nonce`);
      await fixture.registry
        .connect(fixture.operator)
        .registerProof(petIdCommitment, proofId, proofHash, recordType);
      const proof = await fixture.registry.getLatestProof(proofId);
      expect(proof.proofHash).to.equal(proofHash);
      expect(proof.recordType).to.equal(recordType);
      expect(proof.issuer).to.equal(fixture.operator.address);
      expect(proof.version).to.equal(1);
      expect(proof.status).to.equal(RecordStatus.Active);
    }
  });

  it("rejects raw-empty placeholders, duplicate IDs, duplicate Pet IDs, and reused hashes", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const pet = await registerPetId(fixture);

    await expect(
      fixture.registry
        .connect(fixture.operator)
        .registerProof(
          ethers.ZeroHash,
          hash("proof-a"),
          hash("record-a"),
          RecordType.PetIdentity,
        ),
    ).to.be.revertedWithCustomError(fixture.registry, "EmptyHash");
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .registerProof(
          hash("pet-a"),
          ethers.ZeroHash,
          hash("record-a"),
          RecordType.PetIdentity,
        ),
    ).to.be.revertedWithCustomError(fixture.registry, "EmptyHash");
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .registerProof(
          hash("pet-a"),
          hash("proof-a"),
          ethers.ZeroHash,
          RecordType.PetIdentity,
        ),
    ).to.be.revertedWithCustomError(fixture.registry, "EmptyHash");
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .registerProof(
          hash("pet-a"),
          hash("proof-a"),
          hash("record-a"),
          RecordType.Unset,
        ),
    ).to.be.revertedWithCustomError(fixture.registry, "InvalidRecordType");

    await expect(
      fixture.registry
        .connect(fixture.operator)
        .registerProof(
          pet.petIdCommitment,
          hash("second-identity"),
          hash("second-identity-record"),
          RecordType.PetIdentity,
        ),
    )
      .to.be.revertedWithCustomError(
        fixture.registry,
        "PetIdentityAlreadyRegistered",
      )
      .withArgs(pet.petIdCommitment);

    await expect(
      fixture.registry
        .connect(fixture.operator)
        .registerProof(
          pet.petIdCommitment,
          pet.identityProofId,
          hash("replacement"),
          RecordType.Vaccination,
        ),
    )
      .to.be.revertedWithCustomError(fixture.registry, "ProofAlreadyExists")
      .withArgs(pet.identityProofId);

    await expect(
      fixture.registry
        .connect(fixture.operator)
        .registerProof(
          pet.petIdCommitment,
          hash("other-proof"),
          pet.identityProofHash,
          RecordType.Vaccination,
        ),
    )
      .to.be.revertedWithCustomError(fixture.registry, "ProofHashAlreadyUsed")
      .withArgs(pet.identityProofHash);
  });

  it("keeps immutable version history and only lets the original issuer update", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { proofId, proofHash } = await registerMedicalProof(fixture);
    const newHash = hash("corrected-medical-record:v2:nonce");
    await fixture.registry
      .connect(fixture.admin)
      .grantRole(await fixture.registry.ISSUER_ROLE(), fixture.secondIssuer);

    await expect(
      fixture.registry
        .connect(fixture.secondIssuer)
        .updateProof(proofId, newHash),
    )
      .to.be.revertedWithCustomError(fixture.registry, "UnauthorizedIssuer")
      .withArgs(fixture.secondIssuer.address, fixture.operator.address);

    await fixture.registry
      .connect(fixture.operator)
      .updateProof(proofId, newHash);

    const v1 = await fixture.registry.getProof(proofId, 1);
    const v2 = await fixture.registry.getProof(proofId, 2);
    expect(v1.proofHash).to.equal(proofHash);
    expect(v1.status).to.equal(RecordStatus.Superseded);
    expect(v2.proofHash).to.equal(newHash);
    expect(v2.recordType).to.equal(RecordType.MedicalEncounter);
    expect(v2.issuer).to.equal(fixture.operator.address);
    expect(v2.version).to.equal(2);
    expect(v2.status).to.equal(RecordStatus.Active);
    expect(await fixture.registry.proofHashUsed(proofHash)).to.equal(true);
    expect(await fixture.registry.proofHashUsed(newHash)).to.equal(true);
  });

  it("rejects unknown updates, reused update hashes, and invalid proof lookups", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { proofId, proofHash } = await registerMedicalProof(fixture);
    const unknownProof = hash("unknown-proof");

    await expect(
      fixture.registry
        .connect(fixture.operator)
        .updateProof(unknownProof, hash("new-proof")),
    )
      .to.be.revertedWithCustomError(fixture.registry, "ProofNotFound")
      .withArgs(unknownProof);
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .updateProof(proofId, proofHash),
    )
      .to.be.revertedWithCustomError(fixture.registry, "ProofHashAlreadyUsed")
      .withArgs(proofHash);
    await expect(fixture.registry.getProof(proofId, 0))
      .to.be.revertedWithCustomError(
        fixture.registry,
        "ProofVersionNotFound",
      )
      .withArgs(proofId, 0);
    await expect(fixture.registry.getProof(proofId, 2))
      .to.be.revertedWithCustomError(
        fixture.registry,
        "ProofVersionNotFound",
      )
      .withArgs(proofId, 2);
    await expect(fixture.registry.getLatestProof(unknownProof))
      .to.be.revertedWithCustomError(fixture.registry, "ProofNotFound")
      .withArgs(unknownProof);
  });

  it("revokes the current proof under a distinct record-admin role", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { proofId, proofHash } = await registerMedicalProof(fixture);

    await expect(
      fixture.registry.connect(fixture.outsider).revokeProof(proofId),
    ).to.be.revertedWithCustomError(
      fixture.registry,
      "AccessControlUnauthorizedAccount",
    );

    const tx = await fixture.registry
      .connect(fixture.operator)
      .revokeProof(proofId);
    await expect(tx)
      .to.emit(fixture.registry, "RecordProofRevoked")
      .withArgs(
        proofId,
        proofHash,
        RecordType.MedicalEncounter,
        fixture.operator.address,
        1,
        fixture.operator.address,
      );
    expect((await fixture.registry.getLatestProof(proofId)).status).to.equal(
      RecordStatus.Revoked,
    );
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .updateProof(proofId, hash("post-revocation")),
    )
      .to.be.revertedWithCustomError(fixture.registry, "ProofAlreadyRevoked")
      .withArgs(proofId);

    await expect(
      fixture.registry.connect(fixture.operator).revokeProof(proofId),
    )
      .to.be.revertedWithCustomError(fixture.registry, "ProofAlreadyRevoked")
      .withArgs(proofId);
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .revokeProof(hash("missing-proof")),
    )
      .to.be.revertedWithCustomError(fixture.registry, "ProofNotFound")
      .withArgs(hash("missing-proof"));
  });

  it("creates a guardian-consent grant with explicit types and a bounded expiry", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { petIdCommitment } = await registerPetId(fixture);
    const now = await networkHelpers.time.latest();
    const grantId = hash("grant:pet:hospital:nonce");
    const consentReceiptHash = hash("guardian-consent-receipt:cbor:nonce");
    const scopeMask = typeScope(
      RecordType.MedicalEncounter,
      RecordType.Vaccination,
    );
    const expiresAt = BigInt(now + 3 * DAY);

    const tx = await fixture.registry
      .connect(fixture.operator)
      .grantAccess(
        grantId,
        petIdCommitment,
        fixture.hospital.address,
        scopeMask,
        expiresAt,
        consentReceiptHash,
      );
    const grant = await fixture.registry.getGrant(grantId);

    await expect(tx)
      .to.emit(fixture.registry, "AccessGranted")
      .withArgs(
        grantId,
        petIdCommitment,
        fixture.hospital.address,
        scopeMask,
        expiresAt,
        consentReceiptHash,
        fixture.operator.address,
      );
    expect(grant.petIdCommitment).to.equal(petIdCommitment);
    expect(grant.grantee).to.equal(fixture.hospital.address);
    expect(grant.scopeMask).to.equal(scopeMask);
    expect(grant.expiresAt).to.equal(expiresAt);
    expect(grant.consentReceiptHash).to.equal(consentReceiptHash);
    expect(grant.status).to.equal(AccessStatus.Active);
    expect(await fixture.registry.isAccessActive(grantId)).to.equal(true);
  });

  it("rejects zero, unsupported, expired, overlong, duplicate, and replayed grants", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { petIdCommitment } = await registerPetId(fixture);
    const now = await networkHelpers.time.latest();
    const receipt = hash("consent-receipt");
    const scope = typeScope(RecordType.MedicalEncounter);

    await expect(
      fixture.registry
        .connect(fixture.operator)
        .grantAccess(
          hash("zero-scope"),
          petIdCommitment,
          fixture.hospital.address,
          0,
          BigInt(now + DAY),
          receipt,
        ),
    )
      .to.be.revertedWithCustomError(fixture.registry, "InvalidScopeMask")
      .withArgs(0);
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .grantAccess(
          hash("unsupported-scope"),
          petIdCommitment,
          fixture.hospital.address,
          1,
          BigInt(now + DAY),
          receipt,
        ),
    )
      .to.be.revertedWithCustomError(fixture.registry, "InvalidScopeMask")
      .withArgs(1);
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .grantAccess(
          hash("expired"),
          petIdCommitment,
          fixture.hospital.address,
          scope,
          BigInt(now),
          receipt,
        ),
    ).to.be.revertedWithCustomError(
      fixture.registry,
      "InvalidGrantExpiry",
    );
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .grantAccess(
          hash("overlong"),
          petIdCommitment,
          fixture.hospital.address,
          scope,
          BigInt(now + 31 * DAY),
          receipt,
        ),
    ).to.be.revertedWithCustomError(
      fixture.registry,
      "InvalidGrantExpiry",
    );

    const grantId = hash("valid-grant");
    await fixture.registry
      .connect(fixture.operator)
      .grantAccess(
        grantId,
        petIdCommitment,
        fixture.hospital.address,
        scope,
        BigInt(now + DAY),
        receipt,
      );
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .grantAccess(
          grantId,
          petIdCommitment,
          fixture.hospital.address,
          scope,
          BigInt(now + DAY),
          hash("other-receipt"),
        ),
    )
      .to.be.revertedWithCustomError(fixture.registry, "GrantAlreadyExists")
      .withArgs(grantId);
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .grantAccess(
          hash("replayed-receipt"),
          petIdCommitment,
          fixture.hospital.address,
          scope,
          BigInt(now + DAY),
          receipt,
        ),
    )
      .to.be.revertedWithCustomError(
        fixture.registry,
        "ConsentReceiptAlreadyUsed",
      )
      .withArgs(receipt);
  });

  it("restricts consent management and rejects invalid grant lifecycle operations", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { petIdCommitment } = await registerPetId(fixture);
    const now = await networkHelpers.time.latest();
    const grantId = hash("managed-grant");
    const scope = typeScope(RecordType.MedicalEncounter);

    await expect(
      fixture.registry
        .connect(fixture.outsider)
        .grantAccess(
          grantId,
          petIdCommitment,
          fixture.hospital.address,
          scope,
          BigInt(now + DAY),
          hash("unauthorized-consent"),
        ),
    ).to.be.revertedWithCustomError(
      fixture.registry,
      "AccessControlUnauthorizedAccount",
    );
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .grantAccess(
          grantId,
          petIdCommitment,
          ethers.ZeroAddress,
          scope,
          BigInt(now + DAY),
          hash("zero-grantee-consent"),
        ),
    ).to.be.revertedWithCustomError(fixture.registry, "ZeroAddress");
    await expect(fixture.registry.getGrant(hash("missing-grant")))
      .to.be.revertedWithCustomError(fixture.registry, "GrantNotFound")
      .withArgs(hash("missing-grant"));
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .revokeAccess(hash("missing-grant")),
    )
      .to.be.revertedWithCustomError(fixture.registry, "GrantNotFound")
      .withArgs(hash("missing-grant"));

    await fixture.registry
      .connect(fixture.operator)
      .grantAccess(
        grantId,
        petIdCommitment,
        fixture.hospital.address,
        scope,
        BigInt(now + DAY),
        hash("managed-consent"),
      );
    await fixture.registry.connect(fixture.operator).revokeAccess(grantId);
    await expect(
      fixture.registry.connect(fixture.operator).revokeAccess(grantId),
    )
      .to.be.revertedWithCustomError(fixture.registry, "GrantAlreadyRevoked")
      .withArgs(grantId);
  });

  it("lets only the named hospital verify only its consented record types", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { petIdCommitment, proofId, proofHash } =
      await registerMedicalProof(fixture);
    const vaccinationProofId = hash("vaccination-proof-id");
    const vaccinationHash = hash("vaccination-record:v1:nonce");
    await fixture.registry
      .connect(fixture.operator)
      .registerProof(
        petIdCommitment,
        vaccinationProofId,
        vaccinationHash,
        RecordType.Vaccination,
      );

    const now = await networkHelpers.time.latest();
    const grantId = hash("medical-only-grant");
    await fixture.registry
      .connect(fixture.operator)
      .grantAccess(
        grantId,
        petIdCommitment,
        fixture.hospital.address,
        typeScope(RecordType.MedicalEncounter),
        BigInt(now + DAY),
        hash("medical-only-consent"),
      );

    expect(
      await fixture.registry
        .connect(fixture.hospital)
        .verifyProofWithAccess(grantId, proofId, 1, proofHash),
    ).to.equal(true);
    expect(
      await fixture.registry
        .connect(fixture.hospital)
        .verifyProofWithAccess(
          grantId,
          vaccinationProofId,
          1,
          vaccinationHash,
        ),
    ).to.equal(false);
    expect(
      await fixture.registry
        .connect(fixture.otherHospital)
        .verifyProofWithAccess(grantId, proofId, 1, proofHash),
    ).to.equal(false);
    expect(
      await fixture.registry
        .connect(fixture.hospital)
        .verifyProofWithAccess(grantId, proofId, 1, hash("tampered-source")),
    ).to.equal(false);
    expect(
      await fixture.registry
        .connect(fixture.hospital)
        .verifyProofWithAccess(grantId, proofId, 0, ethers.ZeroHash),
    ).to.equal(false);
    expect(
      await fixture.registry
        .connect(fixture.hospital)
        .verifyProofWithAccess(grantId, proofId, 2, proofHash),
    ).to.equal(false);
  });

  it("invalidates provider verification on expiry, consent revocation, or Pet ID revocation", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { petIdCommitment, identityProofId, proofId, proofHash } =
      await registerMedicalProof(fixture);
    const now = await networkHelpers.time.latest();

    const expiringGrant = hash("expiring-grant");
    await fixture.registry
      .connect(fixture.operator)
      .grantAccess(
        expiringGrant,
        petIdCommitment,
        fixture.hospital.address,
        typeScope(RecordType.MedicalEncounter),
        BigInt(now + DAY),
        hash("expiring-consent"),
      );
    await networkHelpers.time.increaseTo(BigInt(now + DAY + 1));
    expect(await fixture.registry.isAccessActive(expiringGrant)).to.equal(false);
    expect(
      await fixture.registry
        .connect(fixture.hospital)
        .verifyProofWithAccess(expiringGrant, proofId, 1, proofHash),
    ).to.equal(false);

    const later = await networkHelpers.time.latest();
    const revokedGrant = hash("revoked-grant");
    await fixture.registry
      .connect(fixture.operator)
      .grantAccess(
        revokedGrant,
        petIdCommitment,
        fixture.hospital.address,
        typeScope(RecordType.MedicalEncounter),
        BigInt(later + DAY),
        hash("revoked-consent"),
      );
    await fixture.registry
      .connect(fixture.operator)
      .revokeAccess(revokedGrant);
    expect((await fixture.registry.getGrant(revokedGrant)).status).to.equal(
      AccessStatus.Revoked,
    );
    expect(
      await fixture.registry
        .connect(fixture.hospital)
        .verifyProofWithAccess(revokedGrant, proofId, 1, proofHash),
    ).to.equal(false);

    const identityBlockedGrant = hash("identity-blocked-grant");
    await fixture.registry
      .connect(fixture.operator)
      .grantAccess(
        identityBlockedGrant,
        petIdCommitment,
        fixture.hospital.address,
        typeScope(RecordType.MedicalEncounter),
        BigInt(later + DAY),
        hash("identity-blocked-consent"),
      );
    await fixture.registry
      .connect(fixture.operator)
      .revokeProof(identityProofId);
    expect(await fixture.registry.petIdExists(petIdCommitment)).to.equal(false);
    expect(
      await fixture.registry
        .connect(fixture.hospital)
        .verifyProofWithAccess(identityBlockedGrant, proofId, 1, proofHash),
    ).to.equal(false);
  });

  it("pauses proof, consent, and provider verification during an incident", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { petIdCommitment, proofId, proofHash } =
      await registerMedicalProof(fixture);
    const now = await networkHelpers.time.latest();
    const grantId = hash("grant-before-pause");
    await fixture.registry
      .connect(fixture.operator)
      .grantAccess(
        grantId,
        petIdCommitment,
        fixture.hospital.address,
        typeScope(RecordType.MedicalEncounter),
        BigInt(now + DAY),
        hash("consent-before-pause"),
      );

    await fixture.registry.connect(fixture.admin).pause();
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .registerProof(
          petIdCommitment,
          hash("blocked-proof"),
          hash("blocked-record"),
          RecordType.Vaccination,
        ),
    ).to.be.revertedWithCustomError(fixture.registry, "EnforcedPause");
    await expect(
      fixture.registry
        .connect(fixture.operator)
        .revokeAccess(grantId),
    ).to.be.revertedWithCustomError(fixture.registry, "EnforcedPause");

    expect(
      await fixture.registry
        .connect(fixture.hospital)
        .verifyProofWithAccess(grantId, proofId, 1, proofHash),
    ).to.equal(false);
    expect(await fixture.registry.isAccessActive(grantId)).to.equal(false);

    await fixture.registry.connect(fixture.admin).unpause();
    expect(
      await fixture.registry
        .connect(fixture.hospital)
        .verifyProofWithAccess(grantId, proofId, 1, proofHash),
    ).to.equal(true);
  });
});
