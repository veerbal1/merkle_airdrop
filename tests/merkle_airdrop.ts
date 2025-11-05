import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { MerkleAirdrop } from "../target/types/merkle_airdrop";
import { expect } from "chai";
import { MerkleTree } from "merkletreejs";
import keccak256 from "keccak256";
import { publicKeys } from "./generatedKeys";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAccount,
} from "@solana/spl-token";
import { Keypair, PublicKey } from "@solana/web3.js";

describe("merkle_airdrop", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.merkleAirdrop as Program<MerkleAirdrop>;

  // Test accounts
  const admin = Keypair.generate();
  const nonAdmin = Keypair.generate();
  const user = Keypair.generate(); // Add user keypair for claiming
  let mint: PublicKey;
  let adminTokenAccount: PublicKey;
  let nonAdminTokenAccount: PublicKey;

  // Merkle tree setup - include our test user
  // Note: We hash the raw public key bytes, not the Base58 string
  const leaves = [
    keccak256(user.publicKey.toBuffer()),
    ...publicKeys.slice(0, 99).map((addr) => keccak256(addr))
  ];
  const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });
  const root = tree.getRoot();

  // PDAs
  let config: PublicKey;
  let vault: PublicKey;

  // Test constants
  const AIRDROP_AMOUNT = new BN(1000 * 10 ** 6); // 1000 tokens
  const TOTAL_SUPPLY = new BN(1_000_000 * 10 ** 6); // 1M tokens

  before(async () => {
    // Airdrop SOL to test accounts
    await provider.connection.requestAirdrop(
      admin.publicKey,
      10 * anchor.web3.LAMPORTS_PER_SOL
    );
    await provider.connection.requestAirdrop(
      nonAdmin.publicKey,
      10 * anchor.web3.LAMPORTS_PER_SOL
    );

    // Wait for airdrops to confirm
    await new Promise((resolve) => setTimeout(resolve, 1000));

    // Create mint
    mint = await createMint(
      provider.connection,
      admin,
      admin.publicKey,
      null,
      6
    );

    console.log("Mint created:", mint.toBase58());

    // Create token accounts
    const adminAta = await getOrCreateAssociatedTokenAccount(
      provider.connection,
      admin,
      mint,
      admin.publicKey
    );
    adminTokenAccount = adminAta.address;

    const nonAdminAta = await getOrCreateAssociatedTokenAccount(
      provider.connection,
      nonAdmin,
      mint,
      nonAdmin.publicKey
    );
    nonAdminTokenAccount = nonAdminAta.address;

    // Derive PDAs
    [config] = PublicKey.findProgramAddressSync(
      [Buffer.from("config")],
      program.programId
    );

    [vault] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault")],
      program.programId
    );
  });

  it("Initializes the airdrop", async () => {
    const currentTime = Math.floor(Date.now() / 1000);
    const claimEndTime = new BN(currentTime + 10); // 10 seconds from now for testing

    await program.methods
      .initialize(Array.from(root), claimEndTime)
      .accountsPartial({
        config,
        vault,
        mint,
        admin: admin.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
      })
      .signers([admin])
      .rpc();

    const configAccount = await program.account.airdropConfig.fetch(config);
    expect(configAccount.admin.toBase58()).to.equal(admin.publicKey.toBase58());
    expect(Buffer.from(configAccount.root)).to.deep.equal(root);

    console.log("Airdrop initialized successfully");
  });

  it("Funds the vault with tokens", async () => {
    // Mint tokens to vault
    await mintTo(
      provider.connection,
      admin,
      mint,
      vault,
      admin.publicKey,
      Number(TOTAL_SUPPLY)
    );

    const vaultAccount = await getAccount(provider.connection, vault);
    expect(vaultAccount.amount.toString()).to.equal(TOTAL_SUPPLY.toString());

    console.log(`Vault funded with ${TOTAL_SUPPLY.toString()} tokens`);
  });

  it("User can claim tokens", async () => {
    // Create user token account
    const userAta = await getOrCreateAssociatedTokenAccount(
      provider.connection,
      admin,
      mint,
      user.publicKey
    );

    // Get proof for user - hash the raw public key bytes
    const leaf = keccak256(user.publicKey.toBuffer());
    const proof = tree.getProof(leaf);
    const proofBuffers = proof.map((p) => Array.from(p.data));

    // Derive claim PDA
    const [claimAccount] = PublicKey.findProgramAddressSync(
      [Buffer.from("claimed"), user.publicKey.toBuffer()],
      program.programId
    );

    // Airdrop SOL to user for transaction fees
    await provider.connection.requestAirdrop(
      user.publicKey,
      2 * anchor.web3.LAMPORTS_PER_SOL
    );
    await new Promise((resolve) => setTimeout(resolve, 1000));

    await program.methods
      .claim(proofBuffers, AIRDROP_AMOUNT)
      .accountsPartial({
        claimAccount,
        config,
        userTokenAccount: userAta.address,
        vault,
        user: user.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
      })
      .signers([user])
      .rpc();

    const userTokenAccountData = await getAccount(
      provider.connection,
      userAta.address
    );
    expect(userTokenAccountData.amount.toString()).to.equal(
      AIRDROP_AMOUNT.toString()
    );

    console.log(`User claimed ${AIRDROP_AMOUNT.toString()} tokens`);
  });

  it("Cannot withdraw before claim end time", async () => {
    try {
      await program.methods
        .withdraw()
        .accountsPartial({
          config,
          vault,
          adminTokenAccount,
          admin: admin.publicKey,
          tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
        })
        .signers([admin])
        .rpc();

      expect.fail("Should have thrown an error");
    } catch (error) {
      expect(error.message).to.include("ClaimPeriodNotEnded");
      console.log("✓ Correctly rejected early withdrawal");
    }
  });

  it("Non-admin cannot withdraw", async () => {
    try {
      await program.methods
        .withdraw()
        .accountsPartial({
          config,
          vault,
          adminTokenAccount: nonAdminTokenAccount,
          admin: nonAdmin.publicKey,
          tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
        })
        .signers([nonAdmin])
        .rpc();

      expect.fail("Should have thrown an error");
    } catch (error) {
      expect(error.message).to.include("ConstraintHasOne");
      console.log("✓ Correctly rejected non-admin withdrawal");
    }
  });

  it("Admin can withdraw all tokens after claim period ends", async () => {
    // Check vault balance before withdrawal
    const vaultBefore = await getAccount(provider.connection, vault);
    const vaultBalanceBefore = vaultBefore.amount;

    // Check admin balance before withdrawal
    const adminBefore = await getAccount(
      provider.connection,
      adminTokenAccount
    );
    const adminBalanceBefore = adminBefore.amount;

    // Wait for claim period to end (we set it to 10 seconds in the init test)
    console.log("⏳ Waiting for claim period to end...");
    await new Promise((resolve) => setTimeout(resolve, 11000));

    // Withdraw all tokens
    await program.methods
      .withdraw()
      .accountsPartial({
        config,
        vault,
        adminTokenAccount,
        admin: admin.publicKey,
        tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
      })
      .signers([admin])
      .rpc();

    // Check vault balance after withdrawal (should be 0)
    const vaultAfter = await getAccount(provider.connection, vault);
    expect(vaultAfter.amount.toString()).to.equal("0");

    // Check admin balance after withdrawal
    const adminAfter = await getAccount(
      provider.connection,
      adminTokenAccount
    );
    expect(adminAfter.amount.toString()).to.equal(
      (adminBalanceBefore + vaultBalanceBefore).toString()
    );

    console.log(
      `✓ Admin successfully withdrew ${vaultBalanceBefore.toString()} tokens`
    );
    console.log(`✓ Vault balance is now 0`);
    console.log(
      `✓ Admin received all tokens: ${adminAfter.amount.toString()}`
    );
  });
});
