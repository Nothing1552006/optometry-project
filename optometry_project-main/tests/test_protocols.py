from __future__ import annotations

from gabor_app.metrics import summarize_trials
from gabor_app.protocols import (
    DEFAULT_DIAGNOSTIC_CONFIG,
    DEFAULT_THERAPY_CONFIG,
    StaircaseState,
    build_staircases,
    compute_threshold,
    default_config,
    make_diagnostic_trials,
    make_therapy_trials,
)
from gabor_app.stimulus_runner import simulate_session


def test_diagnostic_trial_generation_count() -> None:
    trials = make_diagnostic_trials(DEFAULT_DIAGNOSTIC_CONFIG, seed=1)
    assert len(trials) == DEFAULT_DIAGNOSTIC_CONFIG["staircase"]["max_trials"]
    assert set(trials[0]["stimulus"]).issuperset({"contrast", "spatial_frequency_cpd", "orientation_deg"})


def test_therapy_trial_generation_count() -> None:
    trials = make_therapy_trials(DEFAULT_THERAPY_CONFIG, seed=1)
    assert len(trials) == sum(block["trials"] for block in DEFAULT_THERAPY_CONFIG["blocks"])


def test_simulated_session_has_summary() -> None:
    result = simulate_session(DEFAULT_DIAGNOSTIC_CONFIG, seed=1)
    assert result["status"] == "completed"
    assert result["summary"]["trial_count"] > 0
    assert result["summary"]["accuracy"] is not None


def test_summary_handles_empty() -> None:
    summary = summarize_trials([])
    assert summary["trial_count"] == 0
    assert summary["accuracy"] is None


def test_staircase_two_down_one_up_steps() -> None:
    # Easiest (high contrast) first -> hardest (low contrast) last.
    state = StaircaseState(contrast_levels=[1.0, 0.5, 0.25, 0.12], index=0)
    state.update(True)  # 1 correct, no move yet
    assert state.index == 0
    state.update(True)  # 2 correct -> harder (index +1)
    assert state.index == 1
    state.update(False)  # 1 wrong -> easier (index -1), this is a reversal
    assert state.index == 0
    assert len(state.reversals) == 1


def test_compute_threshold_uses_reversal_mean() -> None:
    assert compute_threshold([0.5, 0.25, 0.12, 0.06]) == round((0.5 + 0.25 + 0.12 + 0.06) / 4, 4)
    assert compute_threshold([]) is None


def test_build_staircases_one_per_sf_sorted_desc() -> None:
    staircases = build_staircases(DEFAULT_DIAGNOSTIC_CONFIG)
    assert set(staircases) == {1.0, 4.0, 8.0}
    levels = staircases[1.0].contrast_levels
    assert levels == sorted(levels, reverse=True)


def test_adaptive_simulation_produces_per_sf_thresholds() -> None:
    result = simulate_session(DEFAULT_DIAGNOSTIC_CONFIG, seed=7)
    summary = result["summary"]
    assert "contrast_thresholds_by_sf" in summary
    # At least one SF track should reach reversals and yield a numeric threshold.
    assert any(v is not None for v in summary["contrast_thresholds_by_sf"].values())
    # Presented contrasts should not be constant (staircase actually moved).
    contrasts = {t["stimulus"]["contrast"] for t in result["trials"] if t.get("block_name") == "diagnostic-staircase"}
    assert len(contrasts) > 1


def test_default_config_deep_copy_isolation() -> None:
    a = default_config("diagnostic")
    a["stimulus"]["contrast_levels"].append(0.999)
    b = default_config("diagnostic")
    assert 0.999 not in b["stimulus"]["contrast_levels"]
