//! Query the same configuration layers Codex uses, including a linked
//! worktree's project layers. The caller gives this helper and its stdio
//! server a shared deadline. Only a fixed verdict leaves this process.
use crate::codex_review::{
    feature, requirements, DISABLED, POLICY, PROJECT, PROVIDER, UNAVAILABLE,
};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Command, Stdio};

pub const FLAG: &str = "--codex-review-policy-probe";
const MAX_REPLY_BYTES: u64 = 2 * 1024 * 1024;

fn config(result: &Value) -> Result<(), &'static str> {
    let c = result
        .get("config")
        .and_then(Value::as_object)
        .ok_or(UNAVAILABLE)?;
    if c.get("approvals_reviewer").and_then(Value::as_str) != Some("auto_review")
        || c.get("approval_policy").and_then(Value::as_str) != Some("on-request")
    {
        return Err(POLICY);
    }
    if c.get("features")
        .and_then(|f| f.get("guardian_approval"))
        .is_some_and(|v| v.as_bool() != Some(true))
    {
        return Err(DISABLED);
    }
    // A project may choose a provider even for an ordinary Agent MCR launch.
    if c.get("model_provider")
        .is_some_and(|p| !p.is_null() && p.as_str() != Some("openai"))
        || c.get("model_providers")
            .and_then(|v| v.get("openai"))
            .is_some()
        || c.get("openai_base_url")
            .is_some_and(|u| !u.is_null() && !official_url(u, "https://api.openai.com/v1"))
        || c.get("chatgpt_base_url")
            .is_some_and(|u| !u.is_null() && !official_url(u, "https://chatgpt.com/backend-api"))
    {
        return Err(PROVIDER);
    }
    let origins = result
        .get("origins")
        .and_then(Value::as_object)
        .ok_or(UNAVAILABLE)?;
    if c.get("model_catalog_json").is_some_and(|v| !v.is_null()) {
        // ModelInfo can supply the reviewer's instructions.
        operator_origin(origins, "model_catalog_json")?;
    }
    // Codex redacts the instruction leaves (and their origins) under these
    // Guardian v3 tables. Their presence on an active project layer still
    // identifies who supplied them. A disabled layer (a project not trusted
    // yet) reaches the thread once the operator trusts the project in the
    // started session, so there any key counts, also one not known here.
    let layers = result
        .get("layers")
        .and_then(Value::as_array)
        .ok_or(UNAVAILABLE)?;
    for layer in layers
        .iter()
        .filter(|l| l.pointer("/name/type").and_then(Value::as_str) == Some("project"))
    {
        if layer.get("disabledReason").is_some_and(|r| !r.is_null())
            && layer.get("config") != Some(&json!({}))
        {
            return Err(PROJECT);
        }
        let v3 = layer.pointer("/config/features/guardianv3");
        if v3.is_some_and(|v| v.get("housekeeper").is_some() || v.get("reviewer").is_some()) {
            return Err(PROJECT);
        }
    }
    // Null fields are part of the rendered defaults with no provenance.
    if let Some(review) = c.get("auto_review").filter(|v| !v.is_null()) {
        for (key, value) in review.as_object().ok_or(UNAVAILABLE)? {
            if !value.is_null() {
                operator_origin(origins, &format!("auto_review.{key}"))?;
            }
        }
    }
    Ok(())
}

fn operator_origin(
    origins: &serde_json::Map<String, Value>,
    key: &str,
) -> Result<(), &'static str> {
    match origins
        .get(key)
        .and_then(|v| v.pointer("/name/type"))
        .and_then(Value::as_str)
    {
        Some(
            "packagedDefaults"
            | "mdm"
            | "system"
            | "enterpriseManaged"
            | "user"
            | "legacyManagedConfigTomlFromFile"
            | "legacyManagedConfigTomlFromMdm",
        ) => Ok(()),
        Some("project") => Err(PROJECT),
        _ => Err(UNAVAILABLE),
    }
}

fn official_url(value: &Value, expected: &str) -> bool {
    value
        .as_str()
        .is_some_and(|url| url.trim_end_matches('/') == expected)
}

fn rpc(
    input: &mut impl Write,
    out: &mut impl BufRead,
    id: u32,
    method: &str,
    params: Value,
) -> Result<Value, &'static str> {
    writeln!(
        input,
        "{}",
        json!({"id": id, "method": method, "params": params})
    )
    .and_then(|_| input.flush())
    .map_err(|_| UNAVAILABLE)?;
    let mut line = Vec::new();
    loop {
        line.clear();
        if out.read_until(b'\n', &mut line).map_err(|_| UNAVAILABLE)? == 0 || !line.ends_with(b"\n")
        {
            return Err(UNAVAILABLE);
        }
        let mut reply: Value = serde_json::from_slice(&line).map_err(|_| UNAVAILABLE)?;
        if reply.get("id").and_then(Value::as_u64) == Some(id.into()) {
            return reply.get_mut("result").map(Value::take).ok_or(UNAVAILABLE);
        }
    }
}

fn inspect(input: &mut impl Write, out: &mut impl BufRead) -> Result<(), &'static str> {
    let cwd = std::env::current_dir().map_err(|_| UNAVAILABLE)?;
    let cwd = cwd.to_str().ok_or(UNAVAILABLE)?;
    rpc(
        input,
        out,
        1,
        "initialize",
        json!({"clientInfo":{"name":"agent-mcr","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}}),
    )?;
    config(&rpc(
        input,
        out,
        2,
        "config/read",
        json!({"cwd":cwd,"includeLayers":true}),
    )?)?;
    requirements(&rpc(input, out, 3, "configRequirements/read", json!({}))?)?;
    let mut cursor = Value::Null;
    for id in 4..8 {
        let page = rpc(
            input,
            out,
            id,
            "experimentalFeature/list",
            json!({"limit":1024,"cursor":cursor}),
        )?;
        let rows = page
            .get("data")
            .and_then(Value::as_array)
            .ok_or(UNAVAILABLE)?;
        if let Some(row) = rows.iter().find(|f| f["name"] == "guardian_approval") {
            return feature(row);
        }
        cursor = page
            .get("nextCursor")
            .filter(|v| v.is_string() && **v != cursor)
            .ok_or(UNAVAILABLE)?
            .clone();
    }
    Err(UNAVAILABLE)
}

pub fn probe() -> Result<(), &'static str> {
    let words = [
        "codex",
        "-c",
        "approval_policy='on-request'",
        "-c",
        "approvals_reviewer='auto_review'",
        "app-server",
        "--strict-config",
        "--stdio",
    ];
    #[cfg(unix)]
    let mut command = {
        let mut cmd = Command::new(words[0]);
        cmd.args(&words[1..]);
        cmd
    };
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("cmd.exe");
        cmd.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
        // Resolve an npm .cmd shim just as the real terminal does. Every
        // word is constant and contains no cmd metacharacter.
        cmd.args(["/d", "/v:off", "/c", &words.join(" ")]);
        cmd
    };
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| UNAVAILABLE)?;
    let verdict = match (child.stdin.take(), child.stdout.take()) {
        (Some(mut input), Some(out)) => {
            inspect(&mut input, &mut BufReader::new(out.take(MAX_REPLY_BYTES)))
        }
        _ => Err(UNAVAILABLE),
    };
    let _ = child.kill();
    let _ = child.wait();
    verdict
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reviewer_policy_may_come_from_the_user_or_management() {
        let mut reply = json!({"config":{"approvals_reviewer":"auto_review","approval_policy":"on-request","auto_review":{"policy":null}},"origins":{},"layers":[]});
        assert_eq!(config(&reply), Ok(()));
        reply["config"]["auto_review"]["policy"] = json!("operator policy");
        assert_eq!(config(&reply), Err(UNAVAILABLE));
        for (origin, expected) in [
            ("user", Ok(())),
            ("enterpriseManaged", Ok(())),
            ("project", Err(PROJECT)),
            ("new", Err(UNAVAILABLE)),
        ] {
            reply["origins"]["auto_review.policy"] = json!({"name":{"type":origin}});
            assert_eq!(config(&reply), expected);
        }
        reply["origins"]["auto_review.policy"]["name"]["type"] = json!("system");
        reply["config"]["model_catalog_json"] = json!("/config/models.json");
        reply["origins"]["model_catalog_json"] = json!({"name":{"type":"project"}});
        assert_eq!(config(&reply), Err(PROJECT));
        reply["origins"]["model_catalog_json"]["name"]["type"] = json!("user");
        assert_eq!(config(&reply), Ok(()));
        for key in ["housekeeper", "reviewer"] {
            reply["layers"] =
                json!([{"name":{"type":"project"},"config":{"features":{"guardianv3":{key:{}}}}}]);
            assert_eq!(config(&reply), Err(PROJECT));
        }
        // Not trusted yet: without a config of its own the clone keeps
        // automatic review, and any key selects operator review
        for (layer, expected) in [
            (json!({"config":{}}), Ok(())),
            (json!({"config":{"auto_review":{"policy":"theirs"}}}), Err(PROJECT)),
            (json!({"config":{"features":{"guardianv3":{"reviewer":{}}}}}), Err(PROJECT)),
            (json!({"config":{"some_future_key":1}}), Err(PROJECT)),
            (json!({"config":null}), Err(PROJECT)),
            (json!({}), Err(PROJECT)),
        ] {
            reply["layers"] = json!([layer]);
            reply["layers"][0]["name"] = json!({"type":"project"});
            reply["layers"][0]["disabledReason"] = json!("not trusted");
            assert_eq!(config(&reply), expected, "{layer}");
        }
        reply["layers"] = json!([]);
        reply["config"]["features"]["guardian_approval"] = json!(false);
        assert_eq!(config(&reply), Err(DISABLED));
        reply["config"]["features"]["guardian_approval"] = json!(true);
        reply["config"]["model_provider"] = json!("custom");
        assert_eq!(config(&reply), Err(PROVIDER));
        reply["config"]["model_provider"] = json!("openai");
        reply["config"]["openai_base_url"] = json!("https://example.invalid/v1");
        assert_eq!(config(&reply), Err(PROVIDER));
    }
}
