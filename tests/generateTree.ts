import { publicKeys } from "./generatedKeys";
import keccak256 from "keccak256";
import { MerkleTree } from "merkletreejs";

const leaves = publicKeys.map((addr) => keccak256(addr));

const tree = new MerkleTree(leaves, keccak256, { sortPairs: true });

const root = tree.getRoot();

console.log("Root", root);
