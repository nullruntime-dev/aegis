mod auth;
mod encryption;
mod ollama;
mod snippet;
mod ssh;
mod store;
mod vault;

use serde::{Deserialize, Serialize};
use store::{Group, Host, KeyMeta, Snippet};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyMetaSerde {
    pub id: String,
    pub name: String,
    pub has_passphrase: bool,
}

impl From<KeyMeta> for KeyMetaSerde {
    fn from(m: KeyMeta) -> Self {
        Self {
            id: m.id,
            name: m.name,
            has_passphrase: m.has_passphrase,
        }
    }
}

// ---- Auth ----
#[tauri::command]
fn auth_is_first_run() -> Result<bool, String> {
    auth::is_first_run()
}

#[tauri::command]
fn auth_setup(password: String) -> Result<(), String> {
    auth::setup(&password)
}

#[tauri::command]
fn auth_unlock(password: String) -> Result<bool, String> {
    auth::unlock(&password)
}

#[tauri::command]
fn auth_is_unlocked() -> bool {
    auth::is_unlocked()
}

#[tauri::command]
async fn auth_lock(app: tauri::AppHandle) -> Result<(), String> {
    auth::lock(&app).await
}

// ---- Hosts ----
#[tauri::command]
fn hosts_get_all() -> Result<Vec<Host>, String> {
    auth::require_unlocked()?;
    store::get_all_hosts_sync()
}

#[tauri::command]
fn hosts_get(id: String) -> Result<Option<Host>, String> {
    auth::require_unlocked()?;
    store::get_host_sync(&id)
}

#[tauri::command]
fn hosts_create(data: HostInput) -> Result<Host, String> {
    auth::require_unlocked()?;
    store::create_host_sync(data)
}

#[tauri::command]
fn hosts_update(id: String, data: HostInput) -> Result<Option<Host>, String> {
    auth::require_unlocked()?;
    store::update_host_sync(&id, data)
}

#[tauri::command]
fn hosts_delete(id: String) -> Result<bool, String> {
    auth::require_unlocked()?;
    store::delete_host_sync(&id)
}

// ---- Keys ----
#[tauri::command]
fn keys_get_all() -> Result<Vec<KeyMetaSerde>, String> {
    auth::require_unlocked()?;
    let keys = store::get_all_keys_sync()?;
    Ok(keys
        .into_iter()
        .map(|k| KeyMetaSerde {
            id: k.id,
            name: k.name,
            has_passphrase: k.passphrase.is_some(),
        })
        .collect())
}

#[tauri::command]
fn keys_create(data: KeyInput) -> Result<KeyMeta, String> {
    auth::require_unlocked()?;
    store::create_key_sync(data)
}

#[tauri::command]
fn keys_delete(id: String) -> Result<bool, String> {
    auth::require_unlocked()?;
    store::delete_key_sync(&id)
}

#[tauri::command]
fn keys_import(name: String, path: String, passphrase: Option<String>) -> Result<KeyMeta, String> {
    auth::require_unlocked()?;
    store::import_key_sync(&name, &path, passphrase)
}

#[tauri::command]
fn keys_list_system() -> Result<Vec<String>, String> {
    auth::require_unlocked()?;
    store::list_system_keys_sync()
}

#[tauri::command]
async fn keys_select_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    auth::require_unlocked()?;
    use tauri_plugin_dialog::DialogExt;
    let path = app
        .dialog()
        .file()
        .add_filter("All Files", &["*"])
        .blocking_pick_file();
    Ok(path.map(|p| p.to_string()))
}

// ---- Groups ----
#[tauri::command]
fn groups_get_all() -> Result<Vec<Group>, String> {
    auth::require_unlocked()?;
    store::get_all_groups_sync()
}

#[tauri::command]
fn groups_create(name: String, parent_id: Option<String>) -> Result<Group, String> {
    auth::require_unlocked()?;
    store::create_group_sync(name, parent_id)
}

#[tauri::command]
fn groups_update(id: String, data: GroupInput) -> Result<Option<Group>, String> {
    auth::require_unlocked()?;
    store::update_group_sync(&id, data)
}

#[tauri::command]
fn groups_delete(id: String) -> Result<bool, String> {
    auth::require_unlocked()?;
    store::delete_group_sync(&id)
}

// ---- Snippets ----
#[tauri::command]
fn snippets_get_all() -> Result<Vec<Snippet>, String> {
    auth::require_unlocked()?;
    store::get_all_snippets_sync()
}

#[tauri::command]
fn snippets_create(data: SnippetInput) -> Result<Snippet, String> {
    auth::require_unlocked()?;
    store::create_snippet_sync(data)
}

#[tauri::command]
fn snippets_update(id: String, data: SnippetInput) -> Result<Option<Snippet>, String> {
    auth::require_unlocked()?;
    store::update_snippet_sync(&id, data)
}

#[tauri::command]
fn snippets_delete(id: String) -> Result<bool, String> {
    auth::require_unlocked()?;
    store::delete_snippet_sync(&id)
}

// ---- SSH ----
#[tauri::command]
async fn ssh_test(app: tauri::AppHandle, config: SshTestConfig) -> Result<(), String> {
    auth::require_unlocked()?;
    ssh::test(&app, config).await
}

#[tauri::command]
async fn ssh_connect(app: tauri::AppHandle, host_id: String) -> Result<String, String> {
    auth::require_unlocked()?;
    ssh::connect(&app, &host_id).await
}

#[tauri::command]
async fn ssh_write(session_id: String, data: String) -> Result<(), String> {
    auth::require_unlocked()?;
    ssh::write(&session_id, &data).await
}

#[tauri::command]
async fn ssh_resize(session_id: String, cols: u32, rows: u32) -> Result<(), String> {
    auth::require_unlocked()?;
    ssh::resize(&session_id, cols, rows).await
}

#[tauri::command]
async fn ssh_disconnect(session_id: String) -> Result<(), String> {
    ssh::disconnect(&session_id).await
}

// ---- Vault ----
#[tauri::command]
async fn vault_export(app: tauri::AppHandle) -> Result<VaultExportResult, String> {
    auth::require_unlocked()?;
    vault::export(&app).await
}

#[tauri::command]
async fn vault_import(app: tauri::AppHandle) -> Result<VaultImportResult, String> {
    auth::require_unlocked()?;
    vault::import(&app).await
}

// ---- Ollama ----
#[tauri::command]
fn ollama_settings_get() -> Result<OllamaSettings, String> {
    auth::require_unlocked()?;
    ollama::settings_get()
}

#[tauri::command]
fn ollama_settings_set(partial: OllamaSettingsPartial) -> Result<OllamaSettings, String> {
    auth::require_unlocked()?;
    ollama::settings_set(partial)
}

#[tauri::command]
async fn ollama_list_models() -> Result<Vec<OllamaModel>, String> {
    auth::require_unlocked()?;
    ollama::list_models().await
}

#[tauri::command]
async fn ollama_list_models_for_url(base_url: String) -> Result<Vec<OllamaModel>, String> {
    auth::require_unlocked()?;
    ollama::list_models_for_url(&base_url).await
}

#[tauri::command]
async fn ollama_chat(
    app: tauri::AppHandle,
    payload: OllamaChatPayload,
) -> Result<(), String> {
    auth::require_unlocked()?;
    ollama::chat(&app, payload).await
}

#[tauri::command]
async fn ollama_abort(request_id: String) -> Result<bool, String> {
    ollama::abort(&request_id).await
}

// ---- Input/output types ----
use store::OllamaSettings;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostInput {
    pub name: String,
    pub hostname: String,
    #[serde(default)]
    pub port: Option<u16>,
    pub username: String,
    #[serde(rename = "authType")]
    pub auth_type: String,
    pub password: Option<String>,
    #[serde(rename = "keyId")]
    pub key_id: Option<String>,
    #[serde(rename = "groupId")]
    pub group_id: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyInput {
    pub name: String,
    #[serde(rename = "privateKey")]
    pub private_key: String,
    #[serde(rename = "publicKey")]
    pub public_key: String,
    pub passphrase: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupInput {
    pub name: Option<String>,
    #[serde(rename = "parentId")]
    pub parent_id: Option<Option<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetInput {
    pub name: String,
    pub command: String,
    pub description: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTestConfig {
    pub hostname: String,
    #[serde(default)]
    pub port: u16,
    pub username: String,
    #[serde(rename = "authType")]
    pub auth_type: String,
    pub password: Option<String>,
    #[serde(rename = "keyId")]
    pub key_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultExportResult {
    pub canceled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub counts: Option<Counts>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub hosts: usize,
    pub keys: usize,
    pub groups: usize,
    pub snippets: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultImportResult {
    pub canceled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub added: Option<Counts>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skipped: Option<Counts>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OllamaModel {
    pub name: String,
    pub size: u64,
    #[serde(rename = "modified_at")]
    pub modified_at: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaSettingsPartial {
    #[serde(rename = "baseUrl")]
    pub base_url: Option<String>,
    pub model: Option<String>,
    #[serde(rename = "maxContextLines")]
    pub max_context_lines: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaChatPayload {
    #[serde(rename = "requestId")]
    pub request_id: String,
    pub model: Option<String>,
    pub messages: Vec<OllamaMessage>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum OllamaRole {
    System,
    User,
    Assistant,
}

#[derive(Debug, Deserialize, Clone)]
pub struct OllamaMessage {
    pub role: OllamaRole,
    pub content: String,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    env_logger::init();
    // Initialize the JSON store before serving any IPC. This reads
    // the vault data file (creating defaults if absent) so existing users
    // keep working without re-onboarding. Path is platform-dependent:
    // ~/.config/aegis/data.json on Unix,
    // %APPDATA%\aegis\data.json on Windows (see store::config_dir).
    if let Err(e) = store::init() {
        eprintln!("store init failed: {e}");
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            // Auth
            auth_is_first_run,
            auth_setup,
            auth_unlock,
            auth_is_unlocked,
            auth_lock,
            // Hosts
            hosts_get_all,
            hosts_get,
            hosts_create,
            hosts_update,
            hosts_delete,
            // Keys
            keys_get_all,
            keys_create,
            keys_delete,
            keys_import,
            keys_list_system,
            keys_select_file,
            // Groups
            groups_get_all,
            groups_create,
            groups_update,
            groups_delete,
            // Snippets
            snippets_get_all,
            snippets_create,
            snippets_update,
            snippets_delete,
            // SSH
            ssh_test,
            ssh_connect,
            ssh_write,
            ssh_resize,
            ssh_disconnect,
            // Vault
            vault_export,
            vault_import,
            // Ollama
            ollama_settings_get,
            ollama_settings_set,
            ollama_list_models,
            ollama_list_models_for_url,
            ollama_chat,
            ollama_abort,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}