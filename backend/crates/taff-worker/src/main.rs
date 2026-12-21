//! This binary intentionally cannot process live jobs until C2–C4 and E5.
fn main() -> std::process::ExitCode {
    use std::process::ExitCode;
    if !std::env::args_os().skip(1).eq(["--simulate"]) {
        eprintln!("No live consumer configured. Usage: taff-worker --simulate");
        return ExitCode::from(2);
    }
    match taff_worker::simulation::run() {
        Ok(report) => {
            println!(
                "{}",
                serde_json::to_string(&report).expect("serializable fixture")
            );
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("Rehearsal failed: {error}");
            ExitCode::FAILURE
        }
    }
}
