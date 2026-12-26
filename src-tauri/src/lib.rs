mod db;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use db::{DbState, SaveMessagesInput, SaveScoreInput, ScoreRecord, ScoreSummary};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};

static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

#[derive(Clone)]
struct CodexRuntimeCache {
    bin: Option<PathBuf>,
    version: Option<String>,
    logged_in: bool,
    status_text: Option<String>,
    supports_ignore_user_config: bool,
    supports_ignore_rules: bool,
}

static CODEX_CACHE: OnceLock<Mutex<Option<CodexRuntimeCache>>> = OnceLock::new();

fn codex_cache_lock() -> &'static Mutex<Option<CodexRuntimeCache>> {
    CODEX_CACHE.get_or_init(|| Mutex::new(None))
}

fn shared_http_client() -> Result<&'static reqwest::Client, String> {
    if let Some(client) = HTTP_CLIENT.get() {
        return Ok(client);
    }
    let built = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .pool_idle_timeout(Duration::from_secs(90))
        .tcp_nodelay(true)
        .build()
        .map_err(|e| format!("Errore client HTTP: {e}"))?;
    Ok(HTTP_CLIENT.get_or_init(|| built))
}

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

const DEFAULT_API_BASE_URL: &str = "https://amr-link.open-design.ai/v1";

const API_FALLBACK_MODELS: &[&str] = &[
    "deepseek-v4.1-flash-1214",
    "kimi-k3.2-flash-eco",
    "gpt-4.1",
    "gpt-4.1-mini",
    "gpt-4o",
    "gpt-4o-mini",
    "o4-mini",
];

fn parse_env_value(content: &str, key: &str) -> Option<String> {
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").map(str::trim).unwrap_or(line);
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        if k.trim() != key {
            continue;
        }
        let mut val = v.trim();
        if (val.starts_with('"') && val.ends_with('"') && val.len() >= 2)
            || (val.starts_with('\'') && val.ends_with('\'') && val.len() >= 2)
        {
            val = &val[1..val.len() - 1];
        }
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    None
}

fn read_env_var(key: &str) -> Option<String> {
    if let Ok(val) = std::env::var(key) {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }

    let mut dirs = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            dirs.push(dir.to_path_buf());
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        dirs.push(cwd.clone());
        if let Some(parent) = cwd.parent() {
            dirs.push(parent.to_path_buf());
        }
    }

    for dir in dirs {
        for filename in [".env.local", ".env"] {
            let path = dir.join(filename);
            if let Ok(content) = fs::read_to_string(&path) {
                if let Some(val) = parse_env_value(&content, key) {
                    return Some(val);
                }
            }
        }
    }

    None
}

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

Buone pratiche con i tool (VELOCITÀ):
1. Riduci al minimo il numero di turni: chiama TUTTI i tool necessari nello STESSO turno (vengono eseguiti in sequenza esatta).
2. Quando aggiungi voci con `add_voice`, passa un `voiceId` esplicito (es. `"soprano"`, `"bass"`, `"piano-rh"`) e usalo subito in `write_measures`, `set_staff_expression`, `add_spanner` e `play_score` nello STESSO turno senza attendere un turno extra.
3. Non chiamare `get_score_state` se lo stato dello spartito è già incluso nel contesto del turno.
4. `write_measures` restituisce già `valid` e `issues`: NON chiamare `validate_score` se `valid` è `true`. Correggi solo eventuali battute con `issues`.
5. Non usare mai comandi shell o filesystem di sistema: opera solo tramite i tool dello spartito elencati."#;

const CODEX_RESPONSE_FORMAT: &str = r#"FORMATO RISPOSTA OBBLIGATORIO (JSON puro conforme allo schema):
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
    score_context: Option<Value>,
    tools: Option<Value>,
    api_key: Option<String>,
    api_base_url: Option<String>,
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

fn inspect_codex_fresh() -> CodexRuntimeCache {
    let Some(bin) = find_codex_binary() else {
        return CodexRuntimeCache {
            bin: None,
            version: None,
            logged_in: false,
            status_text: None,
            supports_ignore_user_config: false,
            supports_ignore_rules: false,
        };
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

    let help_text = codex_command(&bin)
        .args(["exec", "--help"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();

    let cache = CodexRuntimeCache {
        bin: Some(bin),
        version,
        logged_in,
        status_text,
        supports_ignore_user_config: help_text.contains("--ignore-user-config"),
        supports_ignore_rules: help_text.contains("--ignore-rules"),
    };

    if let Ok(mut guard) = codex_cache_lock().lock() {
        *guard = Some(cache.clone());
    }
    cache
}

fn inspect_codex_cached() -> CodexRuntimeCache {
    if let Ok(guard) = codex_cache_lock().lock() {
        if let Some(cached) = guard.as_ref() {
            if cached.bin.is_some() && cached.logged_in {
                return cached.clone();
            }
        }
    }
    inspect_codex_fresh()
}

fn invalidate_codex_cache() {
    if let Ok(mut guard) = codex_cache_lock().lock() {
        *guard = None;
    }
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
    score_context: &Option<Value>,
    tools: &Option<Value>,
    mode: &str,
    img_dir: &Path,
) -> (String, Vec<PathBuf>) {
    let mut img_paths = Vec::new();
    let mut parts = vec![
        SYSTEM_PROMPT.to_string(),
        String::new(),
        CODEX_RESPONSE_FORMAT.to_string(),
        String::new(),
    ];
    if mode == "plan" {
        parts.push(PLAN_MODE_PROMPT.to_string());
        parts.push(String::new());
    }

    if let Some(t) = tools {
        parts.push("--- TOOL DISPONIBILI (JSON SCHEMA) ---".to_string());
        parts.push(t.to_string());
        parts.push(String::new());
    }

    if let Some(ctx) = score_context {
        parts.push("--- CONTESTO SPARTITO ATTUALE (JSON) ---".to_string());
        parts.push(ctx.to_string());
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
async fn ai_status() -> Result<AiStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let info = inspect_codex_fresh();
        let api_key = read_env_var("OPENAI_API_KEY").unwrap_or_default();
        let api_base_url = read_env_var("OPENAI_BASE_URL")
            .unwrap_or_else(|| DEFAULT_API_BASE_URL.to_string())
            .trim_end_matches('/')
            .to_string();

        AiStatus {
            codex_installed: info.bin.is_some(),
            codex_version: info.version,
            codex_logged_in: info.logged_in,
            codex_status_text: info.status_text,
            codex_path: info.bin.map(|p| p.display().to_string()),
            api_key_configured: !api_key.trim().is_empty(),
            api_base_url,
        }
    })
    .await
    .map_err(|e| format!("Errore controllo stato AI: {e}"))
}

#[tauri::command]
async fn ai_connect() -> Result<ConnectResult, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let info = inspect_codex_fresh();
        if info.logged_in {
            return ConnectResult {
                ok: true,
                message: info
                    .status_text
                    .unwrap_or_else(|| "Già autenticato con ChatGPT.".to_string()),
            };
        }

        let Some(bin) = info.bin else {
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
    })
    .await
    .map_err(|e| format!("Errore connessione AI: {e}"))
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
                        let preferred_fast = reasoning_efforts
                            .iter()
                            .find(|l| l.effort == "low")
                            .or_else(|| reasoning_efforts.first())
                            .map(|l| l.effort.as_str())
                            .unwrap_or("low");
                        let default_reasoning_effort = preferred_fast.to_string();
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
            default_reasoning_effort: "low".to_string(),
            reasoning_efforts: default_reasoning_levels(),
        })
        .collect()
}

#[tauri::command]
async fn ai_models(provider: String) -> Result<Vec<AiModelInfo>, String> {
    if provider == "openai-api" {
        return Ok(API_FALLBACK_MODELS
            .iter()
            .map(|s| AiModelInfo {
                id: (*s).to_string(),
                label: (*s).to_string(),
                default_reasoning_effort: "low".to_string(),
                reasoning_efforts: if s.starts_with('o') {
                    default_reasoning_levels()
                } else {
                    Vec::new()
                },
            })
            .collect());
    }
    tauri::async_runtime::spawn_blocking(read_codex_cached_models)
        .await
        .map_err(|e| format!("Errore lettura modelli: {e}"))
}

async fn run_openai_api_chat(payload: ChatPayload) -> Result<ChatResponse, String> {
    let api_key = payload
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| read_env_var("OPENAI_API_KEY"))
        .ok_or_else(|| {
            "API Key non configurata. Inseriscila nel pannello AI (o in .env).".to_string()
        })?;
    let api_base_url = payload
        .api_base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| read_env_var("OPENAI_BASE_URL"))
        .unwrap_or_else(|| DEFAULT_API_BASE_URL.to_string())
        .trim_end_matches('/')
        .to_string();

    let mode = payload
        .mode
        .unwrap_or_else(|| "execute".to_string())
        .trim()
        .to_string();
    let model = {
        let m = payload.model.trim();
        if m.is_empty() {
            "deepseek-v4.1-flash-1214".to_string()
        } else {
            m.to_string()
        }
    };
    let reasoning_effort = payload
        .reasoning_effort
        .unwrap_or_default()
        .trim()
        .to_string();

    // Keep system prompt static across agent loop steps so provider prefix caching hits!
    let system_text = if mode == "plan" {
        format!("{SYSTEM_PROMPT}\n\n{PLAN_MODE_PROMPT}")
    } else {
        SYSTEM_PROMPT.to_string()
    };

    let mut api_messages: Vec<Value> = vec![json!({
        "role": "system",
        "content": system_text,
    })];

    let mut score_ctx_attached = payload.score_context.is_none();
    let last_user_idx = payload
        .messages
        .iter()
        .rposition(|m| m.role == "user");

    for (msg_idx, msg) in payload.messages.iter().enumerate() {
        if msg.role == "tool" {
            api_messages.push(json!({
                "role": "tool",
                "tool_call_id": msg.tool_call_id.as_deref().unwrap_or(""),
                "content": if msg.content.is_empty() { "{}" } else { &msg.content },
            }));
            continue;
        }
        if msg.role == "assistant" {
            if let Some(calls) = &msg.tool_calls {
                if !calls.is_empty() {
                    let mapped: Vec<Value> = calls
                        .iter()
                        .map(|tc| {
                            json!({
                                "id": tc.id,
                                "type": "function",
                                "function": {
                                    "name": tc.name,
                                    "arguments": serde_json::to_string(&tc.arguments).unwrap_or_else(|_| "{}".to_string()),
                                }
                            })
                        })
                        .collect();
                    api_messages.push(json!({
                        "role": "assistant",
                        "content": if msg.content.is_empty() { Value::Null } else { Value::String(msg.content.clone()) },
                        "tool_calls": mapped,
                    }));
                    continue;
                }
            }
        }

        let mut content_parts: Vec<Value> = Vec::new();
        if !score_ctx_attached && last_user_idx == Some(msg_idx) {
            if let Some(ctx) = &payload.score_context {
                content_parts.push(json!({
                    "type": "text",
                    "text": format!("[CONTESTO SPARTITO]\n{ctx}")
                }));
                score_ctx_attached = true;
            }
        }
        if !msg.content.is_empty() {
            content_parts.push(json!({ "type": "text", "text": msg.content }));
        }
        if let Some(atts) = &msg.attachments {
            for att in atts {
                match att.kind.as_str() {
                    "image" => {
                        if let Some(url) = &att.data_url {
                            content_parts.push(json!({
                                "type": "image_url",
                                "image_url": { "url": url }
                            }));
                        }
                    }
                    "video" | "pdf" => {
                        if let Some(frames) = &att.frames {
                            let label = if att.kind == "pdf" {
                                format!("PDF allegato: {} ({} pagine estratte).", att.name, frames.len())
                            } else {
                                format!("Video allegato: {} ({} fotogrammi estratti).", att.name, frames.len())
                            };
                            content_parts.push(json!({ "type": "text", "text": label }));
                            for frame in frames {
                                let flabel = if att.kind == "pdf" {
                                    format!("Pagina {}:", frame.timestamp_label)
                                } else {
                                    format!("Fotogramma a {}:", frame.timestamp_label)
                                };
                                content_parts.push(json!({ "type": "text", "text": flabel }));
                                content_parts.push(json!({
                                    "type": "image_url",
                                    "image_url": { "url": frame.data_url }
                                }));
                            }
                        }
                    }
                    "file" => {
                        if let Some(text) = &att.text_content {
                            content_parts.push(json!({
                                "type": "text",
                                "text": format!("[File: {}]\n{}", att.name, text)
                            }));
                        }
                    }
                    _ => {}
                }
            }
        }

        let content_val = if content_parts.len() == 1 && content_parts[0].get("type") == Some(&json!("text")) {
            content_parts[0].get("text").cloned().unwrap_or_else(|| json!(""))
        } else if content_parts.is_empty() {
            json!("")
        } else {
            Value::Array(content_parts)
        };

        api_messages.push(json!({
            "role": msg.role,
            "content": content_val,
        }));
    }

    let mut req_body = json!({
        "model": model,
        "messages": api_messages,
    });

    if let Some(tools_val) = payload.tools.as_ref().and_then(|v| v.as_array()) {
        if !tools_val.is_empty() {
            let mapped_tools: Vec<Value> = tools_val
                .iter()
                .map(|t| {
                    json!({
                        "type": "function",
                        "function": {
                            "name": t.get("name").cloned().unwrap_or(Value::Null),
                            "description": t.get("description").cloned().unwrap_or(Value::Null),
                            "parameters": t.get("parameters").cloned().unwrap_or(json!({})),
                        }
                    })
                })
                .collect();
            req_body["tools"] = Value::Array(mapped_tools);
            req_body["tool_choice"] = json!("auto");
        }
    }

    if is_safe_reasoning_effort(&reasoning_effort)
        && (model.starts_with('o') || model.starts_with("gpt-5") || model.starts_with("gpt-6"))
    {
        req_body["reasoning_effort"] = json!(reasoning_effort);
    }

    let client = shared_http_client()?;

    let resp = client
        .post(format!("{api_base_url}/chat/completions"))
        .header("Authorization", format!("Bearer {api_key}"))
        .json(&req_body)
        .send()
        .await
        .map_err(|e| format!("Errore connessione API: {e}"))?;

    let status = resp.status();
    let data: Value = resp
        .json()
        .await
        .map_err(|e| format!("Risposta API non valida ({status}): {e}"))?;

    if !status.is_success() {
        let err_msg = data
            .pointer("/error/message")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| format!("Errore API ({status})"));
        return Err(err_msg);
    }

    let choice_msg = data.pointer("/choices/0/message");
    let reply = choice_msg
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let mut tool_calls = Vec::new();
    if let Some(arr) = choice_msg
        .and_then(|m| m.get("tool_calls"))
        .and_then(|v| v.as_array())
    {
        for (i, tc) in arr.iter().enumerate() {
            let Some(name) = tc
                .pointer("/function/name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let id = tc
                .get("id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("call_{}", i + 1));
            let arguments = tc
                .pointer("/function/arguments")
                .and_then(|v| v.as_str())
                .and_then(|s| serde_json::from_str::<Value>(s).ok())
                .filter(|v| v.is_object())
                .unwrap_or_else(|| Value::Object(serde_json::Map::new()));
            tool_calls.push(IncomingToolCall {
                id,
                name: name.to_string(),
                arguments,
            });
        }
    }

    Ok(ChatResponse {
        reply,
        tool_calls: if tool_calls.is_empty() {
            None
        } else {
            Some(tool_calls)
        },
    })
}

#[tauri::command]
async fn ai_chat(payload: ChatPayload) -> Result<ChatResponse, String> {
    if payload.provider == "openai-api" {
        return run_openai_api_chat(payload).await;
    }
    if payload.provider != "chatgpt-codex" {
        return Err(format!("Provider AI non supportato: {}", payload.provider));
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
        let info = inspect_codex_cached();
        let bin = info.bin.ok_or_else(|| {
            "CLI `codex` non trovato. Premi 'Collega' per installarlo e accedere con ChatGPT.".to_string()
        })?;
        if !info.logged_in {
            return Err("ChatGPT non collegato. Premi 'Collega' nel pannello AI.".to_string());
        }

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

            if info.supports_ignore_user_config {
                cmd.arg("--ignore-user-config");
            }
            if info.supports_ignore_rules {
                cmd.arg("--ignore-rules");
            }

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
            if raw_err.to_lowercase().contains("login") || raw_err.to_lowercase().contains("auth") {
                invalidate_codex_cache();
            }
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

#[tauri::command]
fn db_list_scores(db: State<'_, DbState>) -> Result<Vec<ScoreSummary>, String> {
    let conn = db
        .0
        .lock()
        .map_err(|_| "Lock database SQLite non disponibile".to_string())?;
    db::list_scores(&conn)
}

#[tauri::command]
fn db_get_score(db: State<'_, DbState>, id: String) -> Result<Option<ScoreRecord>, String> {
    let conn = db
        .0
        .lock()
        .map_err(|_| "Lock database SQLite non disponibile".to_string())?;
    db::get_score(&conn, &id)
}

#[tauri::command]
fn db_save_score(db: State<'_, DbState>, input: SaveScoreInput) -> Result<ScoreSummary, String> {
    let conn = db
        .0
        .lock()
        .map_err(|_| "Lock database SQLite non disponibile".to_string())?;
    db::save_score(&conn, input)
}

#[tauri::command]
fn db_save_messages(db: State<'_, DbState>, input: SaveMessagesInput) -> Result<(), String> {
    let mut conn = db
        .0
        .lock()
        .map_err(|_| "Lock database SQLite non disponibile".to_string())?;
    db::save_messages(&mut conn, input)
}

#[tauri::command]
fn db_delete_score(db: State<'_, DbState>, id: String) -> Result<bool, String> {
    let conn = db
        .0
        .lock()
        .map_err(|_| "Lock database SQLite non disponibile".to_string())?;
    db::delete_score(&conn, &id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Impossibile risolvere app_data_dir: {e}"))?;
            let db_path = data_dir.join("musescore.db");
            let conn = db::init_connection(&db_path)?;
            app.manage(DbState(Mutex::new(conn)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ai_status,
            ai_connect,
            ai_models,
            ai_chat,
            db_list_scores,
            db_get_score,
            db_save_score,
            db_save_messages,
            db_delete_score
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_dotenv_values() {
        let sample = "# comment\nOPENAI_API_KEY=\"sk-test-123\"\nexport OPENAI_BASE_URL=https://amr-link.open-design.ai/v1\n";
        assert_eq!(
            parse_env_value(sample, "OPENAI_API_KEY").as_deref(),
            Some("sk-test-123")
        );
        assert_eq!(
            parse_env_value(sample, "OPENAI_BASE_URL").as_deref(),
            Some("https://amr-link.open-design.ai/v1")
        );
        assert_eq!(parse_env_value(sample, "MISSING"), None);
    }
}
