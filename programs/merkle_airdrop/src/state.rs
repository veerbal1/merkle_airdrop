use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct AirdropConfig {
    pub admin: Pubkey,
    pub root: [u8; 32],
    pub mint: Pubkey,
    pub claim_end_time: i64,
    pub bump: u8,

    pub vault_bump: u8,
}

impl AirdropConfig {
    pub const LEN: usize = 8 + Self::INIT_SPACE;
}

#[account]
#[derive(InitSpace)]
pub struct ClaimAccount {
    pub claimed_amount: u64,
    pub claimed_at: i64,
    pub bump: u8,
}

impl ClaimAccount {
    pub const LEN: usize = 8 + Self::INIT_SPACE;
}
