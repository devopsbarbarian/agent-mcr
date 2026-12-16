use super::*;
use serde_json::Value;
use sessions::live::{Cursor, Page};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    session_id: String,
    provider: String,
    id: String,
    #[serde(flatten)]
    page: Page,
}

fn bound(list: &Value, session_id: &str, provider: &str, id: &str) -> Result<(), String> {
    let row = list["sessions"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|s| s["id"] == session_id)
        .ok_or("Missing session")?;
    let h = &row["harness"];
    let profile = h["profile"].as_str().ok_or("Missing agent")?;
    if session_id.is_empty()
        || id.trim().is_empty()
        || !row["exit"].is_null()
        || !h["foreign"].is_null()
        || !h["endpointHome"].is_null()
        || !matches!(provider, "claude" | "codex")
        || crate::agents::adapter(profile).id() != provider
        || h["agentSession"] != id
    {
        return Err("Conversation changed or unavailable".into());
    }
    Ok(())
}

fn epoch(access: &AccessState) -> Result<u64, String> {
    let a = access.access.lock().map_err(|_| "Access lock poisoned")?;
    a.session_workspace
        .then_some(a.session_epoch)
        .ok_or_else(|| "Session access disabled".into())
}

#[tauri::command]
pub async fn live_conversation(
    app: AppHandle,
    session_id: String,
    provider: String,
    id: String,
    before: Option<u64>,
    after: Option<u64>,
    revision: Option<String>,
) -> Result<Conversation, String> {
    let grant = epoch(&app.state::<AccessState>())?;
    tauri::async_runtime::spawn_blocking(move || {
        let access = app.state::<AccessState>();
        let state = app.state::<SessionState>();
        let check = || {
            bound(
                &crate::harness_commands::conversation_sessions(&session_id)?,
                &session_id,
                &provider,
                &id,
            )?;
            if epoch(&access)? != grant {
                return Err("Session access changed".to_string());
            }
            Ok(())
        };
        check()?;
        let home = dirs::home_dir().ok_or("Home directory unavailable")?;
        let cache = crate::get_config_dir()
            .map_err(|e| e.message)?
            .join("sessions/index.sqlite");
        let page = {
            // Grant before index. Once the index is locked a revocation
            // can proceed, but its purge runs after this read.
            let a = access.access.lock().map_err(|_| "Access lock poisoned")?;
            if !a.session_workspace || a.session_epoch != grant {
                return Err("Session access changed".into());
            }
            let mut index = state.index.lock().map_err(|_| "Index lock poisoned")?;
            drop(a);
            index.open_cache(&cache)?;
            index.live_page(
                &home,
                &provider,
                &id,
                Cursor {
                    before,
                    after,
                    revision,
                },
            )?
        };
        check()?;
        Ok(Conversation {
            session_id,
            provider,
            id,
            page,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_a_current_local_binding_can_deliver_even_when_permission_masks_foreign() {
        let mut list = json!({"sessions":[{"id":"pty","harness":{
            "profile":"codex","agentSession":"a","attention":{"kind":"permission"}
        }}]});
        let check = |l: &Value| bound(l, "pty", "codex", "a");
        check(&list).unwrap();
        assert!(bound(&list, "other", "codex", "a").is_err());
        assert!(bound(&list, "pty", "claude", "a").is_err());
        for key in ["foreign", "endpointHome", "agentSession", "profile"] {
            let mut changed = list.clone();
            changed["sessions"][0]["harness"][key] = json!("changed");
            assert!(check(&changed).is_err());
        }
        list["sessions"][0]["exit"] = json!({"code":0});
        assert!(check(&list).is_err());
    }

    #[test]
    fn revocation_invalidates_pending_reads_even_after_regrant() {
        let access = AccessState {
            access: Mutex::default(),
            file: None,
        };
        assert!(epoch(&access).is_err());
        access.access.lock().unwrap().session_workspace = true;
        let held = epoch(&access).unwrap();
        revoke_sessions(&mut access.access.lock().unwrap());
        assert!(epoch(&access).is_err());
        access.access.lock().unwrap().session_workspace = true;
        assert_ne!(epoch(&access).unwrap(), held);
    }
}
