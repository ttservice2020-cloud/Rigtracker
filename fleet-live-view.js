const fleetLiveView = (() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('fleetLiveViewDialog');
  const status = byId('fleetLiveViewStatus');
  const frame = byId('fleetLiveViewFrame');
  let source;
  let viewer;
  let publisher;

  function rpc(action, values) {
    return supabaseClient.rpc('fleet_admin_live_view', { action, ...values });
  }

  function dispatchSnapshot() {
    const page = document.querySelector('.page.active');
    if (!page || ['rigTrackerPasswordPage', 'accountDeletedPage'].includes(page.id)) return null;
    const form = byId('dispatchLoadForm');
    const visible = element => element.getClientRects().length > 0 && !element.closest('[hidden], .hidden');
    const title = page.querySelector('h1')?.textContent.trim() || 'Rig Tracker';
    if (!page.contains(form) || !visible(form)) return { title, fields: [] };

    const fields = [];
    for (const control of form.querySelectorAll('input, select, textarea')) {
      if (['file', 'hidden', 'password'].includes(control.type) || !visible(control)) continue;
      const label = control.labels?.[0]?.textContent.trim();
      if (!label) continue;
      const group = control.closest('.dispatch-stop')?.querySelector('legend')?.textContent.trim();
      let value = control.value;
      if (control.type === 'checkbox') value = control.checked ? 'Yes' : 'No';
      if (control instanceof HTMLSelectElement) value = control.selectedOptions[0]?.textContent.trim() || '';
      fields.push({
        label: group && group !== 'Load assignment' ? group + ' · ' + label : label,
        value: value.slice(0, 1000),
        focused: control === document.activeElement
      });
    }
    return {
      title: byId('dispatchFormHeading').textContent.trim(),
      pro: byId('dispatchPro').textContent.trim(),
      feedback: [byId('dispatchEditorLock'), byId('dispatchSubmitFeedback')]
        .filter(visible).map(element => element.textContent.trim()).join(' '),
      fields
    };
  }

  async function publish() {
    if (siteSplitView.isPane) return;
    const user = currentUser;
    if (!user || accountTypeFor(user) !== 'employee' || signingOut || !crypto.randomUUID) {
      publisher = undefined;
      return;
    }
    if (publisher?.user !== user) {
      source ??= crypto.randomUUID();
      publisher = { user, ready: false, pending: false, nextCheck: 0 };
    }
    const state = publisher;
    if (state.pending || (!state.ready && (document.hidden || Date.now() < state.nextCheck))) return;
    state.pending = true;
    try {
      if (!state.ready) {
        state.nextCheck = Date.now() + 2000;
        const { data, error } = await rpc('ready');
        state.ready = !error && data === true;
      }
      if (!state.ready || currentUser !== user || signingOut || publisher !== state) return;
      const snapshot = document.hidden ? null : dispatchSnapshot();
      const { data, error } = await rpc(snapshot ? 'publish' : 'pause', {
        session_id: source, ...(snapshot ? { frame: snapshot } : {})
      });
      state.ready = Boolean(snapshot && data && !error);
      if (snapshot && document.hidden && state.ready) {
        state.ready = false;
        await rpc('pause', { session_id: source });
      }
    } finally {
      state.pending = false;
    }
  }

  function render(snapshot) {
    const heading = document.createElement('h3');
    heading.textContent = typeof snapshot.title === 'string' ? snapshot.title : 'Rig Tracker';
    const fields = document.createElement('dl');
    const entries = Array.isArray(snapshot.fields) ? snapshot.fields.filter(field =>
      field && typeof field.label === 'string' && typeof field.value === 'string') : [];
    if (typeof snapshot.pro === 'string') entries.unshift({ label: 'PRO', value: snapshot.pro });
    for (const field of entries) {
      const label = document.createElement('dt');
      label.textContent = field.label + (field.focused ? ' (active field)' : '');
      const value = document.createElement('dd');
      value.textContent = field.value || '—';
      fields.append(label, value);
    }
    const feedback = document.createElement('p');
    feedback.textContent = typeof snapshot.feedback === 'string' ? snapshot.feedback : '';
    frame.replaceChildren(heading, fields, feedback);
  }

  function stop() {
    const watch = viewer;
    viewer = undefined;
    frame.replaceChildren();
    if (!watch) return;
    clearTimeout(watch.timer);
    if (watch.id && currentUser === watch.user) {
      void rpc('stop', { fleet: watch.fleet, session_id: watch.id });
    }
  }

  function close() {
    if (dialog.open) dialog.close();
    stop();
  }

  async function read(watch) {
    if (viewer !== watch || !dialog.open) return;
    if (currentUser !== watch.user || signingOut || adminFleetId !== watch.fleet) {
      close();
      return;
    }
    const { data, error } = await rpc('read', {
      fleet: watch.fleet, employee_number: watch.employee, session_id: watch.id
    });
    if (viewer !== watch || !dialog.open || currentUser !== watch.user || signingOut) return;
    if (error || !data) {
      frame.replaceChildren();
      status.textContent = error ? 'Live View is unavailable.' : 'Live View ended.';
      return;
    }
    if (data.frame) {
      const snapshot = JSON.stringify(data.frame);
      if (snapshot !== watch.lastFrame) {
        render(data.frame);
        watch.lastFrame = snapshot;
      }
    }
    const message = data.frame && data.fresh && !data.paused ? 'Live'
      : data.frame ? 'Paused · Last Rig Tracker view' : 'Waiting for the employee to open Rig Tracker…';
    if (status.textContent !== message) status.textContent = message;
    watch.timer = setTimeout(() => void read(watch), 600);
  }

  async function open(fleet, employee, name) {
    if (dialog.open || !currentUser || accountTypeFor(currentUser) !== 'fleet' || adminFleetId !== fleet) return;
    const watch = { user: currentUser, fleet, employee };
    viewer = watch;
    byId('fleetLiveViewTitle').textContent = 'Live View · ' + name;
    status.textContent = 'Connecting…';
    dialog.showModal();
    const { data, error } = await rpc('start', { fleet, employee_number: employee });
    watch.id = data?.id;
    if (viewer !== watch || !dialog.open) {
      if (watch.id && currentUser === watch.user) void rpc('stop', { fleet, session_id: watch.id });
      return;
    }
    if (error || !watch.id) {
      status.textContent = 'Live View is unavailable for this employee.';
      return;
    }
    void read(watch);
  }

  dialog.addEventListener('close', stop);
  document.addEventListener('visibilitychange', () => void publish());
  setInterval(() => void publish(), 500);
  return { open, close };
})();
