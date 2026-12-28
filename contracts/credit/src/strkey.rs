//! Builds the Protocol 30 `W...` address for a (contract, id) pair.
//!
//! The SDK can parse a muxed contract strkey but has no guest constructor that
//! takes an id, so the contract encodes the strkey itself.
use soroban_sdk::{Address, Bytes, Env, MuxedAddress};

const VERSION_CONTRACT: u8 = 2 << 3;
const VERSION_MUXED_CONTRACT: u8 = 22 << 3;
const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

fn crc16(data: &[u8]) -> u16 {
    let mut crc: u16 = 0;
    for byte in data {
        crc ^= (*byte as u16) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 { (crc << 1) ^ 0x1021 } else { crc << 1 };
        }
    }
    crc
}

fn encode(input: &[u8], out: &mut [u8]) {
    let (mut buffer, mut bits, mut n) = (0u32, 0u32, 0usize);
    for byte in input {
        buffer = (buffer << 8) | *byte as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out[n] = ALPHABET[((buffer >> bits) & 31) as usize];
            n += 1;
        }
        buffer &= (1 << bits) - 1;
    }
    if bits > 0 {
        out[n] = ALPHABET[((buffer << (5 - bits)) & 31) as usize];
    }
}

fn decode(input: &[u8; 56]) -> [u8; 35] {
    let mut out = [0u8; 35];
    let (mut buffer, mut bits, mut n) = (0u32, 0u32, 0usize);
    for c in input {
        let value = if *c >= b'A' { *c - b'A' } else { *c - b'2' + 26 };
        buffer = (buffer << 5) | value as u32;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out[n] = (buffer >> bits) as u8;
            n += 1;
        }
        buffer &= (1 << bits) - 1;
    }
    out
}

pub fn muxed_contract(env: &Env, contract: &Address, id: u64) -> MuxedAddress {
    let mut text = [0u8; 56];
    contract.to_string().copy_into_slice(&mut text);
    let raw = decode(&text);
    debug_assert!(raw[0] == VERSION_CONTRACT);

    let mut payload = [0u8; 43];
    payload[0] = VERSION_MUXED_CONTRACT;
    payload[1..33].copy_from_slice(&raw[1..33]);
    payload[33..41].copy_from_slice(&id.to_be_bytes());
    let crc = crc16(&payload[..41]);
    payload[41..].copy_from_slice(&crc.to_le_bytes());

    let mut out = [0u8; 69];
    encode(&payload, &mut out);
    MuxedAddress::from_string_bytes(&Bytes::from_slice(env, &out))
}
