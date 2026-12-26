use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub struct DbState(pub Mutex<Connection>);

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScoreSummary {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub composer: String,
    pub tempo: String,
    pub voices_count: i64,
    pub page_count: i64,
    pub non_empty_measures: i64,
    pub message_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScoreRecord {
    pub summary: ScoreSummary,
    pub snapshot: Value,
    pub messages: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveScoreInput {
    pub id: String,
    pub snapshot: Value,
    pub created_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMessagesInput {
    pub score_id: String,
    pub messages: Vec<Value>,
    pub snapshot: Option<Value>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn init_connection(db_path: &Path) -> Result<Connection, String> {
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Errore creazione cartella database: {e}"))?;
    }
    let conn = Connection::open(db_path)
        .map_err(|e| format!("Errore apertura database SQLite: {e}"))?;
    setup_schema(&conn)?;
    Ok(conn)
}

pub fn setup_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        PRAGMA foreign_keys = ON;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS scores (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            subtitle TEXT NOT NULL DEFAULT '',
            composer TEXT NOT NULL DEFAULT '',
            tempo TEXT NOT NULL DEFAULT '120',
            voices_count INTEGER NOT NULL DEFAULT 1,
            page_count INTEGER NOT NULL DEFAULT 1,
            non_empty_measures INTEGER NOT NULL DEFAULT 0,
            snapshot_json TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS chat_messages (
            id TEXT PRIMARY KEY,
            score_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            mode TEXT,
            payload_json TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            seq INTEGER NOT NULL,
            FOREIGN KEY (score_id) REFERENCES scores(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_scores_updated_at
            ON scores(updated_at DESC);

        CREATE INDEX IF NOT EXISTS idx_chat_messages_score_seq
            ON chat_messages(score_id, seq ASC);
        ",
    )
    .map_err(|e| format!("Errore inizializzazione schema SQLite: {e}"))
}

fn extract_snapshot_meta(snapshot: &Value) -> (String, String, String, String, i64, i64, i64) {
    let title = snapshot
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Senza titolo")
        .to_string();
    let subtitle = snapshot
        .get("subtitle")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let composer = snapshot
        .get("composer")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let tempo = match snapshot.get("tempo") {
        Some(Value::String(s)) if !s.trim().is_empty() => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => "120".to_string(),
    };
    let voices_count = snapshot
        .get("voices")
        .and_then(Value::as_array)
        .map(|a| a.len() as i64)
        .unwrap_or(1)
        .max(1);
    let page_count = snapshot
        .get("pageCount")
        .and_then(Value::as_i64)
        .unwrap_or(1)
        .max(1);
    let non_empty_measures = snapshot
        .get("measures")
        .and_then(Value::as_object)
        .map(|obj| {
            obj.values()
                .filter(|v| v.as_array().map(|a| !a.is_empty()).unwrap_or(false))
                .count() as i64
        })
        .unwrap_or(0);
    (
        title,
        subtitle,
        composer,
        tempo,
        voices_count,
        page_count,
        non_empty_measures,
    )
}

pub fn list_scores(conn: &Connection) -> Result<Vec<ScoreSummary>, String> {
    let mut stmt = conn
        .prepare(
            "
            SELECT
                s.id,
                s.title,
                s.subtitle,
                s.composer,
                s.tempo,
                s.voices_count,
                s.page_count,
                s.non_empty_measures,
                (SELECT COUNT(*) FROM chat_messages m WHERE m.score_id = s.id) AS message_count,
                s.created_at,
                s.updated_at
            FROM scores s
            ORDER BY s.updated_at DESC
            ",
        )
        .map_err(|e| format!("Errore query lista spartiti: {e}"))?;

    let rows = stmt
        .query_map([], |row| {
            Ok(ScoreSummary {
                id: row.get(0)?,
                title: row.get(1)?,
                subtitle: row.get(2)?,
                composer: row.get(3)?,
                tempo: row.get(4)?,
                voices_count: row.get(5)?,
                page_count: row.get(6)?,
                non_empty_measures: row.get(7)?,
                message_count: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        })
        .map_err(|e| format!("Errore lettura spartiti: {e}"))?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| format!("Errore riga spartito: {e}"))?);
    }
    Ok(out)
}

pub fn get_messages(conn: &Connection, score_id: &str) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(
            "
            SELECT payload_json
            FROM chat_messages
            WHERE score_id = ?1
            ORDER BY seq ASC, created_at ASC
            ",
        )
        .map_err(|e| format!("Errore query messaggi: {e}"))?;

    let rows = stmt
        .query_map(params![score_id], |row| row.get::<_, String>(0))
        .map_err(|e| format!("Errore lettura messaggi: {e}"))?;

    let mut out = Vec::new();
    for item in rows {
        let raw = item.map_err(|e| format!("Errore riga messaggio: {e}"))?;
        if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
            out.push(parsed);
        }
    }
    Ok(out)
}

pub fn get_score(conn: &Connection, id: &str) -> Result<Option<ScoreRecord>, String> {
    let row = conn
        .query_row(
            "
            SELECT
                s.id,
                s.title,
                s.subtitle,
                s.composer,
                s.tempo,
                s.voices_count,
                s.page_count,
                s.non_empty_measures,
                (SELECT COUNT(*) FROM chat_messages m WHERE m.score_id = s.id) AS message_count,
                s.created_at,
                s.updated_at,
                s.snapshot_json
            FROM scores s
            WHERE s.id = ?1
            ",
            params![id],
            |row| {
                let summary = ScoreSummary {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    subtitle: row.get(2)?,
                    composer: row.get(3)?,
                    tempo: row.get(4)?,
                    voices_count: row.get(5)?,
                    page_count: row.get(6)?,
                    non_empty_measures: row.get(7)?,
                    message_count: row.get(8)?,
                    created_at: row.get(9)?,
                    updated_at: row.get(10)?,
                };
                let snapshot_json: String = row.get(11)?;
                Ok((summary, snapshot_json))
            },
        )
        .optional()
        .map_err(|e| format!("Errore lettura spartito: {e}"))?;

    let Some((summary, snapshot_json)) = row else {
        return Ok(None);
    };
    let snapshot: Value = serde_json::from_str(&snapshot_json)
        .map_err(|e| format!("Snapshot JSON corrotto: {e}"))?;
    let messages = get_messages(conn, id)?;
    Ok(Some(ScoreRecord {
        summary,
        snapshot,
        messages,
    }))
}

pub fn save_score(conn: &Connection, input: SaveScoreInput) -> Result<ScoreSummary, String> {
    let id = input.id.trim().to_string();
    if id.is_empty() {
        return Err("ID spartito vuoto.".to_string());
    }
    let now = now_ms();
    let created_at = input.created_at.unwrap_or(now);
    let (title, subtitle, composer, tempo, voices_count, page_count, non_empty_measures) =
        extract_snapshot_meta(&input.snapshot);
    let snapshot_json = serde_json::to_string(&input.snapshot)
        .map_err(|e| format!("Errore serializzazione spartito: {e}"))?;

    conn.execute(
        "
        INSERT INTO scores (
            id, title, subtitle, composer, tempo,
            voices_count, page_count, non_empty_measures,
            snapshot_json, created_at, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            subtitle = excluded.subtitle,
            composer = excluded.composer,
            tempo = excluded.tempo,
            voices_count = excluded.voices_count,
            page_count = excluded.page_count,
            non_empty_measures = excluded.non_empty_measures,
            snapshot_json = excluded.snapshot_json,
            updated_at = excluded.updated_at
        ",
        params![
            id,
            title,
            subtitle,
            composer,
            tempo,
            voices_count,
            page_count,
            non_empty_measures,
            snapshot_json,
            created_at,
            now
        ],
    )
    .map_err(|e| format!("Errore salvataggio spartito: {e}"))?;

    let (actual_created_at, message_count): (i64, i64) = conn
        .query_row(
            "
            SELECT
                created_at,
                (SELECT COUNT(*) FROM chat_messages WHERE score_id = scores.id)
            FROM scores
            WHERE id = ?1
            ",
            params![id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| format!("Errore verifica salvataggio: {e}"))?;

    Ok(ScoreSummary {
        id,
        title,
        subtitle,
        composer,
        tempo,
        voices_count,
        page_count,
        non_empty_measures,
        message_count,
        created_at: actual_created_at,
        updated_at: now,
    })
}

pub fn save_messages(conn: &mut Connection, input: SaveMessagesInput) -> Result<(), String> {
    let score_id = input.score_id.trim().to_string();
    if score_id.is_empty() {
        return Err("scoreId vuoto.".to_string());
    }

    // Ensure parent score exists if a snapshot was provided alongside the first message.
    let exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM scores WHERE id = ?1)",
            params![score_id],
            |row| row.get(0),
        )
        .map_err(|e| format!("Errore verifica spartito: {e}"))?;

    if !exists {
        if let Some(snapshot) = input.snapshot {
            save_score(
                conn,
                SaveScoreInput {
                    id: score_id.clone(),
                    snapshot,
                    created_at: None,
                },
            )?;
        } else {
            return Err("Spartito non trovato nel database.".to_string());
        }
    }

    let now = now_ms();
    let tx = conn
        .transaction()
        .map_err(|e| format!("Errore avvio transazione messaggi: {e}"))?;

    tx.execute(
        "DELETE FROM chat_messages WHERE score_id = ?1",
        params![score_id],
    )
    .map_err(|e| format!("Errore pulizia messaggi: {e}"))?;

    {
        let mut stmt = tx
            .prepare(
                "
                INSERT INTO chat_messages (
                    id, score_id, role, content, mode, payload_json, created_at, seq
                )
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                ",
            )
            .map_err(|e| format!("Errore preparazione insert messaggi: {e}"))?;

        for (idx, msg) in input.messages.iter().enumerate() {
            let msg_id = msg
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("{score_id}-m-{idx}"));
            let role = msg
                .get("role")
                .and_then(Value::as_str)
                .unwrap_or("assistant");
            let content = msg
                .get("content")
                .and_then(Value::as_str)
                .unwrap_or("");
            let mode = msg.get("mode").and_then(Value::as_str);
            let created_at = msg
                .get("createdAt")
                .and_then(Value::as_i64)
                .unwrap_or(now);
            let payload_json = serde_json::to_string(msg)
                .map_err(|e| format!("Errore serializzazione messaggio: {e}"))?;

            stmt.execute(params![
                msg_id,
                score_id,
                role,
                content,
                mode,
                payload_json,
                created_at,
                idx as i64
            ])
            .map_err(|e| format!("Errore salvataggio messaggio: {e}"))?;
        }
    }

    tx.execute(
        "UPDATE scores SET updated_at = ?1 WHERE id = ?2",
        params![now, score_id],
    )
    .map_err(|e| format!("Errore aggiornamento timestamp spartito: {e}"))?;

    tx.commit()
        .map_err(|e| format!("Errore commit messaggi: {e}"))
}

pub fn delete_score(conn: &Connection, id: &str) -> Result<bool, String> {
    let affected = conn
        .execute("DELETE FROM scores WHERE id = ?1", params![id])
        .map_err(|e| format!("Errore eliminazione spartito: {e}"))?;
    Ok(affected > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn saves_lists_and_cascades_per_score_conversations() {
        let mut conn = Connection::open_in_memory().expect("in-memory sqlite");
        setup_schema(&conn).expect("schema");

        let snap1 = json!({
            "title": "Notturno in Sol",
            "subtitle": "Op. 1",
            "composer": "Chopin",
            "tempo": "84",
            "pageCount": 2,
            "voices": [{ "id": "v1", "name": "Piano", "clef": "treble" }],
            "measures": { "v1:0": [{ "id": "n1", "kind": "note", "step": 0, "duration": "quarter" }] }
        });

        let summary = save_score(
            &conn,
            SaveScoreInput {
                id: "score-1".into(),
                snapshot: snap1.clone(),
                created_at: Some(1000),
            },
        )
        .expect("save score");

        assert_eq!(summary.title, "Notturno in Sol");
        assert_eq!(summary.non_empty_measures, 1);
        assert_eq!(summary.message_count, 0);

        save_messages(
            &mut conn,
            SaveMessagesInput {
                score_id: "score-1".into(),
                messages: vec![
                    json!({ "id": "m1", "role": "user", "content": "Aggiungi basso", "createdAt": 1001 }),
                    json!({ "id": "m2", "role": "assistant", "content": "Fatto!", "createdAt": 1002 }),
                ],
                snapshot: None,
            },
        )
        .expect("save messages");

        let list = list_scores(&conn).expect("list");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].message_count, 2);

        let loaded = get_score(&conn, "score-1").expect("get").expect("exists");
        assert_eq!(loaded.messages.len(), 2);
        assert_eq!(loaded.messages[0]["content"], "Aggiungi basso");

        assert!(delete_score(&conn, "score-1").expect("delete"));
        assert!(list_scores(&conn).expect("list after delete").is_empty());
        assert!(get_messages(&conn, "score-1").expect("cascaded").is_empty());
    }
}
