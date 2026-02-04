use dep::aztec::macros::aztec;
mod storage_proofs;

#[aztec]
contract AvmStorageProofTest {
    use crate::storage_proofs::keccak::KeccakHasher;
    use crate::storage_proofs::leaf_hash::compute_leaf_hash;
    use crate::storage_proofs::path_verification::verify_path_section;
    use crate::storage_proofs::types::{Account, Node};
    use crate::storage_proofs::utils::{balance_to_field, to_nibbles};
    use dep::aztec::macros::functions::external;

    #[external("public")]
    fn balance_proof(
        nodes: [Node; 15],
        node_length: u32,
        account: Account,
        root: [u64; 4],
    ) -> Field {
        let trie_key = KeccakHasher::hash_bytes(account.address);

        let (leaf_hash, new_index) =
            verify_path_section(nodes, node_length, 0, root, to_nibbles(trie_key));

        assert_eq(leaf_hash, compute_leaf_hash(account, new_index, trie_key));

        balance_to_field(account.balance, account.balance_length)
    }

}
