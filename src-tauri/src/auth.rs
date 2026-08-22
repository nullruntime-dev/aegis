use crate::encryption;
use crate::ssh;
use crate::ollama;
use crate::store;
use std::sync::atomic::{AtomicBool, Ordering};

static UNLOCKED: AtomicBool = AtomicBool::new(false);

pub fn require_unlocked() -> Result<(), String> {
    if !UNLOCKED.load(Ordering::SeqCst) {
        return Err("Vault is locked".into());
    }
    Ok(())
}

pub fn is_first_run() -> Result<bool, String> {
    store::is_first_run()
}

pub fn setup(password: &str) -> Result<(), String> {
    if password.len() < 12 {
        return Err("Password must be at least 12 characters".into());
    }
    store::setup_master_password(password)?;
    UNLOCKED.store(true, Ordering::SeqCst);
    Ok(())
}

pub fn unlock(password: &str) -> Result<bool, String> {
    let ok = store::verify_master_password(password)?;
    if ok {
        UNLOCKED.store(true, Ordering::SeqCst);
    }
    Ok(ok)
}

pub fn is_unlocked() -> bool {
    UNLOCKED.load(Ordering::SeqCst)
}

pub async fn lock(app: &tauri::AppHandle) -> Result<(), String> {
    // Tear down any active SSH sessions so they don't outlive the unlock state.
    ssh::close_all_sessions().await;
    // Abort any in-flight Ollama streams so they don't keep pushing chunks
    // to a renderer that's about to be torn down.
    ollama::abort_all().await;

    encryption::clear_master_key();
    UNLOCKED.store(false, Ordering::SeqCst);
    let _ = app.emit("vault:locked", ());
    Ok(())
}

// re-export emit helper
use tauri::Emitter;