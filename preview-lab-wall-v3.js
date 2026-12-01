const previewLab = (() => {
  const accessUrl = 'https://mrmhjbtfabkwcschlvyp.supabase.co/functions/v1/preview-profile-access';
  const previewUrl = 'https://mrmhjbtfabkwcschlvyp.supabase.co';
  const previewKey = 'sb_publishable_wAoWH3umEciJdpiAvGnGtA_RXFxJB7A';
  const frameId = new URLSearchParams(location.search).get('preview-frame');
  const isFrame = Boolean(frameId && window.parent !== window);
  const profiles = [
    { id: 'driver', label: 'Owner Op', driverApp: true },
    { id: 'company-driver', label: 'Company Driver', driverApp: true },
    { id: 'mechanic', label: 'Mechanic' },
    { id: 'fleet-admin', label: 'Fleet Admin' },
    { id: 'dispatcher', label: 'Dispatch' },
    { id: 'payroll', label: 'Payroll' },
    { id: 'load-processing', label: 'Load Processing' },
    { id: 'hr', label: 'HR' },
    { id: 'office', label: 'Office' }
  ];

  async function requestAccess(auth, input, signal) {
    const { data, error } = await auth.getSession();
    const token = data?.session?.access_token;
    if (error || !token) return null;
    const response = await fetch(accessUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      cache: 'no-store',
      signal
    });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new Error('Preview Lab is unavailable.');
    return response.json();
  }

  async function hasAccess(auth, signal) {
    const result = await requestAccess(auth, { action: 'check' }, signal);
    return result?.allowed === true;
  }

  async function launchProfile(auth, profile, signal) {
    const result = await requestAccess(auth, { action: 'open', profile: profile.id }, signal);
    signal.throwIfAborted();
    if (!result?.tokenHash) throw new Error('Preview Lab access is required.');
    const id = crypto.randomUUID();
    const mechanic = profile.id === 'mechanic' || profile.role === 'mechanic';
    const url = new URL(mechanic ? './preview/mechanic/' : './', location.href);
    url.searchParams.set('preview-frame', id);
    if (profile.driverApp) url.searchParams.set('app', 'driver');
    const frame = document.createElement('iframe');
    frame.title = profile.label + ' Preview';
    frame.addEventListener('load', () => {
      if (!signal.aborted) frame.contentWindow.postMessage({
        kind: 'rigtracker-preview-session', id, tokenHash: result.tokenHash
      }, location.origin);
    }, { once: true });
    frame.src = url.href;
    return frame;
  }

  function connectPreview(supabase) {
    const client = supabase.createClient(previewUrl, previewKey, {
      auth: { persistSession: false, detectSessionInUrl: false }
    });
    document.addEventListener('click', event => {
      const link = event.target.closest('a[download]');
      if (!link || !link.href.startsWith('blob:') || new URL(link.href).origin !== location.origin) return;
      const host = window.frameElement?.closest('dialog[open]');
      const download = host?.querySelector('[data-preview-download]');
      if (!download || !window.frameElement.closest('.preview-lab-expanded')) return;
      event.preventDefault();
      download.href = link.href;
      download.download = link.download;
      download.textContent = 'Download ' + (link.download || 'file');
      download.hidden = false;
      download.click();
    }, true);
    const session = new Promise(resolve => {
      const timeout = setTimeout(() => {
        window.removeEventListener('message', receive);
        resolve(null);
      }, 15000);
      async function receive(event) {
        const message = event.data;
        if (event.origin !== location.origin || event.source !== window.parent ||
            message?.kind !== 'rigtracker-preview-session' || message.id !== frameId ||
            typeof message.tokenHash !== 'string') return;
        window.removeEventListener('message', receive);
        clearTimeout(timeout);
        try {
          const { data, error } = await client.auth.verifyOtp({ type: 'email', token_hash: message.tokenHash });
          resolve(error ? null : data.session);
        } catch {
          resolve(null);
        }
      }
      window.addEventListener('message', receive);
    });
    return { client, session };
  }

  function open(dialog, launchProfile, auth) {
    const title = dialog.querySelector('[data-preview-title]');
    const grid = dialog.querySelector('[data-preview-grid]');
    const back = dialog.querySelector('[data-preview-back]');
    const close = dialog.querySelector('[data-preview-close]');
    const status = dialog.querySelector('[data-preview-status]');
    const add = dialog.querySelector('[data-preview-add]');
    const form = dialog.querySelector('[data-preview-create]');
    const download = dialog.querySelector('[data-preview-download]');
    const lifetime = new AbortController();
    const displayed = new Set();
    let selected;

    function clearDownload() {
      if (!download) return;
      download.hidden = true;
      download.removeAttribute('href');
      download.removeAttribute('download');
    }

    function showGrid() {
      clearDownload();
      const previous = selected;
      selected = undefined;
      previous?.classList.remove('preview-lab-expanded');
      previous?.querySelector('iframe')?.setAttribute('tabindex', '-1');
      grid.classList.remove('preview-lab-has-selection');
      back.hidden = true;
      if (add) add.hidden = !auth;
      title.textContent = 'Preview Lab';
      (previous?.querySelector('button') ?? grid.querySelector('button'))?.focus();
    }

    function addCard(profile) {
      if (displayed.has(profile.id)) return;
      displayed.add(profile.id);
      const card = document.createElement('article');
      card.className = 'preview-lab-card';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'preview-lab-tile';
      button.textContent = 'Open ' + profile.label;
      const viewport = document.createElement('div');
      viewport.className = 'preview-lab-viewport';
      viewport.textContent = 'Opening preview…';
      card.append(button, viewport);
      button.addEventListener('click', () => {
        selected = card;
        card.classList.add('preview-lab-expanded');
        card.querySelector('iframe')?.removeAttribute('tabindex');
        grid.classList.add('preview-lab-has-selection');
        title.textContent = profile.label + ' Preview';
        back.hidden = false;
        if (add) add.hidden = true;
        if (form) form.hidden = true;
        back.focus();
      });
      async function load() {
        try {
          const frame = await launchProfile(profile, lifetime.signal);
          if (lifetime.signal.aborted) return;
          if (selected !== card) frame.tabIndex = -1;
          viewport.replaceChildren(frame);
        } catch {
          if (lifetime.signal.aborted) return;
          const retry = document.createElement('button');
          retry.type = 'button';
          retry.textContent = 'Retry ' + profile.label;
          retry.addEventListener('click', () => {
            viewport.textContent = 'Opening preview…';
            void load();
          }, { once: true });
          viewport.replaceChildren(retry);
        }
      }
      grid.append(card);
      void load();
    }

    if (add && form) {
      add.onclick = () => {
        form.hidden = !form.hidden;
        if (!form.hidden) form.elements.label.focus();
      };
      form.onsubmit = async event => {
        event.preventDefault();
        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        status.textContent = 'Creating mock account…';
        try {
          const data = new FormData(form);
          const result = await requestAccess(auth, { action: 'create', role: data.get('role'), label: data.get('label') }, lifetime.signal);
          if (lifetime.signal.aborted) return;
          if (!result?.profile) throw new Error('Account was not created.');
          addCard(result.profile);
          form.reset();
          form.hidden = true;
          status.textContent = result.profile.label + ' was added to the grid.';
          add.focus();
        } catch {
          if (!lifetime.signal.aborted) status.textContent = 'Could not create the mock account. Try again.';
        } finally {
          button.disabled = false;
        }
      };
    }

    back.onclick = showGrid;
    close.onclick = () => dialog.close();
    dialog.addEventListener('close', () => {
      lifetime.abort();
      clearDownload();
      grid.replaceChildren();
      grid.classList.remove('preview-lab-has-selection');
      if (form) { form.reset(); form.hidden = true; }
    }, { once: true });
    status.textContent = '';
    dialog.showModal();
    showGrid();
    for (const profile of profiles) addCard(profile);
    grid.querySelector('button')?.focus();
    if (auth) void requestAccess(auth, { action: 'list' }, lifetime.signal).then(result => {
      if (!lifetime.signal.aborted) for (const profile of result?.profiles ?? []) addCard(profile);
    }).catch(() => {
      if (!lifetime.signal.aborted) status.textContent = 'Saved mock accounts could not be loaded.';
    });
  }

  return { hasAccess, launchProfile, connectPreview, isFrame, open };
})();
