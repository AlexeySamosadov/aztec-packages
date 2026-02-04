use super::{keccak::KeccakHasher, types::Node, utils::unroll_loop};

pub fn rlp_and_hash_branch_node(node: Node) -> [u64; 4] {
    // Compute the rlp length
    let mut len: u16 = 0;

    unroll_loop!(
        0_u32,
        16_u32,
        |i| {
            quote {
                if node.row_exist[$i] {
                    len += 33;
                } else {
                    len +=1;
                }
            }
        },
    );
    len += 1;

    let mut builder: KeccakHasher = KeccakHasher::new();

    // Add the length to the builder
    if len <= 55 {
        builder.add_byte(0xc0 + (len as u8));
    } else if len <= 255 {
        builder.add_byte(0xf8);
        builder.add_byte(len as u8);
    } else {
        builder.add_byte(0xf9);
        builder.add_byte((len >> 8) as u8); // high byte
        builder.add_byte((len & 0xff) as u8); // low byte
    }

    // Add the nodes to the builder
    // Nested quotes don't work very well yet, so unroll without unroll_loop
    comptime {
        let mut outer_iterations: [Quoted] = @[];
        for i in 0..16 {
            let mut inner_iterations: [Quoted] = @[];
            for j in 0..4 {
                inner_iterations = inner_iterations.push_back(
                    quote {
                        builder.add_u64(node.rows[$i][$j]);
                    },
                );
            }
            let inner_code = inner_iterations.join(quote {});
            outer_iterations = outer_iterations.push_back(
                quote {
                    if node.row_exist[$i] {
                        builder.add_byte(0xa0);
                        $inner_code
                    } else {
                        builder.add_byte(0x80);
                    }
                },
            );
        }
        outer_iterations.join(quote {})
    }

    // Empty inlined value (safe for main trie branches)
    builder.add_byte(0x80);

    builder.finish_to_limbs()
}
