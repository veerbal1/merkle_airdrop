use anchor_lang::prelude::*;
use anchor_lang::solana_program::keccak;
use anchor_spl::token::{Mint, Token, TokenAccount};
use anchor_spl::token;
use state::*;

declare_id!("6UTQSQirVGjGoMKrJo3bvAV653JREfUGh4ZVBapFUNJm");

#[error_code]
pub enum ErrorCode {
    #[msg("Tokens have already been claimed!")]
    AlreadyClaimed,

    #[msg("Invalid proof")]
    InvalidProof,

    #[msg("Claim period has not ended yet")]
    ClaimPeriodNotEnded,
}

mod state;

#[program]
pub mod merkle_airdrop {
    use super::*;

    pub fn initialize(
        ctx: Context<Initialize>,
        merkle_root: [u8; 32],
        claim_end_time: i64,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.root = merkle_root;
        config.bump = ctx.bumps.config;

        config.mint = ctx.accounts.mint.key();
        config.vault_bump = ctx.bumps.vault;
        config.claim_end_time = claim_end_time;
        Ok(())
    }

    pub fn claim(ctx: Context<Claim>, proof: Vec<[u8; 32]>, amount: u64) -> Result<()> {
        let config = &ctx.accounts.config;

        // TODO: 1. Verify Merkle proof
        let mut current_hash = keccak::hash(ctx.accounts.user.key().as_ref()).to_bytes();

        for sibling in proof.iter() {
            let (left, right) = if current_hash <= *sibling {
                (current_hash, *sibling)
            } else {
                (*sibling, current_hash)
            };
            let combined = [left, right].concat();
            current_hash = keccak::hash(&combined).to_bytes();
        }

        require!(current_hash == config.root, ErrorCode::InvalidProof);
        // TODO: 2. Transfer tokens from vault to user
        let signer_seeds = &[b"vault".as_ref(), &[config.vault_bump]];

        let signer = &[&signer_seeds[..]];

        let cpi_accounts = token::Transfer {
            from: ctx.accounts.vault.to_account_info(),
            to: ctx.accounts.user_token_account.to_account_info(),
            authority: ctx.accounts.vault.to_account_info(),
        };

        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer);

        token::transfer(cpi_ctx, amount)?;
        // TODO: 3. Store claim data

        let claim_account = &mut ctx.accounts.claim_account;
        claim_account.claimed_amount = amount;
        claim_account.bump = ctx.bumps.claim_account;
        claim_account.claimed_at = Clock::get()?.unix_timestamp;

        Ok(())
    }

    pub fn withdraw(ctx: Context<Withdraw>) -> Result<()> {
        let config = &ctx.accounts.config;
        let current_time = Clock::get()?.unix_timestamp;

        // Ensure claim period has ended
        require!(
            current_time >= config.claim_end_time,
            ErrorCode::ClaimPeriodNotEnded
        );

        // Get all tokens from vault
        let vault_balance = ctx.accounts.vault.amount;

        // Transfer all tokens from vault to admin
        let signer_seeds = &[b"vault".as_ref(), &[config.vault_bump]];
        let signer = &[&signer_seeds[..]];

        let cpi_accounts = token::Transfer {
            from: ctx.accounts.vault.to_account_info(),
            to: ctx.accounts.admin_token_account.to_account_info(),
            authority: ctx.accounts.vault.to_account_info(),
        };

        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer);

        token::transfer(cpi_ctx, vault_balance)?;

        Ok(())
    }
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init, payer = admin, space = AirdropConfig::LEN, seeds = [b"config"], bump)]
    pub config: Account<'info, AirdropConfig>,

    #[account(init, payer = admin, seeds = [b"vault"], bump, token::mint = mint, token::authority = vault)]
    pub vault: Account<'info, TokenAccount>,

    pub mint: Account<'info, Mint>,

    #[account(mut)]
    pub admin: Signer<'info>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(
        init,
        payer = user,
        space = ClaimAccount::LEN,
        seeds = [b"claimed", user.key().as_ref()],
        bump
    )]
    pub claim_account: Account<'info, ClaimAccount>,

    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, AirdropConfig>,

    #[account(mut, token::mint = config.mint, token::authority = user)]
    pub user_token_account: Account<'info, TokenAccount>,

    #[account(mut, seeds = [b"vault"], bump = config.vault_bump, token::mint = config.mint, token::authority = vault)]
    pub vault: Account<'info, TokenAccount>,

    #[account(mut)]
    pub user: Signer<'info>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(
        seeds = [b"config"],
        bump = config.bump,
        has_one = admin
    )]
    pub config: Account<'info, AirdropConfig>,

    #[account(
        mut,
        seeds = [b"vault"],
        bump = config.vault_bump,
        token::mint = config.mint,
        token::authority = vault
    )]
    pub vault: Account<'info, TokenAccount>,

    #[account(mut, token::mint = config.mint, token::authority = admin)]
    pub admin_token_account: Account<'info, TokenAccount>,

    #[account(mut)]
    pub admin: Signer<'info>,

    pub token_program: Program<'info, Token>,
}
