use super::{ExpectedResult, Observation, Reason, ReasonCode, ScriptError, StepReport, Verdict};

pub(super) fn decide(
    mut reasons: Vec<Reason>,
    steps: &[StepReport],
    errors: &[ScriptError],
) -> (Verdict, Vec<Reason>) {
    for step in steps {
        for result in step.wait_for.iter().chain(&step.expect) {
            let (code, message) = match result.observation {
                Observation::True => continue,
                Observation::False => (ReasonCode::ExpectationFalse, false_message(result)),
                Observation::Error => (ReasonCode::StepDidNotFinish, error_message(result)),
            };
            reasons.push(Reason::new(code, message).at_step(&step.id));
        }
    }
    reasons.extend(errors.iter().map(|error| {
        let mut message = error.message.clone();
        if !error.stack.is_empty() {
            message.push('\n');
            message.push_str(&error.stack.join("\n"));
        }
        Reason::new(ReasonCode::ScriptError, message)
    }));
    (prioritize(&reasons), reasons)
}

pub(super) fn false_message(result: &ExpectedResult) -> String {
    format!(
        "{} expected {}, observed {}.",
        result.expression, result.expected, result.observed
    )
}

pub(super) fn error_message(result: &ExpectedResult) -> String {
    format!(
        "Cannot observe {}. {}",
        result.expression,
        result.error.as_deref().unwrap_or_default()
    )
}

fn prioritize(reasons: &[Reason]) -> Verdict {
    reasons
        .iter()
        .map(|reason| match reason.code {
            ReasonCode::ScenarioInvalid
            | ReasonCode::QueueFailed
            | ReasonCode::ForeignStudio
            | ReasonCode::StudioUpdating
            | ReasonCode::SessionFailed
            | ReasonCode::BuildHasErrors
            | ReasonCode::ToolsNotConnected
            | ReasonCode::PlaceNotCurrentBuild
            | ReasonCode::BuildChangedDuringReplay
            | ReasonCode::PlaytestDidNotStart => (0, Verdict::Inconclusive),
            ReasonCode::ExpectationFalse | ReasonCode::ScriptError => (1, Verdict::Fail),
            ReasonCode::StepDidNotFinish
            | ReasonCode::StudioToolFailed
            | ReasonCode::ConsolesNotRead
            | ReasonCode::PlaytestDidNotStop
            | ReasonCode::StudioDidNotClose => (2, Verdict::Inconclusive),
        })
        .min_by_key(|(priority, _)| *priority)
        .map_or(Verdict::Pass, |(_, verdict)| verdict)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ReasonCode::*;

    #[test]
    fn reasons_follow_verdict_precedence() {
        let cases: &[(&[ReasonCode], Verdict)] = &[
            (&[], Verdict::Pass),
            (&[ExpectationFalse], Verdict::Fail),
            (&[ScriptError], Verdict::Fail),
            (&[StepDidNotFinish], Verdict::Inconclusive),
            (&[ConsolesNotRead], Verdict::Inconclusive),
            (&[StudioToolFailed], Verdict::Inconclusive),
            (&[PlaytestDidNotStop], Verdict::Inconclusive),
            (&[StudioDidNotClose], Verdict::Inconclusive),
            (&[StepDidNotFinish, ScriptError], Verdict::Fail),
            (&[ConsolesNotRead, ExpectationFalse], Verdict::Fail),
            (&[ExpectationFalse, ScenarioInvalid], Verdict::Inconclusive),
            (&[QueueFailed], Verdict::Inconclusive),
            (&[ScriptError, ToolsNotConnected], Verdict::Inconclusive),
            (&[ScriptError, PlaytestDidNotStart], Verdict::Inconclusive),
            (&[ScriptError, PlaceNotCurrentBuild], Verdict::Inconclusive),
            (
                &[ExpectationFalse, BuildChangedDuringReplay],
                Verdict::Inconclusive,
            ),
        ];
        for (codes, verdict) in cases {
            let reasons: Vec<_> = codes
                .iter()
                .map(|&code| Reason::new(code, "test"))
                .collect();
            assert_eq!(decide(reasons, &[], &[]).0, *verdict, "{codes:?}");
        }
    }
}
