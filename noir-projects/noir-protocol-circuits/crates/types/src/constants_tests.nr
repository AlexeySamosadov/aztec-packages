use crate::{
    address::AztecAddress,
    constants::{
        BLOCK_END_PREFIX, CHECKPOINT_END_PREFIX, CONTRACT_CLASS_PUBLISHED_MAGIC_VALUE,
        CONTRACT_CLASS_REGISTRY_BYTECODE_CAPSULE_SLOT,
        CONTRACT_CLASS_REGISTRY_PRIVATE_FUNCTION_BROADCASTED_MAGIC_VALUE,
        CONTRACT_CLASS_REGISTRY_UTILITY_FUNCTION_BROADCASTED_MAGIC_VALUE,
        CONTRACT_INSTANCE_PUBLISHED_MAGIC_VALUE, CONTRACT_INSTANCE_UPDATED_MAGIC_VALUE,
        DOM_SEP__AUTHWIT_INNER, DOM_SEP__AUTHWIT_NULLIFIER, DOM_SEP__AUTHWIT_OUTER,
        DOM_SEP__BLOCK_HEADER_HASH, DOM_SEP__CONTRACT_ADDRESS_V1, DOM_SEP__CONTRACT_CLASS_ID,
        DOM_SEP__EVENT_COMMITMENT, DOM_SEP__FUNCTION_ARGS, DOM_SEP__INITIALIZATION_NULLIFIER,
        DOM_SEP__INITIALIZER, DOM_SEP__IVSK_M, DOM_SEP__MESSAGE_NULLIFIER, DOM_SEP__NHK_M,
        DOM_SEP__NOTE_HASH, DOM_SEP__NOTE_HASH_NONCE, DOM_SEP__NOTE_NULLIFIER, DOM_SEP__OVSK_M,
        DOM_SEP__PARTIAL_ADDRESS, DOM_SEP__PARTIAL_NOTE_VALIDITY_COMMITMENT,
        DOM_SEP__PRIVATE_FUNCTION_LEAF, DOM_SEP__PRIVATE_LOG_FIRST_FIELD, DOM_SEP__PRIVATE_TX_HASH,
        DOM_SEP__PROTOCOL_CONTRACTS, DOM_SEP__PUBLIC_BYTECODE, DOM_SEP__PUBLIC_CALLDATA,
        DOM_SEP__PUBLIC_KEYS_HASH, DOM_SEP__PUBLIC_LEAF_SLOT, DOM_SEP__PUBLIC_STORAGE_MAP_SLOT,
        DOM_SEP__PUBLIC_TX_HASH, DOM_SEP__SECRET_HASH, DOM_SEP__SIGNATURE_PAYLOAD,
        DOM_SEP__SILOED_NOTE_HASH, DOM_SEP__SILOED_NULLIFIER, DOM_SEP__SYMMETRIC_KEY,
        DOM_SEP__SYMMETRIC_KEY_2, DOM_SEP__TSK_M, DOM_SEP__TX_NULLIFIER, DOM_SEP__TX_REQUEST,
        DOM_SEP__UNIQUE_NOTE_HASH, NULL_MSG_SENDER_CONTRACT_ADDRESS, SIDE_EFFECT_MASKING_ADDRESS,
        TX_START_PREFIX,
    },
    hash::poseidon2_hash_bytes,
    traits::FromField,
};

// Prefixes for hashing constants.
global DOM_SEP_PREFIX: str<10> = "az_dom_sep"; // For domain separators.
global PROTOCOL_CIRCUIT_PREFIX: str<5> = "az_pc"; // For constants used in the protocol circuits.
global AZTEC_NR_PREFIX: str<5> = "az_nr"; // For constants used in aztec-nr.

fn hash_to_field<let P: u32, let N: u32>(prefix: str<P>, name: str<N>) -> Field {
    let bytes = prefix.as_bytes().concat("__".as_bytes()).concat(name.as_bytes());
    poseidon2_hash_bytes(bytes)
}

fn hash_to_address<let P: u32, let N: u32>(prefix: str<P>, name: str<N>) -> AztecAddress {
    AztecAddress::from_field(hash_to_field(prefix, name))
}

fn hash_to_u32<let P: u32, let N: u32>(prefix: str<P>, name: str<N>) -> u32 {
    hash_to_field(prefix, name) as u32
}

fn assert_unique_values<T, let N: u32>(values: [T; N])
where
    T: Ord + Eq,
{
    let sorted = values.sort();
    for i in 1..sorted.len() {
        let prev = sorted[i - 1];
        assert(sorted[i] != prev, f"Duplicate value found: {prev}");
    }
}

#[test]
fn null_msg_sender_contract_address_matches_derived() {
    assert_eq(NULL_MSG_SENDER_CONTRACT_ADDRESS, AztecAddress::from_field(-1));
}

#[test]
fn side_effect_masking_address_matches_derived() {
    let derived = hash_to_address(PROTOCOL_CIRCUIT_PREFIX, "side_effect_masking_address");
    assert_eq(SIDE_EFFECT_MASKING_ADDRESS, derived);
}

fn assert_blob_prefixes_match_derived<let N: u32>(expected_value: Field, name: str<N>) {
    let derived = hash_to_u32(PROTOCOL_CIRCUIT_PREFIX, name) as Field;
    assert_eq(expected_value, derived, f"Unexpected blob prefix: {name} (derived: {derived})");
}

#[test]
fn blob_prefixes_match_derived() {
    assert_blob_prefixes_match_derived(TX_START_PREFIX, "blob_tx_start");
    assert_blob_prefixes_match_derived(BLOCK_END_PREFIX, "blob_block_end");
    assert_blob_prefixes_match_derived(CHECKPOINT_END_PREFIX, "blob_checkpoint_end");
}

// Domain separators are human-readable strings.
// We hash them, for "nothing up my sleeve" purposes, and so that
// we can tidily use the first 4 bytes of the hash as a domain separator.
// For legacy reasons, we reduce the domain separator to a u32.
fn assert_dom_sep_matches_derived<let N: u32, let M: u32>(
    expected_dom_sep: u32,
    dom_sep_str: str<N>,
    values: &mut BoundedVec<u32, M>,
) {
    let derived = hash_to_u32(DOM_SEP_PREFIX, dom_sep_str);
    assert_eq(
        expected_dom_sep,
        derived,
        f"Unexpected domain separator: {dom_sep_str} (derived: {derived})",
    );
    values.push(derived);
}

#[test]
fn domain_separators_match_derived() {
    let mut v: BoundedVec<u32, 39> = BoundedVec::new();
    assert_dom_sep_matches_derived(DOM_SEP__NOTE_HASH, "note_hash", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__NOTE_HASH_NONCE, "note_hash_nonce", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__UNIQUE_NOTE_HASH, "unique_note_hash", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__SILOED_NOTE_HASH, "siloed_note_hash", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__NOTE_NULLIFIER, "note_nullifier", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__SILOED_NULLIFIER, "siloed_nullifier", &mut v);
    assert_dom_sep_matches_derived(
        DOM_SEP__PRIVATE_LOG_FIRST_FIELD,
        "private_log_first_field",
        &mut v,
    );
    assert_dom_sep_matches_derived(DOM_SEP__PUBLIC_LEAF_SLOT, "public_leaf_slot", &mut v);
    assert_dom_sep_matches_derived(
        DOM_SEP__PUBLIC_STORAGE_MAP_SLOT,
        "public_storage_map_slot",
        &mut v,
    );
    assert_dom_sep_matches_derived(DOM_SEP__MESSAGE_NULLIFIER, "message_nullifier", &mut v);
    assert_dom_sep_matches_derived(
        DOM_SEP__PRIVATE_FUNCTION_LEAF,
        "private_function_leaf",
        &mut v,
    );
    assert_dom_sep_matches_derived(DOM_SEP__PUBLIC_BYTECODE, "public_bytecode", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__CONTRACT_CLASS_ID, "contract_class_id", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__INITIALIZER, "initializer", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__NHK_M, "nhk_m", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__IVSK_M, "ivsk_m", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__OVSK_M, "ovsk_m", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__TSK_M, "tsk_m", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__PUBLIC_KEYS_HASH, "public_keys_hash", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__PARTIAL_ADDRESS, "partial_address", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__CONTRACT_ADDRESS_V1, "contract_address_v1", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__BLOCK_HEADER_HASH, "block_header_hash", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__TX_REQUEST, "tx_request", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__PUBLIC_TX_HASH, "public_tx_hash", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__PRIVATE_TX_HASH, "private_tx_hash", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__PUBLIC_CALLDATA, "public_calldata", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__FUNCTION_ARGS, "function_args", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__PROTOCOL_CONTRACTS, "protocol_contracts", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__EVENT_COMMITMENT, "event_commitment", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__AUTHWIT_INNER, "authwit_inner", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__AUTHWIT_OUTER, "authwit_outer", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__AUTHWIT_NULLIFIER, "authwit_nullifier", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__SYMMETRIC_KEY, "symmetric_key", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__SYMMETRIC_KEY_2, "symmetric_key_2", &mut v);
    assert_dom_sep_matches_derived(
        DOM_SEP__PARTIAL_NOTE_VALIDITY_COMMITMENT,
        "partial_note_validity_commitment",
        &mut v,
    );
    assert_dom_sep_matches_derived(
        DOM_SEP__INITIALIZATION_NULLIFIER,
        "initialization_nullifier",
        &mut v,
    );
    assert_dom_sep_matches_derived(DOM_SEP__SECRET_HASH, "secret_hash", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__TX_NULLIFIER, "tx_nullifier", &mut v);
    assert_dom_sep_matches_derived(DOM_SEP__SIGNATURE_PAYLOAD, "signature_payload", &mut v);

    assert_unique_values(v.storage());
}

fn assert_aztec_nr_values_matches_derived<let N: u32>(expected_value: Field, name: str<N>) {
    let derived = hash_to_field(AZTEC_NR_PREFIX, name);
    assert_eq(expected_value, derived, f"Unexpected aztec-nr value: {name} (derived: {derived})");
}

#[test]
fn aztec_nr_values_match_derived() {
    assert_aztec_nr_values_matches_derived(
        CONTRACT_CLASS_REGISTRY_BYTECODE_CAPSULE_SLOT,
        "contract_class_registry_bytecode_capsule_slot",
    );
    assert_aztec_nr_values_matches_derived(
        CONTRACT_CLASS_PUBLISHED_MAGIC_VALUE,
        "contract_class_published",
    );
    assert_aztec_nr_values_matches_derived(
        CONTRACT_CLASS_REGISTRY_PRIVATE_FUNCTION_BROADCASTED_MAGIC_VALUE,
        "contract_class_registry_private_function_broadcasted",
    );
    assert_aztec_nr_values_matches_derived(
        CONTRACT_CLASS_REGISTRY_UTILITY_FUNCTION_BROADCASTED_MAGIC_VALUE,
        "contract_class_registry_utility_function_broadcasted",
    );
    assert_aztec_nr_values_matches_derived(
        CONTRACT_INSTANCE_PUBLISHED_MAGIC_VALUE,
        "contract_instance_published",
    );
    assert_aztec_nr_values_matches_derived(
        CONTRACT_INSTANCE_UPDATED_MAGIC_VALUE,
        "contract_instance_updated",
    );
}
