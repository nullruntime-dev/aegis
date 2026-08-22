use crate::store;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

// Active Ollama chat requests, keyed by requestId. The renderer's
// AbortController.signal does NOT cross IPC, so we keep a backend-side abort
// handle per request (matching the Electron app's ollamaInflight map).
static INFLIGHT: std::sync::LazyLock<Mutex<Option<HashMap<String, tokio::sync::oneshot::Sender<()>>>>> =
    std::sync::LazyLock::new(|| Mutex::new(None));

async fn inflight() -> &'static Mutex<Option<HashMap<String, tokio::sync::oneshot::Sender<()>>>> {
    &INFLIGHT
}

// Re-export so the frontend-facing command signature uses the store type.
pub type OllamaSettings = store::OllamaSettings;

pub fn settings_get() -> Result<OllamaSettings, String> {
    store::get_ollama_settings_sync()
}

pub fn settings_set(partial: crate::OllamaSettingsPartial) -> Result<OllamaSettings, String> {
    store::set_ollama_settings_sync(partial.base_url, partial.model, partial.max_context_lines)
}

fn normalize_base_url(url: &str) -> String {
    url.trim().trim_end_matches('/').to_string()
}

pub async fn list_models() -> Result<Vec<crate::OllamaModel>, String> {
    let s = store::get_ollama_settings_sync()?;
    list_models_for_url(&s.base_url).await
}

pub async fn list_models_for_url(base_url: &str) -> Result<Vec<crate::OllamaModel>, String> {
    let url = format!("{}/api/tags", normalize_base_url(base_url));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(&url).send().await.map_err(|e| {
        format!("Could not reach Ollama at {url}: {e}")
    })?;
    if !resp.status().is_success() {
        return Err(format!("Ollama responded {}", resp.status()));
    }
    #[derive(Deserialize)]
    struct TagsResp {
        models: Option<Vec<TagsModel>>,
    }
    #[derive(Deserialize)]
    struct TagsModel {
        name: Option<String>,
        size: Option<u64>,
        modified_at: Option<String>,
    }
    let body: TagsResp = resp.json().await.map_err(|e| format!("bad response: {e}"))?;
    let models = body.models.unwrap_or_default();
    Ok(models
        .into_iter()
        .filter_map(|m| {
            let name = m.name?;
            if name.is_empty() {
                return None;
            }
            Some(crate::OllamaModel {
                name,
                size: m.size.unwrap_or(0),
                modified_at: m.modified_at,
            })
        })
        .collect())
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Chunk {
    request_id: String,
    chunk: String,
    done: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    cancelled: bool,
}

fn is_false(b: &bool) -> bool {
    !b
}

pub async fn chat(app: &AppHandle, payload: crate::OllamaChatPayload) -> Result<(), String> {
    let s = store::get_ollama_settings_sync()?;
    let model = payload
        .model
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(String::from)
        .unwrap_or(s.model);
    if model.is_empty() {
        return Err("No Ollama model selected. Open chat settings to pick one.".into());
    }
    let url = format!("{}/api/chat", normalize_base_url(&s.base_url));

    // Register an abort handle for this request.
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    {
        let m = inflight().await;
        let mut guard = m.lock().await;
        if guard.is_none() {
            *guard = Some(HashMap::new());
        }
        guard.as_mut().unwrap().insert(payload.request_id.clone(), tx);
    }

    // Build the request body. Convert our role enum to lowercase strings for Ollama.
    let messages: Vec<serde_json::Value> = payload
        .messages
        .iter()
        .map(|m| {
            serde_json::json!({
                "role": match m.role {
                    crate::OllamaRole::System => "system",
                    crate::OllamaRole::User => "user",
                    crate::OllamaRole::Assistant => "assistant",
                },
                "content": m.content,
            })
        })
        .collect();
    let body = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": true,
    });

    let client = reqwest::Client::builder()
        .build()
        .map_err(|e| format!("http client: {e}"))?;
    let req = client.post(&url).json(&body);
    let resp = tokio::select! {
        r = req.send() => r.map_err(|e| {
            // Network error (not abort).
            remove_inflight(&payload.request_id);
            format!("Could not reach Ollama at {url}: {e}")
        })?,
        _ = rx => {
            // Aborted before the request completed.
            emit_chunk(&app, &payload.request_id, "", true, None, true);
            remove_inflight(&payload.request_id);
            return Ok(());
        }
    };

    if !resp.status().is_success() {
        remove_inflight(&payload.request_id);
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("Ollama error {}: {}", status, text));
    }

    // Stream NDJSON. We read chunks, split on newlines, parse each JSON line,
    // and emit `ollama:chunk` events with the content exactly as received.
    // Match the old Electron app behavior: send chunks as-is without delta
    // computation, since some models (like GLM) may send chunks in unexpected
    // patterns that break cumulative/delta detection.
    let mut resp = resp;
    let mut buffer = String::new();
    loop {
        tokio::select! {
            chunk = resp.chunk() => {
                match chunk {
                    Ok(Some(bytes)) => {
                        buffer.push_str(&String::from_utf8_lossy(&bytes));
                        loop {
                            let Some(idx) = buffer.find('\n') else { break };
                            let line = buffer[..idx].trim().to_string();
                            buffer = buffer[idx + 1..].to_string();
                            if line.is_empty() { continue; }
                            if let Ok(obj) = serde_json::from_str::<serde_json::Value>(&line) {
                                let content = obj.get("message")
                                    .and_then(|m| m.get("content"))
                                    .and_then(|c| c.as_str())
                                    .unwrap_or("");
                                let done = obj.get("done").and_then(|d| d.as_bool()).unwrap_or(false);
                                let error = obj.get("error").and_then(|e| e.as_str()).map(String::from);
                                if !content.is_empty() {
                                    emit_chunk(&app, &payload.request_id, content, false, None, false);
                                }
                                if let Some(err) = &error {
                                    emit_chunk(&app, &payload.request_id, "", true, Some(err), false);
                                    remove_inflight(&payload.request_id);
                                    return Err(err.clone());
                                }
                                if done {
                                    emit_chunk(&app, &payload.request_id, "", true, None, false);
                                    remove_inflight(&payload.request_id);
                                    return Ok(());
                                }
                            }
                        }
                    }
                    Ok(None) => {
                        // EOF without an explicit done marker.
                        emit_chunk(&app, &payload.request_id, "", true, None, false);
                        remove_inflight(&payload.request_id);
                        return Ok(());
                    }
                    Err(e) => {
                        emit_chunk(&app, &payload.request_id, "", true, Some(&e.to_string()), false);
                        remove_inflight(&payload.request_id);
                        return Err(format!("stream error: {e}"));
                    }
                }
            }
            _ = abort_rx(&payload.request_id) => {
                emit_chunk(&app, &payload.request_id, "", true, None, true);
                remove_inflight(&payload.request_id);
                return Ok(());
            }
        }
    }
}

fn emit_chunk(
    app: &AppHandle,
    request_id: &str,
    chunk: &str,
    done: bool,
    error: Option<&String>,
    cancelled: bool,
) {
    let _ = app.emit(
        "ollama:chunk",
        Chunk {
            request_id: request_id.to_string(),
            chunk: chunk.to_string(),
            done,
            error: error.map(|e| e.to_string()),
            cancelled,
        },
    );
}

async fn abort_rx(request_id: &str) {
    // Wait for the oneshot sender to be dropped or fire. We poll the map.
    let m = inflight().await;
    loop {
        {
            let guard = m.lock().await;
            if let Some(map) = guard.as_ref() {
                if !map.contains_key(request_id) {
                    return;
                }
            } else {
                return;
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
}

fn remove_inflight(request_id: &str) {
    // Synchronously schedule removal on the tokio runtime.
    let rid = request_id.to_string();
    tokio::spawn(async move {
        let m = inflight().await;
        let mut guard = m.lock().await;
        if let Some(map) = guard.as_mut() {
            map.remove(&rid);
        }
    });
}

pub async fn abort(request_id: &str) -> Result<bool, String> {
    let m = inflight().await;
    let mut guard = m.lock().await;
    if let Some(map) = guard.as_mut() {
        if let Some(tx) = map.remove(request_id) {
            let _ = tx.send(());
            return Ok(true);
        }
    }
    Ok(false)
}

pub async fn abort_all() {
    // Called from auth::lock (now async). Abort every in-flight stream.
    let m = inflight().await;
    let mut guard = m.lock().await;
    if let Some(map) = guard.as_mut() {
        for (_id, tx) in map.drain() {
            let _ = tx.send(());
        }
    }
}