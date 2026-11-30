const fleetDispatchApp = (() => {
  const byId = id => document.getElementById(id);
  const toggle = (id, visible) => byId(id).classList.toggle('hidden', !visible);
  const form = byId('dispatchLoadForm');
  const driverForm = byId('dispatchDriverForm');
  const locationForm = byId('dispatchLocationForm');
  const locationPicker = byId('dispatchSavedLocationPicker');
  const locationQuery = byId('dispatchSavedLocationQuery');
  const locationMessage = byId('dispatchLocationMessage');
  const locationRecipient = byId('dispatchLocationMessageDriver');
  const locationNote = byId('dispatchLocationMessageNote');
  const locationMessageStatus = byId('dispatchLocationMessageStatus');
  const sendLocationMessage = byId('dispatchLocationMessageSend');
  const cancelLocationMessage = byId('dispatchLocationMessageCancel');
  const stopInfoDialog = byId('dispatchStopInfoDialog');
  const stopInfoForm = byId('dispatchStopInfoForm');
  const stopInfoFields = [...stopInfoForm.querySelectorAll('[data-dispatch-stop-info]')];
  const tabs = [...byId('dispatchTabs').querySelectorAll('[role=tab]')];
  const stops = { pickup: byId('dispatchPickups'), receiver: byId('dispatchReceivers') };
  const stopContacts = { pickup: byId('dispatchShipperContacts'), receiver: byId('dispatchReceiverContacts') };
  const formDetails = [
    'secondDriverMode', 'routeNumber', 'pickupNumber', 'commodity', 'weightLbs', 'pieces', 'equipmentType', 'equipmentTypeOther',
    'truckNumber', 'trailerNumber', 'brokerPhone', 'brokerEmail',
    'trailerType', 'trailerDrop', 'trailerDropNumber', 'trailerDropStopId', 'trailerDropNotes',
    'trailerPickup', 'trailerPickupMode', 'trailerPickupNumber', 'trailerPickupStopId', 'trailerPickupNotes',
    'nextTrailerLocation', 'bobtailInstructions',
    'brokerName', 'brokerLoadNumber', 'payGross', 'driver1AdditionalPay', 'driver2AdditionalPay', 'loadedMiles', 'relayLocation', 'relayDate', 'relayDrop',
    'relayAddress', 'relayCity', 'relayState', 'relayZip',
    'relayPickup', 'firstLegMiles', 'driver1Pay', 'driver2Pay', 'emptyMiles', 'firstLegEmptyMiles', 'emptyRate', 'fuelSurchargeOverride', 'stopPay'
  ].filter(key => form.elements.namedItem(key));
  const conditionalFreightFields = [
    ['equipmentType', 'equipmentTypeOther', 'dispatchEquipmentTypeOtherField']
  ].filter(([key]) => form.elements.namedItem(key));
  const zones = [
    ['America/New_York', 'Eastern'], ['America/Chicago', 'Central'],
    ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'],
    ['America/Los_Angeles', 'Pacific'], ['America/Anchorage', 'Alaska'],
    ['Pacific/Honolulu', 'Hawaii'], ['America/Adak', 'Aleutian']
  ];
  const loadTable = 'fleet_dispatch_loads';
  const savedLoadTable = 'fleet_dispatch_saved_loads';
  const savedLoadTabsTable = 'fleet_dispatch_saved_load_tabs';
  const driverTable = 'fleet_dispatch_drivers';
  const locationTable = 'fleet_dispatch_locations';
  const addressParts = ['address', 'city', 'state', 'zip'];
  const stopZipLookups = new WeakMap();
  const locationRequired = ['name', ...addressParts];
  let chooseSavedLocation;
  let locationMessageDraft;
  const relayAddressFields = { address: 'relayAddress', city: 'relayCity', state: 'relayState', zip: 'relayZip' };
  const payLabels = { hourly: 'Hourly', split: 'Split Load', per_mile: 'Per mile', load_percent: 'Load %', higher_of: 'Whichever is higher' };
  const companyCalculatedMethods = new Set(['load_percent', 'per_mile', 'higher_of']);
  const payCurrency = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
  const payRate = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
  const historyDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const ownerAccess = { dispatch:true, drivers:true, equipment:true, maintenance:true, paySettings:true, messages:true, processing:true };
  let state;
  let edit;
  let stopInfoSession;
  let stopId = 0;
  let selectedTab = 'current';
  const dayPageSize = 50;
  let dayLimit = dayPageSize;
  let progressView;
  let lease;
  let routeRequest;
  const progressEnabled = typeof dispatchProgress !== 'undefined' && Boolean(byId('dispatchLoadDetail'));
  const ratePhoto = byId('dispatchRatePhoto');
  const ratePhotoStatus = byId('dispatchRatePhotoStatus');
  const loadedMiles = form.elements.loadedMiles;
  const routeStatus = byId('dispatchRouteMilesStatus');
  const loadDriverFilter = byId('dispatchLoadDriverFilter');
  const militaryTime = value => progressEnabled ? dispatchProgress.time(value) : value;
  const militaryPattern = '(?:[01][0-9]|2[0-3]):?[0-5][0-9]';
  hazmatReference.watch(form.elements.commodity);
  hazmatReference.watch(stopInfoForm.elements.commodity);

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(label, action) {
    const node = element('button', label, 'outline');
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function validationFeedback(target, message) {
    const reported = new Set();
    let pending = false;
    const show = text => {
      message.textContent = text;
      message.classList.toggle('hidden', !text);
    };
    const update = () => {
      for (const control of reported) if (!target.contains(control) || !control.willValidate || control.validity.valid) reported.delete(control);
      target.classList.toggle('dispatch-validation-active', reported.size > 0);
      const problems = [...reported].map(control => {
        const label = control.labels?.[0];
        const name = label?.querySelector('span')?.textContent || label?.textContent || control.name;
        const stop = control.closest('[data-stop-id]')?.querySelector('legend')?.textContent;
        const reason = control.validity.valueMissing
          ? control.name === 'driver1' && !state?.drivers.length ? 'Add a driver in the Drivers tab first.' : 'Required.'
          : control.validationMessage;
        return [stop, name, reason].filter(Boolean).join(' · ');
      });
      show(problems.join('\n'));
    };
    const schedule = () => {
      if (pending) return;
      pending = true;
      queueMicrotask(() => { pending = false; update(); });
    };
    target.addEventListener('invalid', event => {
      for (let panel = event.target.closest('details'); panel; panel = panel.parentElement.closest('details')) panel.open = true;
      reported.add(event.target);
      schedule();
    }, true);
    target.addEventListener('input', schedule);
    target.addEventListener('reset', () => { reported.clear(); update(); });
    return show;
  }

  const showLoadIssue = validationFeedback(form, byId('dispatchSubmitFeedback'));
  const showLocationIssue = validationFeedback(locationForm, byId('dispatchLocationIssues'));

  function savedLocation(name) {
    return state?.locations?.find(location => location.name.toLowerCase() === name.trim().toLowerCase());
  }

  function useSavedLocation(field, apply) {
    field.setAttribute('list', 'dispatchLocationNames');
    function use(location) {
      field.value = location.name;
      apply(location);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    field.addEventListener('change', () => {
      const location = savedLocation(field.value);
      if (location) use(location);
    });
    return use;
  }

  function matchLocations(query) {
    const terms = query.trim().toLowerCase().split(/\s+/);
    return (state?.locations || []).filter(location => {
      const text = locationRequired.map(key => location[key]).join(' ').toLowerCase();
      return terms.every(term => text.includes(term));
    });
  }

  function paintLocationPicker() {
    if (!locationPicker.open) return;
    const locations = matchLocations(locationQuery.value);
    byId('dispatchSavedLocationChoices').replaceChildren(...locations.slice(0, 40).map(location => {
      const label = [location.name, location.address, location.city + ', ' + location.state + ' ' + location.zip].join(' · ');
      return button(label, () => {
        const apply = chooseSavedLocation;
        locationPicker.close();
        apply?.(location);
      });
    }));
    byId('dispatchSavedLocationPickerStatus').textContent = state?.locationsPending ? 'Loading saved locations…'
      : state?.locationReadError ? 'Could not load saved locations.'
      : locations.length > 40 ? 'Search to narrow the list.'
      : locations.length ? '' : 'No matching saved locations.';
  }

  function pickLocation(apply) {
    if (!editorCanLookupZip() || locationPicker.open) return;
    chooseSavedLocation = apply;
    locationQuery.value = '';
    locationPicker.showModal();
    paintLocationPicker();
    locationQuery.focus();
    if (state.locationReadError) void readLocations(state);
  }

  locationQuery.addEventListener('input', paintLocationPicker);
  byId('dispatchSavedLocationPickerClose').addEventListener('click', () => locationPicker.close());
  locationPicker.addEventListener('close', () => {
    if (!locationPicker.open) chooseSavedLocation = null;
  });

  async function lookupAddressZip(key, address) {
    const scope = state;
    const cache = scope.zipCodes ??= new Map();
    if (cache.has(key)) return cache.get(key);
    const {data,error} = await scope.client.functions.invoke('dispatch-address-zip',{
      body:{fleetId:scope.fleetId,...address}
    });
    if (error) throw error;
    const zip = typeof data?.zip === 'string' && /^\d{5}$/.test(data.zip) ? data.zip : null;
    if (cache.size >= 150) cache.delete(cache.keys().next().value);
    cache.set(key,zip);
    return zip;
  }

  function bindAddressZip(getField,status,allowed) {
    return dispatchZipLookup.bind({street:getField('address'),city:getField('city'),state:getField('state'),
      zip:getField('zip'),status,allowed,lookup:lookupAddressZip});
  }

  const locationZipLookup = bindAddressZip(key => locationForm.elements.namedItem(key),byId('dispatchLocationZipStatus'),
    () => Boolean(state?.access.dispatch && !state.locationSaving));
  const editorCanLookupZip = () => Boolean(state?.access.dispatch && edit && !byId('dispatchLoadFields').disabled);
  const relayZipLookup = bindAddressZip(key => form.elements.namedItem(relayAddressFields[key]),
    byId('dispatchRelayZipStatus'),editorCanLookupZip);

  function updateEditorZips() {
    relayZipLookup.update();
    for (const container of Object.values(stops)) {
      for (const group of container.children) stopZipLookups.get(group)?.update();
    }
  }

  function resetEditorZips() {
    relayZipLookup.reset();
    for (const container of Object.values(stops)) {
      for (const group of container.children) stopZipLookups.get(group)?.reset();
    }
  }

  function paintLocations() {
    const locations = state?.locations || [];
    byId('dispatchLocationNames').replaceChildren(...locations.map(location => new Option(location.address, location.name)));
    const query = byId('dispatchLocationSearch').value.trim();
    const matches = matchLocations(query);
    byId('dispatchLocationList').replaceChildren(...matches.map(location => {
      const row = element('tr');
      const name = element('th', location.name);
      name.scope = 'row';
      row.append(name, element('td', locationAddress(location)), element('td', location.gate_code || '—'));
      const actions = element('div', '', 'dispatch-actions');
      if (state?.access.messages) {
        const send = button('Send to Driver', () => void openLocationMessage(location));
        send.setAttribute('aria-label', 'Send ' + location.name + ' to driver');
        actions.append(send);
      }
      const edit = button('Edit', () => editLocation(location, true));
      const remove = button('Remove', () => void removeLocation(location, remove));
      edit.setAttribute('aria-label', 'Edit ' + location.name);
      remove.setAttribute('aria-label', 'Remove ' + location.name);
      actions.append(edit, remove);
      const cell = element('td');
      cell.append(actions);
      row.append(cell);
      return row;
    }));
    byId('dispatchLocationStatus').textContent = state?.locationReadError
      ? 'Could not load saved locations. Try refreshing.'
      : state?.locationsPending ? 'Loading saved locations…'
      : matches.length ? '' : query ? 'No matching locations.' : 'No saved locations yet.';
    byId('dispatchLocationRefresh').disabled = Boolean(state?.locationsPending);
    paintLocationPicker();
  }

  function locationAddress(location) {
    return location.address + ', ' + location.city + ', ' + location.state + ' ' + location.zip;
  }

  function currentLocationMessage(draft) {
    return locationMessageDraft === draft && state === draft.scope && currentUser?.id === draft.userId && locationMessage.open;
  }

  function clearLocationMessage() {
    locationMessageDraft = null;
    byId('dispatchLocationMessagePreview').textContent = '';
    locationRecipient.replaceChildren();
    byId('dispatchLocationMessageNoteDetails').open = false;
    locationNote.value = '';
    locationNote.disabled = cancelLocationMessage.disabled = false;
  }

  async function openLocationMessage(location) {
    const scope = state;
    if (!scope?.access.dispatch || !scope.access.messages || !currentUser || locationMessage.open) return;
    clearLocationMessage();
    const body = [location.name, locationAddress(location), location.gate_code && 'Gate code: ' + location.gate_code]
      .filter(Boolean).join('\n');
    const draft = { scope, userId: currentUser.id, body, messageIds: new Map(), sending: false };
    locationMessageDraft = draft;
    byId('dispatchLocationMessagePreview').textContent = body;
    locationRecipient.replaceChildren(new Option('Choose a driver', ''));
    locationRecipient.disabled = sendLocationMessage.disabled = true;
    locationMessageStatus.textContent = 'Loading drivers…';
    locationMessage.showModal();
    try {
      const drivers = await companyMessaging.dispatchRecipients(scope.fleetId);
      if (!currentLocationMessage(draft)) return;
      locationRecipient.append(...drivers.map(driver => new Option(driver.name, driver.profile_id)));
      locationRecipient.disabled = !drivers.length;
      locationMessageStatus.textContent = drivers.length ? '' : 'No linked Company Drivers are available.';
    } catch {
      if (currentLocationMessage(draft)) locationMessageStatus.textContent = 'Could not load drivers. Close and try again.';
    }
  }

  locationRecipient.addEventListener('change', () => {
    sendLocationMessage.disabled = !locationRecipient.value;
  });
  cancelLocationMessage.addEventListener('click', () => locationMessage.close());
  locationMessage.addEventListener('cancel', event => {
    if (locationMessageDraft?.sending) event.preventDefault();
  });
  locationMessage.addEventListener('close', () => {
    if (!locationMessage.open) clearLocationMessage();
  });
  byId('dispatchLocationMessageForm').addEventListener('submit', async event => {
    event.preventDefault();
    const draft = locationMessageDraft;
    const recipient = locationRecipient.value;
    if (!draft || !currentLocationMessage(draft) || !recipient || draft.sending) return;
    const note = locationNote.value.trim();
    const body = note ? draft.body + '\n\nNote: ' + note : draft.body;
    const messageKey = JSON.stringify([recipient, body]);
    draft.sending = true;
    locationNote.disabled = locationRecipient.disabled = sendLocationMessage.disabled = cancelLocationMessage.disabled = true;
    locationMessageStatus.textContent = 'Sending…';
    if (!draft.messageIds.has(messageKey)) draft.messageIds.set(messageKey, crypto.randomUUID());
    try {
      await companyMessaging.sendDispatchMessage(
        draft.scope.fleetId, recipient, body, draft.messageIds.get(messageKey), () => currentLocationMessage(draft)
      );
      if (!currentLocationMessage(draft)) return;
      locationMessage.close();
      showToast('Location sent to driver.');
    } catch (error) {
      if (currentLocationMessage(draft)) locationMessageStatus.textContent = error.code === '42501'
        ? 'This driver is unavailable for Dispatch messages.' : 'Could not send the message. Try again.';
    } finally {
      if (currentLocationMessage(draft)) {
        draft.sending = false;
        locationNote.disabled = locationRecipient.disabled = sendLocationMessage.disabled = cancelLocationMessage.disabled = false;
      }
    }
  });

  async function readLocations(scope) {
    if (!scope.access.dispatch || scope.locationsPending) return;
    scope.locationsPending = true;
    scope.locationReadError = false;
    byId('dispatchLocationRefresh').disabled = true;
    const version = scope.locationVersion;
    try {
      const locations = await readRecords(scope, locationTable, 'name', true);
      if (state === scope && scope.locationVersion === version) scope.locations = locations;
    } catch {
      if (state === scope) scope.locationReadError = true;
    } finally {
      scope.locationsPending = false;
      if (state === scope) paintLocations();
    }
  }

  function editLocation(location = null, open = false) {
    if (!state || state.locationSaving) return;
    state.locationEdit = location;
    locationZipLookup.reset();
    locationForm.reset();
    showLocationIssue('');
    if (location) for (const field of [...locationRequired, 'gate_code', 'wait_alert_hours']) {
      locationForm.elements.namedItem(field).value = location[field] ?? '';
    }
    byId('dispatchLocationHeading').textContent = location ? 'Edit location' : 'Add a location';
    locationForm.classList.toggle('hidden', !open);
    byId('dispatchLocationAdd').setAttribute('aria-expanded', String(open));
    if (open) byId('dispatchLocationName').focus();
    else if (selectedTab === 'locations') byId('dispatchLocationAdd').focus();
  }

  async function saveLocation(event) {
    event.preventDefault();
    const scope = state;
    if (!scope?.access.dispatch || scope.locationSaving) return;
    const location = scope.locationEdit;
    const value = Object.fromEntries([...new FormData(locationForm)].map(([key, part]) => [key, part.trim()]));
    if (locationRequired.some(field => !value[field])) {
      showLocationIssue('Enter the location name, street address, city, state, and ZIP.');
      return;
    }
    value.state = value.state.toUpperCase();
    value.wait_alert_hours = value.wait_alert_hours === '' ? null : Number(value.wait_alert_hours);
    value.gate_code ||= null;
    const table = scope.client.from(locationTable);
    const save = byId('dispatchLocationSave');
    scope.locationSaving = save.disabled = byId('dispatchLocationCancel').disabled = true;
    showLocationIssue('');
    try {
      const result = location
        ? await table.update(value).eq('fleet_id', scope.fleetId).eq('id', location.id).select().single()
        : await table.insert({ ...value, fleet_id: scope.fleetId }).select().single();
      if (state !== scope) return;
      if (result.error) throw result.error;
      scope.locationVersion++;
      scope.locations = [...scope.locations.filter(row => row.id !== result.data.id), result.data]
        .sort((a, b) => a.name.localeCompare(b.name));
      scope.locationSaving = false;
      editLocation();
      paintLocations();
      showToast('Location saved.');
    } catch (error) {
      if (state === scope) showLocationIssue(error.code === '23505' ? 'That name is already saved. Edit the existing location or use a different name.'
        : 'Could not save the location. Try again.');
    } finally {
      scope.locationSaving = false;
      if (state === scope) save.disabled = byId('dispatchLocationCancel').disabled = false;
    }
  }

  async function removeLocation(location, control) {
    const scope = state;
    if (!scope?.access.dispatch || scope.locationSaving || control.disabled) return;
    if (!window.confirm('Remove ' + location.name + ' from Saved Locations?')) return;
    control.disabled = true;
    try {
      const { error } = await scope.client.from(locationTable).delete()
        .eq('fleet_id', scope.fleetId).eq('id', location.id).select('id').single();
      if (state !== scope) return;
      if (error) throw error;
      scope.locationVersion++;
      scope.locations = scope.locations.filter(row => row.id !== location.id);
      if (scope.locationEdit?.id === location.id) editLocation();
      paintLocations();
      showToast('Location removed.');
    } catch {
      if (state === scope) showToast('Could not remove the location. Refresh and try again.');
    } finally {
      control.disabled = false;
    }
  }

  locationForm.addEventListener('submit', saveLocation);
  byId('dispatchLocationAdd').addEventListener('click', () => editLocation(null, true));
  byId('dispatchLocationCancel').addEventListener('click', () => editLocation());
  byId('dispatchLocationSearch').addEventListener('input', paintLocations);
  byId('dispatchLocationRefresh').addEventListener('click', () => { if (state) void readLocations(state); });

  function availableTabs() {
    if (!state) return [];
    return tabs.filter(node => {
      const tab = node.dataset.dispatchTab;
      return state.access[['drivers', 'equipment', 'processing'].includes(tab) ? tab : 'dispatch'];
    });
  }

  function editorVisible() {
    return !byId('dispatch-panel-create').classList.contains('hidden');
  }

  function selectTab(tab, focus = false, view = 'list') {
    const available = availableTabs();
    if (!available.some(node => node.dataset.dispatchTab === tab)) tab = available[0]?.dataset.dispatchTab;
    if (!tab) return;
    selectedTab = tab;
    const showEditor = view === 'edit' || (view === 'list' && tab === 'create');
    if (view !== 'detail') {
      progressView?.close();
      watchLoad(showEditor ? edit?.row?.id : null);
    }
    for (const node of tabs) {
      const name = node.dataset.dispatchTab;
      const selected = name === tab;
      const panel = 'dispatch-panel-' + name;
      node.classList.toggle('hidden', !available.includes(node));
      node.setAttribute('aria-selected', String(selected));
      node.setAttribute('aria-controls', selected && showEditor ? 'dispatch-panel-create' : panel);
      node.tabIndex = selected ? 0 : -1;
      toggle(panel, selected && view === 'list');
      if (selected && focus) node.focus();
    }
    syncFleetAdminNav();
    toggle('dispatch-panel-create', showEditor);
    toggle('dispatchLoadDriverFilterField', view === 'list' && tab === 'current');
    byId('dispatch-panel-create').setAttribute('aria-labelledby', 'dispatch-tab-' + (showEditor ? tab : 'create'));
    byId('dispatchWorkspace').dataset.board = String(tab === 'current' && view === 'list');
    if (view === 'list' && tab === 'processing') void fleetBolPayments.openInDispatch(state.fleetId);
    else if (typeof fleetBolPayments !== 'undefined') fleetBolPayments.pageChanged();
    if (view === 'list' && (tab === 'current' || tab === 'day')) paintLoads();
    if (view === 'list' && tab === 'history') {
      paintHistory();
      if (byId('dispatchHistoryFilter').value === 'saved') void readSavedLoads(state);
    }
    if (view === 'list' && tab === 'drivers') paintDrivers();
    if (view === 'list' && tab === 'saved') void readSavedLoads(state);
    if (tab === 'equipment' && view === 'list') {
      const { fleetId, drivers, access } = state;
      void fleetEquipment.open(fleetId, drivers, access.dispatch, access.maintenance);
    }
    if (tab === 'activity' && view === 'list') {
      paintDriverUpdates();
      void driverLoadWorkflow.refreshOffice(false, true);
    }
    if (showEditor || tab === 'activity' || tab === 'locations') {
      void readLocations(state);
      if (showEditor) updateEditorZips();
      if (tab === 'locations') paintLocations();
    }
  }

  function navigateTab(tab, focus = false) {
    if (tab === 'create' && (edit?.row || edit?.contractId)) {
      if (!canOpenLoad()) return;
      installEditor();
    }
    selectTab(tab, focus);
  }

  byId('dispatchTabs').addEventListener('keydown', event => {
    const available = availableTabs();
    const index = available.indexOf(event.target);
    if (index < 0) return;
    const landing = {
      ArrowLeft: (index + available.length - 1) % available.length,
      ArrowRight: (index + 1) % available.length,
      Home: 0,
      End: available.length - 1
    }[event.key];
    if (landing === undefined) return;
    event.preventDefault();
    navigateTab(available[landing].dataset.dispatchTab, true);
  });
  for (const node of tabs) node.addEventListener('click', () => navigateTab(node.dataset.dispatchTab));

  function proLabel(number) {
    const load = state?.loads.find(item => String(item.pro_number) === String(number));
    return (load?.return_of ? 'B-' : 'A-') + number;
  }

  function cityState(stop) {
    return [stop?.city, stop?.state].filter(Boolean).join(', ');
  }

  function route(load) {
    const { pickups, receivers } = load.details;
    return [cityState(pickups?.[0]), cityState(receivers?.at(-1))].filter(Boolean).join(' → ');
  }

  function loadBols(load) {
    const reported = Object.values(load.progress?.stops || {}).map(stop => stop.driverReport?.bol);
    return [...new Set([load.details.bolNumber, ...reported].filter(Boolean).map(String))].join(' / ');
  }

  function displayedDriverIds(load) {
    if (load.status === 'current' && load.progress?.relay?.droppedAt) {
      const driver = load.progress.relay.departedAt ? dispatchProgress.relayDriverId(load)
        : load.progress.yardPickedUpAt ? load.second_driver_id : null;
      return [driver].filter(Boolean);
    }
    return [load.driver_id, load.second_driver_id].filter(Boolean);
  }

  function assignmentDriverIds(load) {
    const active = displayedDriverIds(load);
    const relay = load.progress?.relay;
    if (load.status === 'completed') return [...active,relay?.dropDriverId,relay?.departDriverId,relay?.resumeDriverId].filter(Boolean);
    if (progressEnabled && !active.length && relay?.droppedAt) active.push(dispatchProgress.relayDriverId(load));
    return active.filter(id => id && load.progress?.driverResponses?.[id]?.decision !== 'rejected');
  }

  function showDriverLoads(driver) {
    if (!state?.access.dispatch || !driver?.id) return;
    state.loadDriver = driver.id;
    byId('dispatchLoadSearch').value = '';
    byId('dispatchWatchedOnly').checked = false;
    const watch = byId('dispatchSelectWatched');
    watch.setAttribute('aria-pressed','false');
    watch.textContent = 'Select watched loads';
    if (fleetSection === 'drivers') void showFleetSection('dispatch');
    else selectTab('current');
    loadDriverFilter.focus();
  }

  function paintLoadDriverFilter() {
    const driver = state.drivers.find(row => row.id === state.loadDriver);
    if (!driver && state.loaded) state.loadDriver = '';
    const choices = [['','All drivers'],...state.drivers.map(row => [row.id,row.name + (row.link_active === false ? ' (unlinked)' : '')])];
    if (choices.length !== loadDriverFilter.options.length || choices.some(([id,name],index) =>
      loadDriverFilter.options[index].value !== id || loadDriverFilter.options[index].text !== name)) {
      loadDriverFilter.replaceChildren(...choices.map(([id,name]) => new Option(name,id)));
    }
    loadDriverFilter.value = driver?.id || '';
    return driver;
  }

  function loadDrivers(load) {
    return displayedDriverIds(load)
      .map(id => state.drivers.find(driver => driver.id === id)?.name)
      .filter(Boolean).join(' / ');
  }

  function relayDriverChoices(load) {
    const dropDriver = load.progress?.relay?.dropDriverId;
    const scheduled = dispatchProgress.relayDriverId(load);
    return (state?.drivers || []).filter(driver =>
      (driver.id !== load.driver_id || driver.id === dropDriver) &&
      (driver.link_active !== false || driver.id === scheduled))
      .map(driver => ({ id: driver.id, name: driver.name + (driver.link_active === false ? ' (unlinked)'
        : driver.id === load.driver_id ? ' (resume load)' : '') }));
  }

  function unassignedDriver(tag = 'span') {
    const marker = element(tag, '', 'dispatch-unassigned-driver');
    marker.title = 'No driver currently attached';
    marker.append(element('span', marker.title, 'dispatch-unassigned-text'));
    return marker;
  }

  function loadContactKey(load) {
    return [load.id, load.driver_id, load.second_driver_id].join(':');
  }

  function loadDriverContacts(load) {
    const contacts = state?.loadContacts?.key === loadContactKey(load) ? state.loadContacts.drivers : null;
    return [load.driver_id, load.second_driver_id].flatMap((id, index) => {
      if (!id) return [];
      const phone = String(contacts?.get(id)?.phone ?? '').trim();
      const [, prefix = '', digits = ''] = phone.match(/^(\+?)([\d\s().-]+)/) || [];
      const number = digits.replace(/\D/g, '');
      return [{
        id, name: state?.drivers.find(driver => driver.id === id)?.name || 'Driver ' + (index + 1),
        phone, dial: number ? prefix + number : '',
        canMessage: state?.access.messages && contacts?.get(id)?.can_message === true
      }];
    });
  }

  async function readLoadContacts(load) {
    const scope = state;
    if (!scope?.access.dispatch || !load || (!load.driver_id && !load.second_driver_id)) return;
    const key = loadContactKey(load);
    if (scope.contactRequest?.key === key) return;
    const pending = { key };
    scope.contactRequest = pending;
    try {
      const { data, error } = await scope.client.rpc('dispatch_load_driver_contacts', { target_load: load.id });
      const current = getLoad(progressView?.id());
      if (error || state !== scope || scope.contactRequest !== pending || !current || loadContactKey(current) !== key) return;
      scope.loadContacts = { key, drivers: new Map(data.map(driver => [driver.driver_id, driver])) };
      progressView.paint();
    } catch {
      // Keep the load available when a contact lookup is temporarily unavailable.
    } finally {
      if (scope.contactRequest === pending) scope.contactRequest = null;
    }
  }

  function messageDriver(driver) {
    if (driver.canMessage) void companyMessaging.openDriver({ dispatchId: driver.id, channel: 'dispatch' });
    else if (driver.dial) window.location.href = 'sms:' + driver.dial;
  }

  function deliverySchedule(load) {
    const stop = load.details.receivers?.[0];
    if (!stop) return '';
    const location = cityState(stop);
    const zone = zones.find(([value]) => value === stop.zone)?.[1];
    const schedule = [stop.date, militaryTime(stop.from), zone].filter(Boolean).join(' ');
    return [location && 'Delivery: ' + location, schedule].filter(Boolean).join(' · ');
  }

  function matchesLoad(load, search) {
    const words = [proLabel(load.pro_number), loadDrivers(load), getRouteNumber(load), load.details.pickupNumber];
    for (const stop of [...(load.details.pickups || []), ...(load.details.receivers || [])]) {
      words.push(stop.company, stop.address, cityState(stop), stop.zip);
    }
    return words.join(' ').toLowerCase().includes(search);
  }

  function showWatchButton(control, load) {
    const watching = state.watchedLoads.has(load.id);
    control.textContent = watching ? 'Watching' : 'Watch load';
    control.setAttribute('aria-label', 'Watch ' + proLabel(load.pro_number));
    control.setAttribute('aria-pressed', String(watching));
  }

  function toggleWatch(load, control) {
    if (!state?.access.dispatch || !load) return;
    const { watchedLoads, watchKey } = state;
    if (!watchedLoads.delete(load.id)) watchedLoads.add(load.id);
    try { localStorage.setItem(watchKey, JSON.stringify([...watchedLoads])); } catch {}
    const restoreFocus = document.activeElement === control && control.dataset.watchLoad;
    paintLoads();
    paintDriverUpdates();
    if (restoreFocus) {
      const next = [...byId('dispatchCurrentList').querySelectorAll('[data-watch-load]')]
        .find(button => button.dataset.watchLoad === load.id);
      (next || byId('dispatchWatchedOnly')).focus({ preventScroll: true });
    }
  }

  function boardCard(load, board, choosing) {
    const pro = proLabel(load.pro_number);
    const open = () => viewLoad(load, 'current');
    if (board.column === 'transit') {
      const row = button(pro, () => choosing ? toggleWatch(load, row) : open());
      if (choosing) {
        row.dataset.watchLoad = load.id;
        row.classList.add('dispatch-watch-button');
        row.setAttribute('aria-pressed', String(state.watchedLoads.has(load.id)));
        row.setAttribute('aria-label', 'Watch ' + pro);
      }
      return row;
    }

    const { issues, pending, next, final, atRelay, canReviewDeparture } = board;
    const row = element('article', '', 'dispatch-load-row dispatch-board-card');
    row.dataset.boardLoad = load.id;
    row.dataset.updated = String(state.updates.has(load.id));
    if (issues.length) row.dataset.issue = issues[0].kind;
    if (pending || final) row.classList.add('dispatch-board-review');
    const heading = element('div', '', 'dispatch-board-heading');
    heading.append(element('strong', pro));
    const details = [loadDrivers(load), getRouteNumber(load) && 'Route ' + getRouteNumber(load)].filter(Boolean).join(' · ');
    if (details) heading.append(element('p', details));
    row.append(heading);
    for (const issue of issues) {
      row.append(issueBadge(issue));
      if (issue.details) row.append(element('p', issue.details));
    }
    const displayedStops = new Set([issues.find(issue => issue.stop)?.stop || pending || next]);
    if (canReviewDeparture && pending) displayedStops.add(pending);
    for (const stop of displayedStops) {
      if (!stop) continue;
      const kind = (stop.kind === 'pickup' ? 'Pickup' : 'Delivery') + ' ' + (stop.index + 1);
      row.append(element('p', [kind, stop.company].filter(Boolean).join(' · ')));
      if (stop.progress.arrivalAt) row.append(element('p', 'Arrived ' + dispatchProgress.recordedTime(stop.progress.arrivalAt, stop.zone)));
      if (!stop.progress.completedAt && stop.progress.arrivalAt && !issues.some(issue => issue.kind === 'hold')) {
        const deadline = dispatchProgress.facilityDeadline(stop);
        if (Number.isFinite(deadline)) row.append(element('p', 'Wait alert ' + dispatchProgress.recordedTime(deadline, stop.zone)));
      }
      if (stop === pending) {
        const report = stop.progress.driverReport;
        row.append(element('p', 'Departed ' + dispatchProgress.recordedTime(stop.progress.completedAt, stop.zone)));
        const freight = dispatchProgress.reportedFreight(report);
        if (freight) row.append(element('p', freight));
        if (report.document || report.documents?.length) row.append(element('p', 'Paperwork attached'));
        else if (stop.kind === 'pickup') row.append(element('p', 'Signed BOL missing', 'dispatch-document-missing'));
      }
    }
    if (atRelay) row.append(element('p', 'At relay'));
    else if (final) row.append(element('p', 'All stops complete'));
    const actions = element('div', '', 'dispatch-actions');
    actions.append(button('Open', open));
    if (choosing) {
      const watch = button('', () => toggleWatch(load, watch));
      watch.dataset.watchLoad = load.id;
      watch.classList.add('dispatch-watch-button');
      showWatchButton(watch, load);
      actions.append(watch);
    } else if (canReviewDeparture) {
      const review = button(final ? 'Accept and complete' : 'Accept departure', () => void acceptBoardDeparture(load));
      review.className = 'primary-btn';
      review.disabled = state.boardReviews.has(load.id);
      actions.append(review);
    }
    row.append(actions);
    return row;
  }

  function issueBadge(issue) {
    const tag = element('span', issue.title, 'dispatch-status');
    tag.dataset.tone = issue.kind;
    return tag;
  }

  function paintBoard(matching) {
    const selection = byId('dispatchSelectWatched');
    const choosing = selection.getAttribute('aria-pressed') === 'true';
    const lanes = { transit: [], working: [], issues: [] };
    for (const load of matching) {
      const board = dispatchProgress.boardState(load);
      lanes[board.column].push(boardCard(load, board, choosing));
    }
    for (const [column, host, empty] of [['transit', 'dispatchTransitList', 'No loads in transit.'],
      ['working', 'dispatchWorkingList', 'No stops in process.'], ['issues', 'dispatchIssueList', 'No active issues.']]) {
      const rows = lanes[column];
      byId(host).replaceChildren(...(rows.length ? rows : [element('p', state.loaded ? empty : 'Loading…', 'muted')]));
    }
  }

  function checkWatchedHolds() {
    if (!state?.loaded || !state.access.dispatch || !visible()) return;
    const holds = state.loads.filter(load => load.status === 'current' && state.watchedLoads.has(load.id)).flatMap(load => {
      const issue = dispatchProgress.boardState(load).issues.find(issue => issue.kind === 'hold');
      return issue ? [{ load, ...issue, key:load.id + ':' + issue.stop.key }] : [];
    });
    const previous = state.watchedHolds;
    state.watchedHolds = new Set(holds.map(hold => hold.key));
    if (previous) announceDriverUpdates(holds.filter(hold => !previous.has(hold.key)).map(hold => ({ ...hold, time:hold.start })));
  }

  function selectedDayWindow() {
    const date = byId('dispatchDayDate');
    const zone = preferredZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const today = todayForZone(zone);
    const earliest = new Date(today + 'T00:00:00Z');
    earliest.setUTCDate(earliest.getUTCDate() - 13);
    date.min = earliest.toISOString().slice(0, 10);
    date.max = today;
    if (date.value && (date.value < date.min || date.value > date.max)) date.value = '';
    return dispatchProgress.historyWindow(date.value || date.min, date.value || date.max, zone);
  }

  function dispatchHistoryRoute(load) {
    return String(getRouteNumber(load)).trim();
  }

  function dispatchFilterChoices(values) {
    return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  function paintDayRoutes(loads) {
    const select = byId('dispatchDayRoute');
    const selected = select.value;
    const routes = dispatchFilterChoices(loads.map(dispatchHistoryRoute));
    if (routes.length + 1 !== select.options.length ||
      routes.some((routeNumber, index) => select.options[index + 1].value !== routeNumber)) {
      select.replaceChildren(new Option('Select a route', ''), ...routes.map(routeNumber => new Option(routeNumber, routeNumber)));
      select.value = routes.includes(selected) ? selected : '';
    }
    select.disabled = routes.length === 0;
    return select.value;
  }

  function paintDay() {
    if (!state?.access.dispatch || byId('dispatch-panel-day').classList.contains('hidden')) return;
    const filter = byId('dispatchDayFilter').value;
    toggle('dispatchDayDateField', filter === 'recent');
    toggle('dispatchDayRouteField', filter === 'route');
    const loads = state.loads.filter(load => ['current', 'completed'].includes(load.status));
    const routeNumber = filter === 'route' ? paintDayRoutes(loads) : '';
    const candidates = filter === 'route' ? loads.filter(load => routeNumber && dispatchHistoryRoute(load) === routeNumber) : loads;
    const period = filter === 'recent' ? selectedDayWindow() : null;
    const chosenDate = byId('dispatchDayDate').value;
    toggle('dispatchDayClearDate', filter === 'recent' && Boolean(chosenDate));
    const now = Date.now();
    const rows = candidates.map(load => ({ load, day: dispatchProgress.historySummary(load, period, now) }))
      .filter(({ day }) => day && (filter !== 'issues' || day.issues.length));
    if (filter === 'recent') rows.sort((a, b) => Number(Boolean(b.day.issues.length)) - Number(Boolean(a.day.issues.length)));
    byId('dispatchDayList').replaceChildren(...rows.slice(0, dayLimit).map(({ load, day }) => {
      const row = element('article', '', 'dispatch-load-row dispatch-day-row');
      const info = element('div');
      const number = dispatchHistoryRoute(load);
      info.append(element('strong', proLabel(load.pro_number)), element('p',
        [number && 'Route ' + number, loadDrivers(load), route(load)].filter(Boolean).join(' · ')));
      const flags = element('div', '', 'dispatch-day-flags');
      if (day.issues.length) {
        row.dataset.issue = day.issues[0].kind;
        const unique = new Map(day.issues.map(issue => [issue.title, issue]));
        for (const issue of unique.values()) flags.append(issueBadge(issue));
      } else {
        row.dataset.issue = 'smooth';
        flags.append(issueBadge({ kind: 'smooth', title: 'No issues recorded' }));
      }
      info.append(flags);
      row.append(info, button('View', () => viewLoad(load, 'day')));
      return row;
    }));
    toggle('dispatchDayMore', rows.length > dayLimit);
    const empty = {
      recent: chosenDate ? 'No loads recorded for this day.' : 'No loads recorded in the past 14 days.',
      issues: 'No loads with recorded issues.',
      route: routeNumber ? 'No loads found for this route.' : byId('dispatchDayRoute').disabled ? 'No loads have a route number.' : 'Select a route to see its loads.'
    };
    byId('dispatchDayEmpty').textContent = rows.length ? '' : state.loaded ? empty[filter] : 'Loading loads…';
  }

  function loadRow(load, actionLabel, action) {
    const row = element('article', '', 'dispatch-load-row');
    const info = element('div');
    info.append(element('strong', proLabel(load.pro_number)));
    const number = getRouteNumber(load);
    const label = [number && 'Route ' + number, route(load), loadDrivers(load)].filter(Boolean).join(' · ');
    if (label) info.append(element('p', label));
    const { commodity, commodityOther, weightLbs, equipmentType, equipmentTypeOther, trailerDrop, trailerPickup } = load.details;
    const weight = Number(weightLbs);
    const freight = [
      commodity === 'Other' ? commodityOther || commodity : commodity,
      Number.isFinite(weight) && weight > 0 ? weight.toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' lb' : '',
      equipmentType === 'Other' ? equipmentTypeOther || equipmentType : equipmentType,
      trailerDrop === 'yes' ? 'Trailer Drop' : '',
      trailerPickup === 'yes' ? 'Trailer Pickup' : ''
    ].filter(Boolean).join(' · ');
    if (freight) info.append(element('p', freight));
    const schedule = deliverySchedule(load);
    if (schedule) info.append(element('p', schedule));
    const actions = element('div', '', 'dispatch-actions');
    actions.append(button(actionLabel, action));
    row.append(info, actions);
    return row;
  }

  function redispatchSetup(load) {
    const original = load.details;
    const runFields = new Set(['pickupNumber', 'brokerLoadNumber', 'relayDate']);
    const details = Object.fromEntries([...formDetails, 'routeMilesZips', 'truckFromDriver', 'trailerFromDriver']
      .filter(key => !runFields.has(key) && Object.hasOwn(original, key)).map(key => [key, original[key]]));
    if (original.commodity === 'Other' && original.commodityOther) details.commodity = original.commodityOther;
    details.routeNumber = getRouteNumber(load);
    for (const key of ['pickups', 'receivers']) {
      details[key] = (original[key] || []).map(stop => ({ ...stop, date: '' }));
    }
    return { details, driver_id: load.driver_id, second_driver_id: load.second_driver_id };
  }

  async function readSavedLoads(scope) {
    if (!scope?.access.dispatch) return;
    const request = {};
    scope.savedLoadsRequest = request;
    scope.savedLoadsError = false;
    const status = byId('dispatchSavedLoadStatus');
    const list = byId('dispatchSavedLoadList');
    if (!list.childElementCount) status.textContent = 'Loading saved loads…';
    try {
      const [loads, groups] = await Promise.all([
        readRecords(scope, savedLoadTable, 'name', true),
        readRecords(scope, savedLoadTabsTable, 'name', true)
      ]);
      if (state !== scope || scope.savedLoadsRequest !== request) return;
      scope.savedLoads = loads;
      scope.savedLoadGroups = groups;
      paintSavedLoads(scope);
    } catch {
      if (state === scope && scope.savedLoadsRequest === request) {
        scope.savedLoadsError = true;
        status.textContent = 'Could not load saved loads. Select Saved Loads to retry.';
      }
    } finally {
      if (state === scope && scope.savedLoadsRequest === request && byId('dispatchHistoryFilter').value === 'saved') paintHistory();
    }
  }

  function paintSavedLoads(scope, focus = false) {
    const groups = scope.savedLoadGroups;
    const tabs = [{id:'all',name:'All'},{id:'unsorted',name:'Unsorted'},...groups];
    if (!tabs.some(tab => tab.id === scope.savedLoadTab)) scope.savedLoadTab = 'all';
    const selected = scope.savedLoadTab;
    const loads = scope.savedLoads.filter(load => selected === 'all' || (load.saved_tab_id || 'unsorted') === selected);
    const nav = byId('dispatchSavedLoadTabs');
    nav.replaceChildren(...tabs.map(tab => {
      const control = button(tab.name,() => {
        scope.savedLoadTab = tab.id;
        paintSavedLoads(scope,true);
      });
      control.setAttribute('aria-pressed',String(selected === tab.id));
      return control;
    }));
    if (focus) nav.querySelector('[aria-pressed="true"]').focus();
    const custom = groups.some(tab => tab.id === selected);
    toggle('dispatchSavedLoadRenameTab',custom);
    toggle('dispatchSavedLoadRemoveTab',custom);
    byId('dispatchSavedLoadAddTab').disabled = false;
    byId('dispatchSavedLoadStatus').textContent = loads.length ? '' : selected === 'all'
      ? 'No saved loads yet. Open a load and choose Save Load.' : 'No saved loads in this tab.';
    byId('dispatchSavedLoadList').replaceChildren(...loads.map(load => {
      const row = element('article', '', 'dispatch-load-row');
      const info = element('div');
      info.append(element('strong', load.name));
      const summary = [route(load), loadDrivers(load)].filter(Boolean).join(' · ');
      if (summary) info.append(element('p', summary));
      const actions = element('div', '', 'dispatch-actions');
      if (groups.length) {
        const label = element('label','Move to tab','saved-load-tab-picker');
        const picker = element('select');
        picker.setAttribute('aria-label','Move ' + load.name + ' to tab');
        picker.append(new Option('Unsorted',''),...groups.map(tab => new Option(tab.name,tab.id)));
        picker.value = load.saved_tab_id || '';
        picker.addEventListener('change',() => void moveSavedLoad(scope,load,picker));
        label.append(picker);
        actions.append(label);
      }
      const remove = button('Remove', () => void removeSavedLoad(load, remove));
      remove.setAttribute('aria-label', 'Remove saved load ' + load.name);
      actions.append(button('Redispatch', () => openLoad(load, 'saved')), remove);
      row.append(info, actions);
      return row;
    }));
  }

  async function moveSavedLoad(scope,load,picker) {
    if (state !== scope || picker.disabled) return;
    picker.disabled = true;
    try {
      const {data,error} = await scope.client.from(savedLoadTable).update({saved_tab_id:picker.value || null})
        .eq('fleet_id',scope.fleetId).eq('id',load.id).select('id').maybeSingle();
      if (state !== scope) return;
      if (error || !data) throw error || Error('This saved load is unavailable.');
      await readSavedLoads(scope);
    } catch (error) {
      if (state === scope) {
        showToast(error.code === '23503' ? 'That tab is unavailable.' : error.message || 'Could not move the saved load.');
        picker.value = load.saved_tab_id || '';
        await readSavedLoads(scope);
      }
    } finally { picker.disabled = false; }
  }

  async function changeSavedLoadTab(action,control) {
    const scope = state;
    if (!scope?.access.dispatch || !scope.savedLoadGroups || scope.savingSavedTab) return;
    const current = scope.savedLoadGroups.find(tab => tab.id === scope.savedLoadTab);
    if (action !== 'add' && !current) return;
    let name;
    if (action === 'remove') {
      if (!window.confirm('Remove ' + current.name + '? Its loads will move to Unsorted.')) return;
    } else {
      name = window.prompt('Name this saved load tab',action === 'rename' ? current.name : '')?.trim();
      if (!name) return;
      if (name.length > 80 || ['all','unsorted'].includes(name.toLowerCase())) {
        showToast('Use up to 80 characters and a name other than All or Unsorted.');
        return;
      }
    }
    control.disabled = scope.savingSavedTab = true;
    try {
      const table = scope.client.from(savedLoadTabsTable);
      const query = action === 'add' ? table.insert({fleet_id:scope.fleetId,name}) :
        (action === 'rename' ? table.update({name}) : table.delete()).eq('fleet_id',scope.fleetId).eq('id',current.id);
      const {data,error} = await query.select('id').maybeSingle();
      if (state !== scope) return;
      if (error || !data) throw error || Error('This saved load tab is unavailable.');
      scope.savedLoadTab = action === 'remove' ? 'unsorted' : data.id;
      await readSavedLoads(scope);
    } catch (error) {
      if (state === scope) showToast(error.code === '23505' ? 'A saved load tab already uses that name.' :
        error.message || 'Could not update the saved load tab.');
    } finally {
      scope.savingSavedTab = false;
      control.disabled = false;
    }
  }

  for (const [action,id] of [['add','dispatchSavedLoadAddTab'],['rename','dispatchSavedLoadRenameTab'],['remove','dispatchSavedLoadRemoveTab']]) {
    byId(id).addEventListener('click',event => void changeSavedLoadTab(action,event.currentTarget));
  }

  async function saveLoadForRedispatch(load) {
    const scope = state;
    if (!scope?.access.dispatch || scope.savingLoad || !load || !['current', 'completed'].includes(load.status)) return;
    const label = route(load) || proLabel(load.pro_number);
    const name = window.prompt('Name this saved load', label.slice(0, 120))?.trim();
    if (!name) return;
    if (name.length > 120) { showToast('Use a name up to 120 characters.'); return; }
    const control = byId('dispatchDetailSaveLoad');
    control.disabled = scope.savingLoad = true;
    try {
      const { error } = await scope.client.from(savedLoadTable).insert({
        ...redispatchSetup(load), name, fleet_id: scope.fleetId, source_load_id: load.id
      });
      if (state !== scope) return;
      if (error?.code === '23505') { showToast('This load is already in Saved Loads.'); return; }
      if (error) throw error;
      showToast('Saved to Saved Loads.');
      if (selectedTab === 'saved') void readSavedLoads(scope);
    } catch {
      if (state === scope) showToast('Could not save this load. Try again.');
    } finally {
      scope.savingLoad = false;
      if (state === scope) control.disabled = false;
    }
  }

  async function removeSavedLoad(load, control) {
    const scope = state;
    if (!scope?.access.dispatch || control.disabled || !window.confirm('Remove ' + load.name + ' from Saved Loads?')) return;
    control.disabled = true;
    try {
      const { error } = await scope.client.from(savedLoadTable).delete().eq('fleet_id', scope.fleetId).eq('id', load.id);
      if (error) throw error;
      if (state !== scope) return;
      control.closest('article')?.remove();
      await readSavedLoads(scope);
    } catch {
      if (state === scope) showToast('Could not remove this saved load. Try again.');
    } finally {
      control.disabled = false;
    }
  }

  function savedHistoryTabs(history) {
    const names = new Map((state.savedLoadGroups || []).map(tab => [tab.id, tab.name]));
    const originals = new Map((state.savedLoads || []).map(saved => [saved.source_load_id, saved]));
    const byLoad = new Map();
    for (const load of history) {
      const original = originals.get(load.id);
      const source = load.details.savedLoadSource;
      if (original) byLoad.set(load.id, names.get(original.saved_tab_id) || 'Unsorted');
      else if (typeof source?.tabName === 'string' && source.tabName.trim()) {
        byLoad.set(load.id, names.get(source.tabId) || source.tabName.trim());
      }
    }
    return { byLoad, choices: dispatchFilterChoices([...names.values(), ...byLoad.values()]) };
  }

  function paintHistory() {
    if (!state?.access.dispatch || byId('dispatch-panel-history').classList.contains('hidden')) return;
    const completedAt = load => load.progress?.completedAt || load.updated_at;
    const completed = state.loads.filter(load => load.status === 'completed');
    const mode = byId('dispatchHistoryFilter').value;
    const picker = byId('dispatchHistoryFilterValue');
    const preferences = state.historyFilters ??= {};
    let choices;
    let matches;
    if (mode === 'saved') {
      const tabs = savedHistoryTabs(completed);
      choices = [['', 'All completed loads'], ...tabs.choices.map(name => [name, name])];
      matches = (load, value) => tabs.byLoad.get(load.id) === value;
    } else if (mode === 'route') {
      const routes = dispatchFilterChoices(completed.map(dispatchHistoryRoute));
      choices = [['', 'All completed loads'], ...routes.map(number => [number, number])];
      matches = (load, value) => dispatchHistoryRoute(load) === value;
    } else {
      choices = [...loadDriverFilter.options].map(option => [option.value, option.text]);
      matches = (load, value) => assignmentDriverIds(load).includes(value);
    }
    byId('dispatchHistoryFilterValueLabel').textContent = { driver: 'Driver', saved: 'Saved Load Tab', route: 'Route Number' }[mode];
    if (choices.length !== picker.options.length || choices.some(([value, label], index) =>
      picker.options[index].value !== value || picker.options[index].text !== label)) {
      picker.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
    }
    const preferred = mode === 'driver' ? state.loadDriver : preferences[mode];
    picker.value = choices.some(([value]) => value === preferred) ? preferred : '';
    const selected = picker.value;
    picker.disabled = choices.length === 1;
    const history = (selected ? completed.filter(load => matches(load, selected)) : completed)
      .sort((a, b) => Date.parse(completedAt(b)) - Date.parse(completedAt(a)));
    const message = mode === 'saved' && state.savedLoadsError
      ? 'Could not load Saved Loads tabs. Switch back to Saved Load Tab to retry.'
      : mode === 'saved' && !state.savedLoadGroups ? 'Loading Saved Loads tabs…'
      : history.length || !state.loaded ? '' : selected ? 'No completed loads match this filter.' : 'No completed loads.';
    byId('dispatchHistoryEmpty').textContent = message;
    toggle('dispatchHistoryTable', history.length > 0);
    byId('dispatchHistoryList').replaceChildren(...history.map(load => {
      const row = element('tr');
      const date = element('td');
      const instant = Date.parse(completedAt(load));
      const time = element('time', Number.isFinite(instant) ? historyDate.format(instant) : '—');
      if (Number.isFinite(instant)) time.dateTime = new Date(instant).toISOString();
      date.append(time);
      const pro = proLabel(load.pro_number);
      const stopNames = stops => (stops || []).map(stop => stop.company).filter(Boolean).join(' / ');
      const bols = loadBols(load);
      const cells = [dispatchHistoryRoute(load), bols, stopNames(load.details.pickups), stopNames(load.details.receivers)].map(value => {
        const cell = element('td', value || '—');
        if (value) cell.title = value;
        return cell;
      });
      const action = element('td');
      const view = button('View', () => viewLoad(load, 'history'));
      view.setAttribute('aria-label', 'View ' + pro);
      action.append(view);
      row.append(date, element('td', pro), ...cells, action);
      return row;
    }));
  }

  function paintLoads() {
    const open = getLoad(progressView?.id());
    toggle('dispatchDetailRateConfirmation', Boolean(open?.details.rateConfirmation?.path));
    const canWatch = state.access.dispatch && open?.status === 'current';
    toggle('dispatchDetailWatch', canWatch);
    if (canWatch) showWatchButton(byId('dispatchDetailWatch'), open);
    const canReuse = state.access.dispatch && ['current', 'completed'].includes(open?.status);
    toggle('dispatchDetailSaveLoad', canReuse);
    toggle('dispatchDetailRedispatch', canReuse);
    byId('dispatchDetailSaveLoad').disabled = Boolean(state.savingLoad);
    const search = byId('dispatchLoadSearch').value.trim().toLowerCase();
    const onlyWatched = byId('dispatchWatchedOnly').checked;
    const driver = paintLoadDriverFilter();
    const assigned = load => !driver || assignmentDriverIds(load).includes(driver.id);
    const current = state.loads.filter(load => load.status === 'current' && assigned(load) && (!onlyWatched || state.watchedLoads.has(load.id)));
    const urgency = load => load.progress?.breakdown?.active ? 2 : load.progress?.traffic?.active ? 1 : 0;
    const compareAlerts = (a, b) => urgency(b) - urgency(a);
    const matching = current.filter(load => matchesLoad(load, search));
    const drafts = state.loads.filter(load => load.status === 'draft' && !load.return_of && assigned(load) && matchesLoad(load, search));

    const queueLabel = onlyWatched ? 'watched' : 'active';
    byId('dispatchRailStatus').textContent = state.loaded
      ? (current.length ? current.length + ' ' + queueLabel : 'No ' + queueLabel + ' loads') + (driver ? ' · ' + driver.name : '')
      : (state.failed ? 'Loads unavailable' : 'Loading loads…');
    current.sort(compareAlerts);
    byId('dispatchRailList').replaceChildren(...current.map(load => {
      const row = button('', () => viewLoad(load));
      row.className = '';
      row.dataset.loadId = load.id;
      row.setAttribute('aria-current', String(progressView?.id() === load.id));
      row.append(element('strong', proLabel(load.pro_number)));
      if (!progressEnabled) {
        for (const detail of [route(load), loadDrivers(load), deliverySchedule(load)].filter(Boolean)) row.append(element('small', detail));
        return row;
      }
      const number = getRouteNumber(load);
      const drivers = loadDrivers(load);
      const { next, status } = dispatchProgress.summarize(load);
      const arrival = next?.progress.arrivalAt
        ? 'Arrived · ' + dispatchProgress.recordedTime(next.progress.arrivalAt, next.zone)
        : next ? 'Next arrival · ' + dispatchProgress.appointment(next) : 'All stops complete';
      const badge = element('small', status[0], 'dispatch-status');
      badge.dataset.tone = status[1];
      row.dataset.tone = status[1];
      row.dataset.updated = String(state.updates.has(load.id));
      row.append(element('small', number ? 'Route ' + number : 'Route not set', 'dispatch-rail-route'),
        drivers ? element('small', drivers) : unassignedDriver('small'),
        element('small', arrival, 'dispatch-rail-arrival'), badge);
      const latest = latestDriverUpdate(load, next);
      if (latest) row.append(element('small', latest.title));
      return row;
    }));
    byId('dispatchCurrentEmpty').textContent = matching.length || !state.loaded
      ? '' : (search ? 'No loads match your search.' : 'No ' + queueLabel + ' loads' + (driver ? ' for ' + driver.name : '') + '.');
    if (progressEnabled && !byId('dispatch-panel-current').classList.contains('hidden')) paintBoard(matching);
    if (progressEnabled) paintDay();
    if (progressEnabled) checkWatchedHolds();
    toggle('dispatchDraftSection', drafts.length > 0);
    byId('dispatchDraftList').replaceChildren(...drafts.map(load => loadRow(load, 'Open Draft', () => openLoad(load))));
    paintHistory();
  }

  function paintDrivers() {
    const fleetAdmin = accountTypeFor(currentUser) === 'fleet' || ownerOpTools.managesFleet(state.fleetId);
    const directory = fleetSection === 'drivers';
    toggle('dispatchCreateCompanyDriver', fleetAdmin);
    const search = byId('dispatchDriverSearch').value.trim().toLowerCase();
    const filter = byId('dispatchDriverFilter').value;
    const assignments = new Map();
    for (const load of state.loads.filter(entry => entry.status === 'current')) {
      for (const id of assignmentDriverIds(load)) {
        if (!assignments.has(id)) assignments.set(id, []);
        assignments.get(id).push(proLabel(load.pro_number));
      }
    }
    const rows = [];
    for (const driver of state.drivers) {
      if (driver.link_active === false) continue;
      const active = assignments.get(driver.id);
      const availability = active ? 'assigned' : driver.availability;
      if (filter && filter !== availability) continue;
      if (!(driver.name + ' ' + driver.equipment).toLowerCase().includes(search)) continue;
      const row = element('article', '', 'dispatch-load-row');
      const info = element('div');
      const label = active ? 'On a load · ' + active.join(', ') : availability === 'available' ? 'Available' : 'Off duty';
      const profile = button(driver.name, () => companyDriverTools.openRoster(driver, state.fleetId));
      profile.className = 'link-btn company-driver-profile-link';
      if (state.access.dispatch && !directory) {
        const loads = button(driver.name, () => showDriverLoads(driver));
        loads.className = profile.className;
        loads.setAttribute('aria-label','View loads for ' + driver.name);
        info.append(loads);
        profile.className = 'outline';
        profile.textContent = 'Driver Profile';
        profile.setAttribute('aria-label','Driver Profile for ' + driver.name);
      } else info.append(profile);
      info.append(element('p', label));
      if (driver.equipment) info.append(element('p', driver.equipment));
      if (driver.driver_type) {
        const type = driver.driver_type === 'owner_op' ? 'Owner Op' : 'Company Driver';
        info.append(element('p', [type, payLabels[driver.pay_method]].filter(Boolean).join(' · ')));
      }
      const actions = element('div', '', 'dispatch-actions');
      if (state.access.dispatch) {
        actions.append(directory ? button('View Loads', () => showDriverLoads(driver)) : profile);
      }
      if (state.access.paySettings && byId('dispatchPayProfileForm')) actions.append(button('Edit Pay Profile', () => editPayProfile(driver)));
      row.append(info, actions);
      if (!active && state.access.drivers) {
        const next = availability === 'available' ? 'off-duty' : 'available';
        const control = button(next === 'available' ? 'Set Available' : 'Set Off Duty', () => setAvailability(driver, next, control));
        actions.append(control);
      }
      rows.push(row);
    }
    byId('dispatchDriversEmpty').textContent = rows.length || !state.loaded ? ''
      : (state.drivers.some(driver => driver.link_active !== false)
        ? 'No drivers match this filter.' : 'No drivers yet. Link a driver or add a dispatch entry.');
    byId('dispatchDriversList').replaceChildren(...rows);

    paintDriverOptions();
    paintDriverPay();
  }

  function paintDriverOptions() {
    const active = state.drivers.filter(driver => driver.link_active !== false);
    for (const [id, field] of [['dispatchDriver1', 'driver_id'], ['dispatchDriver2', 'second_driver_id']]) {
      const select = byId(id);
      const value = select.value;
      const options = active.map(driver => new Option(driver.name, driver.id));
      const existingId = edit?.row?.[field];
      const existing = state.drivers.find(driver => driver.id === existingId && driver.link_active === false);
      if (existing) options.push(new Option(existing.name + ' (unlinked)', existing.id));
      select.replaceChildren(new Option('Select a driver', ''), ...options);
      select.value = value;
    }
  }

  async function readRecords(scope, table, sort, ascending) {
    const rows = [];
    const pageSize = 250;
    while (state === scope) {
      const result = await scope.client.from(table).select('*').eq('fleet_id', scope.fleetId)
        .order(sort, { ascending }).order('id').range(rows.length, rows.length + pageSize - 1);
      if (result.error) throw result.error;
      rows.push(...result.data);
      if (result.data.length < pageSize) break;
    }
    return rows;
  }

  function driverUpdates(load) {
    if (!['current', 'completed'].includes(load.status)) return [];
    const updates = [];
    const add = (key, at, title, details, zone) => {
      const time = Date.parse(at);
      if (Number.isFinite(time)) updates.push({ load, key, at, time, title, details, zone });
    };
    for (const stop of dispatchProgress.stopsFor(load, false)) {
      const { progress, company, zone } = stop;
      const place = stop.kind === 'pickup' ? 'pickup' : 'delivery';
      if (Object.hasOwn(progress, 'arrivalTrailer')) {
        add('arrive:' + stop.key, progress.previousArrivalAt || progress.arrivalAt, 'Arrived at ' + place, company, zone);
      }
      const report = progress.driverReport;
      if (progress.completedAt && report?.at) {
        const freight = dispatchProgress.reportedFreight(report);
        add('depart:' + stop.key, report.at, 'Departed ' + place, [company, freight].filter(Boolean).join(' · '), zone);
      }
    }
    for (const note of load.progress?.loadNotes || []) {
      if (note.source === 'Driver') add('note:' + note.label + ':' + note.at, note.at, note.label, note.body);
    }
    add('yard', load.progress?.yardPickedUpAt, 'Yard trailer picked up', load.details.relayLocation);
    return updates;
  }

  function newDriverUpdates(load, previous) {
    if (load.status !== 'current' || !state.watchedLoads.has(load.id)) return [];
    const known = new Set(previous ? driverUpdates(previous).map(update => update.key) : []);
    return driverUpdates(load).filter(update => !known.has(update.key));
  }

  function latestDriverUpdate(load, next) {
    if (!progressEnabled || !state.watchedLoads.has(load.id)) return null;
    const latest = driverUpdates(load).sort((a, b) => b.time - a.time)[0];
    if (latest?.key.startsWith('arrive:') && latest.key !== 'arrive:' + next?.key) return null;
    return latest;
  }

  function announceDriverUpdates(updates) {
    // Yard pickups already notify dispatch through the yard handoff queue.
    updates = updates.filter(update => update.key !== 'yard');
    if (!updates.length || !visible()) return;
    const newest = updates.reduce((latest, update) => update.time >= latest.time ? update : latest);
    const label = proLabel(newest.load.pro_number) + ' · ' + newest.title;
    showToast(updates.length > 1 ? label + ' (+' + (updates.length - 1) + ' updates)' : label);
  }

  function paintDriverUpdates() {
    if (!progressEnabled || !state?.access.dispatch || byId('dispatch-panel-activity').classList.contains('hidden')) return;
    const list = byId('dispatchDriverUpdates');
    const updates = state.loads.filter(load => load.status === 'current' && state.watchedLoads.has(load.id)).flatMap(driverUpdates)
      .sort((a, b) => b.time - a.time).slice(0, 50);
    const rows = updates.map(({ load, at, title, details, zone }) => {
      const row = element('article', '', 'dispatch-load-row');
      const info = element('div');
      info.append(element('strong', proLabel(load.pro_number) + ' · ' + title),
        element('p', dispatchProgress.recordedTime(at, zone), 'muted'));
      if (details) info.append(element('p', details));
      row.append(info, button('Open load', () => openRecord(load.id, 'activity')));
      return row;
    });
    const empty = !state.loaded ? 'Loading driver load updates…' : state.watchedLoads.size
      ? 'No driver load updates yet.' : 'Choose Watch load on an active load to see its updates here.';
    list.replaceChildren(...(rows.length ? rows : [element('p', empty, 'muted')]));
  }

  async function refresh() {
    const scope = state;
    if (!scope) return;
    const request = {};
    scope.readRequest = request;
    const beforeRead = new Map(scope.loads.map(load => [load.id, load]));
    try {
      const [loads, drivers] = await Promise.all([
        scope.access.dispatch ? readRecords(scope, loadTable, 'updated_at', false) : [],
        readRecords(scope, driverTable, 'name', true)
      ]);
      if (state !== scope || scope.readRequest !== request) return;
      const previous = new Map(scope.loads.map(load => [load.id, load]));
      const driverChanges = [];
      const visibleLoads = loads.map(load => {
        const existing = previous.get(load.id);
        if (existing && revision(existing) > revision(load)) return existing;
        if (scope.loaded && (!existing || revision(existing) !== revision(load))) {
          if (load.status === 'current') pulse(load.id);
          if (progressEnabled) driverChanges.push(...newDriverUpdates(load, existing));
        }
        return load;
      });
      const readIds = new Set(visibleLoads.map(load => load.id));
      for (const load of scope.loads) {
        if (!readIds.has(load.id) && beforeRead.get(load.id) !== load) visibleLoads.push(load);
      }
      visibleLoads.sort((a, b) => revision(b) - revision(a));
      Object.assign(scope, { loads: visibleLoads, drivers, loaded: true, failed: false });
      announceDriverUpdates(driverChanges);
      toggle('dispatchReadError', false);
    } catch (error) {
      if (state !== scope || scope.readRequest !== request) return;
      scope.failed = true;
      toggle('dispatchReadError', true);
    }
    paintDriverUpdates();
    paintLoads();
    paintDrivers();
    if (selectedTab === 'equipment') fleetEquipment.setDrivers(scope.fleetId, scope.drivers);
    progressView?.paint();
    void readLoadContacts(getLoad(progressView?.id()));
  }

  function addStop(kind, data = {}) {
    const container = stops[kind];
    if (container.children.length >= 12) {
      showToast('A load can have up to 12 ' + (kind === 'pickup' ? 'shipper' : 'receiver') + ' stops.');
      return;
    }
    const group = element('fieldset', '', 'dispatch-stop');
    group.dataset.stopId = data.stopId || crypto.randomUUID();
    const fields = element('div', '', 'dispatch-fields');
    const prefix = 'dispatch-stop-' + (++stopId) + '-';
    const field = (key, label, input, { required = false, wide = false, target = fields } = {}) => {
      input.id = prefix + key;
      input.dataset.stopField = key;
      input.required = required;
      if (input.type === 'checkbox') input.checked = Boolean(data[key]);
      else input.value = data[key] ?? '';
      const caption = element('label', label);
      caption.htmlFor = input.id;
      const wrapper = element('div', '', 'field' + (wide ? ' dispatch-wide' : '') +
        (input.type === 'checkbox' ? ' dispatch-checkbox' : ''));
      wrapper.append(caption, input);
      target.append(wrapper);
      return wrapper;
    };
    const input = (type = 'text', max) => {
      const node = element('input');
      node.type = type;
      if (max) node.maxLength = max;
      return node;
    };
    const required = { required: edit?.row?.status !== 'completed' };
    const company = input('text', 120);
    const companyField = field('company', kind === 'pickup' ? 'Shipper name' : 'Receiver company name', company,
      { required: true, wide: true });
    field('address', 'Street address', input('text', 180), { ...required, wide: true });
    field('city', 'City', input('text', 80), required);
    const region = input('text', 2);
    region.pattern = '[A-Za-z]{2}';
    region.title = 'Two-letter state abbreviation';
    region.autocapitalize = 'characters';
    field('state', 'State', region, required);
    const zip = input('text', 10);
    zip.inputMode = 'numeric';
    zip.pattern = '[0-9]{5}(-[0-9]{4})?';
    zip.title = '5-digit or ZIP+4 code';
    const zipField = field('zip', 'ZIP', zip, required);
    const zipStatus = element('p','','muted dispatch-compact');
    zipStatus.id = prefix + 'zip-status';
    zipStatus.setAttribute('role','status');
    zipField.append(zipStatus);
    const zipLookup = bindAddressZip(key => fields.querySelector('[data-stop-field=' + key + ']'),zipStatus,
      () => group.isConnected && editorCanLookupZip());
    field('date', kind === 'pickup' ? 'Pickup date' : 'Receiver date', input('date'), required);
    const zone = element('select');
    zone.append(new Option('Select time zone', ''), ...zones.map(([value, label]) => new Option(label, value)));
    const zoneField = field('zone', 'Time zone', zone, required);
    const zoneStatus = element('p', '', 'muted dispatch-compact');
    zoneStatus.id = prefix + 'zone-status';
    zoneStatus.setAttribute('role', 'status');
    zone.setAttribute('aria-describedby', zoneStatus.id);
    zoneField.append(zoneStatus);
    const updateZone = dispatchZipLookup.bindTimeZone({ zip, zone, status: zoneStatus });
    stopZipLookups.set(group, {
      update() { zipLookup.update(); void updateZone(); },
      reset: zipLookup.reset
    });
    const timeInput = () => {
      if (!progressEnabled) return input('time');
      const node = input('text', 5);
      node.inputMode = 'numeric';
      node.pattern = militaryPattern;
      node.placeholder = 'HHMM';
      return node;
    };
    const start = timeInput();
    const end = timeInput();
    field('from', progressEnabled ? 'From time (HHMM)' : 'From time', start, required);
    field('to', progressEnabled ? 'To time (HHMM, optional)' : 'To time (optional)', end);
    if (kind === 'pickup' && edit?.row?.return_of) {
      const actions = element('div', '', 'dispatch-actions dispatch-wide');
      actions.dataset.returnPickupTime = '';
      actions.append(button('Use Current Time', () => {
        if (!zone.reportValidity()) return;
        const [date, time] = dispatchProgress.localDateTime(Date.now(), zone.value).split('T');
        group.querySelector('[data-stop-field=date]').value = date;
        start.value = time;
        end.value = '';
        start.dispatchEvent(new Event('input', { bubbles: true }));
      }));
      fields.append(actions);
    }
    const waitAlert = input('number');
    Object.assign(waitAlert, { min:'0', step:'any', placeholder:'2', inputMode:'decimal' });
    field('waitAlertHours', 'Wait alert (hours after appointment)', waitAlert);
    const applyLocation = useSavedLocation(company, location => {
      zipLookup.reset();
      for (const key of addressParts) group.querySelector('[data-stop-field=' + key + ']').value = location[key];
      waitAlert.value = location.wait_alert_hours ?? '';
      void updateZone();
    });
    companyField.append(button('Use Saved Location', () => pickLocation(applyLocation)));
    const contact = element('div');
    const contactName = input('text', 120);
    const phone = input('tel', 40);
    field('contactName', '', contactName, { target: contact });
    field('phone', '', phone, { target: contact });
    const requireContactPhone = () => { phone.required = Boolean(contactName.value.trim()); };
    requireContactPhone();
    contactName.addEventListener('input', requireContactPhone);
    stopContacts[kind].append(contact);
    field('email', 'Contact email (optional)', input('email', 254));
    const notes = element('textarea');
    notes.maxLength = 1200;
    notes.rows = 2;
    field('notes', kind === 'pickup' ? 'Pickup notes' : 'Receiver notes', notes, { wide: true });
    data = { driver1: true, ...data };
    field('driver1', 'Include for Driver 1', input('checkbox'));
    field('driver2', 'Include for Driver 2', input('checkbox'));
    const remove = button('Remove stop', () => {
      zipLookup.reset();
      group.remove();
      contact.remove();
      numberStops(kind);
      paintTrailerStops();
      markEdited();
    });
    remove.classList.add('dispatch-remove');
    group.append(element('legend'), fields, remove);
    container.append(group);
    numberStops(kind);
  }

  function numberStops(kind) {
    [...stops[kind].children].forEach((group, index, groups) => {
      const title = kind === 'pickup' ? 'Pickup ' + (index + 1) + ' / Shipper ' : 'Receiver ';
      group.querySelector('legend').textContent = title + (index + 1);
      const party = (kind === 'pickup' ? 'Shipper' : 'Receiver') + (groups.length > 1 ? ' ' + (index + 1) : '');
      const [nameLabel, phoneLabel] = stopContacts[kind].children[index].querySelectorAll('label');
      nameLabel.textContent = party + ' contact name (optional)';
      phoneLabel.textContent = party + ' phone number (optional)';
      const recorded = edit?.row?.progress?.stops?.[group.dataset.stopId];
      group.querySelector('.dispatch-remove').classList.toggle('hidden', groups.length === 1 || Boolean(recorded));
      group.querySelector('[data-return-pickup-time]')?.classList.toggle('hidden', index !== 0);
    });
  }

  function getStops(kind) {
    return [...stops[kind].children].map((group, index) => ({
      stopId: group.dataset.stopId,
      ...Object.fromEntries([...group.querySelectorAll('[data-stop-field]'),
        ...stopContacts[kind].children[index].querySelectorAll('[data-stop-field]')].map(input => {
        const key = input.dataset.stopField;
        let value = input.type === 'checkbox' ? input.checked : input.value.trim();
        if (key === 'state') value = value.toUpperCase();
        if (key === 'from' || key === 'to') value = militaryTime(value) || value;
        return [key, value];
      }))
    }));
  }

  function paintTrailerPlan() {
    const fields = form.elements;
    const drop = fields.trailerDrop.checked;
    const pickup = fields.trailerPickup.checked;
    const bobtail = pickup && fields.trailerPickupMode.value === 'bobtail';
    const section = byId('dispatchBobtailPlan');
    if (bobtail && section.classList.contains('hidden')) section.open = true;
    toggle('dispatchTrailerDropFields', drop);
    toggle('dispatchTrailerPickupFields', pickup);
    toggle('dispatchTrailerPickupNumberField', !bobtail);
    toggle('dispatchTrailerPickupNotesField', !bobtail);
    toggle('dispatchBobtailPlan', bobtail);
    fields.trailerDropNumber.disabled = fields.trailerDropNotes.disabled = fields.trailerDropStopId.disabled = !drop;
    fields.trailerPickupMode.disabled = fields.trailerPickupStopId.disabled = !pickup;
    fields.trailerPickupNumber.disabled = fields.trailerPickupNotes.disabled = !pickup || bobtail;
    fields.nextTrailerLocation.disabled = fields.bobtailInstructions.disabled = !bobtail;
    fields.trailerDropStopId.required = drop && Boolean(fields.trailerDropNumber.value.trim());
    fields.trailerPickupStopId.required = pickup && (bobtail || Boolean(fields.trailerPickupNumber.value.trim()));
  }

  function paintTrailerStops(dropId = form.elements.trailerDropStopId.value, pickupId = form.elements.trailerPickupStopId.value) {
    const choices = Object.entries(stops).flatMap(([kind, container]) => [...container.children].map((group, index) => {
      const company = group.querySelector('[data-stop-field=company]').value.trim();
      const label = (kind === 'pickup' ? 'Pickup ' : 'Delivery ') + (index + 1);
      return [label + (company ? ' · ' + company : ''), group.dataset.stopId];
    }));
    for (const [field, id] of [[form.elements.trailerDropStopId, dropId], [form.elements.trailerPickupStopId, pickupId]]) {
      field.replaceChildren(new Option('Choose a stop', ''), ...choices.map(([label, value]) => new Option(label, value)));
      field.value = choices.some(([, value]) => value === id) ? id : '';
    }
  }

  function paintEditor() {
    const status = edit.row?.status;
    const readOnly = edit.row && !canEditLoad(edit.row.id);
    byId('dispatchLoadFields').disabled = readOnly || edit.saving || edit.waitingForRoute;
    paintLeaseStatus('dispatchEditorLock', readOnly ? edit.row.id : null);
    byId('dispatchFormHeading').textContent = status === 'draft' ? 'Edit draft'
      : status === 'completed' ? 'Edit completed load' : status === 'current' ? 'Edit load' : 'New load';
    byId('dispatchPro').textContent = edit.pro ? proLabel(edit.pro) : '—';
    byId('dispatchProStatus').textContent = edit.pro ? '' : edit.pending ? 'Assigning PRO number…'
      : edit.failed ? 'Could not assign a PRO number.' : 'A PRO number is assigned when you start entering the load.';
    toggle('dispatchProRetry', edit.failed && !edit.pending);
    toggle('dispatchSaveDraft', status !== 'completed' && status !== 'current');
    toggle('dispatchComplete', status === 'current');
    byId('dispatchSubmit').textContent = status === 'current' || status === 'completed' ? 'Save Changes' : 'Submit';
    for (const id of ['dispatchSubmit', 'dispatchSaveDraft', 'dispatchComplete', 'dispatchNewLoad']) {
      byId(id).disabled = edit.saving || edit.waitingForRoute || (id !== 'dispatchNewLoad' && Boolean(readOnly));
    }
    const progress = getLoad(edit.row?.id)?.progress;
    byId('dispatchComplete').disabled ||= Boolean(progress?.breakdown?.active || progress?.traffic?.active);
    paintAssignment();
    paintDriverPay();
  }

  function paintAssignment() {
    const secondDriverMode = form.elements.secondDriverMode.value;
    const split = secondDriverMode === 'assigned';
    for (const field of stops.receiver.querySelectorAll('[data-stop-field="date"], [data-stop-field="from"]')) {
      field.required = edit.row?.status !== 'completed' && secondDriverMode === 'none';
    }
    toggle('dispatchDriver2Field', split);
    form.elements.driver2.disabled = !split;
    form.elements.driver2.required = split;
    form.elements.driver2.setCustomValidity(split && form.elements.driver2.value && form.elements.driver2.value === form.elements.driver1.value
      ? 'Choose a different driver for Driver 2.' : '');
    toggle('dispatchFirstEmptyLegField', split);
    form.elements.firstLegEmptyMiles.disabled = !split;
    for (const [selection, description, field] of conditionalFreightFields) {
      const control = form.elements[selection];
      const visible = control.type === 'checkbox' ? control.checked : control.value === 'Other';
      form.elements[description].disabled = !visible;
      toggle(field, visible);
    }
    paintTrailerPlan();
    paintRelayRequirements();
    const loaded = form.elements.loadedMiles.value;
    const first = form.elements.firstLegMiles.value;
    let note = '';
    if (loaded !== '' && first !== '') {
      const total = Number(loaded);
      const leg = Number(first);
      if (leg > total) note = 'Driver 1 leg miles cannot exceed route loaded miles.';
      else if (total > 0) {
        const percent = Math.round(leg / total * 100);
        note = 'Driver 1: ' + leg + ' mi (' + percent + '%) · Driver 2: ' +
          Number((total - leg).toFixed(1)) + ' mi (' + (100 - percent) + '%)';
      }
    }
    byId('dispatchLegAllocation').textContent = note;
  }

  const relayFields = ['relayLocation', ...Object.values(relayAddressFields)];
  function paintRelayRequirements() {
    const prior = edit?.row?.details;
    const configuredFields = [...relayFields, 'relayDate', 'relayDrop', 'relayPickup'];
    const configured = configuredFields.some(key => form.elements[key].value.trim());
    const unchangedLegacyRelay = prior && edit.row.status !== 'draft' && Object.values(relayAddressFields).every(key => !prior[key]) &&
      configuredFields.every(key => form.elements[key].value.trim() === (prior[key] || ''));
    for (const field of relayFields) form.elements[field].required = configured && !unchangedLegacyRelay;
  }

  const applyRelayLocation = useSavedLocation(form.elements.relayLocation, location => {
    relayZipLookup.reset();
    for (const [key, name] of Object.entries(relayAddressFields)) form.elements[name].value = location[key];
  });
  byId('dispatchPickRelayLocation').addEventListener('click', () => pickLocation(applyRelayLocation));

  function routeZips() {
    const entries = Object.entries(stops).flatMap(([kind,container]) => [...container.children].map(group => ({
      kind, zip:group.querySelector('[data-stop-field=zip]').value,
      first:group.querySelector('[data-stop-field=driver1]').checked,
      second:group.querySelector('[data-stop-field=driver2]').checked
    })));
    let itinerary = entries.map(stop => stop.zip);
    if (relayFields.some(name => form.elements[name].value.trim())) {
      const assigned = entries.some(stop => stop.second);
      const beforeRelay = stop => stop.second && !stop.first ? false : (assigned && stop.first && !stop.second) || stop.kind === 'pickup';
      itinerary = [...entries.filter(beforeRelay).map(stop => stop.zip), form.elements.relayZip.value,
        ...entries.filter(stop => !beforeRelay(stop)).map(stop => stop.zip)];
    }
    const zips = itinerary.map(dispatchRouteMiles.zipCode);
    return zips.length >= 2 && zips.every(Boolean) ? zips.filter((zip,index) => zip !== zips[index-1]) : null;
  }

  function routeMessage(text, estimated = false) {
    routeStatus.textContent = text;
    toggle('dispatchRouteAttribution',estimated);
  }

  function cancelRouteEstimate() {
    routeRequest?.controller.abort();
    routeRequest = null;
  }

  function trackManualMiles() {
    cancelRouteEstimate();
    edit.routeMilesZips = '';
    edit.routeAttempt = null;
    edit.autoRouteMiles = loadedMiles.value === '' && !loadedMiles.validity.badInput;
    routeMessage(edit.autoRouteMiles ? '' : 'Manual route miles.');
  }

  function routeEstimate(force = false) {
    const draft = edit;
    if (!state?.access.dispatch || !draft || draft.saving || (draft.row && !canEditLoad(draft.row.id))) return;
    if (!force && !draft.autoRouteMiles && !routeRequest) return;
    const zips = routeZips();
    const key = zips?.join(',') || '';
    if (routeRequest?.key === key) return routeRequest.promise;
    cancelRouteEstimate();
    if (!force && !draft.autoRouteMiles) {
      routeMessage(loadedMiles.value ? 'Manual route miles.' : '');
      return;
    }
    if (draft.routeMilesZips && draft.routeMilesZips !== key) {
      draft.routeMilesZips = '';
      loadedMiles.value = '';
      paintAssignment();
      paintDriverPay();
    }
    if (!zips || zips.length === 1) {
      draft.routeAttempt = null;
      routeMessage(zips ? 'All stops share a ZIP. Enter the local route miles.' : 'Enter ZIPs for all stops to estimate loaded miles.');
      return;
    }
    if (!force && (draft.routeMilesZips === key || draft.routeAttempt === key)) return;
    const controller = new AbortController();
    const request = { key, draft, controller };
    routeRequest = request;
    draft.routeAttempt = key;
    routeMessage('Estimating road miles…');
    const timeout = setTimeout(() => controller.abort(),8500);
    request.promise = (async () => {
      try {
        if (!force) await dispatchRouteMiles.delay(650,controller.signal);
        const miles = await dispatchRouteMiles.estimate(zips,controller.signal);
        if (edit !== draft || routeRequest !== request || controller.signal.aborted) return;
        if (draft.row && !canEditLoad(draft.row.id)) {
          draft.routeAttempt = null;
          routeMessage('Reopen the load to try the mileage estimate again.');
          return;
        }
        loadedMiles.value = miles.toFixed(1);
        draft.routeMilesZips = key;
        draft.autoRouteMiles = true;
        routeMessage('ZIP-center driving estimate. You can edit these miles.',true);
        markEdited();
      } catch (error) {
        if (edit !== draft || routeRequest !== request) return;
        routeMessage(error.name === 'Error' && error.message ? error.message : 'Could not estimate this route. Enter miles or try again.');
      } finally {
        clearTimeout(timeout);
        if (routeRequest === request) routeRequest = null;
      }
    })();
    return request.promise;
  }

  function fillDriverEquipment(refreshTruck = false, refreshTrailer = false) {
    const driver = state.drivers.find(row => row.id === form.elements.driver1.value && row.link_active !== false);
    const truck = form.elements.truckNumber;
    const trailer = form.elements.trailerNumber;
    if (!truck.value || refreshTruck || truck.value === edit.autoTruck) {
      edit.autoTruck = truck.value = driver?.assigned_truck_number || '';
      edit.truckFromDriver = Boolean(driver);
    }
    if (!trailer.value || refreshTrailer || trailer.value === edit.autoTrailer) {
      const current = driver?.assigned_trailer_number || '';
      const bobtail = current.toLowerCase() === 'bobtail';
      edit.autoTrailer = trailer.value = bobtail ? '' : current;
      edit.trailerFromDriver = Boolean(driver);
      trailer.placeholder = bobtail ? 'Bobtail' : '';
    }
  }

  function installEditor(row = null, reuse = '') {
    byId('dispatchPreviewLab').hidden = true;
    cancelRouteEstimate();
    resetEditorZips();
    const data = row?.details ?? {};
    const savedLoadSource = reuse === 'saved' && row?.source_load_id ? {
      tabId: row.saved_tab_id || null,
      tabName: state.savedLoadGroups?.find(group => group.id === row.saved_tab_id)?.name || 'Unsorted'
    } : null;
    edit = {
      row: reuse ? null : row,
      id: reuse ? null : row?.id,
      pro: reuse ? null : row?.pro_number,
      contractId: reuse ? null : row?.contract_load_id,
      savedLoadSource,
      truckFromDriver: data.truckFromDriver === 'yes',
      trailerFromDriver: data.trailerFromDriver === 'yes'
    };
    form.reset();
    for (const key of formDetails) {
      const field = form.elements[key];
      if (field.type === 'checkbox') field.checked = data[key] === field.value;
      else if (key === 'trailerPickupMode') field.value = data[key] === 'bobtail' ? 'bobtail' : 'trailer';
      else if (key === 'commodity' && data.commodity === 'Other') field.value = data.commodityOther || data.commodity;
      else if (typeof data[key] === 'string' || (key === 'loadedMiles' && Number.isFinite(data[key]))) field.value = data[key];
    }
    void hazmatReference.update(form.elements.commodity);
    edit.routeMilesZips = loadedMiles.value && data.routeMilesZips || '';
    edit.autoRouteMiles = row?.status !== 'completed' && (Boolean(edit.routeMilesZips) || !loadedMiles.value);
    if (edit.routeMilesZips) routeMessage('ZIP-center driving estimate. You can edit these miles.',true);
    else routeMessage(loadedMiles.value ? '' : 'Enter ZIPs for all stops to estimate loaded miles.');
    paintDriverOptions();
    form.elements.driver1.value = row?.driver_id ?? '';
    form.elements.driver2.value = row?.second_driver_id ?? '';
    form.elements.trailerNumber.placeholder = '';
    if (!row || row.status === 'draft') fillDriverEquipment(edit.truckFromDriver, edit.trailerFromDriver);
    form.elements.secondDriverMode.value = row?.second_driver_id ? 'assigned'
      : data.secondDriverMode === 'unknown' ? 'unknown' : 'none';
    const newStopIds = new Map();
    for (const [kind, source] of [['pickup', data.pickups], ['receiver', data.receivers]]) {
      stops[kind].replaceChildren();
      stopContacts[kind].replaceChildren();
      (source?.length ? source : [{}]).forEach((stop, index) => {
        const oldId = stop.stopId || kind + '-' + index;
        const stopId = reuse || !row ? crypto.randomUUID() : oldId;
        addStop(kind, { ...stop, stopId });
        newStopIds.set(oldId, stopId);
      });
    }
    paintTrailerStops(newStopIds.get(data.trailerDropStopId) || '', newStopIds.get(data.trailerPickupStopId) || '');
    if (form.elements.routeNumber) {
      form.elements.routeNumber.readOnly = Boolean(edit.contractId);
      if (edit.contractId) form.elements.routeNumber.value = getRouteNumber(getLoad(edit.contractId)) || '';
    }
    toggle('dispatchLegacyEmptyRate', Boolean(data.emptyRate));
    const attachment = edit.row?.details.rateConfirmation;
    ratePhotoStatus.textContent = attachment ? 'Saved document · ' + attachment.name : '';
    toggle('dispatchEditorRateConfirmation', Boolean(attachment?.path));
    for (const details of form.querySelectorAll('details')) {
      details.open = details.id !== 'dispatchFreightDetails' &&
        Boolean(row && [...details.querySelectorAll('input')].some(input => input.value));
    }
    byId('dispatchBobtailPlan').open = form.elements.trailerPickupMode.value === 'bobtail';
    paintEditor();
  }

  function canOpenLoad() {
    return !edit.saving && !edit.waitingForRoute && (!edit.dirty || window.confirm('Discard unsaved changes to this load?'));
  }

  function openLoad(load, reuse = '') {
    const tab = reuse ? 'create' : load.status === 'completed' ? 'history' : 'current';
    const view = reuse ? 'list' : 'edit';
    if (!reuse && load?.id === edit.row?.id && load?.updated_at === edit.row?.updated_at) {
      selectTab(tab, true, view);
      return;
    }
    if (!canOpenLoad()) return;
    installEditor(load, reuse);
    selectTab(tab, true, view);
    if (reuse) markEdited();
    if (reuse === 'saved' && load.name?.trim().toLowerCase() === 'kalamazoo, mi → taylor, mi' &&
        !previewLab.isFrame && accountTypeFor(currentUser) === 'fleet') {
      const currentEditor = edit;
      const user = currentUser;
      void previewLab.hasAccess(supabaseClient.auth).then(allowed => {
        if (!allowed || edit !== currentEditor || currentUser !== user) return;
        const control = byId('dispatchPreviewLab');
        control.onclick = () => {
          if (edit !== currentEditor || currentUser !== user) return;
          previewLab.open(byId('previewLabDialog'), (profile, signal) =>
            previewLab.launchProfile(supabaseClient.auth, profile, signal), supabaseClient.auth);
        };
        control.hidden = false;
      }).catch(() => {});
    }
  }

  function reservePro() {
    const draft = edit;
    const scope = state;
    if (!scope?.access.dispatch || !draft) return Promise.resolve(null);
    if (draft.pro) return Promise.resolve(draft.pro);
    if (draft.pending) return draft.pending;
    draft.id ||= crypto.randomUUID();
    draft.failed = false;
    draft.pending = (async () => {
      try {
        const { data, error } = await scope.client.rpc('reserve_dispatch_pro', {
          requested_fleet_id: scope.fleetId, requested_load_id: draft.id
        });
        if (error || !data) throw error || new Error('PRO number is missing');
        draft.pro = data;
        return data;
      } catch (error) {
        draft.failed = true;
        return null;
      } finally {
        draft.pending = null;
        if (state === scope && edit === draft) paintEditor();
      }
    })();
    paintEditor();
    return draft.pending;
  }

  function markEdited() {
    if (!edit || edit.saving) return;
    edit.dirty = true;
    paintAssignment();
    paintDriverPay();
    if (!edit.failed) void reservePro();
    void routeEstimate();
  }

  ratePhoto.addEventListener('change', async () => {
    const scope = state;
    const draft = edit;
    const file = ratePhoto.files[0];
    if (!scope?.access.dispatch || !draft || draft.saving || !file) return;
    const attachment = { file, extension: 'pdf', contentType: 'application/pdf' };
    draft.ratePhoto = attachment;
    markEdited();
    const scan = driverPaperwork.scanImage(file);
    ratePhotoStatus.textContent = scan ? 'Reading the scan… You can keep entering load details.' : 'PDF ready to attach.';
    if (!scan) return;
    const active = () => state === scope && edit === draft && draft.ratePhoto === attachment && !draft.saving;
    try {
      const data = await dispatchRateConfirmation.scan({ file: scan });
      if (!active()) return;
      let filled = 0;
      const apply = (field, value) => {
        if (!field || field.value || !value) return;
        field.value = field.maxLength > 0 ? value.slice(0, field.maxLength) : value;
        if (field.value && field.validity.valid) filled += 1;
        else field.value = '';
      };
      const hadMiles = Boolean(loadedMiles.value);
      for (const [key, value] of Object.entries(data.fields)) apply(form.elements.namedItem(key), value);
      if (!hadMiles && loadedMiles.value) trackManualMiles();
      for (const kind of ['pickup', 'receiver']) {
        for (const [key, value] of Object.entries(data[kind])) {
          apply(stops[kind].firstElementChild?.querySelector('[data-stop-field="' + key + '"]'), value);
        }
      }
      paintAssignment();
      paintDriverPay();
      updateEditorZips();
      void routeEstimate();
      ratePhotoStatus.textContent = filled ? 'Review the filled fields and add any missing details. The PDF saves with the load.'
        : 'No empty fields could be filled. You can enter the details and save the PDF.';
    } catch {
      if (active()) ratePhotoStatus.textContent = 'Could not read this scan. You can enter the details and save the PDF.';
    }
  });

  function viewRateConfirmation(attachment) {
    const scope = state;
    if (!scope?.access.dispatch || !attachment?.path) return;
    const userId = currentUser?.id;
    return dispatchRateConfirmation.open(attachment.path, scope.client, () => state === scope && currentUser?.id === userId);
  }

  byId('dispatchEditorRateConfirmation').addEventListener('click', () => {
    void viewRateConfirmation(edit?.row?.details.rateConfirmation);
  });
  byId('dispatchDetailRateConfirmation').addEventListener('click', () => {
    void viewRateConfirmation(getLoad(progressView?.id())?.details.rateConfirmation);
  });

  async function saveLoad(status) {
    const scope = state;
    const draft = edit;
    if (!scope?.access.dispatch || draft.saving || draft.waitingForRoute) return;
    const wasCompleted = draft.row?.status === 'completed';
    if (wasCompleted) status = 'completed';
    if (draft.row && !canEditLoad(draft.row.id)) return;
    if (status === 'completed' && !form.reportValidity()) return;
    if (status !== 'draft' && ['trailerDropStopId', 'trailerPickupStopId', ...relayFields]
      .some(name => !form.elements[name].reportValidity())) return;
    for (const name of ['payGross', 'weightLbs', 'pieces', 'driver1AdditionalPay', 'driver2AdditionalPay',
      'emptyMiles', 'firstLegEmptyMiles', 'fuelSurchargeOverride']) {
      const field = form.elements.namedItem(name);
      if (field && !field.reportValidity()) return;
    }
    const pendingRoute = routeEstimate();
    if (pendingRoute) {
      draft.waitingForRoute = true;
      paintEditor();
      await pendingRoute;
      draft.waitingForRoute = false;
      if (state !== scope || edit !== draft) return;
      paintEditor();
      if (draft.row && !canEditLoad(draft.row.id)) return;
    }
    const data = new FormData(form);
    const details = { ...draft.row?.details, ...Object.fromEntries(formDetails.map(key => [key, data.get(key)?.trim() ?? ''])) };
    if (draft.savedLoadSource) details.savedLoadSource = draft.savedLoadSource;
    delete details.commodityOther;
    if (draft.routeMilesZips && details.loadedMiles) details.routeMilesZips = draft.routeMilesZips;
    else delete details.routeMilesZips;
    if (draft.truckFromDriver) details.truckFromDriver = 'yes';
    else delete details.truckFromDriver;
    if (draft.trailerFromDriver) details.trailerFromDriver = 'yes';
    else delete details.trailerFromDriver;
    if (details.fuelSurchargeOverride) details.fuelSurchargeOverride = Number(details.fuelSurchargeOverride).toFixed(4);
    for (const key of ['driver1AdditionalPay', 'driver2AdditionalPay']) {
      if (details[key]) details[key] = Number(details[key]).toFixed(2);
    }
    details.relayDrop = militaryTime(details.relayDrop) || details.relayDrop;
    details.relayPickup = militaryTime(details.relayPickup) || details.relayPickup;
    details.relayState = details.relayState.toUpperCase();
    details.pickups = getStops('pickup');
    details.receivers = getStops('receiver');
    const driver1 = data.get('driver1') || null;
    const driver2 = details.secondDriverMode === 'assigned' ? data.get('driver2') || null : null;
    if ((driver2 && (!driver1 || driver1 === driver2)) ||
        (status === 'current' && (!driver1 || (details.secondDriverMode === 'assigned' && !driver2)))) {
      showLoadIssue(state.drivers.length ? 'Select a driver for each assignment. Driver 1 and Driver 2 must be different.'
        : 'Add a driver in the Drivers tab before submitting.');
      return;
    }
    if (status !== 'draft' && [details.pickups, details.receivers].some(list => list.some(stop => !stop.company))) {
      showLoadIssue('Enter a name for each shipper and receiver.');
      return;
    }
    if ((status === 'current' || status === 'completed') && details.loadedMiles !== '' && Number(details.firstLegMiles) > Number(details.loadedMiles)) {
      showLoadIssue('Driver 1 leg miles cannot exceed route loaded miles.');
      return;
    }
    if (details.emptyMiles !== '' && Number(details.firstLegEmptyMiles) > Number(details.emptyMiles)) {
      showLoadIssue('Driver 1 empty miles cannot exceed the total empty miles.');
      return;
    }

    showLoadIssue('');
    draft.saving = true;
    paintEditor();
    try {
      const number = await reservePro();
      if (state !== scope || edit !== draft) return;
      if (!number) { showLoadIssue('Could not assign a PRO number. Retry the PRO number before submitting.'); return; }
      if (draft.row?.details.rateConfirmation) details.rateConfirmation = draft.row.details.rateConfirmation;
      if (draft.row?.details.bolNumber) details.bolNumber = draft.row.details.bolNumber;
      if (draft.ratePhoto) {
        const photo = draft.ratePhoto;
        const path = photo.path ??= scope.fleetId + '/' + draft.id + '/' + crypto.randomUUID() + '.' + photo.extension;
        if (!photo.uploaded) {
          const { error } = await scope.client.storage.from(dispatchRateConfirmation.bucket)
            .upload(path, photo.file, { contentType: photo.contentType });
          if (state !== scope || edit !== draft) return;
          if (error && (error.statusCode !== '409' || error.error !== 'Duplicate')) {
            showLoadIssue('Could not upload the rate confirmation. Try saving again.');
            return;
          }
          photo.uploaded = true;
        }
        details.rateConfirmation = { path, name: photo.file.name.slice(0, 255) };
      }
      const payload = {
        details, status,
        driver_id: driver1,
        second_driver_id: driver2,
        contract_load_id: draft.contractId || null
      };
      let result;
      if (draft.row) {
        result = await scope.client.from(loadTable).update(payload).eq('fleet_id', scope.fleetId)
          .eq('id', draft.id).eq('updated_at', draft.row.updated_at).select().maybeSingle();
      } else {
        const record = { ...payload, id: draft.id, fleet_id: scope.fleetId, pro_number: number };
        result = await scope.client.from(loadTable).insert(record).select().single();
        if (result.error?.code === '23505') {
          // The same ID may already have been saved if the prior response was lost.
          result = { data: null };
        }
      }
      if (state !== scope || edit !== draft) return;
      if (result.error) throw result.error;
      if (!result.data) {
        showLoadIssue('This load changed in another session. Reopen it from the list before saving.');
        await refresh();
        return;
      }
      const saved = result.data;
      mergeLoad(saved, true);
      const tab = status === 'completed' ? 'history' : 'current';
      const message = status === 'current' ? ' saved to Current Loads.' : status === 'draft' ? ' saved as a draft.'
        : wasCompleted ? ' updated in Load History.' : ' moved to Load History.';
      showToast(proLabel(number) + message);
      installEditor();
      paintLoads();
      paintDrivers();
      selectTab(tab, true);
      void refresh();
    } catch (error) {
      if (state === scope && edit === draft) {
        showLoadIssue(['22023', '55P03'].includes(error.code) ? error.message : 'Could not save the load. Try again.');
        if (error.code === '55P03') void renewLease();
      }
    } finally {
      draft.saving = false;
      if (state === scope && edit === draft) paintEditor();
    }
  }

  async function addDriver(event) {
    event.preventDefault();
    const scope = state;
    const control = driverForm.querySelector('button');
    if (!scope?.access.drivers || control.disabled) return;
    const fields = new FormData(driverForm);
    const name = fields.get('name').trim();
    if (!name) { showToast('Enter a driver name.'); return; }
    control.disabled = true;
    try {
      const result = await scope.client.from(driverTable).insert({
        fleet_id: scope.fleetId, name, equipment: fields.get('equipment').trim()
      }).select().single();
      if (state !== scope) return;
      if (result.error) throw result.error;
      scope.drivers = [...scope.drivers, result.data].sort((a, b) => a.name.localeCompare(b.name));
      driverForm.reset();
      paintDrivers();
      showToast('Driver added.');
      void refresh();
    } catch (error) {
      if (state === scope) showToast('Could not add the driver. Try again.');
    } finally {
      control.disabled = false;
    }
  }

  async function setAvailability(driver, availability, control) {
    const scope = state;
    if (!scope?.access.drivers) return;
    control.disabled = true;
    try {
      const result = await scope.client.from(driverTable).update({ availability }).eq('fleet_id', scope.fleetId)
        .eq('id', driver.id).eq('availability', driver.availability).select().maybeSingle();
      if (state !== scope) return;
      if (result.error) throw result.error;
      if (result.data) {
        scope.drivers = scope.drivers.map(entry => entry.id === driver.id ? result.data : entry);
        paintDrivers();
      }
      void refresh();
    } catch (error) {
      if (state === scope) showToast('Could not update availability. Try again.');
    } finally {
      control.disabled = false;
    }
  }

  function payInputs() {
    return {
      pickups: [{ date: stops.pickup.querySelector('[data-stop-field=date]')?.value ?? '' }],
      ...Object.fromEntries(['loadedMiles', 'firstLegMiles', 'payGross', 'driver1Pay', 'driver2Pay',
        'emptyMiles', 'firstLegEmptyMiles', 'fuelSurchargeOverride'].map(key => {
        const input = form.elements.namedItem(key);
        let value = input && !input.disabled ? input.value : '';
        if (key === 'fuelSurchargeOverride' && value && input.validity.valid) value = Number(value).toFixed(4);
        return [key, value];
      }))
    };
  }

  function assignedDriverIds() {
    return [form.elements.driver1.value || null,
      form.elements.secondDriverMode.value === 'assigned' ? form.elements.driver2.value || null : null];
  }

  function savedPay(drivers, inputs) {
    const original = edit.row?.details;
    const result = original?.driverPay;
    if (!result || (result.pending && edit.row.status !== 'completed')) return null;
    if (edit.row.driver_id !== drivers[0] || edit.row.second_driver_id !== drivers[1]) return null;
    if (edit.row.status === 'completed') return result;
    const matches = Object.keys(inputs).every(key =>
      key === 'pickups' ? (original.pickups?.[0]?.date || '') === inputs.pickups[0].date
        : (original[key] || '') === inputs[key]
    );
    return matches ? result : null;
  }

  function paintPayBreakdown(result, owners, assigned) {
    const breakdown = byId('dispatchOwnerPayBreakdown');
    const lines = [];
    if (owners.some(driver => driver.method === 'split')) {
      if (result?.weekStart) lines.push('Pickup week of ' + result.weekStart);
      if (result?.fuelRateCents != null) {
        const label = result.fuelOverride ? 'Load fuel surcharge override' : 'Weekly fuel surcharge rate';
        lines.push(label + ': ' + result.fuelRateCents + '¢ per mile');
      }
      if (result?.fuelSurcharge != null) lines.push('Fuel surcharge total: ' + payCurrency.format(result.fuelSurcharge));
      if (result?.splitBase != null) lines.push('Gross after fuel surcharge: ' + payCurrency.format(result.splitBase));
    }
    for (const driver of owners) {
      const calculated = result?.drivers.find(entry => entry.slot === driver.slot);
      const name = driver.name + ' · ' + payLabels[driver.method];
      if (driver.method === 'hourly') {
        lines.push(name + ' · Uses time-clock hours');
        continue;
      }
      const terms = driver.method === 'split' ? driver.splitPercent + '% driver split'
        : payRate.format(driver.mileRate) + ' per loaded mile';
      lines.push([name, terms, calculated?.amount != null ? payCurrency.format(calculated.amount) : calculated?.pending]
        .filter(Boolean).join(' · '));
      if (driver.emptyMileRate != null) {
        lines.push([driver.name, payRate.format(driver.emptyMileRate) + ' per empty mile',
          calculated?.emptyMiles == null ? '' : calculated.emptyMiles + ' empty mi',
          calculated?.emptyPay == null ? '' : payCurrency.format(calculated.emptyPay) + ' empty-mile pay']
          .filter(Boolean).join(' · '));
      }
    }
    breakdown.replaceChildren(...lines.map(line => element('p', line)));

    const totals = byId('dispatchAdditionalPayTotals');

    const summaries = [];
    for (const driver of assigned) {
      const extra = form.elements['driver' + driver.slot + 'AdditionalPay'];
      if (!extra.validity.valid || !(extra.valueAsNumber > 0)) continue;
      const calculated = result?.drivers.find(entry => entry.slot === driver.slot);
      const manual = form.elements['driver' + driver.slot + 'Pay'];
      const base = driver.type === 'owner_op' || companyCalculatedMethods.has(driver.method) ? calculated?.amount
        : manual.value !== '' && manual.validity.valid ? manual.valueAsNumber : null;
      const additional = Math.round(extra.valueAsNumber * 100);
      const parts = [driver.name, payCurrency.format(additional / 100) + ' additional pay'];
      if (base != null) {
        parts.push(payCurrency.format((Math.round(base * 100) + additional) / 100) + ' total pay');
      }
      summaries.push(element('p', parts.join(' · ')));
    }
    totals.replaceChildren(...summaries);
    const companyLines = assigned.filter(driver => driver.type === 'company' && companyCalculatedMethods.has(driver.method))
      .map(driver => {
        const entry = result?.drivers.find(item => item.slot === driver.slot);
        const parts = [driver.name + ' · ' + payLabels[driver.method]];
        if (driver.splitPercent != null) {
          parts.push(driver.splitPercent + '% of gross' + (entry?.percentAmount == null ? '' : ' = ' + payCurrency.format(entry.percentAmount)));
        }
        if (driver.mileRate != null) {
          parts.push(payRate.format(driver.mileRate) + ' per loaded mile' + (entry?.mileageAmount == null ? '' : ' = ' + payCurrency.format(entry.mileageAmount)));
        }
        if (entry?.amount != null) parts.push('Base pay ' + payCurrency.format(entry.amount));
        if (entry?.pending) parts.push(entry.pending);
        return element('p', parts.join(' · '));
      });
    byId('dispatchCompanyPayBreakdown').replaceChildren(...companyLines);
  }

  function paintDriverPay({ recalculate = false } = {}) {
    const panel = byId('dispatchDriverPay');
    const scope = state;
    const editor = edit;
    if (!panel || !scope || !editor) return;
    const ids = assignedDriverIds();
    const inputs = payInputs();
    const saved = savedPay(ids, inputs);
    const assigned = ids.flatMap((id, index) => {
      const profile = scope.drivers.find(driver => driver.id === id);
      if (!profile) return [];
      const terms = saved?.drivers.find(entry => entry.slot === index + 1);
      return [{
        slot: index + 1, name: profile.name, type: terms ? terms.type : profile.driver_type,
        method: terms ? terms.method : profile.pay_method,
        splitPercent: terms ? terms.splitPercent : profile.split_percent,
        mileRate: terms ? terms.mileRate : profile.mile_rate,
        emptyMileRate: terms ? terms.emptyMileRate : profile.empty_mile_rate
      }];
    });
    const owners = assigned.filter(driver => driver.type === 'owner_op');
    const company = assigned.filter(driver => driver.type !== 'owner_op');
    const manual = company.filter(driver => !companyCalculatedMethods.has(driver.method));
    const calculated = assigned.filter(driver => companyCalculatedMethods.has(driver.method) || driver.method === 'split');
    let category = editor.payCategory;
    if ((category === 'owner' && !owners.length) || (category === 'company' && !company.length) || !category) {
      category = owners.length ? 'owner' : company.length ? 'company' : null;
    }
    for (const [kind, drivers, control, section] of [
      ['owner', owners, 'dispatchOwnerPayTab', 'dispatchOwnerPayPanel'],
      ['company', company, 'dispatchCompanyPayTab', 'dispatchCompanyPayPanel']
    ]) {
      byId(control).disabled = !drivers.length;
      byId(control).setAttribute('aria-pressed', String(category === kind));
      toggle(section, category === kind);
    }
    for (const slot of [1, 2]) {
      const visible = manual.some(driver => driver.slot === slot);
      toggle('dispatchDriver' + slot + 'PayField', visible);
      form.elements['driver' + slot + 'Pay'].disabled = !visible;
    }
    if (byId('dispatchAdditionalPay')) {
      toggle('dispatchAdditionalPay', assigned.length > 0);
      for (const slot of [1, 2]) {
        const visible = assigned.some(driver => driver.slot === slot);
        toggle('dispatchDriver' + slot + 'AdditionalPayField', visible);
        form.elements['driver' + slot + 'AdditionalPay'].disabled = !visible;
      }
    }
    const unconfigured = manual.some(driver => !driver.type);
    const legacy = editor.row?.status === 'completed' && !editor.row.details.driverPay;
    const status = byId('dispatchPayStatus');
    status.textContent = !assigned.length ? 'Select a driver to see their pay setup.'
      : legacy ? 'This load was completed before pay profiles were added.'
      : unconfigured ? 'Set the driver type in Drivers to use a pay profile.' : '';
    if (saved || legacy || !calculated.length || !panel.open) {
      editor.payPreview = null;
      paintPayBreakdown(saved, owners, assigned);
      return;
    }

    const key = JSON.stringify([ids, inputs, calculated]);
    if (!recalculate && editor.payPreview?.key === key) {
      if (!status.textContent) status.textContent = editor.payPreview.message || '';
      paintPayBreakdown(editor.payPreview.result, owners, assigned);
      return;
    }
    const request = { key, message: 'Calculating driver pay…' };
    editor.payPreview = request;
    if (!status.textContent) status.textContent = request.message;
    paintPayBreakdown(null, owners, assigned);
    const active = () => state === scope && edit === editor && editor.payPreview === request;
    window.setTimeout(async () => {
      if (!active()) return;
      try {
        const { data, error } = await scope.client.rpc('calculate_dispatch_driver_pay', {
          requested_fleet_id: scope.fleetId, first_driver_id: ids[0],
          second_driver_id: ids[1], requested_details: inputs
        });
        if (error) throw error;
        request.result = data;
        request.message = '';
      } catch {
        request.message = 'Driver pay preview unavailable. Reopen Driver Pay to retry.';
      }
      if (active()) paintDriverPay();
    }, 170);
  }

  function paintPayProfileFields() {
    const form = byId('dispatchPayProfileForm');
    const owner = form.elements.driverType.value === 'owner_op';
    const company = form.elements.driverType.value === 'company';
    const companyMethod = form.elements.companyPayMethod;
    if (companyMethod) {
      toggle('dispatchProfileCompanyMethodField', company);
      companyMethod.disabled = !company;
    }
    const method = company ? companyMethod.value : form.elements.payMethod.value;
    for (const [field, input, visible] of [
      ['dispatchProfileMethodField', form.elements.payMethod, owner],
      ['dispatchProfileSplitField', form.elements.splitPercent, (owner && method === 'split') || (company && ['load_percent', 'higher_of'].includes(method))],
      ['dispatchProfileMileField', form.elements.mileRate, (owner || company) && ['per_mile', 'higher_of'].includes(method)]
    ]) {
      toggle(field, visible);
      input.disabled = !visible;
      input.required = visible;
    }
    const emptyMile = owner && ['split', 'per_mile'].includes(method);
    toggle('dispatchProfileEmptyMileField', emptyMile);
    form.elements.emptyMileRate.disabled = !emptyMile;
  }

  function editPayProfile(driver) {
    if (!state?.access.paySettings) return;
    const form = byId('dispatchPayProfileForm');
    if (form.querySelector('button[type=submit]').disabled) return;
    state.payProfileId = driver.id;
    const { driverType, payMethod, companyPayMethod, splitPercent, mileRate, emptyMileRate } = form.elements;
    driverType.value = driver.driver_type ?? '';
    payMethod.value = driver.driver_type === 'owner_op' ? driver.pay_method ?? '' : '';
    if (companyPayMethod) companyPayMethod.value = driver.driver_type === 'company' ? driver.pay_method ?? '' : '';
    splitPercent.value = driver.split_percent ?? '';
    mileRate.value = driver.mile_rate ?? '';
    emptyMileRate.value = driver.empty_mile_rate ?? '';
    byId('dispatchPayProfileHeading').textContent = driver.name + ' pay profile';
    toggle('dispatchPayProfile', true);
    paintPayProfileFields();
    driverType.focus();
    form.scrollIntoView({ block: 'nearest' });
  }

  async function savePayProfile(event) {
    event.preventDefault();
    const scope = state;
    const form = event.currentTarget;
    const control = form.querySelector('button[type=submit]');
    if (!scope?.access.paySettings || !scope.payProfileId || control.disabled) return;
    const data = new FormData(form);
    const driverType = data.get('driverType');
    const profile = {
      driver_type: driverType, pay_method: (driverType === 'company' ? data.get('companyPayMethod') : data.get('payMethod')) || null,
      split_percent: data.get('splitPercent') || null, mile_rate: data.get('mileRate') || null,
      empty_mile_rate: data.get('emptyMileRate') || null
    };
    control.disabled = true;
    try {
      const { data: driver, error } = await scope.client.from(driverTable).update(profile)
        .eq('fleet_id', scope.fleetId).eq('id', scope.payProfileId).select().single();
      if (error) throw error;
      if (state !== scope) return;
      scope.drivers = scope.drivers.map(entry => entry.id === driver.id ? driver : entry);
      scope.payProfileId = null;
      toggle('dispatchPayProfile', false);
      paintDrivers();
      paintDriverPay({ recalculate: true });
      showToast('Driver pay profile saved.');
      void refresh();
    } catch {
      if (state === scope) showToast('Could not save the driver pay profile.');
    } finally {
      control.disabled = false;
    }
  }

  if (byId('dispatchDriverPay')) {
    byId('dispatchDriverPay').addEventListener('toggle', () => paintDriverPay({ recalculate: true }));
    byId('dispatchOwnerPayTab').addEventListener('click', () => {
      edit.payCategory = 'owner';
      paintDriverPay();
    });
    byId('dispatchCompanyPayTab').addEventListener('click', () => {
      edit.payCategory = 'company';
      paintDriverPay();
    });
    byId('dispatchPayProfileForm').addEventListener('input', paintPayProfileFields);
    byId('dispatchPayProfileForm').addEventListener('submit', savePayProfile);
    byId('dispatchPayProfileCancel').addEventListener('click', () => {
      toggle('dispatchPayProfile', false);
    });

  }

  form.addEventListener('input', event => {
    const name = event.target.name;
    if (name === 'loadedMiles') trackManualMiles();
    if (name === 'driver1' && (!edit.row || edit.row.status === 'draft')) fillDriverEquipment();
    if (name === 'truckNumber') {
      delete edit.autoTruck;
      edit.truckFromDriver = false;
    }
    if (name === 'trailerNumber') {
      delete edit.autoTrailer;
      edit.trailerFromDriver = false;
      form.elements.trailerNumber.placeholder = '';
    }
    const slot = name === 'driver1' ? 1
      : name === 'driver2' || (name === 'secondDriverMode' && event.target.value !== 'assigned') ? 2 : null;
    const additionalPay = slot && form.elements.namedItem('driver' + slot + 'AdditionalPay');
    if (additionalPay) additionalPay.value = '';
    if (event.target.dataset.stopField === 'company') paintTrailerStops();
    markEdited();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    void saveLoad(event.submitter?.value || 'current');
  });
  for (const control of form.querySelectorAll('[data-dispatch-add-stop]')) {
    control.addEventListener('click', () => {
      const kind = control.dataset.dispatchAddStop;
      const before = stops[kind].children.length;
      addStop(kind);
      if (stops[kind].children.length > before) {
        paintTrailerStops();
        markEdited();
        stops[kind].lastElementChild.querySelector('input').focus();
      }
    });
  }
  byId('dispatchProRetry').addEventListener('click', () => { void reservePro(); });
  byId('dispatchEstimateRouteMiles').addEventListener('click', () => { void routeEstimate(true); });
  byId('dispatchComplete').addEventListener('click', () => { void saveLoad('completed'); });
  byId('dispatchNewLoad').addEventListener('click', () => {
    if (canOpenLoad()) {
      installEditor();
      selectTab('create', true);
    }
  });
  byId('dispatchReload').addEventListener('click', refresh);
  byId('dispatchLoadSearch').addEventListener('input', paintLoads);
  loadDriverFilter.addEventListener('change', () => {
    if (!state?.access.dispatch) return;
    state.loadDriver = loadDriverFilter.value;
    paintLoads();
  });
  byId('dispatchHistoryFilter').addEventListener('change', event => {
    paintHistory();
    if (event.currentTarget.value === 'saved') void readSavedLoads(state);
  });
  byId('dispatchHistoryFilterValue').addEventListener('change', event => {
    if (!state?.access.dispatch) return;
    const mode = byId('dispatchHistoryFilter').value;
    if (mode === 'driver') {
      state.loadDriver = event.currentTarget.value;
      paintLoads();
    } else {
      state.historyFilters[mode] = event.currentTarget.value;
      paintHistory();
    }
  });
  byId('dispatchWatchedOnly').addEventListener('change', paintLoads);
  byId('dispatchSelectWatched').addEventListener('click', event => {
    const control = event.currentTarget;
    const choosing = control.getAttribute('aria-pressed') !== 'true';
    control.setAttribute('aria-pressed', String(choosing));
    control.textContent = choosing ? 'Done selecting' : 'Select watched loads';
    if (choosing) byId('dispatchWatchedOnly').checked = false;
    paintLoads();
  });
  for (const id of ['dispatchDayFilter', 'dispatchDayDate', 'dispatchDayRoute']) {
    byId(id).addEventListener('change', () => {
      dayLimit = dayPageSize;
      paintDay();
    });
  }
  byId('dispatchDayClearDate').addEventListener('click', () => {
    const date = byId('dispatchDayDate');
    date.value = '';
    date.focus({ preventScroll: true });
    dayLimit = dayPageSize;
    paintDay();
  });
  byId('dispatchDayMore').addEventListener('click', () => {
    dayLimit += dayPageSize;
    paintDay();
  });
  byId('dispatchDetailWatch').addEventListener('click', event => toggleWatch(getLoad(progressView?.id()), event.currentTarget));
  byId('dispatchDetailSaveLoad').addEventListener('click', () => void saveLoadForRedispatch(getLoad(progressView?.id())));
  byId('dispatchDetailRedispatch').addEventListener('click', () => {
    const load = getLoad(progressView?.id());
    if (state?.access.dispatch && load && ['current', 'completed'].includes(load.status)) openLoad(redispatchSetup(load), 'saved');
  });
  byId('dispatchReviewDeparture').addEventListener('click', () => void acceptBoardDeparture(getLoad(progressView?.id())));
  byId('dispatchDriverSearch').addEventListener('input', paintDrivers);
  byId('dispatchDriverFilter').addEventListener('change', paintDrivers);
  driverForm.addEventListener('submit', addDriver);

  function getLoad(id) {
    return state?.loads.find(load => load.id === id);
  }

  function getRouteNumber(load) {
    if (!load) return '';
    const contract = load.contract_load_id ? getLoad(load.contract_load_id) : load.status === 'contract' ? load : null;
    if (contract) return contract.details.routeNumber || 'R-' + contract.pro_number;
    return load.details.routeNumber || '';
  }

  function viewLoad(load, returnTab) {
    const latest = getLoad(load.id) || load;
    if (!progressView) {
      openLoad(latest);
      return;
    }
    const tab = ['completed','contract'].includes(latest.status) ? 'history' : 'current';
    selectTab(returnTab || tab, false, 'detail');
    watchLoad(latest.id);
    progressView.show(latest.id);
    void readLoadContacts(latest);
    paintLoads();
  }

  function pulse(id) {
    const scope = state;
    clearTimeout(scope.updates.get(id));
    const timer = setTimeout(() => {
      if (state !== scope || scope.updates.get(id) !== timer) return;
      scope.updates.delete(id);
      const row = [...byId('dispatchRailList').children].find(button => button.dataset.loadId === id);
      if (row) row.dataset.updated = 'false';
      const board = [...byId('dispatchCurrentList').querySelectorAll('[data-board-load]')].find(card => card.dataset.boardLoad === id);
      if (board) board.dataset.updated = 'false';
      if (progressView?.id() === id) {
        byId('dispatchLoadDetail').dataset.updated = 'false';
        toggle('dispatchLiveUpdate', false);
      }
    }, 2800);
    scope.updates.set(id, timer);
  }

  function revision(load) {
    const fractions = /\.([0-9]+)/.exec(load.updated_at)?.[1] || '';
    return Date.parse(load.updated_at) * 1_000 + Number(fractions.padEnd(6, '0').slice(3, 6));
  }

  function mergeLoad(load, animate = false) {
    if (!state || load.fleet_id !== state.fleetId) return false;
    const existing = getLoad(load.id);
    if (existing && revision(existing) >= revision(load)) return false;
    state.loads = [load, ...state.loads.filter(item => item.id !== load.id)];
    if (animate && (load.status === 'current' || progressView?.id() === load.id)) pulse(load.id);
    return true;
  }

  async function recordProgress(load, action, key, instant) {
    const scope = state;
    if (!scope || !canEditLoad(load.id)) return false;
    try {
      const { data, error } = await scope.client.rpc('record_dispatch_progress', {
        requested_load_id: load.id, expected_updated_at: load.updated_at, requested_action: action,
        requested_stop_key: key, requested_arrival_at: instant
      });
      if (state !== scope) return false;
      if (error) throw error;
      if (!data) throw new Error('Missing saved progress');
      mergeLoad(data, true);
      paintLoads();
      paintDrivers();
      if (action === 'complete') {
        showToast(proLabel(load.pro_number) + ' moved to Load History.');
        if (progressView?.id() === load.id) viewLoad(data);
      }
      return true;
    } catch (error) {
      if (state === scope) {
        showToast(['22023', '40001', '55P03'].includes(error.code) ? error.message : 'Could not record load progress.');
        if (error.code === '40001') await refresh();
        if (error.code === '55P03') void renewLease();
      }
      return false;
    }
  }

  function showStopInfoError(message = '') {
    byId('dispatchStopInfoError').textContent = message;
    toggle('dispatchStopInfoError', Boolean(message));
  }

  function fillStopInfo() {
    const stop = stopInfoSession.stops.find(({ key }) => key === stopInfoForm.elements.stop.value);
    const report = stop.progress.driverReport || {};
    const values = stopInfoSession.drafts.get(stop.key) || report;
    for (const field of stopInfoFields) field.value = values[field.name] ?? '';
    void hazmatReference.update(stopInfoForm.elements.commodity);
    const trailer = stopInfoForm.elements.trailer;
    trailer.readOnly = Boolean(report.bobtail || report.pickedTrailer);
    trailer.placeholder = report.bobtail ? 'Bobtail' : report.pickedTrailer || '';
    showStopInfoError();
  }

  function openStopInfo() {
    const load = getLoad(progressView?.id());
    if (!load || !canEditLoad(load.id) || !['current', 'completed'].includes(load.status)) return;
    const { stops, next } = dispatchProgress.summarize(load);
    if (!stops.length) return;
    stopInfoSession = { load, stops, drafts: new Map(), saving: false };
    byId('dispatchStopInfoPro').textContent = proLabel(load.pro_number);
    const picker = stopInfoForm.elements.stop;
    picker.replaceChildren(...stops.map(stop => {
      const name = (stop.kind === 'pickup' ? 'Pickup ' : 'Delivery ') + (stop.index + 1);
      return new Option([name, stop.company].filter(Boolean).join(' · '), stop.key);
    }));
    const recent = stops.findLast(stop => stop.progress.completedAt);
    picker.value = (next?.progress.arrivalAt ? next : recent || next).key;
    fillStopInfo();
    stopInfoDialog.showModal();
  }

  function stopInfoValues() {
    return Object.fromEntries(stopInfoFields.filter(field => !field.readOnly).map(field => [field.name, field.value.trim()]));
  }

  function setStopInfoSaving(saving) {
    for (const field of stopInfoForm.elements) field.disabled = saving;
    stopInfoForm.querySelector('[type=submit]').textContent = saving ? 'Saving…' : 'Save Load Info';
  }

  stopInfoForm.elements.stop.addEventListener('change', fillStopInfo);
  stopInfoForm.addEventListener('input', event => {
    if (event.target.matches('[data-dispatch-stop-info]')) {
      stopInfoSession?.drafts.set(stopInfoForm.elements.stop.value, stopInfoValues());
    }
  });
  byId('dispatchStopInfoCancel').addEventListener('click', () => stopInfoDialog.close());
  stopInfoDialog.addEventListener('cancel', event => {
    if (stopInfoSession?.saving) event.preventDefault();
  });
  stopInfoForm.addEventListener('submit', async event => {
    event.preventDefault();
    const session = stopInfoSession;
    const scope = state;
    if (!scope || !session || session.saving) return;
    const { load } = session;
    if (!canEditLoad(load.id)) {
      showStopInfoError('Editing access is unavailable. Close and reopen Add Load Info to try again.');
      return;
    }
    const target_stop = stopInfoForm.elements.stop.value;
    const load_info = stopInfoValues();
    session.saving = true;
    setStopInfoSaving(true);
    showStopInfoError();
    try {
      const { data, error } = await scope.client.rpc('save_dispatch_stop_info', {
        target_load: load.id, target_stop, expected_updated_at: load.updated_at, editing_session: lease.token, load_info
      });
      if (state !== scope || stopInfoSession !== session) return;
      if (error) throw error;
      if (!data) throw new Error('Could not save load info. Try again.');
      mergeLoad(data);
      paintLoads();
      progressView?.paint();
      stopInfoDialog.close();
      showToast('Load info saved.');
    } catch (error) {
      if (stopInfoSession !== session) return;
      showStopInfoError(['22023', '40001', '55P03'].includes(error.code) ? error.message : 'Could not save load info. Try again.');
      if (error.code === '40001') void refresh();
      if (error.code === '55P03') void renewLease();
    } finally {
      if (stopInfoSession === session) {
        session.saving = false;
        setStopInfoSaving(false);
      }
    }
  });

  async function acceptBoardDeparture(load) {
    const scope = state;
    if (!scope?.access.dispatch || load?.status !== 'current' || scope.boardReviews.has(load.id)) return;
    const { pending, canReviewDeparture } = dispatchProgress.boardState(load);
    if (!canReviewDeparture) return;
    const openLease = lease?.id === load.id ? lease : null;
    if (openLease && !canEditLoad(load.id)) return;
    const target = openLease || { scope, id: load.id, token: crypto.randomUUID() };
    scope.boardReviews.add(load.id);
    paintLoads();
    progressView?.paint();
    try {
      if (!openLease) {
        const { data, error } = await leaseRpc(target, 'acquire');
        if (error) throw error;
        if (!data?.writable) throw new Error('Another dispatcher has this load open.');
        target.writable = true;
      }
      if (state !== scope) return;
      const { data, error } = await scope.client.rpc('review_dispatch_departure', {
        target_load:load.id, expected_updated_at:load.updated_at, editing_session:target.token,
        target_stop:pending?.key ?? null
      });
      if (state !== scope) return;
      if (error) throw error;
      if (!data) throw new Error('The departure review could not be saved.');
      mergeLoad(data);
      paintDrivers();
      paintDriverUpdates();
      if (data.status === 'completed' && progressView?.id() === load.id) selectTab(selectedTab === 'day' ? 'day' : 'current');
      showToast(proLabel(load.pro_number) + (data.status === 'completed' ? ' completed' : ' · Departure accepted'));
    } catch (error) {
      if (state !== scope) return;
      showToast(error.message || 'The departure review could not be saved.');
      if (error.code === '40001') await refresh();
      if (error.code === '55P03' && openLease) void renewLease();
    } finally {
      if (!openLease) releaseLease(target);
      scope.boardReviews.delete(load.id);
      if (state === scope) {
        paintLoads();
        progressView?.paint();
      }
    }
  }

  function visible() {
    return !document.hidden && Boolean(byId('dispatchWorkspace').getClientRects().length);
  }

  function canEditLoad(id) {
    return lease?.id === id && lease.writable && lease.until > Date.now();
  }

  function paintLeaseStatus(elementId, id) {
    const control = byId(elementId);
    const show = Boolean(id) && !canEditLoad(id);
    control.textContent = show ? (lease?.message || 'Checking editing access…') : '';
    control.classList.toggle('hidden', !show);
  }

  function leaseRpc(target, action, args = {}) {
    return target.scope.client.rpc('dispatch_load_control', {
      action, target_id: target.id, session_id: target.token, ...args
    });
  }

  function releaseLease(target) {
    if (target?.writable) void leaseRpc(target, 'release').catch(() => {});
  }

  function repaintLease() {
    if (edit && editorVisible()) {
      paintEditor();
      updateEditorZips();
    }
    progressView?.paint();
  }

  function watchLoad(id) {
    if ((lease?.id ?? null) === (id ?? null)) return;
    const previous = lease;
    lease = id && state ? { id, scope: state, token: crypto.randomUUID() } : null;
    releaseLease(previous);
    if (lease) void renewLease();
    repaintLease();
  }

  async function renewLease() {
    const target = lease;
    if (!target || target.pending) return;
    target.pending = true;
    const started = Date.now();
    try {
      const { data, error } = await leaseRpc(target, 'acquire');
      if (error) throw error;
      target.writable = data?.writable === true;
      target.until = started + 55_000;
      target.message = target.writable ? '' : 'Read only. Another dispatcher has this load open.';
      if (lease !== target) releaseLease(target);
    } catch {
      target.writable = false;
      target.message = 'Could not check editing access. Retrying…';
    } finally {
      target.pending = false;
      if (lease === target) repaintLease();
    }
  }

  function pageChanged() {
    if (!visible()) {
      if (!byId('dispatchWorkspace').getClientRects().length) closeLocationDialogs();
      watchLoad(null);
      return;
    }
    const id = progressView?.id() || (editorVisible() ? edit?.row?.id : null);
    watchLoad(id);
  }

  function closeLocationDialogs() {
    chooseSavedLocation = null;
    if (locationPicker.open) locationPicker.close();
    if (locationMessage.open) locationMessage.close();
    clearLocationMessage();
    byId('dispatchSavedLocationChoices').replaceChildren();
  }

  async function saveLoadAction(load, action, args) {
    const target = lease;
    if (!canEditLoad(load.id)) return false;
    const scope = state;
    try {
      const { data, error } = action === 'relay_assign'
        ? await scope.client.rpc('assign_dispatch_relay_driver', {
          target_load: load.id, expected_updated_at: load.updated_at, editing_session: target.token, next_driver: args.driver
        })
        : await leaseRpc(target, action, args);
      if (state !== scope) return false;
      if (error) throw error;
      mergeLoad(data, true);
      paintLoads();
      if (action === 'relay_drop' || action === 'relay_depart' || action === 'relay_assign') paintDrivers();
      if (action === 'relay_assign') void readLoadContacts(data);
      return true;
    } catch (error) {
      if (state === scope) {
        showToast(error.message || 'Could not save the load update.');
        if (error.code === '40001') await refresh();
        if (error.code === '55P03') void renewLease();
      }
      return false;
    }
  }

  function updateClock() {
    if (!progressEnabled || !visible()) return;
    const now = Date.now();
    const clock = byId('dispatchClock');
    clock.textContent = dispatchProgress.clockText(now, undefined, true);
    clock.dateTime = new Date(now).toISOString();
    const minute = Math.floor(now / 60_000);
    if (state?.clockMinute === minute || !state) return;
    state.clockMinute = minute;
    checkWatchedHolds();
    for (const row of byId('dispatchRailList').children) {
      const load = getLoad(row.dataset.loadId);
      if (!load) continue;
      const { status } = dispatchProgress.summarize(load, now);
      const badge = row.querySelector('.dispatch-status');
      if (badge.textContent !== status[0]) badge.textContent = status[0];
      badge.dataset.tone = row.dataset.tone = status[1];
    }
    const current = getLoad(progressView?.id());
    if (current && current.status !== 'contract') {
      const status = dispatchProgress.summarize(current, now).status;
      const badge = byId('dispatchDetailStatus');
      if (badge.textContent !== status[0]) badge.textContent = status[0];
      badge.dataset.tone = status[1];
    }
  }

  function watch(scope) {
    if (!progressEnabled) return;
    if (typeof scope.client.channel === 'function') {
      const target = { schema: 'public', table: loadTable, filter: 'fleet_id=eq.' + scope.fleetId };
      const applied = event => {
        if (state !== scope || !event.new?.id) return;
        const previous = getLoad(event.new.id);
        if (!mergeLoad(event.new, scope.loaded && visible())) return;
        if (!visible()) return;
        const updates = newDriverUpdates(event.new, previous);
        if (scope.loaded) announceDriverUpdates(updates);
        if (updates.length || previous?.status !== event.new.status) paintDriverUpdates();
        paintLoads();
        paintDrivers();
        progressView?.paint();
        const current = getLoad(progressView?.id());
        if (current && scope.loadContacts?.key !== loadContactKey(current)) void readLoadContacts(current);
      };
      scope.channel = scope.client.channel('dispatch-loads-' + scope.fleetId + (siteSplitView.isPane ? '-split' : ''))
        .on('postgres_changes', { ...target, event: 'UPDATE' }, applied)
        .on('postgres_changes', { ...target, event: 'INSERT' }, applied)
        .subscribe();
    }
    scope.poll = setInterval(() => { if (visible()) void refresh(); }, 30_000);
    scope.leasePoll = setInterval(() => {
      if (!visible()) watchLoad(null);
      else if (lease) void renewLease();
    }, 8_000);
    scope.clock = setInterval(updateClock, 1_000);
  }

  if (progressEnabled) {
    byId('dispatchDetailAddInfo').addEventListener('click', openStopInfo);
    progressView = dispatchProgress.bind({
      byId, toggle, element, button, getLoad, getLoads: () => state?.loads || [], getRouteNumber,
      historyColumnKey: () => currentUser?.id && state?.fleetId
        ? 'rigtracker-contract-history-columns:' + currentUser.id + ':' + state.fleetId : null,
      loadDrivers, loadBols, loadDriverContacts, displayedDriverIds, unassignedDriver, messageDriver, proLabel, describeRoute: route,
      editLoad: load => openLoad(load), back: () => selectTab(selectedTab, true),
      setProgress: recordProgress, hasUpdate: id => Boolean(state?.updates.has(id)),
      isReviewing: id => Boolean(state?.boardReviews.has(id)),
      canEdit: canEditLoad, paintLeaseStatus, saveLoadAction, relayDriverChoices,
      openRateConfirmation: attachment => viewRateConfirmation(attachment)
    });
    document.addEventListener('visibilitychange', () => {
      pageChanged();
      if (state && visible()) {
        updateClock();
        void refresh();
      }
    });
  }

  function reset() {
    closeLocationDialogs();
    if (stopInfoDialog.open) stopInfoDialog.close();
    stopInfoSession = null;
    setStopInfoSaving(false);
    cancelRouteEstimate();
    resetEditorZips();
    locationZipLookup.reset();
    watchLoad(null);
    if (state) {
      if (state.channel) void state.client.removeChannel(state.channel);
      clearInterval(state.poll);
      clearInterval(state.clock);
      clearInterval(state.leasePoll);
      for (const timer of state.updates.values()) clearTimeout(timer);
    }
    progressView?.reset();
    state = null;
    edit = null;
    selectedTab = 'current';
    form.reset();
    driverForm.reset();
    locationForm.reset();
    byId('dispatchLocationSearch').value = '';
    byId('dispatchLocationHeading').textContent = 'Add a location';
    byId('dispatchLocationSave').disabled = byId('dispatchLocationCancel').disabled = false;
    locationForm.classList.add('hidden');
    byId('dispatchLocationAdd').setAttribute('aria-expanded', 'false');
    paintLocations();
    toggle('dispatchPayProfile', false);
    byId('dispatchLoadSearch').value = '';
    loadDriverFilter.replaceChildren(new Option('All drivers',''));
    byId('dispatchHistoryFilter').value = 'driver';
    byId('dispatchHistoryFilterValue').replaceChildren(new Option('All drivers',''));
    byId('dispatchWatchedOnly').checked = false;
    byId('dispatchSelectWatched').textContent = 'Select watched loads';
    byId('dispatchSelectWatched').setAttribute('aria-pressed', 'false');
    byId('dispatchDayDate').value = '';
    byId('dispatchDayFilter').value = 'recent';
    byId('dispatchDayRoute').replaceChildren(new Option('Select a route', ''));
    dayLimit = dayPageSize;
    delete byId('dispatchWorkspace').dataset.board;
    byId('dispatchDriverSearch').value = '';
    byId('dispatchDriverFilter').value = '';
    for (const id of ['dispatchRailList', 'dispatchTransitList', 'dispatchWorkingList', 'dispatchIssueList', 'dispatchDayList',
      'dispatchDraftList', 'dispatchSavedLoadList', 'dispatchSavedLoadTabs',
      'dispatchHistoryList', 'dispatchDriversList', 'dispatchDriverUpdates', 'dispatchPickups', 'dispatchReceivers',
      'dispatchShipperContacts', 'dispatchReceiverContacts']) byId(id).replaceChildren();
    byId('dispatchSavedLoadStatus').textContent = '';
    byId('dispatchSavedLoadAddTab').disabled = true;
    toggle('dispatchSavedLoadRenameTab',false);
    toggle('dispatchSavedLoadRemoveTab',false);
    toggle('dispatchReadError', false);
  }

  function open(client, fleetId, stage, tab, access = ownerAccess) {
    const ready = stage === 'ready' && Boolean(fleetId);
    toggle('dispatchGate', !ready);
    toggle('dispatchWorkspace', ready);
    if (!ready) {
      if (stage === 'ready' && state) reset();
      const missing = stage === 'ready' && !fleetId;
      byId('dispatchGateMessage').textContent = missing
        ? (fleetSection === 'drivers' ? 'Set your Fleet ID to view driver profiles.' : 'Set your Fleet ID to start using Dispatch.')
        : stage === 'error' ? 'Could not load your fleet.' : 'Loading your fleet…';
      toggle('dispatchGateSettings', missing);
      toggle('dispatchGateRetry', stage === 'error');
      if (tab) selectedTab = tab;
      return;
    }
    byId('dispatchWorkspace').classList.toggle('office-drivers-only',!access.dispatch);
    const truckNumber = byId('dispatchTruckNumber');
    if (access.ownerOpTrucks) truckNumber.setAttribute('list', 'dispatchOwnerOpTrucks');
    else truckNumber.removeAttribute('list');
    byId('dispatchOwnerOpTrucks').replaceChildren(...(access.ownerOpTrucks || []).map(unit => new Option(unit)));
    toggle('companyDispatchMessagesButton',access.messages);
    if (state?.fleetId !== fleetId || state.client !== client || JSON.stringify(state.access) !== JSON.stringify(access)) {
      const destination = tab || selectedTab;
      reset();
      const watchKey = 'rigtracker-dispatch-watch:' + currentUser?.id + ':' + fleetId;
      let watchedLoads = new Set();
      try { watchedLoads = new Set(JSON.parse(localStorage.getItem(watchKey)) || []); } catch {}
      state = { client, fleetId, access, watchKey, watchedLoads, loads: [], drivers: [], locations: [], locationVersion: 0,
        updates: new Map(), boardReviews: new Set(), loaded: false, failed: false };
      watch(state);
      paintLoads();
      paintDrivers();
      installEditor();
      selectTab(destination);
      void readLocations(state);
    } else if (tab) {
      navigateTab(tab);
    }
    updateClock();
    return refresh();
  }

  async function openRecord(id, returnTab) {
    if (!getLoad(id)) await refresh();
    const load = getLoad(id);
    if (load) viewLoad(load, returnTab);
  }

  function openPayProfile(id) {
    const driver = state?.drivers.find(entry => entry.id === id);
    if (driver) editPayProfile(driver);
    return Boolean(driver);
  }

  return { open, reset, reload: refresh, openRecord, openPayProfile, pageChanged, useSavedLocation, validationFeedback,
    refreshPayPreview: () => paintDriverPay({ recalculate: true }) };
})();
