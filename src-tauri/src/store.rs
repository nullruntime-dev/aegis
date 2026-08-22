use crate::encryption;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub id: String,
    pub name: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    #[serde(rename = "authType")]
    pub auth_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(rename = "keyId", skip_serializing_if = "Option::is_none")]
    pub key_id: Option<String>,
    #[serde(rename = "groupId", skip_serializing_if = "Option::is_none")]
    pub group_id: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(rename = "lastConnected", skip_serializing_if = "Option::is_none")]
    pub last_connected: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshKey {
    pub id: String,
    pub name: String,
    #[serde(rename = "privateKey")]
    pub private_key: String,
    #[serde(rename = "publicKey")]
    pub public_key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub passphrase: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: String,
    pub name: String,
    #[serde(rename = "parentId", skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: String,
    pub name: String,
    pub command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaSettings {
    #[serde(rename = "baseUrl")]
    pub base_url: String,
    pub model: String,
    #[serde(rename = "maxContextLines")]
    pub max_context_lines: u32,
}

impl Default for OllamaSettings {
    fn default() -> Self {
        Self {
            base_url: "http://localhost:11434".into(),
            model: String::new(),
            max_context_lines: 200,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: String,
    #[serde(rename = "defaultPort")]
    pub default_port: u16,
    #[serde(rename = "defaultUsername")]
    pub default_username: String,
    #[serde(default)]
    pub ollama: OllamaSettings,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "dark".into(),
            default_port: 22,
            default_username: String::new(),
            ollama: OllamaSettings::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Database {
    pub initialized: bool,
    #[serde(rename = "passwordHash")]
    pub password_hash: String,
    pub salt: String,
    pub hosts: Vec<Host>,
    pub keys: Vec<SshKey>,
    pub groups: Vec<Group>,
    pub snippets: Vec<Snippet>,
    #[serde(default)]
    pub settings: AppSettings,
}

impl Default for Database {
    fn default() -> Self {
        Self {
            initialized: false,
            password_hash: String::new(),
            salt: String::new(),
            hosts: Vec::new(),
            keys: Vec::new(),
            groups: Vec::new(),
            snippets: Vec::new(),
            settings: AppSettings::default(),
        }
    }
}

// A host as returned to the frontend — never includes the encrypted password.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyMeta {
    pub id: String,
    pub name: String,
    #[serde(rename = "hasPassphrase")]
    pub has_passphrase: bool,
}

// The DB is only ever held briefly for synchronous reads/writes (no `.await`
// while locked), so a std::sync::Mutex is correct and avoids tokio's
// "Cannot block the current thread from within a runtime" panic that
// blocking_lock() triggers when called from async Tauri commands.
static DB: std::sync::LazyLock<Mutex<Option<Database>>> =
    std::sync::LazyLock::new(|| Mutex::new(None));

fn config_dir() -> PathBuf {
    // Unix: ~/.config/aegis
    // Windows: %APPDATA%\aegis (dirs::config_dir() = %APPDATA%).
    let dir = if cfg!(target_os = "windows") {
        dirs::config_dir()
            .expect("no %APPDATA% directory")
            .join("aegis")
    } else {
        let home = dirs::home_dir().expect("no home directory");
        home.join(".config").join("aegis")
    };
    if !dir.exists() {
        std::fs::create_dir_all(&dir).ok();
    }
    dir
}

fn data_file() -> PathBuf {
    config_dir().join("data.json")
}

pub fn init() -> Result<(), String> {
    let file = data_file();
    let db = if file.exists() {
        let raw = std::fs::read_to_string(&file).map_err(|e| format!("read data.json: {e}"))?;
        if raw.trim().is_empty() {
            Database::default()
        } else {
            // Parse leniently: merge with defaults so missing keys (e.g. an
            // old vault without `settings`) don't break loading.
            let mut db: Database = serde_json::from_str(&raw)
                .map_err(|e| format!("parse data.json: {e}"))?;
            if db.settings.ollama.max_context_lines == 0 {
                db.settings.ollama = OllamaSettings::default();
            }
            db
        }
    } else {
        Database::default()
    };
    let mut guard = DB.lock().unwrap();
    *guard = Some(db);
    Ok(())
}

fn write_to_disk(db: &Database) -> Result<(), String> {
    let file = data_file();
    let json = serde_json::to_string_pretty(db).map_err(|e| format!("serialize: {e}"))?;
    std::fs::write(&file, json).map_err(|e| format!("write data.json: {e}"))
}

pub fn is_first_run() -> Result<bool, String> {
    let guard = DB.lock().unwrap();
    let db = guard.as_ref().ok_or("Store not initialized")?;
    Ok(!db.initialized)
}

pub fn setup_master_password(password: &str) -> Result<(), String> {
    let salt = encryption::set_master_password(password, None);
    let salt_hex = hex::encode(salt);
    let hash = encryption::hash_password(password);
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    db.initialized = true;
    db.password_hash = hash;
    db.salt = salt_hex;
    write_to_disk(db)
}

pub fn verify_master_password(password: &str) -> Result<bool, String> {
    let guard = DB.lock().unwrap();
    let db = guard.as_ref().ok_or("Store not initialized")?;
    let hash = encryption::hash_password(password);
    if hash != db.password_hash {
        return Ok(false);
    }
    let salt = hex::decode(&db.salt).map_err(|e| format!("bad salt: {e}"))?;
    encryption::set_master_password(password, Some(&salt));
    Ok(true)
}

// ---- Hosts ----
pub fn get_all_hosts_sync() -> Result<Vec<Host>, String> {
    let guard = DB.lock().unwrap();
    let db = guard.as_ref().ok_or("Store not initialized")?;
    Ok(db.hosts.clone())
}

pub fn get_host_sync(id: &str) -> Result<Option<Host>, String> {
    let guard = DB.lock().unwrap();
    let db = guard.as_ref().ok_or("Store not initialized")?;
    Ok(db.hosts.iter().find(|h| h.id == id).cloned())
}

pub fn get_host_password_sync(host: &Host) -> Option<String> {
    let pw = host.password.as_ref()?;
    if !encryption::is_master_key_set() {
        return None;
    }
    encryption::decrypt(pw).ok()
}

pub fn create_host_sync(data: crate::HostInput) -> Result<Host, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let id = nanoid::nanoid!();
    let mut host = Host {
        id: id.clone(),
        name: data.name,
        hostname: data.hostname,
        port: data.port.unwrap_or(22),
        username: data.username,
        auth_type: data.auth_type.clone(),
        password: None,
        key_id: None,
        group_id: None,
        tags: data.tags,
        last_connected: None,
    };
    if data.auth_type == "password" {
        if let Some(pw) = data.password {
            if !pw.is_empty() && encryption::is_master_key_set() {
                host.password = Some(encryption::encrypt(&pw)?);
            }
        }
    }
    if data.auth_type == "key" {
        if let Some(kid) = data.key_id {
            host.key_id = Some(kid);
        }
    }
    if let Some(gid) = data.group_id {
        host.group_id = Some(gid);
    }
    db.hosts.push(host.clone());
    write_to_disk(db)?;
    Ok(host)
}

pub fn update_host_sync(id: &str, data: crate::HostInput) -> Result<Option<Host>, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let host = db.hosts.iter_mut().find(|h| h.id == id);
    let host = match host {
        Some(h) => h,
        None => return Ok(None),
    };
    host.name = data.name;
    host.hostname = data.hostname;
    host.port = data.port.unwrap_or(22);
    host.username = data.username;
    host.auth_type = data.auth_type.clone();
    if data.auth_type == "password" {
        if let Some(pw) = data.password {
            if !pw.is_empty() && encryption::is_master_key_set() {
                host.password = Some(encryption::encrypt(&pw)?);
            }
        }
    } else {
        host.password = None;
    }
    if data.auth_type == "key" {
        if let Some(kid) = data.key_id {
            host.key_id = Some(kid);
        }
    } else {
        host.key_id = None;
    }
    host.group_id = data.group_id;
    host.tags = data.tags;
    let out = host.clone();
    write_to_disk(db)?;
    Ok(Some(out))
}

pub fn delete_host_sync(id: &str) -> Result<bool, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let before = db.hosts.len();
    db.hosts.retain(|h| h.id != id);
    let changed = db.hosts.len() != before;
    if changed {
        write_to_disk(db)?;
    }
    Ok(changed)
}

pub fn update_last_connected_sync(id: &str) -> Result<(), String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    if let Some(host) = db.hosts.iter_mut().find(|h| h.id == id) {
        host.last_connected = Some(chrono::Utc::now().to_rfc3339());
        write_to_disk(db)?;
    }
    Ok(())
}

// ---- Keys ----
pub fn get_all_keys_sync() -> Result<Vec<SshKey>, String> {
    let guard = DB.lock().unwrap();
    let db = guard.as_ref().ok_or("Store not initialized")?;
    Ok(db.keys.clone())
}

pub fn get_key_sync(id: &str) -> Result<Option<SshKey>, String> {
    let guard = DB.lock().unwrap();
    let db = guard.as_ref().ok_or("Store not initialized")?;
    Ok(db.keys.iter().find(|k| k.id == id).cloned())
}

pub fn get_decrypted_key_sync(key: &SshKey) -> Result<(String, Option<String>), String> {
    if !encryption::is_master_key_set() {
        return Err("Master key not set".into());
    }
    let private = if key.private_key.is_empty() {
        String::new()
    } else {
        encryption::decrypt(&key.private_key)?
    };
    let passphrase = match &key.passphrase {
        Some(p) if !p.is_empty() => Some(encryption::decrypt(p)?),
        _ => None,
    };
    Ok((private, passphrase))
}

pub fn create_key_sync(data: crate::KeyInput) -> Result<KeyMeta, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let id = nanoid::nanoid!();
    let private_key = if encryption::is_master_key_set() && !data.private_key.is_empty() {
        encryption::encrypt(&data.private_key)?
    } else {
        data.private_key
    };
    let passphrase = match data.passphrase {
        Some(p) if !p.is_empty() && encryption::is_master_key_set() => {
            Some(encryption::encrypt(&p)?)
        }
        other => other.filter(|s| !s.is_empty()),
    };
    let has_passphrase = passphrase.is_some();
    let name = data.name.clone();
    let key = SshKey {
        id: id.clone(),
        name: data.name,
        private_key,
        public_key: data.public_key,
        passphrase,
    };
    db.keys.push(key);
    write_to_disk(db)?;
    Ok(KeyMeta {
        id,
        name,
        has_passphrase,
    })
}

pub fn import_key_sync(name: &str, path: &str, passphrase: Option<String>) -> Result<KeyMeta, String> {
    let private_key = std::fs::read_to_string(path).map_err(|e| format!("read key file: {e}"))?;
    let mut public_key = String::new();
    let public_path = format!("{path}.pub");
    if std::path::Path::new(&public_path).exists() {
        public_key = std::fs::read_to_string(&public_path).unwrap_or_default();
    }
    create_key_sync(crate::KeyInput {
        name: name.to_string(),
        private_key,
        public_key,
        passphrase,
    })
}

pub fn delete_key_sync(id: &str) -> Result<bool, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let before = db.keys.len();
    db.keys.retain(|k| k.id != id);
    let changed = db.keys.len() != before;
    if changed {
        write_to_disk(db)?;
    }
    Ok(changed)
}

pub fn list_system_keys_sync() -> Result<Vec<String>, String> {
    let home = dirs::home_dir().ok_or("no home directory")?;
    let ssh_dir = home.join(".ssh");
    if !ssh_dir.exists() {
        return Ok(Vec::new());
    }
    let common = ["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"];
    Ok(common
        .iter()
        .map(|n| ssh_dir.join(n))
        .filter(|p| p.exists())
        .map(|p| p.to_string_lossy().to_string())
        .collect())
}

// ---- Groups ----
pub fn get_all_groups_sync() -> Result<Vec<Group>, String> {
    let guard = DB.lock().unwrap();
    let db = guard.as_ref().ok_or("Store not initialized")?;
    Ok(db.groups.clone())
}

pub fn create_group_sync(name: String, parent_id: Option<String>) -> Result<Group, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let id = nanoid::nanoid!();
    let group = Group {
        id: id.clone(),
        name,
        parent_id,
    };
    db.groups.push(group.clone());
    write_to_disk(db)?;
    Ok(group)
}

pub fn update_group_sync(id: &str, data: crate::GroupInput) -> Result<Option<Group>, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let group = db.groups.iter_mut().find(|g| g.id == id);
    let group = match group {
        Some(g) => g,
        None => return Ok(None),
    };
    if let Some(name) = data.name {
        group.name = name;
    }
    if let Some(parent_id) = data.parent_id {
        group.parent_id = parent_id;
    }
    let out = group.clone();
    write_to_disk(db)?;
    Ok(Some(out))
}

pub fn delete_group_sync(id: &str) -> Result<bool, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let group = db.groups.iter().find(|g| g.id == id).cloned();
    let group = match group {
        Some(g) => g,
        None => return Ok(false),
    };
    // Move hosts in this group to ungrouped
    for h in db.hosts.iter_mut() {
        if h.group_id.as_deref() == Some(id) {
            h.group_id = None;
        }
    }
    // Move child groups to parent
    let parent_id = group.parent_id.clone();
    for g in db.groups.iter_mut() {
        if g.parent_id.as_deref() == Some(id) {
            g.parent_id = parent_id.clone();
        }
    }
    db.groups.retain(|g| g.id != id);
    write_to_disk(db)?;
    Ok(true)
}

// ---- Snippets ----
pub fn get_all_snippets_sync() -> Result<Vec<Snippet>, String> {
    let guard = DB.lock().unwrap();
    let db = guard.as_ref().ok_or("Store not initialized")?;
    Ok(db.snippets.clone())
}

pub fn create_snippet_sync(data: crate::SnippetInput) -> Result<Snippet, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let id = nanoid::nanoid!();
    let snippet = Snippet {
        id: id.clone(),
        name: data.name,
        command: data.command,
        description: data.description,
        tags: data.tags,
    };
    db.snippets.push(snippet.clone());
    write_to_disk(db)?;
    Ok(snippet)
}

pub fn update_snippet_sync(id: &str, data: crate::SnippetInput) -> Result<Option<Snippet>, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let snippet = db.snippets.iter_mut().find(|s| s.id == id);
    let snippet = match snippet {
        Some(s) => s,
        None => return Ok(None),
    };
    snippet.name = data.name;
    snippet.command = data.command;
    snippet.description = data.description;
    snippet.tags = data.tags;
    let out = snippet.clone();
    write_to_disk(db)?;
    Ok(Some(out))
}

pub fn delete_snippet_sync(id: &str) -> Result<bool, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let before = db.snippets.len();
    db.snippets.retain(|s| s.id != id);
    let changed = db.snippets.len() != before;
    if changed {
        write_to_disk(db)?;
    }
    Ok(changed)
}

pub fn get_ollama_settings_sync() -> Result<OllamaSettings, String> {
    let guard = DB.lock().unwrap();
    let db = guard.as_ref().ok_or("Store not initialized")?;
    Ok(db.settings.ollama.clone())
}

pub fn set_ollama_settings_sync(
    base_url: Option<String>,
    model: Option<String>,
    max_context_lines: Option<u32>,
) -> Result<OllamaSettings, String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    if let Some(bu) = base_url {
        let trimmed = bu.trim().trim_end_matches('/').to_string();
        if !trimmed.is_empty() {
            db.settings.ollama.base_url = trimmed;
        }
    }
    if let Some(m) = model {
        db.settings.ollama.model = m.trim().to_string();
    }
    if let Some(n) = max_context_lines {
        if n > 0 {
            db.settings.ollama.max_context_lines = n.clamp(20, 2000);
        }
    }
    let out = db.settings.ollama.clone();
    write_to_disk(db)?;
    Ok(out)
}

// Full DB accessor for vault export/import.
pub fn with_db_sync<R, F>(f: F) -> Result<R, String>
where
    F: FnOnce(&Database) -> R,
{
    let guard = DB.lock().unwrap();
    let db = guard.as_ref().ok_or("Store not initialized")?;
    Ok(f(db))
}

pub fn import_entries_sync(
    hosts: Vec<Host>,
    keys: Vec<SshKey>,
    groups: Vec<Group>,
    snippets: Vec<Snippet>,
) -> Result<(usize, usize, usize, usize), String> {
    let mut guard = DB.lock().unwrap();
    let db = guard.as_mut().ok_or("Store not initialized")?;
    let existing_host_ids: std::collections::HashSet<String> =
        db.hosts.iter().map(|h| h.id.clone()).collect();
    let existing_key_ids: std::collections::HashSet<String> =
        db.keys.iter().map(|k| k.id.clone()).collect();
    let existing_group_ids: std::collections::HashSet<String> =
        db.groups.iter().map(|g| g.id.clone()).collect();
    let existing_snippet_ids: std::collections::HashSet<String> =
        db.snippets.iter().map(|s| s.id.clone()).collect();

    let mut added = (0, 0, 0, 0);

    for h in hosts {
        if h.id.is_empty() || existing_host_ids.contains(&h.id) {
            continue;
        }
        let id = h.id;
        db.hosts.push(Host {
            id,
            name: h.name,
            hostname: h.hostname,
            port: h.port,
            username: h.username,
            auth_type: h.auth_type,
            password: None,
            key_id: h.key_id,
            group_id: h.group_id,
            tags: h.tags,
            last_connected: h.last_connected,
        });
        added.0 += 1;
    }
    for k in keys {
        if k.id.is_empty() || existing_key_ids.contains(&k.id) {
            continue;
        }
        let id = k.id;
        db.keys.push(SshKey {
            id,
            name: k.name,
            private_key: String::new(),
            public_key: k.public_key,
            passphrase: None,
        });
        added.1 += 1;
    }
    for g in groups {
        if g.id.is_empty() || existing_group_ids.contains(&g.id) {
            continue;
        }
        db.groups.push(Group {
            id: g.id,
            name: g.name,
            parent_id: g.parent_id,
        });
        added.2 += 1;
    }
    for s in snippets {
        if s.id.is_empty() || existing_snippet_ids.contains(&s.id) {
            continue;
        }
        db.snippets.push(Snippet {
            id: s.id,
            name: s.name,
            command: s.command,
            description: s.description,
            tags: s.tags,
        });
        added.3 += 1;
    }

    write_to_disk(db)?;
    Ok(added)
}