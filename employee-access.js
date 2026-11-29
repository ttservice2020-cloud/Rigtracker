const employeeAccess = (() => {
  const byId = id => document.getElementById(id);
  const accessDialog = byId('employeeAccessDialog');
  const accessStatus = byId('employeeAccessStatus');
  const accessActions = byId('employeeAccessActions');
  const pastPanel = byId('pastEmployeesPanel');
  const pastList = byId('pastEmployeesList');
  const records = byId('formerEmployeeRecords');
  const portalStatus = byId('formerEmployeeStatus');
  const more = byId('formerEmployeeMore');
  const sections = {
    messages: byId('formerEmployeeMessages'),
    settlements: byId('formerEmployeeSettlements')
  };
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const notices = {
    locked: 'Your profile is locked. Contact your Fleet Admin.',
    sign_in_again: 'Sign in again to open your former employee records.',
    closed: 'Access to your former employee records has ended. Contact your Fleet Admin.'
  };
  const actionLabels = {
    lock: 'Lock Profile', unlock: 'Unlock Profile', archive: 'Move to Past Employees', revoke: 'End Records Access'
  };
  const confirmation = {
    lock: 'Lock this profile and block the employee’s work access?',
    archive: 'Move this profile to Past Employees and allow five sign-ins to read messages and settlements?',
    revoke: 'End all remaining sign-ins and close current access to these records?'
  };
  let selection;
  let pastRequest;
  let portal;
  let checking = false;

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value != null) node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function button(label, handler) {
    const control = element('button', label, 'outline');
    control.type = 'button';
    control.addEventListener('click', () => handler(control));
    return control;
  }

  async function rpc(name, args) {
    const { data, error } = await supabaseClient.rpc(name, args);
    if (error) throw error;
    return data;
  }

  function list(fleet) {
    return rpc('manage_employee_access', { action: 'list', target_fleet: fleet });
  }

  function paintAccess(scope, profile) {
    const state = profile?.state || 'active';
    accessStatus.textContent = state === 'locked' ? 'Profile locked.'
      : state === 'former' ? profile.enabled ? profile.remaining + ' sign-ins remaining.' : 'Records access ended.'
      : 'Profile active.';
    const actions = state === 'former' ? (profile.enabled ? ['revoke'] : [])
      : [state === 'locked' ? 'unlock' : 'lock', 'archive'];
    accessActions.replaceChildren(...actions.map(action => button(actionLabels[action], async control => {
      if (selection !== scope || currentUser !== scope.user || (confirmation[action] && !window.confirm(confirmation[action]))) return;
      for (const item of accessActions.children) item.disabled = true;
      try {
        await rpc('manage_employee_access', {
          action, target_fleet: scope.fleet, target_kind: scope.kind, target_profile: scope.reference
        });
        if (currentUser !== scope.user) return;
        if (selection === scope && accessDialog.open) accessDialog.close();
        showToast(action === 'archive' ? 'Profile moved to Past Employees with five records sign-ins.'
          : action === 'revoke' ? 'Records access ended.'
          : action === 'lock' ? 'Profile locked.' : 'Profile unlocked.');
        if (pastPanel.open) void loadPast();
        await scope.onChanged?.(action);
      } catch (error) {
        if (selection !== scope) return;
        accessStatus.textContent = error.message || 'Could not update employee access.';
        for (const item of accessActions.children) item.disabled = false;
      }
    })));
  }

  async function open(fleet, kind, reference, name, onChanged) {
    if (!currentUser || accountTypeFor(currentUser) !== 'fleet' || !fleet || !reference || accessDialog.open) return;
    const scope = selection = { user: currentUser, fleet, kind, reference, onChanged };
    byId('employeeAccessName').textContent = name;
    accessStatus.textContent = 'Loading employee access…';
    accessActions.replaceChildren();
    accessDialog.showModal();
    try {
      const profiles = await list(fleet);
      if (selection === scope && accessDialog.open) {
        paintAccess(scope, profiles.find(row => row.kind === kind && row.reference === reference));
      }
    } catch (error) {
      if (selection === scope && accessDialog.open) accessStatus.textContent = error.message || 'Could not load employee access.';
    }
  }

  async function loadPast() {
    const user = currentUser;
    const fleet = adminFleetId;
    if (!user || accountTypeFor(user) !== 'fleet' || !fleet) return;
    const marker = pastRequest = {};
    const readStatus = byId('pastEmployeesStatus');
    pastList.replaceChildren();
    readStatus.textContent = 'Loading past employees…';
    try {
      const profiles = await list(fleet);
      if (currentUser !== user || adminFleetId !== fleet || marker !== pastRequest) return;
      const former = profiles.filter(row => row.state === 'former');
      pastList.replaceChildren(...former.map(row => {
        const item = element('article', '', 'dispatch-load-row');
        const info = element('div');
        const kind = row.kind === 'driver' ? 'Company Driver' : 'Office employee';
        info.append(element('strong', row.name), element('p', kind + ' · ' + date.format(new Date(row.changed_at))),
          element('p', row.enabled ? row.remaining + ' sign-ins remaining' : 'Records access ended', 'muted'));
        const actions = element('div', '', 'dispatch-actions');
        actions.append(button('View Profile', () => row.kind === 'driver'
          ? companyDriverTools.openAdmin({ profile_id: row.profile_id, name: row.name }, 'past_employees', undefined, fleet)
          : employeeCards.open(fleet, { employee_id: row.employee_number })));
        actions.append(button('Manage Access', () => open(fleet, row.kind, row.reference, row.name)));
        item.append(info, actions);
        return item;
      }));
      readStatus.textContent = former.length ? '' : 'No past employees.';
    } catch (error) {
      if (currentUser === user && marker === pastRequest) readStatus.textContent = error.message || 'Could not load past employees.';
    }
  }

  accessDialog.addEventListener('close', () => { if (!accessDialog.open) selection = null; });
  pastPanel.addEventListener('toggle', () => { if (pastPanel.open) void loadPast(); });

  async function download(bucket, path, filename, control) {
    const scope = portal;
    if (!scope) return;
    control.disabled = true;
    try {
      const { data, error } = await supabaseClient.storage.from(bucket).download(path);
      if (error) throw error;
      if (portal !== scope) return;
      const url = URL.createObjectURL(data);
      const link = element('a');
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if (portal === scope) showToast('Could not download this file.');
    } finally { control.disabled = false; }
  }

  function messageRow(row) {
    const card = element('article', '', 'panel');
    card.append(element('strong', row.sender), element('p', row.conversation + ' · ' + timestamp.format(new Date(row.created_at)), 'muted'));
    const body = element('p', row.body);
    body.style.whiteSpace = 'pre-wrap';
    card.append(body);
    if (row.image_path) card.append(button('Download image', control =>
      download('company-message-images', row.image_path, row.image_path.split('/').pop(), control)));
    return card;
  }

  function settlementRow(row) {
    const card = element('article', '', 'panel');
    if (row.storage_key) {
      card.append(element('strong', row.title), element('p', row.period_start + ' to ' + row.period_end, 'muted'),
        button('Download Statement', control => download('company-driver-pay', row.storage_key,
          row.title + '.' + row.storage_key.split('.').pop(), control)));
    } else {
      const details = element('details');
      details.append(element('summary', 'Pay statement · ' + row.paid_on + ' · ' + row.check_ref));
      details.addEventListener('toggle', () => {
        if (details.open && details.children.length === 1) details.append(payrollTaxPreview.savedOfficeStatement(row));
      });
      card.append(details);
    }
    return card;
  }

  function loginsRemaining(remaining) {
    byId('formerEmployeeLogins').textContent = remaining + (remaining === 1 ? ' sign-in remaining' : ' sign-ins remaining');
  }

  async function loadRecords(section, append = false) {
    const scope = portal;
    if (!scope) return;
    const request = scope.request = {};
    if (!append) {
      scope.section = section;
      scope.offset = 0;
      records.replaceChildren();
      for (const [key, control] of Object.entries(sections)) control.setAttribute('aria-pressed', String(key === section));
    }
    portalStatus.textContent = 'Loading ' + section + '…';
    more.classList.add('hidden');
    try {
      const data = await rpc('former_employee_records', { action: section, page_offset: scope.offset });
      if (portal !== scope || scope.request !== request) return;
      if (data.mode !== 'former') return closeRestricted(data.mode);
      loginsRemaining(data.remaining);
      const items = data.records.slice(0, 50);
      records.append(...items.map(section === 'messages' ? messageRow : settlementRow));
      scope.offset += items.length;
      more.classList.toggle('hidden', data.records.length <= 50);
      portalStatus.textContent = scope.offset ? '' : 'No ' + section + ' available.';
    } catch (error) {
      if (portal === scope && scope.request === request) {
        portalStatus.textContent = error.message || 'Could not load your records. Try opening this tab again.';
        if (append) more.classList.remove('hidden');
      }
    }
  }

  async function closeRestricted(mode) {
    if (portal) records.replaceChildren();
    await signOut({ local: true });
    showToast(notices[mode] || 'Access to this profile has ended.');
  }

  async function openIfRestricted(user) {
    const data = await rpc('former_employee_records', { action: 'enter' });
    if (data?.mode === 'active') return false;
    if (data?.mode !== 'former') {
      await closeRestricted(data?.mode);
      return true;
    }
    portal = { user, section: 'messages', offset: 0 };
    currentUser = null;
    byId('authScreen').classList.add('hidden');
    byId('appScreen').classList.remove('hidden');
    byId('appHeader').classList.remove('hidden', 'fleet-header');
    byId('officeClockWidget').classList.add('hidden');
    byId('accountLabel').textContent = 'Former employee';
    loginsRemaining(data.remaining);
    showPage('formerEmployeePage');
    void loadRecords('messages');
    return true;
  }

  async function checkAccess() {
    const scope = portal;
    const user = scope?.user || currentUser;
    if (!user || !['employee','company'].includes(accountTypeFor(user)) || checking || signingOut || document.hidden) return;
    checking = true;
    try {
      const data = await rpc('former_employee_records', { action: 'enter' });
      if (portal !== scope || (!scope && currentUser !== user)) return;
      if (scope && data?.mode === 'former') loginsRemaining(data.remaining);
      else if (data?.mode !== 'active' || scope) await closeRestricted(data?.mode);
    } catch { /* Requests for work data remain subject to the server gate during a connection failure. */ }
    finally { checking = false; }
  }

  function reset() {
    portal = null;
    selection = null;
    pastRequest = null;
    if (accessDialog.open) accessDialog.close();
    pastPanel.open = false;
    pastList.replaceChildren();
    records.replaceChildren();
  }

  for (const [section, control] of Object.entries(sections)) control.addEventListener('click', () => void loadRecords(section));
  more.addEventListener('click', () => { if (portal) void loadRecords(portal.section, true); });
  document.addEventListener('visibilitychange', checkAccess);
  setInterval(checkAccess, 30000);

  return { open, list, loadPast, openIfRestricted, reset, isViewing: () => Boolean(portal) };
})();
