from __future__ import annotations

import json
import math
import random
import time
from pathlib import Path
from typing import Any

from .metrics import summarize_trials
from .metrics import summarize
from .protocols import (
    ORIENTATION_DEGREES,
    build_diagnostic_trial,
    build_staircases,
    compute_threshold,
    make_practice_trials,
    make_therapy_trials,
)


def utc_stamp() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def load_config(path: str | Path) -> dict[str, Any]:
    with Path(path).open("r", encoding="utf-8") as f:
        return json.load(f)


def save_result(path: str | Path, result: dict[str, Any]) -> Path:
    out = Path(path)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, sort_keys=True)
    return out


def make_trials(config: dict[str, Any]) -> list[dict[str, Any]]:
    module = config.get("module", "diagnostic")
    if module == "diagnostic":
        # Diagnostic trials are generated adaptively at runtime (see
        # run_diagnostic_adaptive). This preview keeps therapy-style behaviour
        # available for GUI/dry-run callers that only need practice trials.
        return make_practice_trials(config)
    if module == "therapy":
        return make_therapy_trials(config)
    raise ValueError(f"Unknown module: {module}")


def _thresholds_by_sf(staircases: dict[float, Any]) -> dict[float, float | None]:
    return {sf: compute_threshold(state.reversals) for sf, state in staircases.items()}


def run_diagnostic_adaptive(
    config: dict[str, Any],
    present_trial,
    *,
    seed: int | None = 123,
) -> dict[str, Any]:
    """Drive interleaved per-SF 2-down-1-up staircases.

    ``present_trial(trial)`` must present one trial and return a dict with at
    least ``correct`` (bool) plus any recorded fields (response_time_ms, etc.).
    Raising ``KeyboardInterrupt`` aborts the run and still returns partial data.
    """

    rng = random.Random(seed)
    staircases = build_staircases(config)
    sfs = list(staircases.keys())
    directions = list(ORIENTATION_DEGREES.keys())
    staircase_cfg = config.get("staircase", {})
    max_trials = int(staircase_cfg.get("max_trials", 48))
    min_reversals = int(staircase_cfg.get("min_reversals", 6))

    trials: list[dict[str, Any]] = []
    status = "completed"
    trial_index = 0

    # Optional practice block first (not scored into thresholds).
    practice = make_practice_trials(config)
    try:
        for ptrial in practice:
            ptrial["trial_index"] = trial_index
            outcome = present_trial(ptrial)
            ptrial.update(outcome)
            trials.append(ptrial)
            trial_index += 1

        while trial_index - len(practice) < max_trials:
            active = [sf for sf in sfs if not (
                staircases[sf].at_floor and len(staircases[sf].reversals) >= min_reversals
            )]
            if not active or all(len(staircases[sf].reversals) >= min_reversals for sf in sfs):
                break
            sf = rng.choice(active)
            state = staircases[sf]
            direction = rng.choice(directions)
            trial = build_diagnostic_trial(
                config,
                trial_index=trial_index,
                spatial_frequency_cpd=sf,
                contrast=state.contrast,
                direction=direction,
                staircase_index=state.index,
            )
            outcome = present_trial(trial)
            trial.update(outcome)
            trials.append(trial)
            if outcome.get("correct") is not None:
                state.update(bool(outcome["correct"]))
            trial_index += 1
    except KeyboardInterrupt:
        status = "aborted"

    thresholds = {sf: compute_threshold(state.reversals) for sf, state in staircases.items()}
    return {
        "status": status,
        "trials": trials,
        "summary": summarize(trials, contrast_thresholds_by_sf=thresholds),
    }


def simulate_session(config: dict[str, Any], *, seed: int | None = 123) -> dict[str, Any]:
    """Run without opening a PsychoPy window.

    This keeps CI and laptop smoke tests possible before the display is ready.
    """

    rng = random.Random(seed)

    def present(trial: dict[str, Any]) -> dict[str, Any]:
        expected = trial.get("expected_response")
        # Model a psychometric curve: detection probability rises with contrast.
        contrast = float(trial["stimulus"].get("contrast", 1.0))
        if trial.get("block_name") == "practice":
            p_correct = 0.9
        else:
            # Logistic in log-contrast, plus a guess floor for 4AFC (~0.25).
            p_correct = 0.25 + 0.72 / (1.0 + math.exp(-(math.log10(max(contrast, 1e-4)) + 1.3) * 3.0))
        correct = rng.random() < p_correct
        actual = expected if correct else rng.choice(
            [d for d in ["left", "right", "up", "down"] if d != expected]
        )
        return {
            "actual_response": actual,
            "correct": correct,
            "response_time_ms": round(rng.uniform(450, 1400), 2),
            "stimulus_onset_s": round(rng.uniform(0.01, 0.04), 4),
            "frame_rate_hz": 60.0,
            "dropped_frame_warning": False,
        }

    module = config.get("module", "diagnostic")
    if module == "diagnostic":
        result = run_diagnostic_adaptive(config, present, seed=seed)
        result["mode"] = "simulate"
        result["adjustments"] = []
        return result

    # Non-adaptive (therapy) simulation.
    trials = make_trials(config)
    for trial in trials:
        trial.update(present(trial))
    return {
        "status": "completed",
        "mode": "simulate",
        "trials": trials,
        "adjustments": [],
        "summary": summarize(trials),
    }


def run_psychopy_session(config: dict[str, Any]) -> dict[str, Any]:
    """Run a real on-screen PsychoPy session.

    Keys are intentionally simple for Phase 1:
    - arrow keys record patient response
    - escape aborts
    """

    try:
        from psychopy import core, event, monitors, visual
    except Exception as exc:  # pragma: no cover - exercised only on configured workstation
        raise RuntimeError(
            "PsychoPy is not importable. Run setup-windows.ps1 or use --simulate."
        ) from exc

    stim_config = config["stimulus"]
    calibration = config.get("calibration", {})
    width_cm = float(calibration.get("screen_width_cm", 31))
    distance_cm = float(calibration.get("viewing_distance_cm", 60))
    resolution = (
        int(calibration.get("resolution_width_px", 1920)),
        int(calibration.get("resolution_height_px", 1080)),
    )
    fullscreen = bool(stim_config.get("full_screen", calibration.get("fullscreen", True)))

    mon = monitors.Monitor(calibration.get("device_name", "GaborDisplay"))
    mon.setWidth(width_cm)
    mon.setDistance(distance_cm)
    mon.setSizePix(resolution)

    win = visual.Window(
        size=resolution,
        monitor=mon,
        units="deg",
        fullscr=fullscreen,
        color=stim_config.get("background_color", [0, 0, 0]),
    )
    actual_fps = win.getActualFrameRate(nIdentical=20, nMaxFrames=120) or 60.0
    expected_frame_s = 1.0 / float(actual_fps)
    adjustments: list[dict[str, Any]] = []
    # Mutable clinician-adjustment state shared across trials.
    adjust_state = {"contrast_multiplier": 1.0, "flicker_delta": 0.0}

    gabor = visual.GratingStim(
        win=win,
        tex="sin",
        mask="gauss",
        size=float(stim_config.get("size_deg", 5)),
    )
    global_clock = core.Clock()

    response_keys = stim_config.get(
        "response_keys", ["left", "right", "up", "down", "space", "escape"]
    )

    def present_trial(trial: dict[str, Any]) -> dict[str, Any]:
        """Present one trial, honour clinician hotkeys, return recorded fields.

        Raises KeyboardInterrupt when Escape is pressed so callers can abort and
        still keep partial data.
        """

        stimulus = trial["stimulus"]
        base_contrast = float(stimulus["contrast"])
        gabor.size = float(stimulus.get("size_deg", stim_config.get("size_deg", 5)))
        gabor.sf = float(stimulus["spatial_frequency_cpd"])
        gabor.ori = float(stimulus["orientation_deg"])
        gabor.pos = tuple(stimulus.get("position_deg", (0, 0)))
        gabor.phase = 0.0
        duration_s = float(stimulus.get("duration_s", stim_config.get("duration_s", 0.35)))
        base_flicker = float(
            stimulus.get("flicker_frequency_hz", stim_config.get("flicker_frequency_hz", 0))
        )
        dynamic = bool(stimulus.get("dynamic", False))
        expected = trial.get("expected_response")
        trial_notes: list[str] = []

        def apply_contrast() -> None:
            gabor.contrast = max(
                0.0, min(1.0, base_contrast * adjust_state["contrast_multiplier"])
            )

        apply_contrast()

        event.clearEvents()
        clock = core.Clock()
        frame_intervals: list[float] = []
        last_flip = global_clock.getTime()
        onset = last_flip
        while clock.getTime() < duration_s:
            flicker_hz = max(0.0, base_flicker + adjust_state["flicker_delta"])
            if dynamic and flicker_hz > 0:
                # Counterphase (contrast-reversing) flicker: modulate the grating
                # amplitude by a cosine so bright/dark bars swap through zero.
                factor = math.cos(2 * math.pi * flicker_hz * clock.getTime())
                gabor.contrast = max(
                    -1.0,
                    min(
                        1.0,
                        base_contrast * adjust_state["contrast_multiplier"] * factor,
                    ),
                )
            gabor.draw()
            win.flip()
            now = global_clock.getTime()
            frame_intervals.append(now - last_flip)
            last_flip = now
            keys = event.getKeys(["escape", "p", "minus", "equal", "bracketleft", "bracketright"])
            if "escape" in keys:
                raise KeyboardInterrupt
            if "p" in keys:
                trial_notes.append("paused")
                pause_msg = visual.TextStim(
                    win,
                    text="Paused. Press P to resume or Escape to abort.",
                    color="white",
                    height=0.6,
                )
                while True:
                    pause_msg.draw()
                    win.flip()
                    pause_keys = event.getKeys(["p", "escape"])
                    if "escape" in pause_keys:
                        raise KeyboardInterrupt
                    if "p" in pause_keys:
                        break
                    core.wait(0.05)
            if "minus" in keys:
                old_value = adjust_state["contrast_multiplier"]
                adjust_state["contrast_multiplier"] = max(0.1, old_value * 0.9)
                apply_contrast()
                adjustments.append({
                    "adjusted_at": utc_stamp(),
                    "parameter": "contrast_multiplier",
                    "old_value": old_value,
                    "new_value": adjust_state["contrast_multiplier"],
                    "reason": "hotkey: minus",
                })
                trial_notes.append("contrast decreased")
            if "equal" in keys:
                old_value = adjust_state["contrast_multiplier"]
                adjust_state["contrast_multiplier"] = min(2.0, old_value * 1.1)
                apply_contrast()
                adjustments.append({
                    "adjusted_at": utc_stamp(),
                    "parameter": "contrast_multiplier",
                    "old_value": old_value,
                    "new_value": adjust_state["contrast_multiplier"],
                    "reason": "hotkey: equal/plus",
                })
                trial_notes.append("contrast increased")
            if "bracketleft" in keys:
                old_value = adjust_state["flicker_delta"]
                adjust_state["flicker_delta"] = old_value - 0.5
                adjustments.append({
                    "adjusted_at": utc_stamp(),
                    "parameter": "flicker_delta_hz",
                    "old_value": old_value,
                    "new_value": adjust_state["flicker_delta"],
                    "reason": "hotkey: bracketleft",
                })
                trial_notes.append("flicker decreased")
            if "bracketright" in keys:
                old_value = adjust_state["flicker_delta"]
                adjust_state["flicker_delta"] = old_value + 0.5
                adjustments.append({
                    "adjusted_at": utc_stamp(),
                    "parameter": "flicker_delta_hz",
                    "old_value": old_value,
                    "new_value": adjust_state["flicker_delta"],
                    "reason": "hotkey: bracketright",
                })
                trial_notes.append("flicker increased")

        response_clock = core.Clock()
        keys = event.waitKeys(keyList=response_keys, timeStamped=response_clock)
        key, rt_s = keys[0] if keys else (None, None)
        if key == "escape":
            raise KeyboardInterrupt

        return {
            "actual_response": key,
            "correct": (key == expected) if expected else None,
            "response_time_ms": round(float(rt_s) * 1000, 2) if rt_s is not None else None,
            "stimulus_onset_s": round(onset, 4),
            "frame_rate_hz": round(float(actual_fps), 2),
            "dropped_frame_warning": any(v > expected_frame_s * 1.5 for v in frame_intervals[2:]),
            "notes": "; ".join(trial_notes),
        }

    module = config.get("module", "diagnostic")
    try:
        if module == "diagnostic":
            result = run_diagnostic_adaptive(config, present_trial)
            status = result["status"]
            completed_trials = result["trials"]
            summary = result["summary"]
        else:
            status = "completed"
            trials = make_trials(config)
            for trial in trials:
                trial.update(present_trial(trial))
            completed_trials = trials
            summary = summarize(completed_trials)
    except KeyboardInterrupt:
        # run_diagnostic_adaptive handles its own abort; this covers therapy.
        status = "aborted"
        trials_local = locals().get("trials", [])
        completed_trials = [t for t in trials_local if "actual_response" in t]
        summary = summarize(completed_trials)
    finally:
        # Only close the window. Do NOT call core.quit(): it calls sys.exit(),
        # which would terminate the process before the result is saved and before
        # the CLI can log the session/trials to the database.
        try:
            win.close()
        except Exception:
            pass

    return {
        "status": status,
        "mode": "psychopy",
        "trials": completed_trials,
        "adjustments": adjustments,
        "summary": summary,
    }


def run_session(config_path: str | Path, output_path: str | Path, *, simulate: bool = False) -> Path:
    config = load_config(config_path)
    result = simulate_session(config) if simulate else run_psychopy_session(config)
    return save_result(output_path, result)
