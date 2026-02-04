use std::static_assert;

pub comptime fn unroll_loop(start: u32, end: u32, body: fn(u32) -> Quoted) -> Quoted {
    let mut iterations: [Quoted] = @[];
    for i in start..end {
        iterations = iterations.push_back(body(i));
    }
    iterations.join(quote {})
}

pub fn balance_to_field(balance: [u8; 32], balance_length: u8) -> Field {
    let mut result: Field = 0;
    for i in 0..(balance_length as u32) {
        result = result * 256;
        result = result + balance[i] as Field;
    }
    result
}

pub fn to_nibbles<let N: u32, let K: u32>(bytes: [u8; N]) -> [u8; K] {
    static_assert(
        (N * 2) == K,
        "Nibble amount should be double the byte amount",
    );
    let mut nibbles: [u8; K] = [0; K];
    for i in 0..N {
        let byte = bytes[i];
        nibbles[i * 2] = byte >> 4;
        nibbles[i * 2 + 1] = (byte << 4) >> 4;
    }
    nibbles
}

#[inline_always]
pub fn get_low_nibble(byte: u8) -> u8 {
    (byte << 4) >> 4
}

#[inline_always]
pub fn get_high_nibble(byte: u8) -> u8 {
    byte >> 4
}
