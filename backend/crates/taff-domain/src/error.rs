/// Error type shared across the Rust backend. Mirrors the shape of the
/// TypeScript `CoreError` (a machine code plus an HTTP status) so adapters can
/// map it to the same wire representation.
#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("invalid_input")]
    InvalidInput,
    #[error("unauthorized")]
    Unauthorized,
    #[error("forbidden")]
    Forbidden,
    #[error("not_found")]
    NotFound,
    #[error("rate_limited")]
    RateLimited,
    #[error("internal_error")]
    LimiterUnavailable,
    #[error("render_failed")]
    RenderFailed,
    #[error("conflict")]
    Conflict,
    #[error("cost_incomplete")]
    CostIncomplete,
    #[error("currency_mismatch")]
    CurrencyMismatch,
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

impl CoreError {
    /// HTTP status the REST adapter should emit, matching the Hono handlers.
    pub fn status(&self) -> u16 {
        match self {
            CoreError::InvalidInput => 400,
            CoreError::Unauthorized => 401,
            CoreError::Forbidden => 403,
            CoreError::NotFound => 404,
            CoreError::Conflict | CoreError::CostIncomplete | CoreError::CurrencyMismatch => 409,
            CoreError::RateLimited => 429,
            CoreError::LimiterUnavailable => 503,
            CoreError::RenderFailed => 502,
            CoreError::Other(_) => 500,
        }
    }

    /// Machine code used in the JSON error envelope (`error`), matching the
    /// existing API (`internal_error`, `invalid_input`, …).
    pub fn code(&self) -> &'static str {
        match self {
            CoreError::InvalidInput => "invalid_input",
            CoreError::Unauthorized => "unauthorized",
            CoreError::Forbidden => "forbidden",
            CoreError::NotFound => "not_found",
            CoreError::Conflict => "conflict",
            CoreError::CostIncomplete => "cost_incomplete",
            CoreError::CurrencyMismatch => "currency_mismatch",
            CoreError::RateLimited => "rate_limited",
            CoreError::LimiterUnavailable => "internal_error",
            CoreError::RenderFailed => "render_failed",
            CoreError::Other(_) => "internal_error",
        }
    }
}

pub type Result<T> = std::result::Result<T, CoreError>;
