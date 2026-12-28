//! Groth16 verification over BN254 with the Protocol 25/26 host functions.
use soroban_sdk::{
    contracttype,
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    vec, Env, Vec,
};

#[contracttype]
#[derive(Clone)]
pub struct VerifyingKey {
    pub alpha: Bn254G1Affine,
    pub beta: Bn254G2Affine,
    pub gamma: Bn254G2Affine,
    pub delta: Bn254G2Affine,
    pub ic: Vec<Bn254G1Affine>,
}

#[contracttype]
#[derive(Clone)]
pub struct Proof {
    pub a: Bn254G1Affine,
    pub b: Bn254G2Affine,
    pub c: Bn254G1Affine,
}

pub fn verify(env: &Env, vk: &VerifyingKey, proof: &Proof, inputs: &Vec<Bn254Fr>) -> bool {
    if inputs.len() + 1 != vk.ic.len() {
        return false;
    }
    let bn = env.crypto().bn254();
    let mut points = vk.ic.clone();
    let constant = points.pop_front_unchecked();
    let vk_x = bn.g1_add(&constant, &bn.g1_msm(points, inputs.clone()));

    // e(-A, B) * e(alpha, beta) * e(vk_x, gamma) * e(C, delta) == 1
    bn.pairing_check(
        vec![env, -proof.a.clone(), vk.alpha.clone(), vk_x, proof.c.clone()],
        vec![
            env,
            proof.b.clone(),
            vk.beta.clone(),
            vk.gamma.clone(),
            vk.delta.clone(),
        ],
    )
}
