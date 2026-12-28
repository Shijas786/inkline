#![no_std]
//! Inkline: USDC credit against a private proof of income.
//!
//! Lender money is supplied to a Blend pool and earns there until a loan draws
//! it. A loan is released only when a Groth16 proof shows that an accepted
//! payroll issuer signed three salaries above a stated floor. Every loan has its
//! own Protocol 30 `W...` address, so anyone can pay it with a plain transfer.
mod blend;
mod groth16;
mod strkey;
#[cfg(test)]
mod test;

use blend::{PoolClient, Request, RATE_SCALAR, SUPPLY, WITHDRAW};
pub use groth16::{Proof, VerifyingKey};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::bn254::Bn254Fr,
    panic_with_error, token,
    xdr::ToXdr,
    vec, Address, BytesN, Env, IntoVal, MuxedAddress, Symbol, Vec, U256,
};

const DAY: u64 = 86_400;
const LEDGERS_PER_DAY: u32 = 17_280;
const TTL_LOW: u32 = 30 * LEDGERS_PER_DAY;
const TTL_HIGH: u32 = 90 * LEDGERS_PER_DAY;

/// A statement must end within this many seconds of the loan.
const MAX_STATEMENT_AGE: u64 = 60 * DAY;
const GRACE: u64 = 7 * DAY;
/// One US cent in 7-decimal USDC units.
const CENT: i128 = 100_000;
const BPS: i128 = 10_000;
/// Share of the proven monthly income a first loan can reach, the step added
/// for each repaid loan, and the ceiling.
const BASE_LIMIT_BPS: i128 = 3_000;
const STEP_LIMIT_BPS: i128 = 1_000;
const TOP_LIMIT_BPS: i128 = 6_000;
/// Fee per started 30 days.
const FEE_BPS: i128 = 100;
/// Protects the first lender from share-price inflation.
const VIRTUAL: i128 = 1_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    InvalidTerm = 2,
    ProofRejected = 3,
    WrongBorrower = 4,
    UnknownIssuer = 5,
    StaleStatement = 6,
    IncomeInUse = 7,
    OverLimit = 8,
    LoanNotFound = 9,
    LoanClosed = 10,
    ReceiptUsed = 11,
    NothingReceived = 12,
    NotDue = 13,
    NotEnoughShares = 14,
    PoolShort = 15,
}

/// The circuit's public signals, in circuit order.
#[contracttype]
#[derive(Clone)]
pub struct Claim {
    pub nullifier: U256,
    pub issuer: U256,
    pub borrower: U256,
    /// Cents per month.
    pub min_income: U256,
    /// Unix seconds.
    pub not_before: U256,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Active = 0,
    Repaid = 1,
    Defaulted = 2,
}

#[contracttype]
#[derive(Clone)]
pub struct Loan {
    pub id: u64,
    pub borrower: Address,
    pub principal: i128,
    pub principal_due: i128,
    pub fee_due: i128,
    pub opened_at: u64,
    pub due_at: u64,
    pub min_income: u64,
    pub nullifier: U256,
    pub status: Status,
}

/// What the contract remembers about one salary.
#[contracttype]
#[derive(Clone)]
pub struct Record {
    pub open_loan: Option<u64>,
    pub repaid: u32,
    pub defaulted: bool,
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub admin: Address,
    pub keeper: Address,
    pub usdc: Address,
    pub pool: Address,
    pub reserve_index: u32,
    pub max_loan: i128,
}

#[contracttype]
#[derive(Clone)]
pub struct Stats {
    pub total_assets: i128,
    pub in_blend: i128,
    pub on_loan: i128,
    pub total_shares: i128,
    pub loans: u64,
    pub fees_earned: i128,
}

#[contracttype]
enum Key {
    Config,
    Vk,
    Issuer(U256),
    Loan(u64),
    LoansOf(Address),
    Record(U256),
    Receipt(BytesN<32>),
    Shares(Address),
    TotalShares,
    OnLoan,
    LoanCount,
    Fees,
}

#[contractevent(topics = ["proof"])]
pub struct ProofChecked {
    #[topic]
    pub accepted: bool,
    pub nullifier: U256,
    pub min_income: U256,
}

#[contractevent(topics = ["borrow"])]
pub struct Borrowed {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub borrower: Address,
    pub amount: i128,
    pub min_income: u64,
    pub due_at: u64,
}

#[contractevent(topics = ["repay"])]
pub struct Repayment {
    #[topic]
    pub loan_id: u64,
    pub amount: i128,
    pub remaining: i128,
}

#[contractevent(topics = ["default"])]
pub struct LoanDefaulted {
    #[topic]
    pub loan_id: u64,
    pub written_off: i128,
}

#[contractevent(topics = ["deposit"])]
pub struct Deposited {
    #[topic]
    pub lender: Address,
    pub amount: i128,
    pub shares: i128,
}

#[contractevent(topics = ["withdraw"])]
pub struct Withdrawn {
    #[topic]
    pub lender: Address,
    pub amount: i128,
    pub shares: i128,
}

#[contract]
pub struct Credit;

#[contractimpl]
impl Credit {
    pub fn __constructor(
        env: Env,
        admin: Address,
        keeper: Address,
        usdc: Address,
        pool: Address,
        max_loan: i128,
        vk: VerifyingKey,
        issuer: U256,
    ) {
        let reserve_index = PoolClient::new(&env, &pool).get_reserve(&usdc).config.index;
        let store = env.storage().instance();
        store.set(
            &Key::Config,
            &Config { admin, keeper, usdc, pool, reserve_index, max_loan },
        );
        store.set(&Key::Vk, &vk);
        store.set(&Key::Issuer(issuer), &true);
    }

    // ---- lenders ----

    pub fn deposit(env: Env, lender: Address, amount: i128) -> i128 {
        lender.require_auth();
        positive(&env, amount);
        let cfg = config(&env);
        let assets = total_assets(&env, &cfg);
        let supply = get(&env, &Key::TotalShares);
        let shares = amount * (supply + VIRTUAL) / (assets + VIRTUAL);
        positive(&env, shares);

        token::TokenClient::new(&env, &cfg.usdc).transfer(
            &lender,
            env.current_contract_address(),
            &amount,
        );
        supply_to_blend(&env, &cfg, amount);

        let key = Key::Shares(lender.clone());
        set_persistent(&env, &key, &(shares_of(&env, &key) + shares));
        env.storage().instance().set(&Key::TotalShares, &(supply + shares));
        bump(&env);
        Deposited { lender, amount, shares }.publish(&env);
        shares
    }

    pub fn withdraw(env: Env, lender: Address, shares: i128) -> i128 {
        lender.require_auth();
        positive(&env, shares);
        let key = Key::Shares(lender.clone());
        let held = shares_of(&env, &key);
        if shares > held {
            panic_with_error!(&env, Error::NotEnoughShares);
        }
        let cfg = config(&env);
        let supply = get(&env, &Key::TotalShares);
        let assets = total_assets(&env, &cfg);
        // After a default the virtual assets would quote slightly more than is left.
        let amount = (shares * (assets + VIRTUAL) / (supply + VIRTUAL)).min(assets);
        positive(&env, amount);

        set_persistent(&env, &key, &(held - shares));
        env.storage().instance().set(&Key::TotalShares, &(supply - shares));
        withdraw_from_blend(&env, &cfg, &lender, amount);
        bump(&env);
        Withdrawn { lender, amount, shares }.publish(&env);
        amount
    }

    // ---- proofs ----

    /// Read-only verification: anyone can simulate this for free.
    pub fn verify(env: Env, claim: Claim, proof: Proof) -> bool {
        proof_holds(&env, &claim, &proof)
    }

    /// The same check as a transaction, so a rejected proof leaves a public
    /// record instead of a failed transaction.
    pub fn check_proof(env: Env, claim: Claim, proof: Proof) -> bool {
        let accepted = proof_holds(&env, &claim, &proof);
        ProofChecked {
            accepted,
            nullifier: claim.nullifier,
            min_income: claim.min_income,
        }
        .publish(&env);
        accepted
    }

    // ---- borrowers ----

    pub fn borrow(
        env: Env,
        borrower: Address,
        amount: i128,
        term_days: u32,
        claim: Claim,
        proof: Proof,
    ) -> u64 {
        borrower.require_auth();
        positive(&env, amount);
        if term_days == 0 || term_days > 90 {
            panic_with_error!(&env, Error::InvalidTerm);
        }
        if claim.borrower != address_field(&env, &borrower) {
            panic_with_error!(&env, Error::WrongBorrower);
        }
        if !env.storage().instance().has(&Key::Issuer(claim.issuer.clone())) {
            panic_with_error!(&env, Error::UnknownIssuer);
        }
        let now = env.ledger().timestamp();
        let not_before = claim.not_before.to_u128().unwrap_or(0);
        if not_before < now.saturating_sub(MAX_STATEMENT_AGE) as u128 {
            panic_with_error!(&env, Error::StaleStatement);
        }
        let mut record = record_of(&env, &claim.nullifier);
        if record.open_loan.is_some() || record.defaulted {
            panic_with_error!(&env, Error::IncomeInUse);
        }
        // The circuit limits min_income to 40 bits, so a verified claim fits.
        if !proof_holds(&env, &claim, &proof) {
            panic_with_error!(&env, Error::ProofRejected);
        }
        let min_income = claim.min_income.to_u128().unwrap_or(0) as u64;
        let cfg = config(&env);
        if amount > limit(&cfg, min_income, record.repaid) {
            panic_with_error!(&env, Error::OverLimit);
        }

        let store = env.storage().instance();
        let id = store.get(&Key::LoanCount).unwrap_or(0u64) + 1;
        store.set(&Key::LoanCount, &id);
        store.set(&Key::OnLoan, &(get(&env, &Key::OnLoan) + amount));

        let months = term_days.div_ceil(30) as i128;
        let due_at = now + term_days as u64 * DAY;
        let loan = Loan {
            id,
            borrower: borrower.clone(),
            principal: amount,
            principal_due: amount,
            fee_due: (amount * FEE_BPS * months + BPS - 1) / BPS,
            opened_at: now,
            due_at,
            min_income,
            nullifier: claim.nullifier.clone(),
            status: Status::Active,
        };
        set_persistent(&env, &Key::Loan(id), &loan);
        record.open_loan = Some(id);
        set_persistent(&env, &Key::Record(claim.nullifier), &record);
        let list = Key::LoansOf(borrower.clone());
        let mut mine: Vec<u64> =
            env.storage().persistent().get(&list).unwrap_or_else(|| Vec::new(&env));
        mine.push_back(id);
        set_persistent(&env, &list, &mine);

        withdraw_from_blend(&env, &cfg, &borrower, amount);
        bump(&env);
        Borrowed { loan_id: id, borrower, amount, min_income, due_at }.publish(&env);
        id
    }

    /// The `W...` address that belongs to one loan.
    pub fn repayment_address(env: Env, loan_id: u64) -> MuxedAddress {
        load_loan(&env, loan_id);
        strkey::muxed_contract(&env, &env.current_contract_address(), loan_id)
    }

    /// Pays a loan in one call. Anyone can pay; at most what is owed is taken.
    pub fn repay(env: Env, payer: Address, loan_id: u64, amount: i128) -> i128 {
        payer.require_auth();
        positive(&env, amount);
        let loan = load_loan(&env, loan_id);
        let pay = amount.min(loan.principal_due + loan.fee_due);
        let cfg = config(&env);
        let to = strkey::muxed_contract(&env, &env.current_contract_address(), loan_id);
        token::TokenClient::new(&env, &cfg.usdc).transfer(&payer, &to, &pay);
        apply_payment(&env, &cfg, loan, pay)
    }

    /// Credits a plain transfer that reached a loan's `W...` address. A token
    /// transfer does not call the receiving contract, so the keeper reports it.
    /// The keeper can neither create nor send money: only USDC that has arrived and
    /// is not yet credited can be settled, once per receipt, and never paid out.
    /// Anything above what is owed waits for `refund`.
    pub fn settle(env: Env, loan_id: u64, amount: i128, receipt: BytesN<32>) -> i128 {
        let cfg = config(&env);
        cfg.keeper.require_auth();
        positive(&env, amount);
        let key = Key::Receipt(receipt);
        if env.storage().persistent().has(&key) {
            panic_with_error!(&env, Error::ReceiptUsed);
        }
        let this = env.current_contract_address();
        let usdc = token::TokenClient::new(&env, &cfg.usdc);
        // Credited USDC is always in Blend, so this balance is uncredited money.
        if usdc.balance(&this) < amount {
            panic_with_error!(&env, Error::NothingReceived);
        }
        set_persistent(&env, &key, &loan_id);

        let loan = load_loan(&env, loan_id);
        let pay = amount.min(loan.principal_due + loan.fee_due);
        apply_payment(&env, &cfg, loan, pay)
    }

    /// Writes off a loan after its grace period. Its salary is locked for good.
    pub fn mark_default(env: Env, loan_id: u64) {
        let mut loan = load_loan(&env, loan_id);
        if loan.status != Status::Active {
            panic_with_error!(&env, Error::LoanClosed);
        }
        if env.ledger().timestamp() <= loan.due_at + GRACE {
            panic_with_error!(&env, Error::NotDue);
        }
        loan.status = Status::Defaulted;
        let written_off = loan.principal_due;
        let mut record = record_of(&env, &loan.nullifier);
        record.open_loan = None;
        record.defaulted = true;
        set_persistent(&env, &Key::Record(loan.nullifier.clone()), &record);
        set_persistent(&env, &Key::Loan(loan_id), &loan);
        let on_loan = get(&env, &Key::OnLoan) - written_off;
        env.storage().instance().set(&Key::OnLoan, &on_loan);
        LoanDefaulted { loan_id, written_off }.publish(&env);
    }

    // ---- admin ----

    /// Returns uncredited USDC, such as an overpayment, and spends its receipt so
    /// the same transfer cannot be settled later with someone else's money. Lender
    /// money is in Blend and out of reach of this call.
    pub fn refund(env: Env, to: Address, amount: i128, receipt: BytesN<32>) {
        let cfg = config(&env);
        cfg.admin.require_auth();
        positive(&env, amount);
        set_persistent(&env, &Key::Receipt(receipt), &0u64);
        token::TokenClient::new(&env, &cfg.usdc).transfer(
            &env.current_contract_address(),
            &to,
            &amount,
        );
    }

    pub fn set_issuer(env: Env, issuer: U256, accepted: bool) {
        config(&env).admin.require_auth();
        let store = env.storage().instance();
        if accepted {
            store.set(&Key::Issuer(issuer), &true);
        } else {
            store.remove(&Key::Issuer(issuer));
        }
    }

    pub fn set_max_loan(env: Env, max_loan: i128) {
        let mut cfg = config(&env);
        cfg.admin.require_auth();
        cfg.max_loan = max_loan;
        env.storage().instance().set(&Key::Config, &cfg);
    }

    // ---- views ----

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn stats(env: Env) -> Stats {
        let cfg = config(&env);
        let in_blend = blend_value(&env, &cfg);
        let on_loan = get(&env, &Key::OnLoan);
        Stats {
            total_assets: in_blend + on_loan,
            in_blend,
            on_loan,
            total_shares: get(&env, &Key::TotalShares),
            loans: env.storage().instance().get(&Key::LoanCount).unwrap_or(0),
            fees_earned: get(&env, &Key::Fees),
        }
    }

    pub fn loan(env: Env, loan_id: u64) -> Loan {
        load_loan(&env, loan_id)
    }

    pub fn loans_of(env: Env, borrower: Address) -> Vec<u64> {
        env.storage()
            .persistent()
            .get(&Key::LoansOf(borrower))
            .unwrap_or_else(|| Vec::new(&env))
    }

    pub fn record(env: Env, nullifier: U256) -> Record {
        record_of(&env, &nullifier)
    }

    pub fn shares(env: Env, lender: Address) -> i128 {
        shares_of(&env, &Key::Shares(lender))
    }

    /// The most a borrower can take for a proven income (cents per month).
    pub fn credit_limit(env: Env, min_income: u64, repaid: u32) -> i128 {
        limit(&config(&env), min_income, repaid)
    }

    /// The field element a proof must carry to pay out to `borrower`.
    pub fn borrower_field(env: Env, borrower: Address) -> U256 {
        address_field(&env, &borrower)
    }
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

fn get(env: &Env, key: &Key) -> i128 {
    env.storage().instance().get(key).unwrap_or(0)
}

fn shares_of(env: &Env, key: &Key) -> i128 {
    env.storage().persistent().get(key).unwrap_or(0)
}

fn set_persistent<V: IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V) {
    let store = env.storage().persistent();
    store.set(key, value);
    store.extend_ttl(key, TTL_LOW, TTL_HIGH);
}

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(TTL_LOW, TTL_HIGH);
}

fn positive(env: &Env, amount: i128) {
    if amount <= 0 {
        panic_with_error!(env, Error::InvalidAmount);
    }
}

fn load_loan(env: &Env, id: u64) -> Loan {
    env.storage()
        .persistent()
        .get(&Key::Loan(id))
        .unwrap_or_else(|| panic_with_error!(env, Error::LoanNotFound))
}

fn record_of(env: &Env, nullifier: &U256) -> Record {
    env.storage()
        .persistent()
        .get(&Key::Record(nullifier.clone()))
        .unwrap_or(Record { open_loan: None, repaid: 0, defaulted: false })
}

fn limit(cfg: &Config, min_income: u64, repaid: u32) -> i128 {
    let bps = (BASE_LIMIT_BPS + STEP_LIMIT_BPS * repaid.min(3) as i128).min(TOP_LIMIT_BPS);
    (min_income as i128 * CENT * bps / BPS).min(cfg.max_loan)
}

/// sha256 of the address XDR with the top byte cleared, so it fits the field.
fn address_field(env: &Env, address: &Address) -> U256 {
    let mut hash = env.crypto().sha256(&address.to_xdr(env)).to_array();
    hash[0] = 0;
    U256::from_be_bytes(env, &BytesN::from_array(env, &hash).into())
}

fn proof_holds(env: &Env, claim: &Claim, proof: &Proof) -> bool {
    let vk: VerifyingKey = env.storage().instance().get(&Key::Vk).unwrap();
    let signals = [
        &claim.nullifier,
        &claim.issuer,
        &claim.borrower,
        &claim.min_income,
        &claim.not_before,
    ];
    let mut inputs = Vec::new(env);
    for signal in signals {
        let fr = Bn254Fr::from_u256(signal.clone());
        // A signal above the field order would alias a smaller one and give one
        // salary several nullifiers.
        if fr.to_u256() != *signal {
            return false;
        }
        inputs.push_back(fr);
    }
    groth16::verify(env, &vk, proof, &inputs)
}

fn blend_value(env: &Env, cfg: &Config) -> i128 {
    let pool = PoolClient::new(env, &cfg.pool);
    let held = pool
        .get_positions(&env.current_contract_address())
        .supply
        .get(cfg.reserve_index)
        .unwrap_or(0);
    if held == 0 {
        return 0;
    }
    held * pool.get_reserve(&cfg.usdc).data.b_rate / RATE_SCALAR
}

fn total_assets(env: &Env, cfg: &Config) -> i128 {
    blend_value(env, cfg) + get(env, &Key::OnLoan)
}

fn supply_to_blend(env: &Env, cfg: &Config, amount: i128) {
    let this = env.current_contract_address();
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: cfg.usdc.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (this.clone(), cfg.pool.clone(), amount).into_val(env),
            },
            sub_invocations: Vec::new(env),
        }),
    ]);
    submit(env, cfg, &this, SUPPLY, amount);
}

fn withdraw_from_blend(env: &Env, cfg: &Config, to: &Address, amount: i128) {
    // Blend pays out what it can and does not fail, so a short payout would leave
    // a lender or borrower with less than the books say.
    if amount > blend_value(env, cfg) {
        panic_with_error!(env, Error::PoolShort);
    }
    submit(env, cfg, to, WITHDRAW, amount);
}

fn submit(env: &Env, cfg: &Config, to: &Address, request_type: u32, amount: i128) {
    let this = env.current_contract_address();
    PoolClient::new(env, &cfg.pool).submit(
        &this,
        &this,
        to,
        &vec![env, Request { address: cfg.usdc.clone(), amount, request_type }],
    );
}

/// Applies USDC already held by the contract to a loan, fee first, and returns
/// what is still owed.
fn apply_payment(env: &Env, cfg: &Config, mut loan: Loan, amount: i128) -> i128 {
    if loan.status != Status::Active {
        panic_with_error!(env, Error::LoanClosed);
    }
    let fee = amount.min(loan.fee_due);
    let principal = amount - fee;
    loan.fee_due -= fee;
    loan.principal_due -= principal;
    let remaining = loan.fee_due + loan.principal_due;

    let store = env.storage().instance();
    store.set(&Key::OnLoan, &(get(env, &Key::OnLoan) - principal));
    store.set(&Key::Fees, &(get(env, &Key::Fees) + fee));
    if remaining == 0 {
        loan.status = Status::Repaid;
        let mut record = record_of(env, &loan.nullifier);
        record.open_loan = None;
        record.repaid += 1;
        set_persistent(env, &Key::Record(loan.nullifier.clone()), &record);
    }
    set_persistent(env, &Key::Loan(loan.id), &loan);
    supply_to_blend(env, cfg, amount);
    bump(env);
    Repayment { loan_id: loan.id, amount, remaining }.publish(env);
    remaining
}
