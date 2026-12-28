extern crate std;

use crate::{
    blend::{Positions, Request, Reserve, ReserveConfig, ReserveData, RATE_SCALAR, SUPPLY, WITHDRAW},
    Claim, Credit, CreditClient, Error, Proof, Status, VerifyingKey, DAY,
};
use serde_json::Value;
use soroban_sdk::{
    contract, contractimpl, map,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine},
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, Map, MuxedAddress, Vec, U256,
};
use std::string::String;

const USDC: i128 = 10_000_000;
const PROOF: &str = include_str!("../fixtures/proof.json");
const VK: &str = include_str!("../../../web/public/zk/verification_key.json");

/// A Blend stand-in that moves real token balances at a fixed 1.0 rate.
#[contract]
struct MockPool;

#[contractimpl]
impl MockPool {
    pub fn get_reserve(env: Env, asset: Address) -> Reserve {
        let _ = &env;
        Reserve {
            asset,
            config: ReserveConfig {
                c_factor: 0,
                decimals: 7,
                enabled: true,
                index: 3,
                l_factor: 0,
                max_util: 0,
                r_base: 0,
                r_one: 0,
                r_three: 0,
                r_two: 0,
                reactivity: 0,
                supply_cap: i128::MAX,
                util: 0,
            },
            data: ReserveData {
                b_rate: RATE_SCALAR,
                b_supply: 0,
                backstop_credit: 0,
                d_rate: RATE_SCALAR,
                d_supply: 0,
                ir_mod: 0,
                last_time: 0,
            },
            scalar: USDC,
        }
    }

    pub fn get_positions(env: Env, address: Address) -> Positions {
        let held: i128 = env.storage().persistent().get(&address).unwrap_or(0);
        Positions { collateral: Map::new(&env), liabilities: Map::new(&env), supply: map![&env, (3, held)] }
    }

    pub fn submit(env: Env, from: Address, spender: Address, to: Address, requests: Vec<Request>) -> Positions {
        spender.require_auth();
        let mut held: i128 = env.storage().persistent().get(&from).unwrap_or(0);
        for r in requests.iter() {
            let token = TokenClient::new(&env, &r.address);
            let this = env.current_contract_address();
            match r.request_type {
                SUPPLY => {
                    token.transfer(&spender, &this, &r.amount);
                    held += r.amount;
                }
                WITHDRAW => {
                    // Like Blend, pays what the position covers instead of failing.
                    let paid = r.amount.min(held);
                    token.transfer(&this, &to, &paid);
                    held -= paid;
                }
                _ => panic!(),
            }
        }
        env.storage().persistent().set(&from, &held);
        Self::get_positions(env, from)
    }
}

fn field(v: &Value) -> [u8; 32] {
    // Decimal string to 32 big-endian bytes.
    let mut out = [0u8; 32];
    for digit in v.as_str().unwrap().bytes() {
        let mut carry = (digit - b'0') as u32;
        for byte in out.iter_mut().rev() {
            let x = *byte as u32 * 10 + carry;
            *byte = x as u8;
            carry = x >> 8;
        }
    }
    out
}

fn g1(env: &Env, p: &Value) -> Bn254G1Affine {
    let mut b = [0u8; 64];
    b[..32].copy_from_slice(&field(&p[0]));
    b[32..].copy_from_slice(&field(&p[1]));
    Bn254G1Affine::from_bytes(BytesN::from_array(env, &b))
}

fn g2(env: &Env, p: &Value) -> Bn254G2Affine {
    let mut b = [0u8; 128];
    // Hosts take the imaginary part first, snarkjs writes the real part first.
    for (i, v) in [&p[0][1], &p[0][0], &p[1][1], &p[1][0]].into_iter().enumerate() {
        b[i * 32..(i + 1) * 32].copy_from_slice(&field(v));
    }
    Bn254G2Affine::from_bytes(BytesN::from_array(env, &b))
}

struct Setup {
    env: Env,
    credit: CreditClient<'static>,
    usdc: TokenClient<'static>,
    lender: Address,
    borrower: Address,
    claim: Claim,
    proof: Proof,
}

/// Uses the real verifying key and a committed proof. That proof is bound to the
/// field value 42, which is no address, so it can never pay out. The paid path is
/// covered on testnet by scripts/e2e.mjs.
fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    let fixture: Value = serde_json::from_str(PROOF).unwrap();
    let vk: Value = serde_json::from_str(VK).unwrap();
    let signal = |i: usize| U256::from_be_bytes(&env, &BytesN::from_array(&env, &field(&fixture["publicSignals"][i])).into());

    let claim = Claim {
        nullifier: signal(0),
        issuer: signal(1),
        borrower: signal(2),
        min_income: signal(3),
        not_before: signal(4),
    };
    env.ledger().set_timestamp(claim.not_before.to_u128().unwrap() as u64 + DAY);

    let mut ic = Vec::new(&env);
    for p in vk["IC"].as_array().unwrap() {
        ic.push_back(g1(&env, p));
    }
    let vk = VerifyingKey {
        alpha: g1(&env, &vk["vk_alpha_1"]),
        beta: g2(&env, &vk["vk_beta_2"]),
        gamma: g2(&env, &vk["vk_gamma_2"]),
        delta: g2(&env, &vk["vk_delta_2"]),
        ic,
    };
    let proof = Proof {
        a: g1(&env, &fixture["proof"]["pi_a"]),
        b: g2(&env, &fixture["proof"]["pi_b"]),
        c: g1(&env, &fixture["proof"]["pi_c"]),
    };

    let usdc = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
    let pool = env.register(MockPool, ());
    let credit = env.register(
        Credit,
        (
            Address::generate(&env),
            Address::generate(&env),
            usdc.clone(),
            pool,
            100 * USDC,
            vk,
            claim.issuer.clone(),
        ),
    );
    let lender = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mint(&lender, &(1_000 * USDC));
    Setup {
        credit: CreditClient::new(&env, &credit),
        usdc: TokenClient::new(&env, &usdc),
        lender,
        borrower: Address::generate(&env),
        claim,
        proof,
        env,
    }
}

/// Opens a loan directly in storage, for tests about what happens after one.
fn open_loan(s: &Setup, amount: i128) -> u64 {
    use crate::{get, withdraw_from_blend, Key, Loan, Record};
    s.env.as_contract(&s.credit.address, || {
        let env = &s.env;
        let now = env.ledger().timestamp();
        let id = env.storage().instance().get(&Key::LoanCount).unwrap_or(0u64) + 1;
        env.storage().instance().set(&Key::LoanCount, &id);
        env.storage().instance().set(&Key::OnLoan, &(get(env, &Key::OnLoan) + amount));
        env.storage().persistent().set(
            &Key::Loan(id),
            &Loan {
                id,
                borrower: s.borrower.clone(),
                principal: amount,
                principal_due: amount,
                fee_due: amount / 100,
                opened_at: now,
                due_at: now + 30 * DAY,
                min_income: 300_000,
                nullifier: s.claim.nullifier.clone(),
                status: Status::Active,
            },
        );
        env.storage().persistent().set(
            &Key::Record(s.claim.nullifier.clone()),
            &Record { open_loan: Some(id), repaid: 0, defaulted: false },
        );
        withdraw_from_blend(env, &crate::config(env), &s.borrower, amount);
        id
    })
}

fn code<T, E>(r: Result<Result<T, E>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>) -> Error {
    match r {
        Err(Ok(e)) => Error::try_from(e).unwrap(),
        _ => panic!("expected a contract error"),
    }
}

#[test]
fn accepts_the_real_proof_and_rejects_every_changed_signal() {
    let s = setup();
    assert!(s.credit.verify(&s.claim, &s.proof));
    let one = U256::from_u32(&s.env, 1);
    for i in 0..5 {
        let mut c = s.claim.clone();
        let slot = match i {
            0 => &mut c.nullifier,
            1 => &mut c.issuer,
            2 => &mut c.borrower,
            3 => &mut c.min_income,
            _ => &mut c.not_before,
        };
        *slot = slot.add(&one);
        assert!(!s.credit.verify(&c, &s.proof), "signal {i}");
        assert!(!s.credit.check_proof(&c, &s.proof), "signal {i}");
    }
    let mut p = s.proof.clone();
    p.a = -p.a;
    assert!(!s.credit.verify(&s.claim, &p));
}

#[test]
fn rejects_a_signal_written_above_the_field_order() {
    let s = setup();
    let order = U256::from_be_bytes(
        &s.env,
        &BytesN::from_array(
            &s.env,
            &field(&Value::String(String::from(
                "21888242871839275222246405745257275088548364400416034343698204186575808495617",
            ))),
        )
        .into(),
    );
    let mut c = s.claim.clone();
    c.nullifier = c.nullifier.add(&order);
    assert!(!s.credit.verify(&c, &s.proof));
}

#[test]
fn a_proof_pays_only_the_wallet_it_names() {
    let s = setup();
    s.credit.deposit(&s.lender, &(500 * USDC));
    let r = s.credit.try_borrow(&s.borrower, &(10 * USDC), &30, &s.claim, &s.proof);
    assert_eq!(code(r), Error::WrongBorrower);

    let mut c = s.claim.clone();
    c.borrower = s.credit.borrower_field(&s.borrower);
    let r = s.credit.try_borrow(&s.borrower, &(10 * USDC), &30, &c, &s.proof);
    assert_eq!(code(r), Error::ProofRejected);
}

#[test]
fn borrow_checks_issuer_age_and_reuse_before_paying() {
    let s = setup();
    s.credit.deposit(&s.lender, &(500 * USDC));
    let mut c = s.claim.clone();
    c.borrower = s.credit.borrower_field(&s.borrower);

    let id = open_loan(&s, 10 * USDC);
    assert_eq!(code(s.credit.try_borrow(&s.borrower, &USDC, &30, &c, &s.proof)), Error::IncomeInUse);
    s.credit.repay(&s.borrower, &id, &USDC);

    s.credit.set_issuer(&c.issuer, &false);
    assert_eq!(code(s.credit.try_borrow(&s.borrower, &USDC, &30, &c, &s.proof)), Error::UnknownIssuer);
    s.credit.set_issuer(&c.issuer, &true);

    s.env.ledger().set_timestamp(s.env.ledger().timestamp() + 61 * DAY);
    assert_eq!(code(s.credit.try_borrow(&s.borrower, &USDC, &30, &c, &s.proof)), Error::StaleStatement);
}

#[test]
fn repayment_address_matches_the_protocol_encoding() {
    let s = setup();
    s.credit.deposit(&s.lender, &(500 * USDC));
    let id = open_loan(&s, 10 * USDC);
    let address = s.credit.repayment_address(&id);
    assert_eq!(address, <MuxedAddress as soroban_sdk::testutils::MuxedAddress>::new(&s.credit.address, id));
    assert_eq!(address.id(), Some(id));
    assert_eq!(address.address(), s.credit.address);
}

#[test]
fn repaying_in_full_closes_the_loan_and_pays_lenders() {
    let s = setup();
    let shares = s.credit.deposit(&s.lender, &(500 * USDC));
    let id = open_loan(&s, 50 * USDC);
    assert_eq!(s.credit.stats().total_assets, 500 * USDC);
    StellarAssetClient::new(&s.env, &s.usdc.address).mint(&s.borrower, &(10 * USDC));

    assert_eq!(s.credit.repay(&s.borrower, &id, &(20 * USDC)), 30 * USDC + USDC / 2);
    assert_eq!(s.credit.repay(&s.borrower, &id, &(1_000 * USDC)), 0);
    assert_eq!(s.usdc.balance(&s.borrower), 10 * USDC - USDC / 2);
    assert_eq!(s.credit.loan(&id).status, Status::Repaid);
    let record = s.credit.record(&s.claim.nullifier);
    assert_eq!((record.open_loan, record.repaid), (None, 1));

    let stats = s.credit.stats();
    assert_eq!((stats.on_loan, stats.fees_earned), (0, USDC / 2));
    let out = s.credit.withdraw(&s.lender, &shares);
    assert!(out > 500 * USDC && out <= 500 * USDC + USDC / 2);
}

#[test]
fn a_plain_transfer_to_the_loan_address_is_settled_once() {
    let s = setup();
    s.credit.deposit(&s.lender, &(500 * USDC));
    let id = open_loan(&s, 50 * USDC);
    let receipt = BytesN::from_array(&s.env, &[9; 32]);
    assert_eq!(code(s.credit.try_settle(&id, &USDC, &receipt)), Error::NothingReceived);

    let employer = s.lender.clone();
    s.usdc.transfer(&employer, s.credit.repayment_address(&id), &(60 * USDC));
    assert_eq!(s.credit.settle(&id, &(60 * USDC), &receipt), 0);
    assert_eq!(s.credit.loan(&id).status, Status::Repaid);
    // 50.5 was owed. The keeper cannot send the rest anywhere; the admin returns it.
    let extra = 9 * USDC + USDC / 2;
    assert_eq!(s.usdc.balance(&s.borrower), 50 * USDC);
    assert_eq!(s.usdc.balance(&s.credit.address), extra);
    s.credit.refund(&employer, &extra, &receipt);
    assert_eq!(s.usdc.balance(&s.credit.address), 0);
    assert_eq!(code(s.credit.try_settle(&id, &USDC, &receipt)), Error::ReceiptUsed);
}

#[test]
fn default_waits_for_grace_then_locks_the_salary() {
    let s = setup();
    s.credit.deposit(&s.lender, &(500 * USDC));
    let id = open_loan(&s, 50 * USDC);
    assert_eq!(code(s.credit.try_mark_default(&id)), Error::NotDue);
    s.env.ledger().set_timestamp(s.env.ledger().timestamp() + 38 * DAY);
    s.credit.mark_default(&id);
    assert!(s.credit.record(&s.claim.nullifier).defaulted);
    assert_eq!(s.credit.stats().total_assets, 450 * USDC);
    let mut c = s.claim.clone();
    c.borrower = s.credit.borrower_field(&s.borrower);
    assert_eq!(code(s.credit.try_borrow(&s.borrower, &USDC, &30, &c, &s.proof)), Error::IncomeInUse);
}

#[test]
fn limit_grows_with_repaid_loans_up_to_a_ceiling() {
    let s = setup();
    // 100.00 a month keeps every tier under the 100 USDC loan cap.
    let at = |repaid| s.credit.credit_limit(&10_000, &repaid);
    assert_eq!((at(0), at(1), at(3), at(9)), (30 * USDC, 40 * USDC, 60 * USDC, 60 * USDC));
    assert_eq!(s.credit.credit_limit(&1_000_000, &0), 100 * USDC);
}

#[test]
fn lenders_cannot_take_more_than_their_shares() {
    let s = setup();
    let shares = s.credit.deposit(&s.lender, &(100 * USDC));
    assert_eq!(code(s.credit.try_withdraw(&s.lender, &(shares + 1))), Error::NotEnoughShares);
}

#[test]
fn a_short_pool_refuses_instead_of_paying_less() {
    let s = setup();
    let shares = s.credit.deposit(&s.lender, &(100 * USDC));
    open_loan(&s, 60 * USDC);
    assert_eq!(code(s.credit.try_withdraw(&s.lender, &shares)), Error::PoolShort);
    assert_eq!(s.credit.shares(&s.lender), shares);

    let cfg = s.credit.config();
    let draw = s.env.as_contract(&s.credit.address, || crate::blend_value(&s.env, &cfg));
    assert_eq!(draw, 40 * USDC);
    s.credit.withdraw(&s.lender, &(shares * 2 / 5));
}

#[test]
#[should_panic(expected = "Error(Contract, #15)")]
fn a_loan_larger_than_the_position_is_not_booked() {
    let s = setup();
    s.credit.deposit(&s.lender, &(10 * USDC));
    open_loan(&s, 20 * USDC);
}

#[test]
fn a_refunded_transfer_cannot_be_settled_with_other_money() {
    let s = setup();
    s.credit.deposit(&s.lender, &(500 * USDC));
    let id = open_loan(&s, 50 * USDC);
    let receipt = BytesN::from_array(&s.env, &[7; 32]);
    s.usdc.transfer(&s.lender, s.credit.repayment_address(&id), &(10 * USDC));
    s.credit.refund(&s.lender, &(10 * USDC), &receipt);
    s.usdc.transfer(&s.lender, s.credit.repayment_address(&id), &(10 * USDC));
    assert_eq!(code(s.credit.try_settle(&id, &(10 * USDC), &receipt)), Error::ReceiptUsed);
}

#[test]
fn the_last_lender_can_leave_after_a_default() {
    let s = setup();
    let shares = s.credit.deposit(&s.lender, &(100 * USDC));
    let id = open_loan(&s, 50 * USDC);
    s.env.ledger().set_timestamp(s.env.ledger().timestamp() + 38 * DAY);
    s.credit.mark_default(&id);
    assert_eq!(s.credit.withdraw(&s.lender, &shares), 50 * USDC);
}
