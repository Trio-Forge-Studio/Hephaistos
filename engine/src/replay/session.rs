use std::path::Path;

use crate::{forge, studio::Studio};

use super::{Reason, ReasonCode};

#[derive(Default)]
pub(super) struct Session {
    pub started: bool,
    pub studio_pid: Option<u32>,
    clean_up_failed_start: bool,
}

impl Session {
    pub(super) fn open(&mut self, game: &Path) -> Result<(), Reason> {
        let (previous, owned) = forge::preflight(game).map_err(open_error)?;
        if owned.is_some() {
            return Ok(());
        }
        if installer_running().map_err(|error| Reason::new(ReasonCode::SessionFailed, error))? {
            return Err(Reason::new(
                ReasonCode::StudioUpdating,
                "The Roblox Studio installer is running.",
            ));
        }
        match forge::run(game, &["up", "--studio", "--desktop", "hidden"]) {
            Ok(data) => {
                self.started = data["started"].as_bool().unwrap_or(previous.is_none());
            }
            Err(error) => {
                if installer_running().unwrap_or(false) {
                    return Err(Reason::new(
                        ReasonCode::StudioUpdating,
                        format!(
                            "The Roblox Studio installer is running after forge up failed. {error}"
                        ),
                    ));
                }
                self.clean_up_failed_start = previous.is_none();
                return Err(open_error(error));
            }
        }
        self.studio_pid = forge::guard(game).map_err(open_error)?;
        if self.studio_pid.is_none() {
            return Err(Reason::new(
                ReasonCode::SessionFailed,
                "Forge did not report a live Studio that it owns after startup.",
            ));
        }
        Ok(())
    }

    pub(super) fn connect() -> Result<Studio, Reason> {
        Studio::connect().map_err(|error| Reason::new(ReasonCode::ToolsNotConnected, error))
    }

    pub(super) fn close(&self, game: &Path, keep: bool) -> Result<(), Reason> {
        if (self.started && !keep) || self.clean_up_failed_start {
            forge::down(game).map_err(|error| {
                let code = if error.code == "foreign-studio" {
                    ReasonCode::ForeignStudio
                } else {
                    ReasonCode::StudioDidNotClose
                };
                Reason::new(code, error)
            })?;
        }
        Ok(())
    }
}

fn open_error(error: forge::Error) -> Reason {
    if error.code == "detach_unsupported" {
        return Reason::new(
            ReasonCode::SessionFailed,
            format!(
                "{error} Run the built executable directly in a terminal that allows Forge to detach."
            ),
        );
    }
    let code = if error.code == "foreign-studio" {
        ReasonCode::ForeignStudio
    } else {
        ReasonCode::SessionFailed
    };
    Reason::new(code, error)
}

fn installer_running() -> std::io::Result<bool> {
    forge::pids("RobloxStudioInstaller.exe").map(|pids| !pids.is_empty())
}
