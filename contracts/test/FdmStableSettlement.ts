import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();

const hash = (value: string) => ethers.keccak256(ethers.toUtf8Bytes(value));
const REVIEW_PERIOD = 2 * 24 * 60 * 60;

describe("FdmStableSettlement", function () {
  async function deployFixture() {
    const [admin, operator, buyer, merchant, treasury, outsider] =
      await ethers.getSigners();
    const token = await ethers.deployContract("MockStablecoin", [admin.address]);
    await token.waitForDeployment();
    const settlement = await ethers.deployContract("FdmStableSettlement", [
      admin.address,
      operator.address,
      treasury.address,
      REVIEW_PERIOD,
    ]);
    await settlement.waitForDeployment();

    const settlementAddress = await settlement.getAddress();
    const tokenAddress = await token.getAddress();
    const buyerFunding = ethers.parseUnits("100000", 6);
    await token.connect(admin).mint(buyer.address, buyerFunding);
    await token.connect(buyer).approve(settlementAddress, ethers.MaxUint256);
    await settlement.connect(admin).setTokenAllowed(tokenAddress, true);

    return {
      admin,
      operator,
      buyer,
      merchant,
      treasury,
      outsider,
      token,
      settlement,
      tokenAddress,
      settlementAddress,
    };
  }

  async function fundDefault(
    fixture: Awaited<ReturnType<typeof deployFixture>>,
    label = "order-1",
    amount = ethers.parseUnits("1000", 6),
  ) {
    const now = await networkHelpers.time.latest();
    const deadline = BigInt(now + 7 * 24 * 60 * 60);
    const orderHash = hash(label);
    const tx = await fixture.settlement
      .connect(fixture.buyer)
      .fundEscrow(
        orderHash,
        fixture.tokenAddress,
        fixture.merchant.address,
        amount,
        deadline,
      );
    return { orderHash, amount, deadline, tx };
  }

  it("starts at zero fee and assigns distinct operational roles", async function () {
    const { admin, operator, treasury, settlement } =
      await networkHelpers.loadFixture(deployFixture);

    expect(await settlement.feeBps()).to.equal(0);
    expect(await settlement.treasury()).to.equal(treasury.address);
    expect(await settlement.reviewPeriod()).to.equal(REVIEW_PERIOD);
    expect(
      await settlement.hasRole(
        await settlement.DEFAULT_ADMIN_ROLE(),
        admin.address,
      ),
    ).to.equal(true);
    expect(
      await settlement.hasRole(
        await settlement.OPERATOR_ROLE(),
        operator.address,
      ),
    ).to.equal(true);
    expect(
      await settlement.hasRole(
        await settlement.TOKEN_MANAGER_ROLE(),
        admin.address,
      ),
    ).to.equal(true);
  });

  it("funds an allowlisted token escrow and snapshots zero fee", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { orderHash, amount, deadline, tx } = await fundDefault(fixture);
    const order = await fixture.settlement.getOrder(orderHash);

    await expect(tx)
      .to.emit(fixture.settlement, "EscrowFunded")
      .withArgs(
        orderHash,
        fixture.buyer.address,
        fixture.merchant.address,
        fixture.tokenAddress,
        amount,
        0,
        deadline,
      );
    expect(order.buyer).to.equal(fixture.buyer.address);
    expect(order.merchant).to.equal(fixture.merchant.address);
    expect(order.amount).to.equal(amount);
    expect(order.feeAmount).to.equal(0);
    expect(order.reviewPeriod).to.equal(REVIEW_PERIOD);
    expect(order.status).to.equal(1);
    expect(
      await fixture.settlement.lockedBalance(fixture.tokenAddress),
    ).to.equal(amount);
    expect(
      await fixture.token.balanceOf(fixture.settlementAddress),
    ).to.equal(amount);
  });

  it("rejects malformed, duplicate, unallowlisted, and invalid escrows", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const now = await networkHelpers.time.latest();
    const deadline = BigInt(now + 1000);
    const amount = ethers.parseUnits("10", 6);
    const unknownToken = fixture.outsider.address;

    await expect(
      fixture.settlement
        .connect(fixture.buyer)
        .fundEscrow(
          ethers.ZeroHash,
          fixture.tokenAddress,
          fixture.merchant.address,
          amount,
          deadline,
        ),
    ).to.be.revertedWithCustomError(fixture.settlement, "EmptyHash");
    await expect(
      fixture.settlement
        .connect(fixture.buyer)
        .fundEscrow(
          hash("unlisted"),
          unknownToken,
          fixture.merchant.address,
          amount,
          deadline,
        ),
    )
      .to.be.revertedWithCustomError(fixture.settlement, "TokenNotAllowed")
      .withArgs(unknownToken);
    await expect(
      fixture.settlement
        .connect(fixture.buyer)
        .fundEscrow(
          hash("self-merchant"),
          fixture.tokenAddress,
          fixture.buyer.address,
          amount,
          deadline,
        ),
    ).to.be.revertedWithCustomError(fixture.settlement, "InvalidMerchant");
    await expect(
      fixture.settlement
        .connect(fixture.buyer)
        .fundEscrow(
          hash("zero-amount"),
          fixture.tokenAddress,
          fixture.merchant.address,
          0,
          deadline,
        ),
    ).to.be.revertedWithCustomError(fixture.settlement, "ZeroAmount");
    await expect(
      fixture.settlement
        .connect(fixture.buyer)
        .fundEscrow(
          hash("past-deadline"),
          fixture.tokenAddress,
          fixture.merchant.address,
          amount,
          now,
        ),
    ).to.be.revertedWithCustomError(
      fixture.settlement,
      "InvalidDeliveryDeadline",
    );

    const { orderHash } = await fundDefault(fixture, "duplicate");
    await expect(
      fixture.settlement
        .connect(fixture.buyer)
        .fundEscrow(
          orderHash,
          fixture.tokenAddress,
          fixture.merchant.address,
          amount,
          deadline,
        ),
    )
      .to.be.revertedWithCustomError(fixture.settlement, "OrderAlreadyExists")
      .withArgs(orderHash);
  });

  it("accepts delivery proof from the merchant or operator only", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const first = await fundDefault(fixture, "merchant-proof");
    const second = await fundDefault(fixture, "operator-proof");
    const deliveryProof = hash("signed-delivery-proof");

    await expect(
      fixture.settlement
        .connect(fixture.outsider)
        .submitDeliveryProof(first.orderHash, deliveryProof),
    )
      .to.be.revertedWithCustomError(
        fixture.settlement,
        "UnauthorizedDeliverySubmitter",
      )
      .withArgs(fixture.outsider.address);

    const merchantTx = await fixture.settlement
      .connect(fixture.merchant)
      .submitDeliveryProof(first.orderHash, deliveryProof);
    const firstOrder = await fixture.settlement.getOrder(first.orderHash);
    await expect(merchantTx)
      .to.emit(fixture.settlement, "DeliveryProven")
      .withArgs(
        first.orderHash,
        deliveryProof,
        fixture.merchant.address,
        firstOrder.reviewDeadline,
      );

    await fixture.settlement
      .connect(fixture.operator)
      .submitDeliveryProof(second.orderHash, hash("operator-proof"));
    expect((await fixture.settlement.getOrder(second.orderHash)).status).to.equal(
      2,
    );
  });

  it("blocks delivery proof after its deadline", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { orderHash, deadline } = await fundDefault(fixture, "late-proof");
    await networkHelpers.time.increaseTo(deadline + 1n);

    await expect(
      fixture.settlement
        .connect(fixture.merchant)
        .submitDeliveryProof(orderHash, hash("late")),
    )
      .to.be.revertedWithCustomError(
        fixture.settlement,
        "DeliveryDeadlinePassed",
      )
      .withArgs(deadline);
  });

  it("lets the buyer release delivery and pays merchant at zero fee", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { orderHash, amount } = await fundDefault(fixture, "buyer-release");
    await fixture.settlement
      .connect(fixture.merchant)
      .submitDeliveryProof(orderHash, hash("delivery"));

    await expect(
      fixture.settlement.connect(fixture.outsider).releaseEscrow(orderHash),
    )
      .to.be.revertedWithCustomError(fixture.settlement, "UnauthorizedBuyer")
      .withArgs(fixture.outsider.address);
    const tx = await fixture.settlement
      .connect(fixture.buyer)
      .releaseEscrow(orderHash);

    await expect(tx)
      .to.emit(fixture.settlement, "EscrowReleased")
      .withArgs(
        orderHash,
        fixture.merchant.address,
        amount,
        0,
        fixture.buyer.address,
      );
    expect(await fixture.token.balanceOf(fixture.merchant.address)).to.equal(
      amount,
    );
    expect(await fixture.token.balanceOf(fixture.treasury.address)).to.equal(0);
    expect((await fixture.settlement.getOrder(orderHash)).status).to.equal(4);
    expect(
      await fixture.settlement.lockedBalance(fixture.tokenAddress),
    ).to.equal(0);
  });

  it("caps fees, snapshots them, and routes only the fee to treasury", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    await fixture.settlement.connect(fixture.admin).setFeeBps(100);
    const { orderHash, amount } = await fundDefault(fixture, "fee-snapshot");
    await fixture.settlement.connect(fixture.admin).setFeeBps(200);
    await fixture.settlement
      .connect(fixture.merchant)
      .submitDeliveryProof(orderHash, hash("delivery"));
    await fixture.settlement
      .connect(fixture.buyer)
      .releaseEscrow(orderHash);

    const fee = amount / 100n;
    expect(await fixture.token.balanceOf(fixture.treasury.address)).to.equal(fee);
    expect(await fixture.token.balanceOf(fixture.merchant.address)).to.equal(
      amount - fee,
    );
    expect((await fixture.settlement.getOrder(orderHash)).feeAmount).to.equal(
      fee,
    );
    await expect(
      fixture.settlement.connect(fixture.admin).setFeeBps(301),
    )
      .to.be.revertedWithCustomError(fixture.settlement, "FeeAboveMaximum")
      .withArgs(301);
  });

  it("refunds the full amount after a missed delivery deadline", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const initialBuyerBalance = await fixture.token.balanceOf(
      fixture.buyer.address,
    );
    const { orderHash, amount, deadline } = await fundDefault(
      fixture,
      "delivery-timeout",
    );

    await expect(
      fixture.settlement
        .connect(fixture.outsider)
        .refundAfterDeliveryTimeout(orderHash),
    ).to.be.revertedWithCustomError(fixture.settlement, "TimeoutNotReached");
    await networkHelpers.time.increaseTo(deadline + 1n);
    const tx = await fixture.settlement
      .connect(fixture.outsider)
      .refundAfterDeliveryTimeout(orderHash);

    await expect(tx)
      .to.emit(fixture.settlement, "EscrowRefunded")
      .withArgs(
        orderHash,
        fixture.buyer.address,
        amount,
        await fixture.settlement.DELIVERY_TIMEOUT_REASON(),
        fixture.outsider.address,
      );
    expect(await fixture.token.balanceOf(fixture.buyer.address)).to.equal(
      initialBuyerBalance,
    );
    expect((await fixture.settlement.getOrder(orderHash)).status).to.equal(5);
  });

  it("releases to the merchant after the buyer review timeout", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { orderHash, amount } = await fundDefault(fixture, "review-timeout");
    await fixture.settlement
      .connect(fixture.merchant)
      .submitDeliveryProof(orderHash, hash("delivery"));
    const order = await fixture.settlement.getOrder(orderHash);

    await expect(
      fixture.settlement
        .connect(fixture.outsider)
        .releaseAfterReviewTimeout(orderHash),
    ).to.be.revertedWithCustomError(fixture.settlement, "TimeoutNotReached");
    await networkHelpers.time.increaseTo(order.reviewDeadline + 1n);
    await fixture.settlement
      .connect(fixture.outsider)
      .releaseAfterReviewTimeout(orderHash);

    expect(await fixture.token.balanceOf(fixture.merchant.address)).to.equal(
      amount,
    );
    expect((await fixture.settlement.getOrder(orderHash)).status).to.equal(4);
  });

  it("opens a hashed dispute and lets only an operator release it", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { orderHash, amount } = await fundDefault(fixture, "dispute-release");
    await fixture.settlement
      .connect(fixture.operator)
      .submitDeliveryProof(orderHash, hash("delivery"));
    const disputeHash = hash("buyer-dispute-evidence");
    await expect(
      fixture.settlement
        .connect(fixture.buyer)
        .openDispute(orderHash, disputeHash),
    )
      .to.emit(fixture.settlement, "DisputeOpened")
      .withArgs(orderHash, disputeHash, fixture.buyer.address);

    await expect(
      fixture.settlement
        .connect(fixture.outsider)
        .resolveDispute(orderHash, true, hash("resolution")),
    ).to.be.revertedWithCustomError(
      fixture.settlement,
      "AccessControlUnauthorizedAccount",
    );
    await fixture.settlement
      .connect(fixture.operator)
      .resolveDispute(orderHash, true, hash("merchant-resolution"));
    expect(await fixture.token.balanceOf(fixture.merchant.address)).to.equal(
      amount,
    );
    expect((await fixture.settlement.getOrder(orderHash)).status).to.equal(4);
  });

  it("lets an operator resolve a dispute with a full buyer refund", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const initialBuyerBalance = await fixture.token.balanceOf(
      fixture.buyer.address,
    );
    const { orderHash } = await fundDefault(fixture, "dispute-refund");
    await fixture.settlement
      .connect(fixture.merchant)
      .submitDeliveryProof(orderHash, hash("delivery"));
    await fixture.settlement
      .connect(fixture.buyer)
      .openDispute(orderHash, hash("dispute"));
    await fixture.settlement
      .connect(fixture.operator)
      .resolveDispute(orderHash, false, hash("buyer-resolution"));

    expect(await fixture.token.balanceOf(fixture.buyer.address)).to.equal(
      initialBuyerBalance,
    );
    expect((await fixture.settlement.getOrder(orderHash)).status).to.equal(5);
  });

  it("closes the dispute window after its snapshotted deadline", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const { orderHash } = await fundDefault(fixture, "late-dispute");
    await fixture.settlement
      .connect(fixture.merchant)
      .submitDeliveryProof(orderHash, hash("delivery"));
    const order = await fixture.settlement.getOrder(orderHash);
    await networkHelpers.time.increaseTo(order.reviewDeadline + 1n);

    await expect(
      fixture.settlement
        .connect(fixture.buyer)
        .openDispute(orderHash, hash("late-dispute")),
    )
      .to.be.revertedWithCustomError(fixture.settlement, "DisputeWindowClosed")
      .withArgs(order.reviewDeadline);
  });

  it("pauses normal flows while preserving admin emergency refunds", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const initialBuyerBalance = await fixture.token.balanceOf(
      fixture.buyer.address,
    );
    const { orderHash } = await fundDefault(fixture, "emergency-refund");
    await fixture.settlement.connect(fixture.admin).pause();

    await expect(
      fixture.settlement
        .connect(fixture.merchant)
        .submitDeliveryProof(orderHash, hash("delivery")),
    ).to.be.revertedWithCustomError(fixture.settlement, "EnforcedPause");
    await expect(
      fixture.settlement
        .connect(fixture.outsider)
        .emergencyRefund(orderHash, hash("incident")),
    ).to.be.revertedWithCustomError(
      fixture.settlement,
      "AccessControlUnauthorizedAccount",
    );
    await fixture.settlement
      .connect(fixture.admin)
      .emergencyRefund(orderHash, hash("incident"));
    expect(await fixture.token.balanceOf(fixture.buyer.address)).to.equal(
      initialBuyerBalance,
    );
    expect((await fixture.settlement.getOrder(orderHash)).status).to.equal(5);
  });

  it("restricts allowlist, fee, treasury, and review-period administration", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);

    await expect(
      fixture.settlement
        .connect(fixture.outsider)
        .setTokenAllowed(fixture.tokenAddress, false),
    ).to.be.revertedWithCustomError(
      fixture.settlement,
      "AccessControlUnauthorizedAccount",
    );
    await expect(
      fixture.settlement
        .connect(fixture.admin)
        .setTokenAllowed(fixture.outsider.address, true),
    )
      .to.be.revertedWithCustomError(fixture.settlement, "InvalidToken")
      .withArgs(fixture.outsider.address);
    await expect(
      fixture.settlement.connect(fixture.outsider).setFeeBps(1),
    ).to.be.revertedWithCustomError(
      fixture.settlement,
      "AccessControlUnauthorizedAccount",
    );
    await expect(
      fixture.settlement.connect(fixture.admin).setTreasury(ethers.ZeroAddress),
    ).to.be.revertedWithCustomError(fixture.settlement, "ZeroAddress");
    await expect(
      fixture.settlement.connect(fixture.admin).setReviewPeriod(3599),
    )
      .to.be.revertedWithCustomError(fixture.settlement, "InvalidReviewPeriod")
      .withArgs(3599);
  });

  it("blocks a malicious token callback with the reentrancy guard", async function () {
    const fixture = await networkHelpers.loadFixture(deployFixture);
    const reentrantToken = await ethers.deployContract("ReentrantTokenMock", [
      fixture.buyer.address,
    ]);
    await reentrantToken.waitForDeployment();
    const tokenAddress = await reentrantToken.getAddress();
    const amount = ethers.parseEther("100");
    const now = await networkHelpers.time.latest();
    const deadline = BigInt(now + 10_000);
    const outerOrder = hash("outer-order");
    const innerOrder = hash("inner-order");

    await fixture.settlement
      .connect(fixture.admin)
      .setTokenAllowed(tokenAddress, true);
    await reentrantToken
      .connect(fixture.buyer)
      .approve(fixture.settlementAddress, ethers.MaxUint256);
    const attackData = fixture.settlement.interface.encodeFunctionData(
      "fundEscrow",
      [
        innerOrder,
        tokenAddress,
        fixture.merchant.address,
        1,
        deadline,
      ],
    );
    await reentrantToken
      .connect(fixture.buyer)
      .configureAttack(fixture.settlementAddress, attackData, true);

    await fixture.settlement
      .connect(fixture.buyer)
      .fundEscrow(
        outerOrder,
        tokenAddress,
        fixture.merchant.address,
        amount,
        deadline,
      );

    expect(await reentrantToken.lastReentrySucceeded()).to.equal(false);
    expect((await fixture.settlement.getOrder(outerOrder)).status).to.equal(1);
    await expect(fixture.settlement.getOrder(innerOrder))
      .to.be.revertedWithCustomError(fixture.settlement, "OrderNotFound")
      .withArgs(innerOrder);
  });
});
