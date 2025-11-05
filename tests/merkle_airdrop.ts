import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { MerkleAirdrop } from "../target/types/merkle_airdrop";
import { expect } from "chai";
import { MerkleTree } from "merkletreejs";
import keccak256 from "keccak256";
import { publicKeys } from "./generatedKeys";

describe("merkle_airdrop", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.merkleAirdrop as Program<MerkleAirdrop>;

  const leaves = publicKeys.map((addr) => keccak256(addr));

  const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });

  const root = tree.getRoot();

  it("Verify hash and proof", async () => {
    const address = "6tHqBqTGNQPJEbTa8stZF7AJP2NhyESYkbUgAibGWhZC";
    const leaf = keccak256(address);
    const proof = tree.getProof(leaf);
    let rp = proof.map((p) => ({ ...p, data: p.data.toString("hex") }));
    console.log("Proof", rp);
  });
});
