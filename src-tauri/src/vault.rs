use crate::store;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

// Sanitized export payload (format "aegis-ssh-backup" v1). Passwords,
// passphrases, and private keys are stripped — exactly like the Electron app.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SanitizedHost {
    id: String,
    name: String,
    hostname: String,
    port: u16,
    username: String,
    #[serde(rename = "authType")]
    auth_type: String,
    #[serde(rename = "keyId", skip_serializing_if = "Option::is_none")]
    key_id: Option<String>,
    #[serde(rename = "groupId", skip_serializing_if = "Option::is_none")]
    group_id: Option<String>,
    tags: Vec<String>,
    #[serde(rename = "lastConnected", skip_serializing_if = "Option::is_none")]
    last_connected: Option<String>,
    // password intentionally omitted
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SanitizedKey {
    id: String,
    name: String,
    #[serde(rename = "publicKey")]
    public_key: String,
    #[serde(rename = "hasPassphrase")]
    has_passphrase: bool,
    // privateKey + passphrase intentionally omitted
}

#[derive(Debug, Serialize)]
struct ExportPayload {
    format: &'static str,
    version: u32,
    #[serde(rename = "exportedAt")]
    exported_at: String,
    hosts: Vec<SanitizedHost>,
    keys: Vec<SanitizedKey>,
    groups: Vec<store::Group>,
    snippets: Vec<store::Snippet>,
    settings: store::AppSettings,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportHost {
    id: String,
    name: String,
    hostname: String,
    #[serde(default)]
    port: Option<u16>,
    username: String,
    #[serde(rename = "authType")]
    auth_type: String,
    #[serde(rename = "keyId", default)]
    key_id: Option<String>,
    #[serde(rename = "groupId", default)]
    group_id: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(rename = "lastConnected", default)]
    last_connected: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportKey {
    id: String,
    name: String,
    #[serde(rename = "publicKey", default)]
    public_key: String,
    #[serde(rename = "hasPassphrase", default)]
    #[allow(dead_code)]
    has_passphrase: bool,
}

#[derive(Debug, Deserialize)]
struct ImportPayload {
    format: String,
    hosts: Vec<ImportHost>,
    keys: Vec<ImportKey>,
    groups: Vec<store::Group>,
    snippets: Vec<store::Snippet>,
}

pub async fn export(app: &AppHandle) -> Result<crate::VaultExportResult, String> {
    let payload = build_export_payload()?;
    let json = serde_json::to_string_pretty(&payload).map_err(|e| format!("serialize: {e}"))?;

    let default_name = format!(
        "aegis-ssh-backup-{}.json",
        Utc::now().format("%Y-%m-%d")
    );
    let path = app
        .dialog()
        .file()
        .add_filter("JSON", &["json"])
        .set_file_name(&default_name)
        .blocking_save_file();

    let path = match path {
        Some(p) => p.to_string(),
        None => {
            return Ok(crate::VaultExportResult {
                canceled: true,
                path: None,
                counts: None,
            })
        }
    };

    std::fs::write(&path, json).map_err(|e| format!("write file: {e}"))?;

    Ok(crate::VaultExportResult {
        canceled: false,
        path: Some(path),
        counts: Some(crate::Counts {
            hosts: payload.hosts.len(),
            keys: payload.keys.len(),
            groups: payload.groups.len(),
            snippets: payload.snippets.len(),
        }),
    })
}

fn build_export_payload() -> Result<ExportPayload, String> {
    store::with_db_sync(|db| {
        let hosts: Vec<SanitizedHost> = db
            .hosts
            .iter()
            .map(|h| SanitizedHost {
                id: h.id.clone(),
                name: h.name.clone(),
                hostname: h.hostname.clone(),
                port: h.port,
                username: h.username.clone(),
                auth_type: h.auth_type.clone(),
                key_id: h.key_id.clone(),
                group_id: h.group_id.clone(),
                tags: h.tags.clone(),
                last_connected: h.last_connected.clone(),
            })
            .collect();
        let keys: Vec<SanitizedKey> = db
            .keys
            .iter()
            .map(|k| SanitizedKey {
                id: k.id.clone(),
                name: k.name.clone(),
                public_key: k.public_key.clone(),
                has_passphrase: k.passphrase.is_some(),
            })
            .collect();
        ExportPayload {
            format: "aegis-ssh-backup",
            version: 1,
            exported_at: Utc::now().to_rfc3339(),
            hosts,
            keys,
            groups: db.groups.clone(),
            snippets: db.snippets.clone(),
            settings: db.settings.clone(),
        }
    })
}

pub async fn import(app: &AppHandle) -> Result<crate::VaultImportResult, String> {
    let path = app
        .dialog()
        .file()
        .add_filter("JSON", &["json"])
        .add_filter("All Files", &["*"])
        .blocking_pick_file();

    let path = match path {
        Some(p) => p.to_string(),
        None => {
            return Ok(crate::VaultImportResult {
                canceled: true,
                added: None,
                skipped: None,
                path: None,
            })
        }
    };

    let raw = std::fs::read_to_string(&path).map_err(|e| format!("read file: {e}"))?;
    let payload: ImportPayload =
        serde_json::from_str(&raw).map_err(|e| format!("invalid JSON: {e}"))?;

    if payload.format != "aegis-ssh-backup" {
        return Err("Not an Aegis SSH backup file".into());
    }

    // Skip entries whose ID already exists.
    let existing = store::with_db_sync(|db| {
        (
            db.hosts.iter().map(|h| h.id.clone()).collect::<HashSet<String>>(),
            db.keys.iter().map(|k| k.id.clone()).collect::<HashSet<String>>(),
            db.groups.iter().map(|g| g.id.clone()).collect::<HashSet<String>>(),
            db.snippets.iter().map(|s| s.id.clone()).collect::<HashSet<String>>(),
        )
    })?;
    let (existing_host_ids, existing_key_ids, existing_group_ids, existing_snippet_ids) = existing;

    let mut hosts: Vec<store::Host> = Vec::new();
    let mut keys: Vec<store::SshKey> = Vec::new();
    let mut groups: Vec<store::Group> = Vec::new();
    let mut snippets: Vec<store::Snippet> = Vec::new();
    let mut skipped = (0usize, 0usize, 0usize, 0usize);

    for h in payload.hosts {
        if h.id.is_empty() || existing_host_ids.contains(&h.id) {
            skipped.0 += 1;
            continue;
        }
        hosts.push(store::Host {
            id: h.id,
            name: h.name,
            hostname: h.hostname,
            port: h.port.unwrap_or(22),
            username: h.username,
            auth_type: h.auth_type,
            password: None,
            key_id: h.key_id,
            group_id: h.group_id,
            tags: h.tags,
            last_connected: h.last_connected,
        });
    }
    for k in payload.keys {
        if k.id.is_empty() || existing_key_ids.contains(&k.id) {
            skipped.1 += 1;
            continue;
        }
        // Keys: only publicKey + name. privateKey/passphrase dropped (public-only).
        keys.push(store::SshKey {
            id: k.id,
            name: k.name,
            private_key: String::new(),
            public_key: k.public_key,
            passphrase: None,
        });
    }
    for g in payload.groups {
        if g.id.is_empty() || existing_group_ids.contains(&g.id) {
            skipped.2 += 1;
            continue;
        }
        groups.push(g);
    }
    for s in payload.snippets {
        if s.id.is_empty() || existing_snippet_ids.contains(&s.id) {
            skipped.3 += 1;
            continue;
        }
        snippets.push(s);
    }

    let added = store::import_entries_sync(hosts, keys, groups, snippets)?;
    let (added_h, added_k, added_g, added_s) = added;
    let (skip_h, skip_k, skip_g, skip_s) = skipped;

    Ok(crate::VaultImportResult {
        canceled: false,
        added: Some(crate::Counts {
            hosts: added_h,
            keys: added_k,
            groups: added_g,
            snippets: added_s,
        }),
        skipped: Some(crate::Counts {
            hosts: skip_h,
            keys: skip_k,
            groups: skip_g,
            snippets: skip_s,
        }),
        path: Some(path),
    })
}