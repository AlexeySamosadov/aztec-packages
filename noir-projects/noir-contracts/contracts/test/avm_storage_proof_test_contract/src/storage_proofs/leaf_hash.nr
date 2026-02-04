use super::keccak::KeccakHasher;
use super::types::Account;
use super::utils::{get_low_nibble, unroll_loop};

fn get_rlp_length(first_elem: u8, length: u8) -> u8 {
    let mut rlp_length: u8 = 0;
    if length == 0 {
        rlp_length = 1;
    } else if length == 1 {
        if first_elem <= 127 {
            rlp_length = 1;
        } else {
            rlp_length = 2;
        }
    } else {
        rlp_length = 1 + length;
    }
    rlp_length
}

pub fn compute_leaf_hash(account: Account, start_nibble_idx: u32, trie_key: [u8; 32]) -> [u64; 4] {
    let mut current_nibble_idx = start_nibble_idx;

    let first_key_byte = if current_nibble_idx % 2 == 0 {
        0x20
    } else {
        let first_byte = trie_key[(current_nibble_idx / 2) as u32];
        current_nibble_idx += 1;
        0x30 + get_low_nibble(first_byte)
    };

    let key_length = 32 - (current_nibble_idx as u8) / 2 + 1;

    let mut leaf_key_rlp_length = get_rlp_length(first_key_byte, key_length);
    assert(account.nonce_length <= 8);

    let mut leaf_rlp_encoded: KeccakHasher = KeccakHasher::new();

    let leaf_value_rlp_data_length = get_rlp_length(account.balance[0], account.balance_length)
        + get_rlp_length(account.nonce[0], account.nonce_length)
        + 33 // code
        + 33; // storage

    let leaf_rlp_total_length = leaf_key_rlp_length + leaf_value_rlp_data_length + 2 + 2;

    leaf_rlp_encoded.add_byte(0xf8);
    leaf_rlp_encoded.add_byte(leaf_rlp_total_length);

    // key
    if (key_length == 1) & (first_key_byte <= 127) {
        leaf_rlp_encoded.add_byte(first_key_byte);
    } else {
        leaf_rlp_encoded.add_byte(0x80 + key_length);
        leaf_rlp_encoded.add_byte(first_key_byte);
        let start_byte_idx = current_nibble_idx / 2;
        let end_byte_idx = start_byte_idx + ((key_length - 1) as u32);
        for i in start_byte_idx..end_byte_idx {
            leaf_rlp_encoded.add_byte(trie_key[i]);
        }
    }

    leaf_rlp_encoded.add_byte(0xb8);
    leaf_rlp_encoded.add_byte(leaf_value_rlp_data_length + 2);

    leaf_rlp_encoded.add_byte(0xf8);
    leaf_rlp_encoded.add_byte(leaf_value_rlp_data_length);

    // nonce
    if account.nonce_length == 0 {
        leaf_rlp_encoded.add_byte(0x80);
    } else if (account.nonce_length == 1) & (account.nonce[0] <= 127) {
        leaf_rlp_encoded.add_byte(account.nonce[0]);
    } else {
        leaf_rlp_encoded.add_byte(0x80 + account.nonce_length);
        for i in 0..(account.nonce_length as u32) {
            leaf_rlp_encoded.add_byte(account.nonce[i]);
        }
    }

    // balance
    if account.balance_length == 0 {
        leaf_rlp_encoded.add_byte(0x80);
    } else if (account.balance_length == 1) & (account.balance[0] <= 127) {
        leaf_rlp_encoded.add_byte(account.balance[0]);
    } else {
        leaf_rlp_encoded.add_byte(0x80 + account.balance_length);
        for i in 0..(account.balance_length as u32) {
            leaf_rlp_encoded.add_byte(account.balance[i]);
        }
    }

    // storage hash
    leaf_rlp_encoded.add_byte(0xa0);
    unroll_loop!(
        0_u32,
        4_u32,
        |i| {
            quote {
                    leaf_rlp_encoded.add_u64(account.storage_hash[$i]);
                }
        },
    );

    // code hash
    leaf_rlp_encoded.add_byte(0xa0);
    unroll_loop!(
        0_u32,
        4_u32,
        |i| {
            quote {
                    leaf_rlp_encoded.add_u64(account.code_hash[$i]);
                }
        },
    );

    leaf_rlp_encoded.finish_to_limbs()
}
