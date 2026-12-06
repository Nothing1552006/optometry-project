# Gabor Therapy App — Phase 1 On-Screen MVP

This project implements the Phase 1 plan for a supervised, on-screen Gabor patch
diagnostic and therapy application.

## What is included

- Electron/Svelte operator GUI.
- Python/PsychoPy stimulus engine.
- uv-managed Python 3.11 environment.
- SQLite patient/session/trial database.
- Patient registration.
- Device/display calibration profile.
- Diagnostic mode with Gabor orientation/flicker trials.
- Therapy mode with static, dynamic, and near-threshold blocks.
- JSON session results and CSV export.
- Simulation mode for testing without opening a PsychoPy window.

## Why uv, not conda

The desktop currently has an old Anaconda base Python on PATH. This app should not
depend on that. Use uv to create the same Python environment on both the Windows
desktop and the Lenovo laptop.

## Troubleshooting: SciPy / BLAS / LAPACK build error

If setup fails with something like:

```text
Failed to build scipy==1.6.1
No BLAS/LAPACK libraries found
```

do **not** install Fortran, OpenBLAS, or Visual Studio just for this app. That
error means uv resolved an old SciPy source package instead of a Windows wheel.
This project pins `scipy>=1.11,<1.15`, and the lock file now resolves
`scipy==1.14.1`, which has a CPython 3.11 Windows wheel.

If you saw the error before this fix, run:

```powershell
Remove-Item -Recurse -Force .venv, .uv-cache, .uv-python -ErrorAction SilentlyContinue
.\scripts\setup-windows.cmd
```

The setup scripts keep uv's cache and managed Python install inside this project
(`.uv-cache`, `.uv-python`) so a broken global uv cache does not affect the app.

## First setup on Windows

From this folder:

```powershell
.\scripts\setup-windows.ps1
```

If PowerShell blocks unsigned scripts on your Windows machine, run the `.cmd`
wrapper instead:

```powershell
.\scripts\setup-windows.cmd
```

This uses `-ExecutionPolicy Bypass` only for that one PowerShell process. It
does not permanently change your Windows execution policy.

Then run:

```powershell
.\scripts\run-dev.ps1
```

or, if unsigned scripts are blocked:

```powershell
.\scripts\run-dev.cmd
```

## Smoke test without opening a stimulus window

```powershell
.\scripts\run-stimulus-smoke-test.ps1
```

or:

```powershell
.\scripts\run-stimulus-smoke-test.cmd
```

## Real PsychoPy stimulus test

Only run this after display calibration is entered/confirmed:

```powershell
.\scripts\run-real-stimulus-test.ps1
```

or:

```powershell
.\scripts\run-real-stimulus-test.cmd
```

Controls:

- Arrow keys answer orientation/location.
- Escape aborts immediately.
- P pauses/resumes during a real PsychoPy session.
- `-` decreases contrast multiplier during a real session.
- `=` / plus increases contrast multiplier during a real session.
- `[` decreases flicker frequency by 0.5 Hz.
- `]` increases flicker frequency by 0.5 Hz.

Hotkey changes are saved as clinician adjustments in the session output/database.

## Cross-device deployment checklist

On the Lenovo laptop:

1. Install uv and Node.
2. Copy or clone this `gabor-therapy-app` folder.
3. Run `.\scripts\setup-windows.cmd` if PowerShell blocks unsigned `.ps1` scripts;
   otherwise run `.\scripts\setup-windows.ps1`.
4. Run the simulation smoke test.
5. Enter Lenovo-specific screen calibration in the GUI.
6. Run a short real PsychoPy test before any patient session.

Do not hardcode desktop paths or monitor values. Each device gets its own
calibration profile.

## Data storage

By default the app writes local data to:

```text
%LOCALAPPDATA%\GaborTherapyApp
```

CSV export is available from the Reports tab.

## Clinical/research note

## Diagnostic scoring (how the threshold is measured)

- The diagnostic runs **interleaved 2-down-1-up staircases, one per spatial frequency**.
- Two consecutive correct answers step to lower contrast (harder); one wrong answer
  steps to higher contrast (easier).
- Each spatial frequency's **contrast threshold** is the mean of its last staircase
  reversals (`contrast_thresholds_by_sf` in the session summary).
- `contrast_threshold_estimate` is the mean threshold across spatial frequencies.
- Therapy blocks are not adaptive; they report `min_contrast_presented` instead of a
  threshold.

This app records operational metrics and stimulus results. It does not replace
clinical judgment, validation, ethics approval, or supervised protocol review.
