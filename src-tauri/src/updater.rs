use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::UpdaterExt;
use url::Url;

const GITHUB_RELEASES_API: &str = "https://api.github.com/repos/Ergitnoso/Jukebox/releases?per_page=25";

#[derive(Default)]
pub struct UpdaterState {
    pub pending_manifest_url: tauri::async_runtime::Mutex<Option<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    pub notes: String,
    pub pub_date: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressPayload {
    event: &'static str,
    downloaded: u64,
    total: Option<u64>,
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    body: Option<String>,
    published_at: Option<String>,
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

/// Convierte versiones estilo GitHub ("26.1", "v26.2-build.1", "26.1.1") a SemVer estricto de 3 dígitos.
pub fn normalize_to_semver(raw: &str) -> Option<semver::Version> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    if trimmed.is_empty() {
        return None;
    }

    let (without_build, build_meta) = match trimmed.split_once('+') {
        Some((left, right)) => (left, Some(right)),
        None => (trimmed, None),
    };

    let (core, pre) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (without_build, None),
    };

    let parts: Vec<&str> = core.split('.').collect();
    let normalized_core = match parts.len() {
        1 => format!("{}.0.0", parts[0]),
        2 => format!("{}.{}.0", parts[0], parts[1]),
        3 => format!("{}.{}.{}", parts[0], parts[1], parts[2]),
        _ => return None,
    };

    let mut full = normalized_core;
    if let Some(p) = pre {
        full.push('-');
        full.push_str(p);
    }
    if let Some(b) = build_meta {
        full.push('+');
        full.push_str(b);
    }

    semver::Version::parse(&full).ok()
}

/// Formatea una versión SemVer al estilo GitHub (omite .0 cuando patch == 0).
pub fn format_github_version(ver: &semver::Version) -> String {
    let mut s = if ver.patch == 0 {
        format!("{}.{}", ver.major, ver.minor)
    } else {
        format!("{}.{}.{}", ver.major, ver.minor, ver.patch)
    };
    if !ver.pre.is_empty() {
        s.push('-');
        s.push_str(ver.pre.as_str());
    }
    s
}

fn select_manifest_url(release: &GitHubRelease, branch: &str) -> Option<String> {
    let is_labs = branch.eq_ignore_ascii_case("labs");

    if is_labs {
        // Prioridad: manifiesto dedicado latest-labs.json
        if let Some(asset) = release.assets.iter().find(|a| a.name.eq_ignore_ascii_case("latest-labs.json")) {
            return Some(asset.browser_download_url.clone());
        }
        // Respaldo: latest.json solo si la release contiene instaladores de Labs
        let has_labs_installer = release.assets.iter().any(|a| {
            let n = a.name.to_lowercase();
            n.contains("labs") && (n.ends_with(".exe") || n.ends_with(".msi"))
        });
        if has_labs_installer {
            if let Some(asset) = release.assets.iter().find(|a| a.name.eq_ignore_ascii_case("latest.json")) {
                return Some(asset.browser_download_url.clone());
            }
        }
        None
    } else {
        // Canal stable: ignora pre-releases y requiere latest.json + instalador no-Labs
        if release.prerelease {
            return None;
        }
        let has_stable_installer = release.assets.iter().any(|a| {
            let n = a.name.to_lowercase();
            !n.contains("labs") && (n.ends_with(".exe") || n.ends_with(".msi"))
        });
        if has_stable_installer {
            if let Some(asset) = release.assets.iter().find(|a| a.name.eq_ignore_ascii_case("latest.json")) {
                return Some(asset.browser_download_url.clone());
            }
        }
        None
    }
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
    branch: String,
) -> Result<Option<UpdateInfo>, String> {
    let current_ver = app.package_info().version.clone();

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("Jukebox-Updater")
        .build()
    {
        Ok(c) => c,
        Err(_) => return Ok(None),
    };

    let response = match client
        .get(GITHUB_RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return Ok(None), // Offline, rate-limit o GitHub caído: abortar en silencio
    };

    let releases: Vec<GitHubRelease> = match response.json().await {
        Ok(list) => list,
        Err(_) => return Ok(None),
    };

    let mut best: Option<(semver::Version, String, GitHubRelease)> = None;

    for release in releases {
        if release.draft {
            continue;
        }
        let Some(manifest_url) = select_manifest_url(&release, &branch) else {
            continue;
        };
        let Some(remote_ver) = normalize_to_semver(&release.tag_name) else {
            continue;
        };
        if remote_ver <= current_ver {
            continue;
        }

        let replace = match &best {
            Some((best_ver, _, _)) => remote_ver > *best_ver,
            None => true,
        };
        if replace {
            best = Some((remote_ver, manifest_url, release));
        }
    }

    let Some((remote_ver, manifest_url, release)) = best else {
        *state.pending_manifest_url.lock().await = None;
        return Ok(None);
    };

    *state.pending_manifest_url.lock().await = Some(manifest_url);

    Ok(Some(UpdateInfo {
        version: format_github_version(&remote_ver),
        current_version: format_github_version(&current_ver),
        notes: release.body.unwrap_or_default(),
        pub_date: release.published_at,
    }))
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<(), String> {
    let manifest_url = state
        .pending_manifest_url
        .lock()
        .await
        .clone()
        .ok_or_else(|| "No pending update".to_string())?;

    let endpoint = Url::parse(&manifest_url).map_err(|e| e.to_string())?;

    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;

    let update = updater
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "The manifest does not contain a valid update".to_string())?;

    let downloaded = Arc::new(AtomicU64::new(0));
    let app_progress = app.clone();
    let app_finish = app.clone();

    update
        .download_and_install(
            move |chunk_length, content_length| {
                let total_downloaded =
                    downloaded.fetch_add(chunk_length as u64, Ordering::Relaxed) + chunk_length as u64;
                let _ = app_progress.emit(
                    "updater-progress",
                    ProgressPayload {
                        event: "progress",
                        downloaded: total_downloaded,
                        total: content_length,
                    },
                );
            },
            move || {
                let _ = app_finish.emit(
                    "updater-progress",
                    ProgressPayload {
                        event: "finished",
                        downloaded: 0,
                        total: None,
                    },
                );
            },
        )
        .await
        .map_err(|e| e.to_string())?;

    app.restart();
}