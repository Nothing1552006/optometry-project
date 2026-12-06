from __future__ import annotations

from statistics import mean, median
from typing import Any


def _clean_numbers(values: list[Any]) -> list[float]:
    return [float(v) for v in values if v is not None]


def summarize_trials(trials: list[dict[str, Any]]) -> dict[str, Any]:
    return summarize(trials)


def summarize(
    trials: list[dict[str, Any]],
    *,
    contrast_thresholds_by_sf: dict[Any, Any] | None = None,
) -> dict[str, Any]:
    scored = [t for t in trials if t.get("correct") is not None]
    correct_count = sum(1 for t in scored if t.get("correct"))
    response_times = _clean_numbers([t.get("response_time_ms") for t in scored])
    contrasts = _clean_numbers([t.get("stimulus", {}).get("contrast") for t in scored])
    dropped = sum(1 for t in trials if t.get("dropped_frame_warning"))

    summary: dict[str, Any] = {
        "trial_count": len(trials),
        "scored_trial_count": len(scored),
        "correct_count": correct_count,
        "accuracy": round(correct_count / len(scored), 4) if scored else None,
        "mean_response_time_ms": round(mean(response_times), 2) if response_times else None,
        "median_response_time_ms": round(median(response_times), 2) if response_times else None,
        "dropped_frame_warnings": dropped,
    }

    if contrast_thresholds_by_sf is not None:
        # Adaptive diagnostic path: thresholds come from staircase reversals,
        # computed per spatial frequency by the runner.
        by_sf = {str(k): v for k, v in contrast_thresholds_by_sf.items()}
        summary["contrast_thresholds_by_sf"] = by_sf
        valid = [v for v in by_sf.values() if v is not None]
        summary["contrast_threshold_estimate"] = (
            round(mean(valid), 4) if valid else None
        )
    elif contrasts:
        # Non-adaptive path (e.g. therapy blocks): report the contrast actually
        # presented rather than a staircase threshold.
        summary["contrast_threshold_estimate"] = None
        summary["min_contrast_presented"] = round(min(contrasts), 4)
    else:
        summary["contrast_threshold_estimate"] = None
    return summary
