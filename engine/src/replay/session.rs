use std::path::Path;

use crate::{forge, queue, studio::Studio};

use super::{Reason, ReasonCode};

/// What a replay opened, and so what it closes. A replay that adds Studio to a session
/// that ran before it closes only Studio and leaves the compiler of that session running.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub(crate) enum Opened {
    Session,
    Studio,
}

impl Opened {
    pub(crate) fn close(self, game: &Path) -> Result<(), forge::Error> {
        match self {
            Self::Session => forge::down(game),
            Self::Studio => forge::stop(game),
        }
    }
}

#[derive(Default)]
pub(super) struct Session {
    pub started: bool,
    pub studio_pid: Option<u32>,
    pub opened: Option<Opened>,
    /// The launch of a Studio that has not been bound yet. A launch that failed keeps it
    /// until the close, so no other replay binds a Studio that is about to close.
    launch: Option<queue::Launch>,
}

impl Session {
    /// Start the robloxstudio-mcp server of this replay, through the shared bridge.
    pub(super) fn tools() -> Result<Studio, Reason> {
        Studio::start().map_err(|error| Reason::new(ReasonCode::ToolsNotConnected, error))
    }

    /// Open the Studio of the game, or find the one that its session kept, and bind `studio`
    /// to it. Other games may run their own Studios meanwhile.
    pub(super) fn open(
        &mut self,
        game: &Path,
        slot: &queue::Slot,
        studio: &mut Studio,
        on_wait: &mut dyn FnMut(&queue::Wait),
    ) -> Result<(), Reason> {
        let (previous, owned) = forge::preflight(game).map_err(open_error)?;
        if owned.is_some() {
            let session = previous
                .and_then(|status| status.session_id)
                .ok_or_else(|| {
                    Reason::new(
                        ReasonCode::SessionFailed,
                        "Forge reported no session id for its Studio.",
                    )
                })?;
            return studio.bind_existing(&session).map_err(not_connected);
        }
        if installer_running().map_err(|error| Reason::new(ReasonCode::SessionFailed, error))? {
            return Err(Reason::new(
                ReasonCode::StudioUpdating,
                "The Roblox Studio installer is running.",
            ));
        }
        self.launch = Some(slot.launch(on_wait).map_err(|error| {
            Reason::new(
                ReasonCode::QueueFailed,
                format!("Cannot record the Studio launch in the queue. {error}"),
            )
        })?);
        let before = studio.instance_ids().map_err(not_connected)?;
        // Set before the launch, so that a start that fails half way is closed too.
        self.opened = Some(if previous.is_none() {
            Opened::Session
        } else {
            Opened::Studio
        });
        let up = forge::run(game, &["up", "--studio", "--desktop", "hidden"]);
        let session_id = match up {
            Ok(data) => {
                let added_studio = data["added"]
                    .as_array()
                    .is_some_and(|parts| parts.iter().any(|part| part == "studio"));
                self.opened = if data["started"] == true {
                    Some(Opened::Session)
                } else if added_studio {
                    Some(Opened::Studio)
                } else {
                    None
                };
                self.started = self.opened.is_some();
                data["sessionId"].as_str().map(str::to_owned)
            }
            Err(error) => {
                if installer_running().unwrap_or(false) {
                    self.opened = None;
                    return Err(Reason::new(
                        ReasonCode::StudioUpdating,
                        format!(
                            "The Roblox Studio installer is running after forge up failed. {error}"
                        ),
                    ));
                }
                return Err(open_error(error));
            }
        };
        self.studio_pid = forge::guard(game).map_err(open_error)?;
        if self.studio_pid.is_none() {
            return Err(Reason::new(
                ReasonCode::SessionFailed,
                "Forge did not report a live Studio that it owns after startup.",
            ));
        }
        let session_id = session_id.ok_or_else(|| {
            Reason::new(
                ReasonCode::SessionFailed,
                "forge up reported no session id.",
            )
        })?;
        studio
            .bind_new(&before, &session_id)
            .map_err(not_connected)?;
        self.launch = None;
        Ok(())
    }

    /// Close what this replay opened. A start that failed is closed even with `keep`, and
    /// the launch it held ends after that.
    pub(super) fn close(&mut self, game: &Path, keep: bool) -> Result<(), Reason> {
        let launch = self.launch.take();
        let Some(opened) = self.opened.filter(|_| !keep || !self.started) else {
            return Ok(());
        };
        let closed = opened.close(game);
        drop(launch);
        closed.map_err(|error| {
            let code = if error.code == "foreign-studio" {
                ReasonCode::ForeignStudio
            } else {
                ReasonCode::StudioDidNotClose
            };
            Reason::new(code, error)
        })
    }
}

fn not_connected(error: crate::studio::ToolError) -> Reason {
    Reason::new(ReasonCode::ToolsNotConnected, error)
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
