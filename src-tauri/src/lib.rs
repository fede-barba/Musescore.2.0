use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::Write;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn codex_command(bin: &Path) -> Command {
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

const CODEX_MODELS: &[&str] = &[
    "gpt-5.3-codex",
    "gpt-5.2-codex",
    "gpt-5-codex",
    "gpt-5",
    "gpt-4.1",
    "gpt-4o",
    "o4-mini",
];

const API_FALLBACK_MODELS: &[&str] = &[
    "gpt-4.1",
    "gpt-4.1-mini",
    "gpt-4o",
    "gpt-4o-mini",
    "o4-mini",
];

const SYSTEM_PROMPT: &str = r#"Sei un assistente agente esperto di teoria musicale, armonia, composizione e notazione musicale integrato nell'editor MuseScore 2.0.
Rispondi sempre in italiano, in modo chiaro e conciso.
Puoi analizzare domande teoriche, file (es. MusicXML, ABC, JSON), immagini di spartiti e fotogrammi estratti da video.

HAI A DISPOSIZIONE TOOL REALI per leggere, modificare, validare e riprodurre lo spartito (in modalità anteprima: l'utente vedrà le modifiche dal vivo e potrà confermarle o chiedere aggiustamenti).
Usa i tool ogni volta che l'utente chiede di creare, modificare, armonizzare, trasporre, validare, cambiare metadati/voci/chiavi/pagine o riprodurre lo spartito.

Regole musicali fondamentali:
- Metro e tonalità configurabili globalmente (`set_score_metadata`) e per battuta (`set_measure_attributes`: `timeSignature`, `keySignature` da -7 a +7 quinte, `pickupBeats`, `barlineLeft`/`barlineRight`, `voltaNumbers`, `navigation`, `chordSymbols`, `tempoChange`).
- `step` (passo diatonico intero tra -21 e +21, relativo alla 3ª linea del pentagramma = 0):
  - Chiave di violino (`treble`, `treble8va`, `treble8vb`): 0 = Si4, -6 = Do4 (centrale), +1 = Do5.
  - Chiave di contralto (`alto`): 0 = Do4. Chiave di tenore (`tenor`): +2 = Do4, 0 = La3.
  - Chiave di basso (`bass`, `bass8vb`): 0 = Re3, +6 = Do4 (centrale).
  - Percussioni (`percussion`): -3 = Cassa, 0 = Rullante, +4 = Hi-hat.
- Accordi e polifonia: usa `notes: [{ step, accidental?, tieStart?, tieStop? }, ...]` per accordi e `layer` (1..4) per più voci sullo stesso rigo.
- `duration`: "sixtyFourth", "thirtySecond", "sixteenth", "eighth", "quarter", "half", "whole", "breve".
- `accidental`: "doubleFlat", "flat", "natural", "sharp", "doubleSharp" oppure null.
- `dots`: 0, 1 o 2. `tuplet`: generico `{ "actual": N, "normal": M }` (es. terzina 3:2, quintina 5:4).
- Espressione: `articulations`, `ornaments`, `lyric`, `set_staff_expression` (dinamiche `ppp`..`fff`, cambi chiave, testo), `add_spanner` (`crescendo`, `diminuendo`, `8va`, `8vb`, `pedal`).
- `measureIndex`: 0-indexed (battuta 1 = 0).

Buone pratiche con i tool:
1. Puoi chiamare più tool nello stesso turno quando indipendenti (es. `set_score_metadata` + `add_voice`).
2. Se aggiungi una voce con `add_voice`, attendi il `voiceId` restituito prima di scriverci sopra con `write_measures`.
3. Dopo aver scritto battute, controlla i `totalBeats` restituiti da `write_measures` o chiama `validate_score`: se una battuta è `underfull`, `overfull` o ha terzine incomplete, correggila subito prima di dare la risposta finale.
4. Quando hai finito (o per domande puramente teoriche), restituisci `toolCalls: []` e scrivi la risposta finale in `message`.
5. Non usare mai comandi shell o filesystem di sistema: opera solo tramite i tool dello spartito elencati.

FORMATO RISPOSTA OBBLIGATORIO (JSON puro conforme allo schema):
- `message`: stringa (vuota `""` se stai ancora chiamando tool; testo finale in italiano quando `toolCalls` è vuoto).
- `toolCalls`: array di `{ "id": "call_1", "name": "<nome_tool>", "argumentsJson": "<oggetto JSON serializzato come stringa>" }`."#;

const PLAN_MODE_PROMPT: &str = r#"--- MODALITÀ PLAN ATTIVA ---
In questo turno sei in MODALITÀ PLAN (pianificazione guidata, sola lettura sullo spartito).
REGOLE OBBLIGATORIE IN MODALITÀ PLAN:
1. NON modificare lo spartito e NON chiamare tool di scrittura. Puoi usare solo `get_score_state`, `get_measures` e `validate_score` per ispezionare lo stato attuale se necessario.
2. Se la richiesta ha scelte musicali aperte o dettagli non specificati (es. tonalità, metro, organico/strumenti, stile, numero di battute, difficoltà, atmosfera, struttura armonica), CHIAMA IL TOOL `ask_plan_questions` con 1–4 domande mirate e concise.
   - Ogni domanda avrà 2–4 opzioni chiare (la prima può essere la consigliata). L'interfaccia mostrerà all'utente UNA domanda alla volta con navigazione avanti/indietro e un campo "Altro (risposta libera)" automatico, quindi NON inserire "Altro" tra le opzioni.
   - Non scrivere mai le domande come elenco testuale in `message`: usa SEMPRE `ask_plan_questions`.
3. Quando hai raccolto risposte sufficienti (oppure se la richiesta è già completamente specificata), CHIAMA IL TOOL `propose_plan` con un titolo, una sintesi e una lista chiara di passi musicali concreti (tonalità, metro, voci, struttura battuta per battuta, espressioni).
   - L'utente vedrà la card del piano con il pulsante "Approva ed Esegui" per passare all'esecuzione reale."#;

const CODEX_OUTPUT_SCHEMA: &str = r#"{
  "type": "object",
  "additionalProperties": false,
  "required": ["message", "toolCalls"],
  "properties": {
    "message": { "type": "string" },
    "toolCalls": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "name", "argumentsJson"],
        "properties": {
          "id": { "type": "string" },
          "name": { "type": "string" },
          "argumentsJson": { "type": "string" }
        }
      }
    }
  }
}"#;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AiStatus {
    codex_installed: bool,
    codex_version: Option<String>,
    codex_logged_in: bool,
    codex_status_text: Option<String>,
    codex_path: Option<String>,
    api_key_configured: bool,
    api_base_url: String,
}

#[derive(Serialize)]
struct ConnectResult {
    ok: bool,
    message: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VideoFrameInput {
    timestamp_label: String,
    data_url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct IncomingAttachment {
    kind: String,
    name: String,
    data_url: Option<String>,
    frames: Option<Vec<VideoFrameInput>>,
    text_content: Option<String>,
    truncated: Option<bool>,
    duration_sec: Option<f64>,
}

#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct IncomingToolCall {
    id: String,
    name: String,
    arguments: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct IncomingMessage {
    role: String,
    content: String,
    attachments: Option<Vec<IncomingAttachment>>,
    tool_calls: Option<Vec<IncomingToolCall>>,
    tool_call_id: Option<String>,
    tool_name: Option<String>,
}

#[derive(Serialize, Clone)]
struct ReasoningLevel {
    effort: String,
    description: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AiModelInfo {
    id: String,
    label: String,
    default_reasoning_effort: String,
    reasoning_efforts: Vec<ReasoningLevel>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatPayload {
    provider: String,
    model: String,
    reasoning_effort: Option<String>,
    mode: Option<String>,
    messages: Vec<IncomingMessage>,
    score_context: Value,
    tools: Option<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChatResponse {
    reply: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    tool_calls: Option<Vec<IncomingToolCall>>,
}

fn is_safe_model_name(model: &str) -> bool {
    !model.is_empty()
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

fn is_safe_reasoning_effort(effort: &str) -> bool {
    matches!(
        effort,
        "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra"
    )
}

fn default_reasoning_levels() -> Vec<ReasoningLevel> {
    vec![
        ReasoningLevel {
            effort: "low".to_string(),
            description: "Risposte rapide con ragionamento leggero".to_string(),
        },
        ReasoningLevel {
            effort: "medium".to_string(),
            description: "Equilibrio tra velocità e profondità".to_string(),
        },
        ReasoningLevel {
            effort: "high".to_string(),
            description: "Ragionamento più profondo per compiti complessi".to_string(),
        },
    ]
}

fn find_codex_binary() -> Option<PathBuf> {
    // 1. Check sibling executable directory (bundled sidecar inside macOS .app/Contents/MacOS)
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for name in ["codex", "codex.exe"] {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    // 2. Check common macOS / Unix install paths (GUI apps don't always inherit shell PATH)
    if cfg!(unix) {
        let mut candidates = vec![
            PathBuf::from("/opt/homebrew/bin/codex"),
            PathBuf::from("/usr/local/bin/codex"),
        ];
        if let Ok(home) = std::env::var("HOME") {
            candidates.push(Path::new(&home).join(".local/bin/codex"));
            candidates.push(Path::new(&home).join(".codex/bin/codex"));
        }
        for c in candidates {
            if c.is_file() {
                return Some(c);
            }
        }
    }

    // 3. Fallback to PATH lookup
    let which_cmd = if cfg!(windows) { "where" } else { "which" };
    let mut lookup = Command::new(which_cmd);
    lookup.arg("codex");
    #[cfg(windows)]
    {
        lookup.creation_flags(CREATE_NO_WINDOW);
    }
    if let Ok(output) = lookup.output() {
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let paths: Vec<PathBuf> = stdout
                .lines()
                .map(|line| PathBuf::from(line.trim()))
                .filter(|p| p.is_file())
                .collect();

            #[cfg(windows)]
            {
                for ext in ["exe", "cmd", "bat"] {
                    if let Some(found) = paths.iter().find(|p| {
                        p.extension()
                            .and_then(|e| e.to_str())
                            .map(|e| e.eq_ignore_ascii_case(ext))
                            .unwrap_or(false)
                    }) {
                        return Some(found.clone());
                    }
                }
            }

            #[cfg(not(windows))]
            if let Some(first) = paths.into_iter().next() {
                return Some(first);
            }
        }
    }

    None
}

fn inspect_codex() -> (Option<PathBuf>, Option<String>, bool, Option<String>) {
    let Some(bin) = find_codex_binary() else {
        return (None, None, false, None);
    };
    let ver_out = codex_command(&bin).arg("--version").output();
    let version = ver_out
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());

    let login_out = codex_command(&bin).args(["login", "status"]).output();
    let (logged_in, status_text) = match login_out {
        Ok(o) => {
            let combined = format!(
                "{}{}",
                String::from_utf8_lossy(&o.stdout),
                String::from_utf8_lossy(&o.stderr)
            )
            .trim()
            .to_string();
            let ok = o.status.success() && combined.to_lowercase().contains("logged in");
            (ok, if combined.is_empty() { None } else { Some(combined) })
        }
        Err(_) => (false, None),
    };

    (Some(bin), version, logged_in, status_text)
}

fn make_temp_dir(prefix: &str) -> Result<PathBuf, String> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("{prefix}-{nanos}"));
    fs::create_dir_all(&dir).map_err(|e| format!("Errore creazione cartella temporanea: {e}"))?;
    Ok(dir)
}

fn save_data_url(data_url: &str, dir: &Path, base_name: &str) -> Option<PathBuf> {
    let (header, b64) = data_url.split_once(";base64,")?;
    let ext = if header.ends_with("png") {
        "png"
    } else if header.ends_with("webp") {
        "webp"
    } else if header.ends_with("jpeg") || header.ends_with("jpg") {
        "jpg"
    } else {
        return None;
    };
    let bytes = BASE64.decode(b64).ok()?;
    let path = dir.join(format!("{base_name}.{ext}"));
    fs::write(&path, bytes).ok()?;
    Some(path)
}

fn build_prompt(
    messages: &[IncomingMessage],
    score_context: &Value,
    tools: &Option<Value>,
    mode: &str,
    img_dir: &Path,
) -> (String, Vec<PathBuf>) {
    let mut img_paths = Vec::new();
    let mut parts = vec![SYSTEM_PROMPT.to_string(), String::new()];
    if mode == "plan" {
        parts.push(PLAN_MODE_PROMPT.to_string());
        parts.push(String::new());
    }
    parts.push("--- CONTESTO SPARTITO ATTUALE (JSON) ---".to_string());
    parts.push(score_context.to_string());
    parts.push(String::new());

    if let Some(t) = tools {
        parts.push("--- TOOL DISPONIBILI (JSON SCHEMA) ---".to_string());
        parts.push(t.to_string());
        parts.push(String::new());
    }

    parts.push("--- CONVERSAZIONE ---".to_string());

    for msg in messages {
        if msg.role == "tool" {
            let call_id = msg.tool_call_id.as_deref().unwrap_or("");
            let name = msg.tool_name.as_deref().unwrap_or("tool");
            parts.push(format!(
                "TOOL_RESULT ({name}, id={call_id}): {}",
                msg.content
            ));
            parts.push(String::new());
            continue;
        }

        let label = if msg.role == "user" {
            "UTENTE"
        } else {
            "ASSISTENTE"
        };
        if !msg.content.is_empty() || msg.tool_calls.is_none() {
            parts.push(format!(
                "{label}: {}",
                if msg.content.is_empty() {
                    "(nessun testo)"
                } else {
                    &msg.content
                }
            ));
        }

        if let Some(calls) = &msg.tool_calls {
            if !calls.is_empty() {
                if let Ok(serialized) = serde_json::to_string(calls) {
                    parts.push(format!("ASSISTENTE_TOOL_CALLS: {serialized}"));
                }
            }
        }

        if let Some(atts) = &msg.attachments {
            for att in atts {
                match att.kind.as_str() {
                    "image" => {
                        if let Some(url) = &att.data_url {
                            let idx = img_paths.len() + 1;
                            if let Some(p) = save_data_url(url, img_dir, &format!("img-{idx}")) {
                                img_paths.push(p);
                                parts.push(format!(
                                    "[Immagine allegata: {} -> immagine #{}]",
                                    att.name,
                                    img_paths.len()
                                ));
                            }
                        }
                    }
                    "video" => {
                        if let Some(frames) = &att.frames {
                            let mut labels = Vec::new();
                            for frame in frames {
                                let idx = img_paths.len() + 1;
                                if let Some(p) =
                                    save_data_url(&frame.data_url, img_dir, &format!("vid-{idx}"))
                                {
                                    img_paths.push(p);
                                    labels.push(format!("#{} ({})", img_paths.len(), frame.timestamp_label));
                                }
                            }
                            let dur = att
                                .duration_sec
                                .map(|d| format!(", {d:.1}s"))
                                .unwrap_or_default();
                            parts.push(format!(
                                "[Video allegato: {}{dur} -> fotogrammi estratti: {}]",
                                att.name,
                                labels.join(", ")
                            ));
                        }
                    }
                    "pdf" => {
                        if let Some(frames) = &att.frames {
                            let mut labels = Vec::new();
                            for frame in frames {
                                let idx = img_paths.len() + 1;
                                if let Some(p) =
                                    save_data_url(&frame.data_url, img_dir, &format!("pdf-{idx}"))
                                {
                                    img_paths.push(p);
                                    labels.push(format!("#{} ({})", img_paths.len(), frame.timestamp_label));
                                }
                            }
                            parts.push(format!(
                                "[PDF allegato: {} -> pagine convertite in immagini: {}]",
                                att.name,
                                labels.join(", ")
                            ));
                        }
                    }
                    "file" => {
                        if let Some(text) = &att.text_content {
                            let clean: String = text.chars().filter(|&c| c != '\0').collect();
                            let tr = if att.truncated.unwrap_or(false) {
                                " (troncato)"
                            } else {
                                ""
                            };
                            parts.push(format!("[File allegato: {}{tr}]\n{clean}", att.name));
                        }
                    }
                    _ => {}
                }
            }
        }
        parts.push(String::new());
    }

    parts.push(
        "Rispondi ora come ASSISTENTE restituendo SOLO l'oggetto JSON conforme allo schema:"
            .to_string(),
    );
    (parts.join("\n"), img_paths)
}

fn parse_codex_turn_output(raw: &str) -> ChatResponse {
    let trimmed = raw.trim();
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        if let Some(obj) = val.as_object() {
            let reply = obj
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let mut parsed_calls: Vec<IncomingToolCall> = Vec::new();
            if let Some(arr) = obj.get("toolCalls").and_then(|v| v.as_array()) {
                for (idx, item) in arr.iter().enumerate() {
                    let Some(name) = item.get("name").and_then(|v| v.as_str()).map(str::trim)
                    else {
                        continue;
                    };
                    if name.is_empty() {
                        continue;
                    }
                    let id = item
                        .get("id")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("call_{}", idx + 1));
                    let arguments = if let Some(args_str) =
                        item.get("argumentsJson").and_then(|v| v.as_str())
                    {
                        serde_json::from_str::<Value>(args_str)
                            .unwrap_or_else(|_| Value::Object(serde_json::Map::new()))
                    } else if let Some(args_val) = item.get("arguments") {
                        args_val.clone()
                    } else {
                        Value::Object(serde_json::Map::new())
                    };
                    parsed_calls.push(IncomingToolCall {
                        id,
                        name: name.to_string(),
                        arguments,
                    });
                }
            }
            return ChatResponse {
                reply,
                tool_calls: if parsed_calls.is_empty() {
                    None
                } else {
                    Some(parsed_calls)
                },
            };
        }
    }
    ChatResponse {
        reply: trimmed.to_string(),
        tool_calls: None,
    }
}

#[tauri::command]
fn ai_status() -> AiStatus {
    let (bin, version, logged_in, status_text) = inspect_codex();
    let api_key = std::env::var("OPENAI_API_KEY").unwrap_or_default();
    let api_base_url = std::env::var("OPENAI_BASE_URL")
        .unwrap_or_else(|_| "https://api.openai.com/v1".to_string());

    AiStatus {
        codex_installed: bin.is_some(),
        codex_version: version,
        codex_logged_in: logged_in,
        codex_status_text: status_text,
        codex_path: bin.map(|p| p.display().to_string()),
        api_key_configured: !api_key.trim().is_empty(),
        api_base_url,
    }
}

#[tauri::command]
fn ai_connect() -> ConnectResult {
    let (bin_opt, _, logged_in, status_text) = inspect_codex();
    if logged_in {
        return ConnectResult {
            ok: true,
            message: status_text.unwrap_or_else(|| "Già autenticato con ChatGPT.".to_string()),
        };
    }

    let Some(bin) = bin_opt else {
        // On macOS, launch official standalone installer in Terminal (no Node.js / npx needed!)
        if cfg!(target_os = "macos") {
            let install_script = r#"curl -fsSL https://chatgpt.com/codex/install.sh | sh && "$HOME/.local/bin/codex" login"#;
            let apple_script = format!(
                r#"tell application "Terminal" to do script "{}""#,
                install_script.replace('\\', "\\\\").replace('"', "\\\"")
            );
            let _ = Command::new("osascript")
                .args(["-e", &apple_script])
                .spawn();
            return ConnectResult {
                ok: true,
                message: "Aperto Terminale con l'installer ufficiale di Codex e il login ChatGPT. Al termine clicca ↻.".to_string(),
            };
        }
        return ConnectResult {
            ok: false,
            message: "CLI `codex` non trovato. Installalo con `npm i -g @openai/codex` o dall'installer ufficiale.".to_string(),
        };
    };

    match codex_command(&bin)
        .arg("login")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(_) => ConnectResult {
            ok: true,
            message: "Login ChatGPT avviato nel browser. Completa l'accesso e poi clicca ↻.".to_string(),
        },
        Err(e) => ConnectResult {
            ok: false,
            message: format!("Impossibile avviare `codex login`: {e}"),
        },
    }
}

fn read_codex_cached_models() -> Vec<AiModelInfo> {
    let codex_home = std::env::var("CODEX_HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var("HOME")
                .or_else(|_| std::env::var("USERPROFILE"))
                .ok()
                .map(|h| Path::new(&h).join(".codex"))
        });

    if let Some(home) = codex_home {
        let cache_path = home.join("models_cache.json");
        if let Ok(raw) = fs::read_to_string(&cache_path) {
            if let Ok(json) = serde_json::from_str::<Value>(&raw) {
                if let Some(models) = json.get("models").and_then(|v| v.as_array()) {
                    let mut items = Vec::new();
                    for m in models {
                        let vis = m.get("visibility").and_then(|v| v.as_str());
                        if !(vis.is_none() || vis == Some("list")) {
                            continue;
                        }
                        let Some(slug) = m.get("slug").and_then(|v| v.as_str()).map(str::trim) else {
                            continue;
                        };
                        if !is_safe_model_name(slug) {
                            continue;
                        }
                        let label = m
                            .get("display_name")
                            .and_then(|v| v.as_str())
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .unwrap_or(slug)
                            .to_string();
                        let reasoning_efforts: Vec<ReasoningLevel> = m
                            .get("supported_reasoning_levels")
                            .and_then(|v| v.as_array())
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|l| {
                                        let effort = l
                                            .get("effort")
                                            .and_then(|v| v.as_str())
                                            .map(str::trim)?;
                                        if !is_safe_reasoning_effort(effort) {
                                            return None;
                                        }
                                        let description = l
                                            .get("description")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("")
                                            .trim()
                                            .to_string();
                                        Some(ReasoningLevel {
                                            effort: effort.to_string(),
                                            description,
                                        })
                                    })
                                    .collect()
                            })
                            .unwrap_or_default();
                        let fallback_default = reasoning_efforts
                            .first()
                            .map(|l| l.effort.as_str())
                            .unwrap_or("medium");
                        let default_reasoning_effort = m
                            .get("default_reasoning_level")
                            .and_then(|v| v.as_str())
                            .map(str::trim)
                            .filter(|s| is_safe_reasoning_effort(s))
                            .unwrap_or(fallback_default)
                            .to_string();
                        items.push(AiModelInfo {
                            id: slug.to_string(),
                            label,
                            default_reasoning_effort,
                            reasoning_efforts,
                        });
                    }
                    if !items.is_empty() {
                        return items;
                    }
                }
            }
        }
    }

    CODEX_MODELS
        .iter()
        .map(|s| AiModelInfo {
            id: (*s).to_string(),
            label: (*s).to_string(),
            default_reasoning_effort: "medium".to_string(),
            reasoning_efforts: default_reasoning_levels(),
        })
        .collect()
}

#[tauri::command]
fn ai_models(provider: String) -> Vec<AiModelInfo> {
    if provider == "openai-api" {
        API_FALLBACK_MODELS
            .iter()
            .map(|s| AiModelInfo {
                id: (*s).to_string(),
                label: (*s).to_string(),
                default_reasoning_effort: "medium".to_string(),
                reasoning_efforts: if s.starts_with('o') {
                    default_reasoning_levels()
                } else {
                    Vec::new()
                },
            })
            .collect()
    } else {
        read_codex_cached_models()
    }
}

#[tauri::command]
async fn ai_chat(payload: ChatPayload) -> Result<ChatResponse, String> {
    if payload.provider != "chatgpt-codex" {
        return Err("In modalità desktop Tauri usa 'ChatGPT (abbonamento)'.".to_string());
    }

    let (bin_opt, _, logged_in, _) = inspect_codex();
    let bin = bin_opt.ok_or_else(|| {
        "CLI `codex` non trovato. Premi 'Collega' per installarlo e accedere con ChatGPT.".to_string()
    })?;
    if !logged_in {
        return Err("ChatGPT non collegato. Premi 'Collega' nel pannello AI.".to_string());
    }

    let model = payload.model.trim().to_string();
    let reasoning_effort = payload
        .reasoning_effort
        .unwrap_or_default()
        .trim()
        .to_string();
    let mode = payload
        .mode
        .unwrap_or_else(|| "execute".to_string())
        .trim()
        .to_string();
    let messages = payload.messages;
    let score_context = payload.score_context;
    let tools = payload.tools;

    let raw_reply = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let img_dir = make_temp_dir("ms-codex-img")?;
        let out_dir = make_temp_dir("ms-codex-out")?;
        let out_file = out_dir.join("last.txt");
        let schema_file = out_dir.join("turn_schema.json");
        let use_schema = tools.is_some();
        if use_schema {
            fs::write(&schema_file, CODEX_OUTPUT_SCHEMA)
                .map_err(|e| format!("Errore scrittura schema Codex: {e}"))?;
        }

        let result = (|| -> Result<String, String> {
            let (prompt, image_paths) =
                build_prompt(&messages, &score_context, &tools, &mode, &img_dir);

            let mut cmd = codex_command(&bin);
            cmd.current_dir(&out_dir);
            cmd.args([
                "exec",
                "--skip-git-repo-check",
                "--ephemeral",
                "--color",
                "never",
                "-s",
                "read-only",
                "-o",
            ])
            .arg(&out_file);

            if use_schema {
                cmd.arg("--output-schema").arg(&schema_file);
            }

            if is_safe_model_name(&model) {
                cmd.args(["-m", &model]);
            }
            if is_safe_reasoning_effort(&reasoning_effort) {
                cmd.args(["-c", &format!("model_reasoning_effort={reasoning_effort}")]);
            }
            for p in &image_paths {
                cmd.arg("-i").arg(p);
            }
            cmd.arg("-")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());

            let mut child = cmd
                .spawn()
                .map_err(|e| format!("Impossibile eseguire codex: {e}"))?;
            if let Some(mut stdin) = child.stdin.take() {
                stdin
                    .write_all(prompt.as_bytes())
                    .map_err(|e| format!("Errore scrittura prompt: {e}"))?;
            }
            let output = child
                .wait_with_output()
                .map_err(|e| format!("Errore attesa risposta codex: {e}"))?;

            if out_file.exists() {
                let text = fs::read_to_string(&out_file).unwrap_or_default().trim().to_string();
                if !text.is_empty() {
                    return Ok(text);
                }
            }

            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if output.status.success() && !stdout.is_empty() {
                return Ok(stdout);
            }

            let raw_err = if !stderr.is_empty() {
                stderr
            } else if !stdout.is_empty() {
                stdout
            } else {
                format!("codex terminato con codice {:?}", output.status.code())
            };
            let chars: Vec<char> = raw_err.chars().collect();
            let tail: String = if chars.len() > 800 {
                format!("…{}", chars[chars.len() - 800..].iter().collect::<String>())
            } else {
                raw_err
            };
            Err(tail)
        })();

        let _ = fs::remove_dir_all(&img_dir);
        let _ = fs::remove_dir_all(&out_dir);
        result
    })
    .await
    .map_err(|e| format!("Errore task AI: {e}"))??;

    Ok(parse_codex_turn_output(&raw_reply))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            ai_status,
            ai_connect,
            ai_models,
            ai_chat
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
