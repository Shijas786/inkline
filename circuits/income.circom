pragma circom 2.2.0;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/eddsaposeidon.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";

// Proves: "a payroll issuer signed a statement for me, and each of its last
// three net salaries is at least minIncome", without revealing the salaries,
// the employee reference or the holder secret.
//
// Amounts are in cents, periodEnd and notBefore in unix seconds.
template IncomeProof() {
    signal input income[3];
    signal input periodEnd;
    signal input employeeRef;
    signal input holderSecret;

    signal input issuerAx;
    signal input issuerAy;
    signal input sigR8x;
    signal input sigR8y;
    signal input sigS;

    // The payout address, hashed into the field. It takes part in no other
    // constraint, but as a public input it is fixed by the proof.
    signal input borrower;
    signal input minIncome;
    signal input notBefore;

    signal output nullifier;
    signal output issuerHash;

    component holder = Poseidon(1);
    holder.inputs[0] <== holderSecret;

    component statement = Poseidon(6);
    for (var i = 0; i < 3; i++) statement.inputs[i] <== income[i];
    statement.inputs[3] <== periodEnd;
    statement.inputs[4] <== employeeRef;
    statement.inputs[5] <== holder.out;

    component sig = EdDSAPoseidonVerifier();
    sig.enabled <== 1;
    sig.Ax <== issuerAx;
    sig.Ay <== issuerAy;
    sig.R8x <== sigR8x;
    sig.R8y <== sigR8y;
    sig.S <== sigS;
    sig.M <== statement.out;

    component minBits = Num2Bits(40);
    minBits.in <== minIncome;
    component incomeBits[3];
    component enough[3];
    for (var i = 0; i < 3; i++) {
        incomeBits[i] = Num2Bits(40);
        incomeBits[i].in <== income[i];
        enough[i] = GreaterEqThan(40);
        enough[i].in[0] <== income[i];
        enough[i].in[1] <== minIncome;
        enough[i].out === 1;
    }

    component endBits = Num2Bits(40);
    endBits.in <== periodEnd;
    component startBits = Num2Bits(40);
    startBits.in <== notBefore;
    component fresh = GreaterEqThan(40);
    fresh.in[0] <== periodEnd;
    fresh.in[1] <== notBefore;
    fresh.out === 1;

    // One nullifier per employee per issuer: a second loan on the same salary
    // produces the same value, whatever wallet it is requested from.
    component nf = Poseidon(2);
    nf.inputs[0] <== employeeRef;
    nf.inputs[1] <== issuerAx;
    nullifier <== nf.out;

    component ih = Poseidon(2);
    ih.inputs[0] <== issuerAx;
    ih.inputs[1] <== issuerAy;
    issuerHash <== ih.out;

    signal borrowerSquare;
    borrowerSquare <== borrower * borrower;
}

component main {public [borrower, minIncome, notBefore]} = IncomeProof();
