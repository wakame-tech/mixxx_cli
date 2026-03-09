use crate::mixxx::{cue::CueType, playlist::Playlist, repo::AsRepo};
use anyhow::Result;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::ServeDir;

pub struct AppState {
    pub conn: Mutex<Connection>,
}

#[derive(Debug, Serialize)]
pub struct PlaylistResponse {
    pub id: i32,
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct HotCueResponse {
    pub hotcue: u8,
    pub cue_type: String,
    pub position_samples: f32,
    pub position_sec: f32,
    pub length_samples: f32,
}

#[derive(Debug, Serialize)]
pub struct TrackResponse {
    pub id: i32,
    pub title: String,
    pub artist: Option<String>,
    pub bpm: f32,
    pub duration: f32,
    pub samplerate: usize,
    pub key: Option<String>,
    pub hot_cues: Vec<HotCueResponse>,
    pub location: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct LibraryQuery {
    pub bpm_min: Option<f32>,
    pub bpm_max: Option<f32>,
    pub q: Option<String>,
}

fn cue_type_str(t: &CueType) -> &'static str {
    match t {
        CueType::HotCue => "HotCue",
        CueType::MainCue => "MainCue",
        CueType::Beat => "Beat",
        CueType::Loop => "Loop",
        CueType::Jump => "Jump",
        CueType::Intro => "Intro",
        CueType::Outro => "Outro",
        CueType::N60dBSound => "N60dBSound",
        CueType::Invalid => "Invalid",
    }
}

/// Fetch hot cues for a given list of track IDs in **one** query.
/// Returns map: track_id -> Vec<HotCueResponse>
fn fetch_hot_cues_bulk(conn: &Connection, track_ids: &[i32]) -> HashMap<i32, Vec<HotCueResponse>> {
    if track_ids.is_empty() {
        return HashMap::new();
    }
    // Build parameterised IN clause
    let placeholders = track_ids
        .iter()
        .enumerate()
        .map(|(i, _)| format!("?{}", i + 1))
        .collect::<Vec<_>>()
        .join(", ");
    let sql = format!(
        "SELECT track_id, type, position, length, hotcue, \
         (SELECT samplerate FROM library WHERE id = c.track_id) AS sr \
         FROM cues c \
         WHERE track_id IN ({placeholders}) AND type = 1"
    );
    let mut map: HashMap<i32, Vec<HotCueResponse>> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare(&sql) {
        let params: Vec<&dyn rusqlite::ToSql> = track_ids
            .iter()
            .map(|id| id as &dyn rusqlite::ToSql)
            .collect();
        if let Ok(rows) = stmt.query_map(params.as_slice(), |row| {
            let track_id: i32 = row.get(0)?;
            let cue_type_raw: u8 = row.get(1)?;
            let position: f32 = row.get(2)?;
            let length: f32 = row.get(3)?;
            let hotcue: u8 = row.get(4)?;
            let sr: usize = row.get::<_, i64>(5).map(|v| v as usize).unwrap_or(44100);
            Ok((track_id, cue_type_raw, position, length, hotcue, sr))
        }) {
            for row in rows.flatten() {
                let (track_id, cue_type_raw, position, length, hotcue, sr) = row;
                let cue_type = match cue_type_raw {
                    1 => CueType::HotCue,
                    2 => CueType::MainCue,
                    3 => CueType::Beat,
                    4 => CueType::Loop,
                    5 => CueType::Jump,
                    6 => CueType::Intro,
                    7 => CueType::Outro,
                    8 => CueType::N60dBSound,
                    _ => CueType::Invalid,
                };
                let entry = map.entry(track_id).or_default();
                entry.push(HotCueResponse {
                    hotcue,
                    cue_type: cue_type_str(&cue_type).to_string(),
                    position_samples: position,
                    // Mixxx stores cue positions in stereo-samples (frames × channels).
                    // For stereo (2ch): position_sec = position / (samplerate × 2)
                    position_sec: if sr > 0 { position / (sr as f32 * 2.0) } else { 0.0 },
                    length_samples: length,
                });
            }
        }
    }
    map
}

/// Build TrackResponse list from raw library rows + a prebuilt hot_cues map.
fn assemble_tracks(
    libs: Vec<(i32, String, Option<String>, f32, f32, usize, Option<String>)>,
    hot_cues_map: &mut HashMap<i32, Vec<HotCueResponse>>,
) -> Vec<TrackResponse> {
    libs.into_iter()
        .map(
            |(id, title, artist, bpm, duration, samplerate, location)| TrackResponse {
                id,
                title,
                artist,
                bpm,
                duration,
                samplerate,
                key: None,
                hot_cues: hot_cues_map.remove(&id).unwrap_or_default(),
                location,
            },
        )
        .collect()
}

async fn list_playlists(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    log::info!("GET /api/playlists");
    let conn = state.conn.lock().unwrap();
    let playlists = Playlist::repo(&conn).select_all().unwrap_or_default();
    let resp: Vec<PlaylistResponse> = playlists
        .iter()
        .map(|p| PlaylistResponse {
            id: p.id,
            name: p.name.clone(),
        })
        .collect();
    log::info!("  → 200 {} playlists", resp.len());
    Json(resp)
}

async fn list_playlist_tracks(
    State(state): State<Arc<AppState>>,
    Path(playlist_id): Path<i32>,
) -> impl IntoResponse {
    log::info!("GET /api/playlists/{}/tracks", playlist_id);
    let conn = state.conn.lock().unwrap();
    // One JOIN query: PlaylistTracks → library → track_locations
    let sql = "SELECT l.id, l.title, l.artist, l.bpm, l.duration, l.samplerate, tl.location \
               FROM PlaylistTracks pt \
               INNER JOIN library l ON l.id = pt.track_id \
               LEFT JOIN track_locations tl ON tl.id = l.location \
               WHERE pt.playlist_id = ?1 \
               ORDER BY pt.position ASC";
    let libs: Vec<(i32, String, Option<String>, f32, f32, usize, Option<String>)> = {
        let mut stmt = conn.prepare(sql).unwrap();
        stmt.query_map(rusqlite::params![playlist_id], |row| {
            Ok((
                row.get::<_, i32>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, f64>(3).map(|v| v as f32)?,
                row.get::<_, f64>(4).map(|v| v as f32)?,
                row.get::<_, i64>(5).map(|v| v as usize)?,
                row.get::<_, Option<String>>(6)?,
            ))
        })
        .unwrap()
        .flatten()
        .collect()
    };
    let track_ids: Vec<i32> = libs.iter().map(|(id, ..)| *id).collect();
    let mut hot_cues_map = fetch_hot_cues_bulk(&conn, &track_ids);
    let result = assemble_tracks(libs, &mut hot_cues_map);
    log::info!("  → 200 {} tracks", result.len());
    Json(result)
}

async fn get_track(State(state): State<Arc<AppState>>, Path(id): Path<i32>) -> impl IntoResponse {
    log::info!("GET /api/tracks/{}", id);
    let conn = state.conn.lock().unwrap();
    let sql = "SELECT l.id, l.title, l.artist, l.bpm, l.duration, l.samplerate, tl.location \
               FROM library l \
               LEFT JOIN track_locations tl ON tl.id = l.location \
               WHERE l.id = ?1";
    let row = conn
        .query_row(sql, rusqlite::params![id], |row| {
            Ok((
                row.get::<_, i32>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, f64>(3).map(|v| v as f32)?,
                row.get::<_, f64>(4).map(|v| v as f32)?,
                row.get::<_, i64>(5).map(|v| v as usize)?,
                row.get::<_, Option<String>>(6)?,
            ))
        })
        .ok();
    match row {
        Some(lib) => {
            let mut hot_cues_map = fetch_hot_cues_bulk(&conn, &[lib.0]);
            let mut tracks = assemble_tracks(vec![lib], &mut hot_cues_map);
            log::info!("  → 200 track {}", id);
            Json(tracks.remove(0)).into_response()
        }
        None => {
            log::warn!("  → 404 track {} not found", id);
            (StatusCode::NOT_FOUND, "Track not found").into_response()
        }
    }
}

async fn list_library(
    State(state): State<Arc<AppState>>,
    Query(params): Query<LibraryQuery>,
) -> impl IntoResponse {
    log::info!(
        "GET /api/library bpm=[{:?}..{:?}] q={:?}",
        params.bpm_min,
        params.bpm_max,
        params.q
    );
    let conn = state.conn.lock().unwrap();
    // Always bind all 4 params; use safe defaults so unset filters become no-ops
    let sql = "SELECT l.id, l.title, l.artist, l.bpm, l.duration, l.samplerate, tl.location \
               FROM library l \
               LEFT JOIN track_locations tl ON tl.id = l.location \
               WHERE l.bpm >= ?1 AND l.bpm <= ?2 \
                 AND (l.title LIKE ?3 OR l.artist LIKE ?3)";

    let bpm_min = params.bpm_min.unwrap_or(0.0) as f64;
    let bpm_max = params.bpm_max.unwrap_or(9999.0) as f64;
    let q_pattern = params
        .q
        .as_ref()
        .map(|q| format!("%{q}%"))
        .unwrap_or_else(|| "%".to_string());

    let libs: Vec<(i32, String, Option<String>, f32, f32, usize, Option<String>)> = {
        let mut stmt = conn.prepare(sql).unwrap();
        stmt.query_map(rusqlite::params![bpm_min, bpm_max, q_pattern], |row| {
            Ok((
                row.get::<_, i32>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, f64>(3).map(|v| v as f32)?,
                row.get::<_, f64>(4).map(|v| v as f32)?,
                row.get::<_, i64>(5).map(|v| v as usize)?,
                row.get::<_, Option<String>>(6)?,
            ))
        })
        .unwrap()
        .flatten()
        .collect()
    };
    let track_ids: Vec<i32> = libs.iter().map(|(id, ..)| *id).collect();
    let mut hot_cues_map = fetch_hot_cues_bulk(&conn, &track_ids);
    let result = assemble_tracks(libs, &mut hot_cues_map);
    log::info!("  → 200 {} tracks", result.len());
    Json(result)
}

pub async fn run_server(db_path: PathBuf, port: u16) -> Result<()> {
    let conn = Connection::open(&db_path)?;
    let state = Arc::new(AppState {
        conn: Mutex::new(conn),
    });

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/api/playlists", get(list_playlists))
        .route("/api/playlists/:id/tracks", get(list_playlist_tracks))
        .route("/api/library", get(list_library))
        .route("/api/tracks/:id", get(get_track))
        // ローカルファイルを直接配信（/local/absolute/path → ファイルシステム上の絶対パス）
        .nest_service("/local", ServeDir::new("/"))
        .layer(cors)
        .with_state(state);

    let addr = format!("0.0.0.0:{}", port);
    println!("Server listening on http://{}", addr);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
