use crate::store;
use base64::{engine::general_purpose, Engine as _};
use russh::client::{self, Handler, Handle, Msg};
use russh::keys;
use russh::{ChannelId, ChannelWriteHalf, Disconnect};
use std::collections::HashMap;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

// A live SSH session. We keep the Handle (to drive the event loop) and a
// ChannelWriteHalf (to write/resize) for each session.
struct SessionEntry {
    #[allow(dead_code)]
    handle: Handle<SshHandler>,
    writer: ChannelWriteHalf<Msg>,
}

// Per-session state keyed by `${hostId}-${timestamp}`.
static SESSIONS: std::sync::LazyLock<Mutex<Option<HashMap<String, SessionEntry>>>> =
    std::sync::LazyLock::new(|| Mutex::new(None));

async fn map() -> &'static Mutex<Option<HashMap<String, SessionEntry>>> {
    &SESSIONS
}

async fn insert_session(id: String, handle: Handle<SshHandler>, writer: ChannelWriteHalf<Msg>) {
    let m = map().await;
    let mut guard = m.lock().await;
    if guard.is_none() {
        *guard = Some(HashMap::new());
    }
    guard.as_mut().unwrap().insert(id, SessionEntry { handle, writer });
}

async fn remove_session(id: &str) {
    let m = map().await;
    let mut guard = m.lock().await;
    if let Some(sessions) = guard.as_mut() {
        if let Some(entry) = sessions.remove(id) {
            let _ = entry.writer.eof().await;
            let _ = entry.writer.close().await;
        }
    }
}

pub async fn close_all_sessions() {
    let m = map().await;
    let mut guard = m.lock().await;
    if let Some(sessions) = guard.as_mut() {
        for (_id, entry) in sessions.drain() {
            let _ = entry.writer.eof().await;
            let _ = entry.writer.close().await;
        }
    }
}

fn make_session_id(host_id: &str) -> String {
    format!("{}-{}", host_id, chrono::Utc::now().timestamp_millis())
}

// Client handler that accepts any server key (mirrors ssh2's default in the
// Electron app, which did not verify host keys). Server data is emitted as
// base64 to the frontend via the `ssh:data` event.
struct SshHandler {
    app: AppHandle,
    session_id: String,
}

impl Handler for SshHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        _server_public_key: &keys::PublicKey,
    ) -> Result<bool, Self::Error> {
        // The Electron app used ssh2's default, which does not verify host
        // keys. Preserve that behavior so existing users aren't prompted.
        Ok(true)
    }

    async fn data(
        &mut self,
        _channel: ChannelId,
        data: &[u8],
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let b64 = general_purpose::STANDARD.encode(data);
        let _ = self.app.emit(
            "ssh:data",
            serde_json::json!({ "sessionId": self.session_id, "data": b64 }),
        );
        Ok(())
    }

    async fn extended_data(
        &mut self,
        _channel: ChannelId,
        _ext: u32,
        data: &[u8],
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        // stderr is merged into the same stream, matching the Electron app
        // which sent stream.stderr to the same 'ssh:data' channel.
        let b64 = general_purpose::STANDARD.encode(data);
        let _ = self.app.emit(
            "ssh:data",
            serde_json::json!({ "sessionId": self.session_id, "data": b64 }),
        );
        Ok(())
    }

    async fn channel_close(
        &mut self,
        _channel: ChannelId,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let _ = self.app.emit(
            "ssh:closed",
            serde_json::json!({ "sessionId": self.session_id }),
        );
        let sid = self.session_id.clone();
        tokio::spawn(async move {
            remove_session(&sid).await;
        });
        Ok(())
    }
}

fn load_private_key(
    private_key: &str,
    passphrase: Option<&str>,
) -> Result<keys::PrivateKeyWithHashAlg, String> {
    let key = keys::PrivateKey::from_openssh(private_key)
        .map_err(|e| format!("parse private key: {e}"))?;
    let key = if key.is_encrypted() {
        let pw = passphrase.ok_or("Private key is encrypted but no passphrase provided")?;
        key.decrypt(pw).map_err(|e| format!("decrypt key: {e}"))?
    } else {
        key
    };
    let hash_alg = keys::HashAlg::Sha512;
    Ok(keys::PrivateKeyWithHashAlg::new(Arc::new(key), Some(hash_alg)))
}

pub async fn test(_app: &AppHandle, config: crate::SshTestConfig) -> Result<(), String> {
    let ssh_config = Arc::new(russh::client::Config::default());
    let addr = format!("{}:{}", config.hostname, config.port);
    let mut handle: Handle<NoopHandler> = russh::client::connect(ssh_config, addr.clone(), NoopHandler)
        .await
        .map_err(|e| format!("Failed to connect to {addr}: {e}"))?;

    let auth_ok = if config.auth_type == "password" {
        let pw = config.password.clone().unwrap_or_default();
        handle
            .authenticate_password(config.username.clone(), pw)
            .await
            .map_err(|e| format!("auth failed: {e}"))?
    } else if config.auth_type == "key" {
        let key_id = config.key_id.as_ref().ok_or("No keyId for key auth")?;
        let key = store::get_key_sync(key_id)?.ok_or("Key not found")?;
        let (private, passphrase) = store::get_decrypted_key_sync(&key)?;
        if private.is_empty() {
            return Err("Private key is empty (imported public-only). Re-add credentials.".into());
        }
        let priv_key = load_private_key(&private, passphrase.as_deref())?;
        handle
            .authenticate_publickey(config.username.clone(), priv_key)
            .await
            .map_err(|e| format!("key auth failed: {e}"))?
    } else {
        return Err(format!("Unknown authType: {}", config.auth_type));
    };
    match auth_ok {
        russh::client::AuthResult::Success => {}
        other => return Err(format!("Authentication rejected: {:?}", other)),
    }

    // Open a channel to confirm we can, then close it.
    let channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("channel_open_session failed: {e}"))?;
    let _ = channel.eof().await;
    let _ = channel.close().await;
    let _ = handle
        .disconnect(Disconnect::ByApplication, "", "en")
        .await;
    Ok(())
}

async fn authenticate(
    handle: &mut Handle<SshHandler>,
    username: &str,
    auth_type: &str,
    password: Option<&str>,
    key_id: Option<&str>,
) -> Result<(), String> {
    let auth_ok = if auth_type == "password" {
        let pw = password.unwrap_or_default().to_string();
        handle
            .authenticate_password(username.to_string(), pw)
            .await
            .map_err(|e| format!("auth failed: {e}"))?
    } else if auth_type == "key" {
        let key_id = key_id.ok_or("No keyId for key auth")?;
        let key = store::get_key_sync(key_id)?.ok_or("Key not found")?;
        let (private, passphrase) = store::get_decrypted_key_sync(&key)?;
        if private.is_empty() {
            return Err("Private key is empty (imported public-only). Re-add credentials.".into());
        }
        let priv_key = load_private_key(&private, passphrase.as_deref())?;
        handle
            .authenticate_publickey(username.to_string(), priv_key)
            .await
            .map_err(|e| format!("key auth failed: {e}"))?
    } else {
        return Err(format!("Unknown authType: {}", auth_type));
    };
    match auth_ok {
        russh::client::AuthResult::Success => Ok(()),
        other => Err(format!("Authentication rejected: {:?}", other)),
    }
}

pub async fn connect(app: &AppHandle, host_id: &str) -> Result<String, String> {
    let host = store::get_host_sync(host_id)?.ok_or("Host not found")?;
    let session_id = make_session_id(host_id);

    let ssh_config = Arc::new(russh::client::Config::default());
    let addr = format!("{}:{}", host.hostname, host.port);
    let handler = SshHandler {
        app: app.clone(),
        session_id: session_id.clone(),
    };
    let mut handle = russh::client::connect(ssh_config, addr, handler)
        .await
        .map_err(|e| format!("Failed to connect: {e}"))?;

    let password = if host.auth_type == "password" {
        store::get_host_password_sync(&host)
    } else {
        None
    };
    authenticate(
        &mut handle,
        &host.username,
        &host.auth_type,
        password.as_deref(),
        host.key_id.as_deref(),
    )
    .await?;

    // Open a session channel, request a PTY + shell, then split it so we can
    // keep a writer for writes/resizes.
    let channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("channel_open_session failed: {e}"))?;

    channel
        .request_pty(true, "xterm-256color", 80, 24, 480, 640, &[])
        .await
        .map_err(|e| format!("request_pty failed: {e}"))?;
    channel
        .request_shell(true)
        .await
        .map_err(|e| format!("request_shell failed: {e}"))?;

    let (_reader, writer) = channel.split();

    let _ = store::update_last_connected_sync(host_id);
    insert_session(session_id.clone(), handle, writer).await;
    Ok(session_id)
}

pub async fn write(session_id: &str, data: &str) -> Result<(), String> {
    // data is base64-encoded by the renderer (btoa). Decode to bytes.
    let bytes = general_purpose::STANDARD
        .decode(data)
        .map_err(|e| format!("invalid base64: {e}"))?;
    let m = map().await;
    let guard = m.lock().await;
    if let Some(sessions) = guard.as_ref() {
        if let Some(entry) = sessions.get(session_id) {
            // ChannelWriteHalf::data takes an AsyncRead; wrap the bytes.
            let cursor = std::io::Cursor::new(bytes);
            let _ = entry.writer.data(cursor).await;
        }
    }
    Ok(())
}

pub async fn resize(session_id: &str, cols: u32, rows: u32) -> Result<(), String> {
    // Defensive: never resize to 0x0. Many programs (including shells that
    // buffer input line-by-line) stop reading from a 0-row TTY, which
    // manifests as a "dead" terminal where keystrokes are never echoed.
    if cols == 0 || rows == 0 {
        return Ok(());
    }
    let safe_cols = cols.min(500).max(1);
    let safe_rows = rows.min(200).max(1);
    let m = map().await;
    let guard = m.lock().await;
    if let Some(sessions) = guard.as_ref() {
        if let Some(entry) = sessions.get(session_id) {
            // Match the Electron app's setWindow(rows, cols, 480, 640).
            let _ = entry
                .writer
                .window_change(safe_cols, safe_rows, 480, 640)
                .await;
        }
    }
    Ok(())
}

pub async fn disconnect(session_id: &str) -> Result<(), String> {
    remove_session(session_id).await;
    Ok(())
}

// A no-op handler used for connection testing (doesn't emit events).
struct NoopHandler;

impl Handler for NoopHandler {
    type Error = russh::Error;
    async fn check_server_key(
        &mut self,
        _key: &keys::PublicKey,
    ) -> Result<bool, Self::Error> {
        Ok(true)
    }
}