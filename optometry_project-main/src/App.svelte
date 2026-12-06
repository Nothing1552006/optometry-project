<script>
  const api = window.gaborApi;

  const diagnosticDefaults = {
    module: 'diagnostic',
    protocol_name: 'Phase 1 Diagnostic Staircase',
    stimulus: {
      size_deg: 5,
      spatial_frequencies_cpd: [1, 4, 8],
      contrast_levels: [1, 0.5, 0.25, 0.12, 0.06, 0.03, 0.01],
      flicker_frequency_hz: 8,
      duration_s: 0.35,
      eccentricity_deg: 6,
      background_color: [0, 0, 0],
      full_screen: true,
      response_keys: ['left', 'right', 'up', 'down', 'escape']
    },
    staircase: {
      rule: '2-down-1-up',
      start_contrast_index: 1,
      min_reversals: 6,
      max_trials: 48
    },
    practice_trials: 4
  };

  const therapyDefaults = {
    module: 'therapy',
    protocol_name: 'Phase 1 Supervised Therapy',
    stimulus: {
      size_deg: 5,
      spatial_frequencies_cpd: [1, 4, 8],
      contrast_levels: [0.5, 0.25, 0.12],
      flicker_frequency_hz: 6,
      duration_s: 0.5,
      eccentricity_deg: 5,
      background_color: [0, 0, 0],
      full_screen: true,
      response_keys: ['left', 'right', 'up', 'down', 'space', 'escape']
    },
    blocks: [
      { name: 'static-orientation', trials: 12, dynamic: false },
      { name: 'dynamic-flicker', trials: 12, dynamic: true },
      { name: 'near-threshold-adaptive', trials: 16, dynamic: true }
    ]
  };

  let initialized = false;
  let loggedIn = false;
  let operatorUsername = 'operator';
  let operatorPassword = '';
  let loading = false;
  let error = '';
  let activeTab = 'dashboard';
  let patients = [];
  let sessions = [];
  let selectedPatientId = '';
  let selectedEye = 'binocular';
  let simulate = false;

  let patient = {
    mrd_number: '',
    name: '',
    date_of_birth: '',
    sex: 'female',
    refractive_error_od: '',
    refractive_error_os: '',
    current_prescription: ''
  };

  let calibration = {
    device_name: 'LenovoLaptop',
    screen_width_cm: 31,
    viewing_distance_cm: 60,
    resolution_width_px: 1920,
    resolution_height_px: 1080,
    fullscreen: true,
    frame_rate: ''
  };

  let diagnostic = structuredClone(diagnosticDefaults);
  let therapy = structuredClone(therapyDefaults);

  function numberList(value) {
    return String(value)
      .split(',')
      .map(v => Number(v.trim()))
      .filter(v => Number.isFinite(v));
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function attachCalibration(config) {
    const c = clone(config);
    c.calibration = {
      ...calibration,
      frame_rate: calibration.frame_rate ? Number(calibration.frame_rate) : null
    };
    c.stimulus.full_screen = calibration.fullscreen;
    return c;
  }

  async function withLoading(fn) {
    loading = true;
    error = '';
    try {
      return await fn();
    } catch (err) {
      error = err?.message || String(err);
    } finally {
      loading = false;
    }
  }

  async function refresh() {
    await withLoading(async () => {
      const patientResp = await api.listPatients();
      patients = patientResp.patients || [];
      const sessionResp = await api.listSessions();
      sessions = sessionResp.sessions || [];
      if (!selectedPatientId && patients.length) selectedPatientId = String(patients[0].id);
    });
  }

  async function init() {
    if (!api) {
      error = 'Electron preload API is unavailable. Start the app with npm run dev or npm run electron.';
      return;
    }
    await withLoading(async () => {
      await api.init();
      initialized = true;
      await refresh();
    });
  }

  async function savePatient() {
    await withLoading(async () => {
      await api.savePatient(patient);
      patient = {
        mrd_number: '',
        name: '',
        date_of_birth: '',
        sex: 'female',
        refractive_error_od: '',
        refractive_error_os: '',
        current_prescription: ''
      };
      await refresh();
      activeTab = 'dashboard';
    });
  }

  async function saveCalibration() {
    await withLoading(async () => {
      await api.saveCalibration({
        ...calibration,
        screen_width_cm: Number(calibration.screen_width_cm),
        viewing_distance_cm: Number(calibration.viewing_distance_cm),
        resolution_width_px: Number(calibration.resolution_width_px),
        resolution_height_px: Number(calibration.resolution_height_px),
        frame_rate: calibration.frame_rate ? Number(calibration.frame_rate) : undefined
      });
      await refresh();
    });
  }

  async function runModule(module) {
    const config = attachCalibration(module === 'diagnostic' ? diagnostic : therapy);
    await withLoading(async () => {
      await api.runSession({
        module,
        config,
        eye: selectedEye,
        patient_id: selectedPatientId ? Number(selectedPatientId) : undefined,
        simulate
      });
      await refresh();
      activeTab = 'reports';
    });
  }

  async function exportCsv() {
    await withLoading(async () => {
      await api.exportCsv();
    });
  }

  init();
</script>

<main>
  <header class="topbar">
    <div>
      <h1>Gabor Therapy App</h1>
      <p>Phase 1 on-screen diagnostic and supervised therapy</p>
    </div>
    <div class="badges">
      <span class="badge ok">Non-VR enabled</span>
      <span class="badge muted">VR future</span>
      <span class="badge warn">{simulate ? 'Simulation mode' : 'Real PsychoPy mode'}</span>
    </div>
  </header>

  {#if error}
    <section class="alert">{error}</section>
  {/if}

  {#if loading}
    <section class="loading">Working...</section>
  {/if}

  {#if !loggedIn}
    <section class="card login">
      <h2>Operator login</h2>
      <p class="hint">Phase 1 local login gate. Replace with real authentication before multi-user clinical deployment.</p>
      <div class="form-grid">
        <label>Username <input bind:value={operatorUsername} /></label>
        <label>Password <input type="password" bind:value={operatorPassword} placeholder="Any local password for MVP" /></label>
      </div>
      <button disabled={!initialized || !operatorUsername || !operatorPassword} on:click={() => (loggedIn = true)}>Login</button>
    </section>
  {:else}
  <nav class="tabs">
    <button class:active={activeTab === 'dashboard'} on:click={() => (activeTab = 'dashboard')}>Dashboard</button>
    <button class:active={activeTab === 'patient'} on:click={() => (activeTab = 'patient')}>Patient</button>
    <button class:active={activeTab === 'calibration'} on:click={() => (activeTab = 'calibration')}>Calibration</button>
    <button class:active={activeTab === 'diagnostic'} on:click={() => (activeTab = 'diagnostic')}>Diagnostic</button>
    <button class:active={activeTab === 'therapy'} on:click={() => (activeTab = 'therapy')}>Therapy</button>
    <button class:active={activeTab === 'reports'} on:click={() => (activeTab = 'reports')}>Reports</button>
  </nav>

  {#if activeTab === 'dashboard'}
    <section class="grid two">
      <article class="card">
        <h2>Session setup</h2>
        <label>
          Patient
          <select bind:value={selectedPatientId}>
            <option value="">No patient selected</option>
            {#each patients as p}
              <option value={String(p.id)}>{p.mrd_number} — {p.name} ({p.age}y)</option>
            {/each}
          </select>
        </label>
        <label>
          Eye
          <select bind:value={selectedEye}>
            <option value="OD">OD</option>
            <option value="OS">OS</option>
            <option value="binocular">Binocular</option>
          </select>
        </label>
        <label class="inline">
          <input type="checkbox" bind:checked={simulate} />
          Simulate run without opening PsychoPy window
        </label>
        <p class="hint">
          Keep simulation enabled while checking forms and database flow. Disable it only when the
          display calibration is ready and you want real stimuli.
        </p>
      </article>

      <article class="card">
        <h2>Quick actions</h2>
        <button disabled={!selectedPatientId} on:click={() => runModule('diagnostic')}>Run diagnostic</button>
        <button disabled={!selectedPatientId} on:click={() => runModule('therapy')}>Run therapy</button>
        <button on:click={refresh}>Refresh</button>
        <button on:click={exportCsv}>Export CSV</button>
      </article>
    </section>
  {/if}

  {#if activeTab === 'patient'}
    <section class="card">
      <h2>Register / update patient</h2>
      <div class="form-grid">
        <label>MRD number <input bind:value={patient.mrd_number} placeholder="MRD001" /></label>
        <label>Name <input bind:value={patient.name} placeholder="Patient name" /></label>
        <label>Date of birth <input type="date" bind:value={patient.date_of_birth} /></label>
        <label>
          Sex
          <select bind:value={patient.sex}>
            <option value="female">Female</option>
            <option value="male">Male</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label>Refractive error OD <input bind:value={patient.refractive_error_od} placeholder="-1.50 DS" /></label>
        <label>Refractive error OS <input bind:value={patient.refractive_error_os} placeholder="-1.25 DS" /></label>
        <label class="wide">Current prescription <input bind:value={patient.current_prescription} /></label>
      </div>
      <button on:click={savePatient} disabled={!patient.mrd_number || !patient.name || !patient.date_of_birth}>Save patient</button>
    </section>
  {/if}

  {#if activeTab === 'calibration'}
    <section class="card">
      <h2>Device/display calibration</h2>
      <p class="hint">These values are required because spatial frequency and Gabor size are specified in degrees of visual angle, not pixels.</p>
      <div class="form-grid">
        <label>Device profile name <input bind:value={calibration.device_name} /></label>
        <label>Screen width (cm) <input type="number" step="0.1" bind:value={calibration.screen_width_cm} /></label>
        <label>Viewing distance (cm) <input type="number" step="0.1" bind:value={calibration.viewing_distance_cm} /></label>
        <label>Resolution width (px) <input type="number" bind:value={calibration.resolution_width_px} /></label>
        <label>Resolution height (px) <input type="number" bind:value={calibration.resolution_height_px} /></label>
        <label>Verified frame rate (optional) <input type="number" step="0.1" bind:value={calibration.frame_rate} /></label>
        <label class="inline"><input type="checkbox" bind:checked={calibration.fullscreen} /> Fullscreen stimuli</label>
      </div>
      <button on:click={saveCalibration}>Save calibration</button>
    </section>
  {/if}

  {#if activeTab === 'diagnostic'}
    <section class="card">
      <h2>Diagnostic parameters</h2>
      <div class="form-grid">
        <label>Stimulus size (deg) <input type="number" step="0.1" bind:value={diagnostic.stimulus.size_deg} /></label>
        <label>Spatial frequencies (cpd, comma-separated)
          <input value={diagnostic.stimulus.spatial_frequencies_cpd.join(', ')}
            on:change={e => diagnostic.stimulus.spatial_frequencies_cpd = numberList(e.target.value)} />
        </label>
        <label>Contrast levels
          <input value={diagnostic.stimulus.contrast_levels.join(', ')}
            on:change={e => diagnostic.stimulus.contrast_levels = numberList(e.target.value)} />
        </label>
        <label>Flicker frequency (Hz) <input type="number" step="0.1" bind:value={diagnostic.stimulus.flicker_frequency_hz} /></label>
        <label>Stimulus duration (s) <input type="number" step="0.01" bind:value={diagnostic.stimulus.duration_s} /></label>
        <label>Eccentricity (deg) <input type="number" step="0.1" bind:value={diagnostic.stimulus.eccentricity_deg} /></label>
        <label>Max trials <input type="number" bind:value={diagnostic.staircase.max_trials} /></label>
        <label>Practice trials <input type="number" bind:value={diagnostic.practice_trials} /></label>
      </div>
      <button disabled={!selectedPatientId} on:click={() => runModule('diagnostic')}>Run diagnostic</button>
    </section>
  {/if}

  {#if activeTab === 'therapy'}
    <section class="card">
      <h2>Therapy parameters</h2>
      <p class="hint">During real therapy, keep clinician present. Use Escape in the stimulus window to abort immediately.</p>
      <div class="form-grid">
        <label>Stimulus size (deg) <input type="number" step="0.1" bind:value={therapy.stimulus.size_deg} /></label>
        <label>Spatial frequencies (cpd)
          <input value={therapy.stimulus.spatial_frequencies_cpd.join(', ')}
            on:change={e => therapy.stimulus.spatial_frequencies_cpd = numberList(e.target.value)} />
        </label>
        <label>Contrast levels
          <input value={therapy.stimulus.contrast_levels.join(', ')}
            on:change={e => therapy.stimulus.contrast_levels = numberList(e.target.value)} />
        </label>
        <label>Flicker frequency (Hz) <input type="number" step="0.1" bind:value={therapy.stimulus.flicker_frequency_hz} /></label>
        <label>Stimulus duration (s) <input type="number" step="0.01" bind:value={therapy.stimulus.duration_s} /></label>
        <label>Eccentricity (deg) <input type="number" step="0.1" bind:value={therapy.stimulus.eccentricity_deg} /></label>
      </div>
      <h3>Blocks</h3>
      {#each therapy.blocks as block}
        <div class="block-row">
          <input bind:value={block.name} />
          <input type="number" bind:value={block.trials} />
          <label class="inline"><input type="checkbox" bind:checked={block.dynamic} /> Dynamic/flicker</label>
        </div>
      {/each}
      <button disabled={!selectedPatientId} on:click={() => runModule('therapy')}>Run therapy</button>
    </section>
  {/if}

  {#if activeTab === 'reports'}
    <section class="card">
      <h2>Recent sessions</h2>
      <button on:click={refresh}>Refresh</button>
      <button on:click={exportCsv}>Export CSV</button>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Patient</th>
              <th>Module</th>
              <th>Eye</th>
              <th>Status</th>
              <th>Accuracy</th>
              <th>RT median</th>
              <th>Threshold</th>
              <th>Started</th>
            </tr>
          </thead>
          <tbody>
            {#each sessions as s}
              <tr>
                <td>{s.id}</td>
                <td>{s.mrd_number} — {s.patient_name}</td>
                <td>{s.module}</td>
                <td>{s.eye}</td>
                <td>{s.status}</td>
                <td>{s.summary?.accuracy ?? ''}</td>
                <td>{s.summary?.median_response_time_ms ?? ''}</td>
                <td>{s.summary?.contrast_threshold_estimate ?? ''}</td>
                <td>{s.started_at}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </section>
  {/if}
  {/if}
</main>
