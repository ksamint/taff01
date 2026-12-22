//! Agent dispatch policy and synthetic worker. No production consumer is
//! enabled until the shared task writer and automation engine are available.

mod policy;
pub use policy::*;

pub mod dispatch;
pub mod rehearsal;
pub mod simulation;
