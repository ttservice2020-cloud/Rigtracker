const siteSplitView = (() => {
  const host = document.getElementById('appScreen');
  const top = document.getElementById('appTop');
  const button = document.getElementById('siteSplitButton');
  const sectionsToggle = document.getElementById('splitSectionsToggle');
  const divider = document.getElementById('siteSplitDivider');
  const companion = document.getElementById('siteSplitCompanion');
  const pane = window.frameElement;
  const isPane = pane?.id === 'siteSplitFrame' && new URLSearchParams(location.search).has('split-pane');
  const context = isPane ? window.parent.getSiteSplitContext?.(window) : null;
  let frame;
  let startInMessages = false;
  let width = 56;
  let drag;

  function available(page) {
    return !isPane && Boolean(currentUser && !signingOut && page && page !== 'rigTrackerPasswordPage' && !employeeAccess.isViewing());
  }

  function sync(page = host.querySelector('.page.active')?.id) {
    if (isPane) showSections(false);
    const enabled = available(page);
    if (!enabled) close();
    button.classList.toggle('hidden', !enabled);
    button.setAttribute('aria-pressed', String(Boolean(frame)));
  }

  function storageKey() {
    return 'rigtracker-dispatch-split-size:' + currentUser?.id;
  }

  function resize(value, remember = false) {
    width = Math.round(Math.max(30, Math.min(70, value)));
    host.style.setProperty('--split-primary', width + 'fr');
    host.style.setProperty('--split-secondary', (100 - width) + 'fr');
    divider.setAttribute('aria-valuenow', String(width));
    if (remember) {
      try { localStorage.setItem(storageKey(), String(width)); } catch {}
    }
  }

  function positionCompanion() {
    if (frame) host.style.setProperty('--split-top', top.offsetHeight + 'px');
  }

  const headerObserver = new ResizeObserver(positionCompanion);

  function close() {
    if (!frame) return;
    if (frame.contentDocument) frame.contentWindow.stopSiteSplitPane?.();
    frame.remove();
    frame = undefined;
    drag = undefined;
    headerObserver.disconnect();
    host.classList.remove('site-split');
    divider.hidden = companion.hidden = true;
    button.setAttribute('aria-pressed', 'false');
  }

  function toggle() {
    if (frame) { close(); return; }
    const activePage = host.querySelector('.page.active')?.id;
    if (!available(activePage)) return;
    let savedWidth = 56;
    try { savedWidth = Number(localStorage.getItem(storageKey())) || savedWidth; } catch {}
    resize(savedWidth);

    const role = accountTypeFor(currentUser);
    startInMessages = activePage === 'fleetWorkspace' && fleetSection === 'dispatch' && (
      role === 'fleet' && Boolean(adminFleetId) || role === 'employee' && officeTools.messagesAllowed()
    );
    const url = new URL('./', location.href);
    url.searchParams.set('split-pane', '1');
    if (rigTrackerApp.launchedAsApp()) url.searchParams.set('app', 'driver');
    frame = document.createElement('iframe');
    frame.id = 'siteSplitFrame';
    frame.title = 'Second RigTracker pane';
    frame.src = url.href;
    companion.append(frame);
    divider.hidden = companion.hidden = false;
    host.classList.add('site-split');
    headerObserver.observe(top);
    positionCompanion();
    sync(activePage);
  }

  window.getSiteSplitContext = candidate => {
    if (!frame || candidate !== frame.contentWindow || !currentUser || signingOut) return null;
    return { client: supabaseClient, user: currentUser, preview: previewLab.isFrame, startInMessages };
  };

  function relayMessage(event) {
    if (!frame?.contentDocument) return;
    frame.contentWindow.postMessage({ kind: 'rigtracker-split-message', event }, location.origin);
  }

  function showSections(open) {
    top.toggleAttribute('data-split-sections-open', open);
    sectionsToggle.setAttribute('aria-expanded', String(open));
  }

  if (isPane) {
    document.documentElement.dataset.siteSplitPane = '';
    sectionsToggle.addEventListener('click', () => showSections(!top.hasAttribute('data-split-sections-open')));
    top.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !top.hasAttribute('data-split-sections-open') || event.defaultPrevented) return;
      showSections(false);
      sectionsToggle.focus();
    });
    window.stopSiteSplitPane = () => {
      fleetDispatchApp.reset();
      fleetLiveView.close();
    };
  }

  button.addEventListener('click', toggle);
  divider.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, width };
    divider.setPointerCapture(event.pointerId);
  });
  divider.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    const gap = parseFloat(getComputedStyle(host).columnGap);
    const availableWidth = host.clientWidth - divider.offsetWidth - gap * 2;
    if (availableWidth > 0) resize(drag.width + (event.clientX - drag.x) * 100 / availableWidth);
  });
  divider.addEventListener('lostpointercapture', () => {
    if (!drag) return;
    drag = undefined;
    resize(width, true);
  });
  divider.addEventListener('keydown', event => {
    const next = { ArrowLeft: width - 2, ArrowRight: width + 2, Home: 30, End: 70 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    resize(next, true);
  });

  return { context, isPane, close, sync, relayMessage };
})();
