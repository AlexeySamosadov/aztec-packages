use super::{keccak::KeccakHasher, types::{ExtensionHeader, Node}, utils::unroll_loop};

pub fn rlp_and_hash_extension_node(node: Node, header: ExtensionHeader) -> [u64; 4] {
    let mut builder: KeccakHasher = KeccakHasher::new();
    // We always rlp encode the first nibble
    let extension_length_size = header.extension_length + 1;

    let rlp_data_length: u8 = extension_length_size + 33 + (extension_length_size != 1) as u8;

    if rlp_data_length > 55 {
        builder.add_byte(0xF8);
        builder.add_byte(rlp_data_length);
    } else {
        builder.add_byte(0xC0 + rlp_data_length);
    }
    if extension_length_size != 1 {
        builder.add_byte(0x80 + extension_length_size);
    }
    builder.add_byte(((header.is_odd as u8) << 4) + header.first_nibble);

    unroll_loop!(
        0_u32,
        31_u32,
        |i| {
            quote {
                if $i as u8 < header.extension_length {
                    builder.add_byte(node.get_row_byte(1, $i));
                }
            }
        },
    );
    builder.add_byte(0xA0);

    unroll_loop!(
        0_u32,
        4_u32,
        |i| {
            quote {
                builder.add_u64(node.rows[2][$i]);
            }
        },
    );
    builder.finish_to_limbs()
}
