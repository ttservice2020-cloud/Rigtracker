const fleetProcessingSections = (() => {
  const byId = id => document.getElementById(id);
  const table = 'fleet_processing_sections';
  const menu = byId('fleetProcessingMenu');
  const list = byId('fleetProcessingCustomMenu');
  const page = byId('fleetProcessingSectionPage');
  const title = byId('fleetProcessingSectionTitle');
  const body = byId('fleetProcessingSectionBody');
  const content = byId('fleetProcessingSectionContent');
  const dialog = byId('fleetProcessingSectionDialog');
  const form = byId('fleetProcessingSectionForm');
  const close = byId('fleetProcessingEditorClose');
  const save = byId('fleetProcessingEditorSave');
  const status = byId('fleetProcessingEditorStatus');
  let workspace;
  let editing;

  function active(scope) {
    return workspace === scope && currentUser === scope.user && adminFleetId === scope.fleet;
  }

  function getWorkspace() {
    if (!currentUser || accountTypeFor(currentUser) !== 'fleet' || !adminFleetId) return null;
    if (workspace?.user !== currentUser || workspace.fleet !== adminFleetId) {
      reset();
      workspace = {user:currentUser,fleet:adminFleetId,sections:[]};
    }
    return workspace;
  }

  function render(scope) {
    list.replaceChildren(...scope.sections.map(section => {
      const control = document.createElement('button');
      control.type = 'button';
      control.textContent = section.title;
      if (scope.selected === section.id) control.dataset.fleetPage = page.id;
      control.addEventListener('click',() => openSection(scope,section));
      return control;
    }));
    if (page.classList.contains('active')) {
      const selected = scope.sections.find(section => section.id === scope.selected);
      if (selected) paintSection(selected);
      syncFleetAdminNav(page.id);
    }
  }

  function paintSection(section) {
    title.textContent = section.title;
    body.textContent = section.body;
    content.classList.toggle('hidden',!section.body);
  }

  function openSection(scope,section) {
    if (!active(scope)) return;
    scope.selected = section.id;
    paintSection(section);
    render(scope);
    showPage(page.id);
  }

  async function refresh(scope) {
    const token = scope.request = {};
    const sections = [];
    const pageSize = 200;
    try {
      while (active(scope) && scope.request === token) {
        const {data,error} = await supabaseClient.from(table).select('id,title,body,revision')
          .eq('fleet_id',scope.fleet).order('title').order('id').range(sections.length,sections.length + pageSize - 1);
        if (!active(scope) || scope.request !== token) return;
        if (error) throw error;
        sections.push(...data);
        if (data.length < pageSize) {
          scope.sections = sections;
          render(scope);
          return;
        }
      }
    } catch (error) {
      if (active(scope) && scope.request === token && menu.open) showToast(error.message || 'Could not load Processing sections.');
    }
  }

  function openEditor(section = null) {
    const scope = getWorkspace();
    if (!scope) {
      if (currentUser && accountTypeFor(currentUser) === 'fleet') return showFleetSection('settings');
      return;
    }
    if (dialog.open) return;
    editing = {scope,section};
    byId('fleetProcessingEditorTitle').textContent = section ? 'Edit Processing Section' : 'Add Processing Section';
    form.elements.title.value = section?.title || '';
    form.elements.body.value = section?.body || '';
    status.textContent = '';
    dialog.showModal();
  }

  function busy(value) {
    close.disabled = save.disabled = form.elements.title.disabled = form.elements.body.disabled = value;
  }

  form.addEventListener('submit',async event => {
    event.preventDefault();
    const draft = editing;
    if (!draft || save.disabled || !active(draft.scope) || !form.reportValidity()) return;
    const {scope,section} = draft;
    const name = form.elements.title.value.trim();
    if (!name || ['load processing','truck work orders','add section'].includes(name.toLowerCase())) {
      status.textContent = 'Choose a different section name.';
      form.elements.title.focus();
      return;
    }
    const values = {title:name,body:form.elements.body.value.trim()};
    const target = supabaseClient.from(table);
    busy(true);
    status.textContent = 'Saving section…';
    try {
      const query = section
        ? target.update({...values,revision:crypto.randomUUID()}).eq('fleet_id',scope.fleet).eq('id',section.id).eq('revision',section.revision)
        : target.insert({fleet_id:scope.fleet,...values});
      const {data,error} = await query.select('id,title,body,revision').maybeSingle();
      if (editing !== draft || !active(scope)) return;
      if (error) throw error;
      if (!data) {
        void refresh(scope);
        throw Error('This section changed. Close the editor and reopen it to see the latest version.');
      }
      scope.request = null;
      scope.sections = [...scope.sections.filter(item => item.id !== data.id),data]
        .sort((a,b) => a.title.localeCompare(b.title));
      dialog.close();
      openSection(scope,data);
      showToast('Processing section saved.');
    } catch (error) {
      if (editing === draft && active(scope)) status.textContent = error.code === '23505'
        ? 'A Processing section already uses that name.' : error.message || 'Could not save this Processing section.';
    } finally {
      if (editing === draft) busy(false);
    }
  });

  menu.addEventListener('toggle',() => {
    if (!menu.open) return;
    const scope = getWorkspace();
    if (scope) void refresh(scope);
  });
  byId('fleetProcessingAddSection').addEventListener('click',() => openEditor());
  byId('fleetProcessingEditSection').addEventListener('click',() => {
    const section = workspace?.sections.find(item => item.id === workspace.selected);
    if (section) openEditor(section);
  });
  close.addEventListener('click',() => dialog.close());
  dialog.addEventListener('cancel',event => { if (save.disabled) event.preventDefault(); });
  dialog.addEventListener('close',() => {
    if (dialog.open) return;
    editing = null;
    busy(false);
    form.reset();
    status.textContent = '';
  });

  function reset() {
    workspace = editing = null;
    if (dialog.open) dialog.close();
    list.replaceChildren();
    title.textContent = body.textContent = '';
    content.classList.add('hidden');
    busy(false);
  }

  return {reset};
})();
