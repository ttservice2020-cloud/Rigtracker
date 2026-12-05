const officePayroll = (() => {
  const byId = id => document.getElementById(id);
  const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const payrollDateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
  const currency = new Intl.NumberFormat(undefined, { style:'currency', currency:'USD' });
  const dialog = byId('officePayrollShiftDialog');
  const shiftForm = byId('officePayrollShiftForm');
  const shiftSave = byId('officePayrollShiftSave');
  const shiftCancel = byId('officePayrollShiftCancel');
  const shiftStatus = byId('officePayrollShiftStatus');
  const tabs = [...byId('officePayrollTabs').querySelectorAll('button')];
  const salaryForm = byId('officePayrollSalaryForm');
  const salaryEmployee = salaryForm.elements.employee;
  const salaryStatus = byId('officePayrollSalaryStatus');
  const hourlyFrom = byId('officePayrollFrom');
  const hourlyTo = byId('officePayrollTo');
  const hourlyPeriod = payrollSchedules.picker(byId('officeHourlyPeriod'), hourlyFrom, hourlyTo, () => void refresh());
  const salaryPeriod = payrollSchedules.picker(byId('officeSalaryPeriod'), salaryForm.elements.starts, salaryForm.elements.ends, () => {});
  const scheduleForm = byId('officePayrollScheduleForm');
  const scheduleFields = byId('officeScheduleFields');
  const scheduleStatus = byId('officeScheduleStatus');
  const scheduleGroup = scheduleForm.elements.group;
  const scheduleFrequency = scheduleForm.elements.frequency;
  scheduleGroup.replaceChildren(...Object.entries(payrollSchedules.groups).map(([key, label]) => new Option(label, key)));
  const stubRange = byId('officePayrollStubRange');
  const stubStatus = byId('officePayrollStubStatus');
  const stubList = byId('officePayrollStubList');
  const stubLabels = {draft:'Draft',not_sent:'Not sent',sent:'Sent'};
  let editing;
  let request;
  let data;
  let origin;
  let fleet;
  let payrollTab = 'Hourly';
  let tabRequest;
  let salaryEmployees = [];
  let schedules = {};
  let scheduleLoad;
  let scheduleSave;

  function hours(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    const h = Math.floor(value / 3600);
    const m = Math.floor((value % 3600) / 60);
    return h + 'h ' + String(m).padStart(2, '0') + 'm';
  }

  function localDate(date) {
    const year = date.getFullYear();
    return year + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  async function open(targetFleet = null) {
    if (!currentUser) return;
    if (fleet !== targetFleet) reset();
    const applyHourly = !hourlyFrom.value;
    const applySalary = !salaryForm.elements.starts.value;
    origin = accountTypeFor(currentUser) === 'fleet' ? 'fleet' : 'employee';
    fleet = targetFleet;
    byId('officePayrollTaxUpdates').hidden = true;
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    hourlyFrom.value ||= localDate(first);
    hourlyTo.value ||= localDate(now);
    stubRange.elements.starts.value ||= localDate(first);
    stubRange.elements.ends.value ||= localDate(now);
    showTab('Hourly');
    showPage('officePayrollPage');
    const user = currentUser;
    if (fleet) {
      byId('officePayrollStatus').textContent = 'Loading payroll…';
      await loadSchedules(applyHourly, applySalary);
      if (currentUser !== user || fleet !== targetFleet || payrollTab !== 'Hourly' ||
        !byId('officePayrollPage').classList.contains('active')) return;
    }
    return refresh();
  }

  function back() {
    if (origin === 'fleet') return showFleetSection('dashboard');
    return officeTools.openDashboard();
  }

  function reset() {
    request = tabRequest = data = fleet = null;
    scheduleLoad = scheduleSave = null;
    schedules = {};
    salaryEmployees = [];
    salaryForm.reset();
    stubRange.reset();
    hourlyFrom.value = hourlyTo.value = '';
    updateSchedulePickers();
    scheduleGroup.value = 'default';
    scheduleGroup.disabled = false;
    scheduleFields.disabled = true;
    scheduleStatus.textContent = '';
    salaryEmployee.replaceChildren();
    salaryEmployee.disabled = salaryForm.querySelector('[type="submit"]').disabled = true;
    salaryStatus.textContent = stubStatus.textContent = '';
    stubList.replaceChildren();
    byId('officePayrollEmployee').replaceChildren(new Option('All Hourly Employees', ''));
    byId('officePayrollRows').replaceChildren();
    byId('officePayrollTotal').textContent = byId('officePayrollStatus').textContent = '';
  }

  function showTab(tab) {
    payrollTab = tab;
    tabRequest = null;
    for (const control of tabs) {
      const selected = control.dataset.officePayroll === tab;
      control.setAttribute('aria-pressed', String(selected));
      byId(control.getAttribute('aria-controls')).classList.toggle('hidden', !selected);
    }
  }

  function activeTab(context) {
    return tabRequest === context && currentUser === context.user && fleet === context.fleet
      && byId('officePayrollPage').classList.contains('active');
  }

  function updateSchedulePickers(applyHourly = false, applySalary = false) {
    const date = localDate(new Date());
    hourlyPeriod.update(payrollSchedules.forGroup(schedules,'hourly'), date, applyHourly);
    salaryPeriod.update(payrollSchedules.forGroup(schedules,'salary'), date, applySalary);
  }

  async function loadSchedules(applyHourly, applySalary) {
    if (!fleet || scheduleSave) return;
    const context = scheduleLoad = {user:currentUser,fleet};
    const hourlyRange = [hourlyFrom.value, hourlyTo.value].join('/');
    const salaryRange = [salaryForm.elements.starts.value, salaryForm.elements.ends.value].join('/');
    const active = () => scheduleLoad === context && currentUser === context.user && fleet === context.fleet;
    scheduleFields.disabled = true;
    scheduleStatus.textContent = 'Loading pay schedules…';
    try {
      const saved = await payrollSchedules.load(supabaseClient, context.fleet);
      if (!active()) return;
      schedules = saved;
      updateSchedulePickers(applyHourly && hourlyRange === [hourlyFrom.value, hourlyTo.value].join('/'),
        applySalary && salaryRange === [salaryForm.elements.starts.value, salaryForm.elements.ends.value].join('/'));
      showScheduleSettings();
      scheduleFields.disabled = false;
      scheduleStatus.textContent = '';
    } catch {
      if (active()) scheduleStatus.textContent = 'Could not load pay schedules. Try Refresh.';
    }
  }

  function showScheduleSettings() {
    const group = scheduleGroup.value;
    const saved = schedules[group];
    scheduleFrequency.replaceChildren(new Option(group === 'default' ? 'Enter dates manually' : 'Use company default', ''),
      ...Object.entries(payrollSchedules.frequencies).reverse().map(([key, label]) => new Option(label, key)));
    scheduleFrequency.value = saved?.periods_per_year ?? '';
    scheduleForm.elements.reference_start.value = saved?.reference_start || '';
    scheduleForm.elements.payday_offset.value = saved?.payday_offset ?? 0;
    updateScheduleFields();
  }

  function updateScheduleFields() {
    const frequency = Number(scheduleFrequency.value);
    const dated = frequency === 52 || frequency === 26;
    const anchor = scheduleForm.elements.reference_start;
    const lag = scheduleForm.elements.payday_offset;
    anchor.disabled = byId('officeScheduleAnchor').hidden = !dated;
    anchor.required = dated;
    lag.disabled = byId('officeScheduleOffset').hidden = !frequency;
    lag.required = Boolean(frequency);
    const example = byId('officeScheduleExample');
    const schedule = frequency ? {periods_per_year:frequency, reference_start:anchor.value, payday_offset:lag.valueAsNumber}
      : scheduleGroup.value === 'default' ? null : schedules.default;
    const period = schedule && (!dated || anchor.value && anchor.validity.valid) &&
      Number.isInteger(schedule.payday_offset) && schedule.payday_offset >= 0 && schedule.payday_offset <= 31
      ? payrollSchedules.latestClosed(schedule, localDate(new Date())) : null;
    const rule = frequency === 24 ? 'Periods run from the 1st to the 15th and the 16th to the last day. '
      : frequency === 12 ? 'Each period covers one calendar month. ' : '';
    example.textContent = rule + (period ? 'Example period ' + payrollDateLabel(period.startsOn) + ' to ' +
      payrollDateLabel(period.endsOn) + ' · Payday ' + payrollDateLabel(period.payDate) : '');
  }

  scheduleGroup.addEventListener('change', () => {
    showScheduleSettings();
    if (!scheduleFields.disabled) scheduleStatus.textContent = '';
  });
  scheduleForm.addEventListener('input', updateScheduleFields);
  scheduleForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!fleet || !currentUser || scheduleFields.disabled || !scheduleForm.reportValidity()) return;
    const context = scheduleSave = {user:currentUser,fleet};
    const group = scheduleGroup.value;
    const frequency = Number(scheduleFrequency.value);
    const row = {fleet_id:context.fleet,pay_group:group,periods_per_year:frequency,
      reference_start:scheduleForm.elements.reference_start.disabled ? null : scheduleForm.elements.reference_start.value,
      payday_offset:scheduleForm.elements.payday_offset.valueAsNumber};
    const active = () => scheduleSave === context && currentUser === context.user && fleet === context.fleet;
    const applyHourly = !hourlyFrom.value || Boolean(hourlyPeriod.period) || !payrollSchedules.forGroup(schedules,'hourly');
    const applySalary = !salaryForm.elements.starts.value || Boolean(salaryPeriod.period);
    scheduleFields.disabled = scheduleGroup.disabled = true;
    scheduleStatus.textContent = 'Saving pay schedule…';
    try {
      const table = supabaseClient.from('fleet_pay_schedules');
      const {data: saved,error} = await (frequency ? table.upsert(row, {onConflict:'fleet_id,pay_group'}).select().single()
        : table.delete().eq('fleet_id', context.fleet).eq('pay_group', group));
      if (error) throw error;
      if (!active()) return;
      if (frequency) schedules[group] = saved;
      else delete schedules[group];
      updateSchedulePickers(applyHourly, applySalary);
      if (payrollTab === 'Hourly') void refresh();
      showScheduleSettings();
      scheduleStatus.textContent = 'Pay schedule saved.';
    } catch (error) {
      if (active()) scheduleStatus.textContent = error.message || 'Could not save the pay schedule.';
    } finally {
      if (active()) {
        scheduleSave = null;
        scheduleFields.disabled = scheduleGroup.disabled = false;
      }
    }
  });

  async function loadSalaryRoster() {
    const context = tabRequest = {user:currentUser,fleet};
    const submit = salaryForm.querySelector('[type="submit"]');
    salaryEmployee.disabled = submit.disabled = true;
    salaryStatus.textContent = 'Loading Office employees…';
    try {
      if (!fleet) throw Error('Choose a fleet before opening salary payroll.');
      const {data: roster,error} = await supabaseClient.rpc('hr_tax_roster', {target_fleet:context.fleet});
      if (error) throw error;
      if (!activeTab(context)) return;
      salaryEmployees = roster.workers.filter(worker => worker.kind === 'office');
      const selected = salaryEmployee.value;
      salaryEmployee.replaceChildren(new Option('Select an employee', ''), ...salaryEmployees.map(worker =>
        new Option((worker.name.trim() || 'Office employee') + ' · ' + context.fleet + '-' + worker.number, worker.reference)));
      if (salaryEmployees.some(worker => worker.reference === selected)) salaryEmployee.value = selected;
      salaryEmployee.disabled = submit.disabled = !salaryEmployees.length;
      salaryStatus.textContent = salaryEmployees.length ? '' : 'No Office employees found.';
      payrollTaxUpdates.buttonFor(context.fleet,byId('officePayrollTaxUpdates'));
    } catch (error) {
      if (activeTab(context)) salaryStatus.textContent = error.message || 'Could not load Office employees.';
    }
  }

  salaryForm.addEventListener('submit', event => {
    event.preventDefault();
    const context = tabRequest;
    if (payrollTab !== 'Salary' || !context || !activeTab(context) || !salaryForm.reportValidity()) return;
    const worker = salaryEmployees.find(person => person.reference === salaryEmployee.value);
    if (!worker) return;
    const startsOn = salaryForm.elements.starts.value;
    const endsOn = salaryForm.elements.ends.value;
    if (endsOn < startsOn) {
      salaryStatus.textContent = 'The pay period end must be on or after the start.';
      salaryForm.elements.ends.focus();
      return;
    }
    salaryStatus.textContent = '';
    void payrollTaxPreview.open({
      kind:'office',mode:'preview',reference:worker.reference,fleet:context.fleet,name:worker.name.trim() || 'Office employee',
      salaryPay:true,startsOn,endsOn,payPeriod:payrollDateLabel(startsOn) + ' to ' + payrollDateLabel(endsOn),
      payDate:salaryPeriod.period?.payDate,payPeriodsPerYear:salaryPeriod.period?.payPeriodsPerYear
    });
  });

  async function loadStubs() {
    const context = tabRequest = {user:currentUser,fleet};
    stubList.replaceChildren();
    if (!stubRange.reportValidity()) return;
    stubStatus.textContent = 'Loading pay stubs…';
    try {
      if (!fleet) throw Error('Choose a fleet before opening pay stubs.');
      const {data: stubs,error} = await supabaseClient.rpc('office_pay_stub_checklist', {
        action:'list',target_fleet:context.fleet,from_date:stubRange.elements.starts.value,through_date:stubRange.elements.ends.value
      });
      if (error) throw error;
      if (!activeTab(context)) return;
      stubList.replaceChildren(...stubs.map(stub => stubRow(context,stub)));
      stubStatus.textContent = stubs.length ? '' : 'No draft or paid stubs in this pay date range.';
      payrollTaxUpdates.buttonFor(context.fleet,byId('officePayrollTaxUpdates'));
    } catch (error) {
      if (activeTab(context)) stubStatus.textContent = error.message || 'Could not load pay stubs.';
    }
  }

  function stubRow(context, stub) {
    const row = element('article', '', 'dispatch-load-row');
    const info = element('div');
    const label = element('span', '', 'office-pay-stub-status');
    info.append(element('strong', stub.employee + ' · ' + context.fleet + '-' + stub.employee_number),
      element('p', [payrollDateLabel(stub.pay_date), stub.reference, stub.pay_period].filter(Boolean).join(' · '), 'muted'),label);
    row.append(info);
    const control = stub.check_id ? action('', async () => {
      if (!activeTab(context) || control.disabled) return;
      control.disabled = true;
      stubStatus.textContent = '';
      try {
        const {data: updated,error} = await supabaseClient.rpc('office_pay_stub_checklist', {
          action:stub.status === 'sent' ? 'mark_unsent' : 'mark_sent',target_fleet:context.fleet,target_check:stub.check_id
        });
        if (error) throw error;
        if (activeTab(context)) {
          Object.assign(stub,updated);
          renderStatus();
        }
      } catch (error) {
        if (activeTab(context)) stubStatus.textContent = error.message || 'Could not update the pay stub status.';
      } finally { control.disabled = false; }
    }) : null;
    if (control) row.append(control);
    function renderStatus() {
      label.dataset.status = stub.status;
      label.textContent = stubLabels[stub.status];
      if (control) {
        control.textContent = stub.status === 'sent' ? 'Mark not sent' : 'Mark sent';
        control.setAttribute('aria-label', control.textContent + ' for ' + stub.employee + ', ' + stub.reference);
      }
    }
    renderStatus();
    return row;
  }

  async function refresh(savedShift) {
    const user = currentUser;
    if (!user) return;
    const token = {};
    request = token;
    const status = byId('officePayrollStatus');
    const host = byId('officePayrollRows');
    const expanded = new Set([...host.querySelectorAll('.office-payroll-day[open]')].map(day => day.dataset.payrollDay));
    const savedKey = savedShift && savedShift.employee + ':' + savedShift.date;
    if (savedKey) expanded.add(savedKey);
    data = null;
    status.textContent = 'Loading hourly employee records…';
    host.replaceChildren();
    byId('officePayrollTotal').textContent = '';
    try {
      const { data: result, error } = await supabaseClient.rpc('fleet_employee_time_clock', {
        action: 'payroll_roster', target_fleet: fleet,
        params: { from: byId('officePayrollFrom').value, to: byId('officePayrollTo').value }
      });
      if (error) throw error;
      const active = () => user === currentUser && request === token && byId('officePayrollPage').classList.contains('active');
      if (!active()) return;
      const people = result?.employees || [];
      let rateLoadFailed = false;
      if (people.length) {
        try {
          const { data: rates, error: rateError } = await supabaseClient.rpc('manage_office_hourly_rates', {
            action: 'list', target_fleet: result.fleet_id
          });
          if (rateError) throw rateError;
          const byEmployee = new Map(people.map(person => [person.employee_id, []]));
          for (const rate of rates) byEmployee.get(rate.employee_id)?.push(rate);
          for (const person of people) person.hourlyRates = byEmployee.get(person.employee_id);
        } catch {
          rateLoadFailed = true;
        }
      }
      if (!active()) return;
      data = result;
      const discoveredFleet = !fleet && result?.fleet_id;
      fleet = result?.fleet_id || fleet;
      if (discoveredFleet) {
        const dates = [hourlyFrom.value, hourlyTo.value].join('/');
        await loadSchedules(true, true);
        if (!active()) return;
        if (dates !== [hourlyFrom.value, hourlyTo.value].join('/')) return refresh();
      }
      payrollTaxUpdates.buttonFor(fleet,byId('officePayrollTaxUpdates'));
      const picker = byId('officePayrollEmployee');
      const selected = picker.value;
      picker.replaceChildren(new Option('All Hourly Employees', ''), ...people.map(person =>
        new Option(person.name + ' · ' + result.fleet_id + '-' + person.employee_id, person.user_id)));
      if (people.some(person => person.user_id === selected)) picker.value = selected;
      paint(expanded);
      status.textContent = savedShift ? 'Shift saved for ' + payrollDateLabel(savedShift.date) + '.'
        : people.length ? '' : 'No hourly employees or shifts for this period.';
      if (rateLoadFailed) status.textContent = (status.textContent + ' Could not load profile rates. You can enter them manually.').trim();
      if (savedKey) {
        const day = [...host.querySelectorAll('.office-payroll-day')].find(row => row.dataset.payrollDay === savedKey);
        day?.scrollIntoView({ block:'nearest' });
      }
    } catch (error) {
      if (user === currentUser && request === token) status.textContent = savedShift
        ? 'Shift saved for ' + payrollDateLabel(savedShift.date) + '. Could not reload payroll hours.'
        : error.message || 'Could not load office payroll hours.';
    }
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function action(label, callback, style = 'outline') {
    const button = element('button', label, style);
    button.type = 'button';
    button.addEventListener('click', callback);
    return button;
  }

  function localDateTime(value) {
    if (!value) return '';
    const date = new Date(value);
    return localDate(date) + 'T' + String(date.getHours()).padStart(2, '0') + ':' +
      String(date.getMinutes()).padStart(2, '0');
  }

  function payrollDateLabel(date) {
    return payrollDateFormat.format(new Date(date + 'T00:00:00Z'));
  }

  function shiftError(message) {
    shiftStatus.textContent = message;
    shiftStatus.classList.toggle('hidden', !message);
  }

  function openShift(person, shift) {
    if (!fleet || !currentUser || dialog.open) return;
    const started = localDateTime(shift?.started_at);
    const ended = localDateTime(shift?.ended_at);
    editing = { user:currentUser, fleet, person, shift, started, ended, id:shift?.id || crypto.randomUUID() };
    byId('officePayrollShiftTitle').textContent = (shift ? 'Edit shift · ' : 'Add missed shift · ') + person.name;
    shiftForm.elements.payroll_date.value = shift?.payroll_date || byId('officePayrollTo').value || localDate(new Date());
    shiftForm.elements.started_at.value = started;
    shiftForm.elements.ended_at.value = ended;
    shiftSave.textContent = 'Save Shift';
    shiftError('');
    dialog.showModal();
  }

  shiftCancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (editing?.saving) event.preventDefault(); });
  dialog.addEventListener('close', () => { editing = null; });
  shiftForm.addEventListener('input', event => {
    shiftError('');
    if (!editing) return;
    if (editing.shift) {
      const fields = shiftForm.elements;
      const dateOnly = fields.payroll_date.value !== editing.shift.payroll_date &&
        fields.started_at.value === editing.started && fields.ended_at.value === editing.ended;
      shiftSave.textContent = dateOnly ? 'Save Date' : 'Save Shift';
      return;
    }
    if (event.target.name === 'payroll_date') editing.dateChosen = true;
    if (event.target.name === 'started_at' && event.target.value && !editing.dateChosen) {
      shiftForm.elements.payroll_date.value = event.target.value.split('T')[0];
    }
  });
  shiftForm.addEventListener('submit', async event => {
    event.preventDefault();
    const edit = editing;
    if (!edit || edit.saving || !shiftForm.reportValidity()) return;
    const active = () => editing === edit && edit.user === currentUser && edit.fleet === fleet &&
      byId('officePayrollPage').classList.contains('active');
    const { payroll_date, started_at, ended_at } = Object.fromEntries(new FormData(shiftForm));
    const { shift } = edit;
    const started = started_at === edit.started ? shift?.started_at : new Date(started_at).toISOString();
    const ended = ended_at === edit.ended ? shift?.ended_at ?? null : ended_at ? new Date(ended_at).toISOString() : null;
    edit.saving = shiftSave.disabled = shiftCancel.disabled = true;
    shiftError('');
    try {
      const { data: saved, error } = await supabaseClient.rpc('fleet_employee_time_clock', {
        action:'save_payroll_shift', target_fleet:edit.fleet,
        params:{
          shift_id:edit.id, employee_user_id:edit.person.user_id, payroll_date,
          started_at:started, ended_at:ended, expected_started_at:shift?.started_at,
          expected_ended_at:shift?.ended_at, expected_payroll_date:shift?.payroll_date
        }
      });
      if (error) throw error;
      if (!active()) return;
      const date = saved?.payroll_date || payroll_date;
      const from = byId('officePayrollFrom');
      const through = byId('officePayrollTo');
      if (date < from.value || date > through.value) from.value = through.value = date;
      hourlyPeriod.sync();
      shiftSave.disabled = shiftCancel.disabled = false;
      dialog.close();
      void refresh({ employee:edit.person.user_id, date });
    } catch (error) {
      if (active()) shiftError(error.message || 'Could not save the shift.');
    } finally {
      edit.saving = false;
      if (editing === edit) shiftSave.disabled = shiftCancel.disabled = false;
    }
  });

  function hourlyRateOn(person, date) {
    const rate = person.hourlyRates?.find(row => row.effective_on <= date);
    return rate ? Number(rate.hourly_rate) : null;
  }

  function dailyPayForm(person, date, shifts, total, saved, headline) {
    const form = element('form', '', 'office-payroll-daily-pay');
    const label = element('label', 'Hourly rate ($)', 'field');
    const rate = element('input');
    Object.assign(rate, { type:'number', min:'0', max:'9999999.99', step:'0.01', placeholder:'Optional' });
    rate.value = saved?.hourly_rate ?? hourlyRateOn(person, date) ?? '';
    label.append(rate);
    const button = element('button', 'Save Day', 'outline');
    button.type = 'submit';
    const status = element('p', '', 'muted');
    status.setAttribute('role', 'status');
    const open = shifts.some(shift => !shift.ended_at);
    const paintSaved = () => {
      const changed = saved && (Number(saved.worked_seconds) !== total || open);
      const pay = saved?.gross_pay == null || changed ? '' : ' · ' + currency.format(Number(saved.gross_pay));
      headline.textContent = hours(total) + pay;
      status.textContent = open ? 'Enter a clock-out time before saving this day.'
        : changed ? 'Hours changed since this day was saved. Save Day to update the total.'
        : saved ? 'Day saved.' : '';
    };
    button.disabled = open;
    paintSaved();
    form.append(label, button, status);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (button.disabled || !currentUser || !fleet || !form.reportValidity()) return;
      const user = currentUser;
      const targetFleet = fleet;
      const active = () => currentUser === user && fleet === targetFleet && form.isConnected &&
        byId('officePayrollPage').classList.contains('active');
      const hourlyRate = rate.value ? Number(rate.value).toFixed(2) : '';
      button.disabled = rate.disabled = true;
      status.textContent = 'Saving payroll day…';
      try {
        const { data: record, error } = await supabaseClient.rpc('fleet_employee_time_clock', {
          action:'save_payroll_day', target_fleet:targetFleet,
          params:{ employee_user_id:person.user_id, payroll_date:date, hourly_rate:hourlyRate,
            expected_seconds:total, expected_updated_at:saved?.updated_at }
        });
        if (error) throw error;
        if (!active()) return;
        saved = record;
        person.payroll_days = [...(person.payroll_days || []).filter(day => day.payroll_date !== date), record];
        paintSaved();
      } catch (error) {
        if (active()) status.textContent = error.message || 'Could not save this payroll day.';
      } finally {
        button.disabled = rate.disabled = false;
      }
    });
    return form;
  }

  function daysFor(person, expanded) {
    const days = new Map();
    const saved = new Map((person.payroll_days || []).map(day => [day.payroll_date, day]));
    for (const date of saved.keys()) days.set(date, []);
    for (const shift of person.shifts || []) {
      const key = shift.payroll_date;
      if (!days.has(key)) days.set(key, []);
      days.get(key).push(shift);
    }
    return [...days].sort(([a], [b]) => b.localeCompare(a)).map(([date, shifts]) => {
      const day = element('details', '', 'office-payroll-day');
      day.dataset.payrollDay = person.user_id + ':' + date;
      day.open = expanded.has(day.dataset.payrollDay);
      const summary = element('summary');
      const total = shifts.reduce((sum, shift) => sum + (Number(shift.seconds) || 0), 0);
      const headline = element('strong');
      summary.append(element('time', payrollDateLabel(date)), headline);
      summary.querySelector('time').dateTime = date;
      day.append(summary);
      day.append(dailyPayForm(person, date, shifts, total, saved.get(date), headline));
      for (const shift of shifts) {
        const start = new Date(shift.started_at);
        const end = shift.ended_at ? new Date(shift.ended_at) : null;
        const describe = value => (localDate(value) !== date ? dateFormat.format(value) + ' ' : '') + timeFormat.format(value);
        const row = element('div', '', 'office-payroll-shift');
        row.append(element('span', describe(start) + ' – ' + (end ? describe(end) : 'Clocked in')),
          element('span', hours(shift.seconds)), action('Edit Shift', () => openShift(person, shift)));
        day.append(row);
      }
      return day;
    });
  }

  function createPaycheck(person) {
    const shifts = person.shifts || [];
    const closed = new Map();
    const open = new Set();
    for (const shift of shifts) {
      if (!shift.ended_at) open.add(shift.payroll_date);
      else closed.set(shift.payroll_date, (closed.get(shift.payroll_date) || 0) + Number(shift.seconds));
    }
    const seconds = [...closed.values()].reduce((sum, duration) => sum + duration, 0);
    const saved = new Map((person.payroll_days || []).map(day => [day.payroll_date, day]));
    const paidDays = [...closed].map(([date, duration]) => {
      const day = saved.get(date);
      if (!open.has(date) && Number(day?.worked_seconds) === duration && day?.gross_pay != null && day.hourly_rate != null) {
        return { rate:Number(day.hourly_rate), cents:Math.round(Number(day.gross_pay) * 100) };
      }
      const rate = hourlyRateOn(person, date);
      return rate == null ? null : { rate, cents:Math.round(Math.round(rate * 100) * duration / 3600) };
    });
    const hasAllRates = paidDays.length > 0 && paidDays.every(Boolean);
    const rates = new Set(hasAllRates ? paidDays.map(day => day.rate) : []);
    const gross = hasAllRates ? paidDays.reduce((sum, day) => sum + day.cents, 0) / 100 : null;
    const startsOn = data.from || byId('officePayrollFrom').value;
    const endsOn = data.to || byId('officePayrollTo').value;
    const hourlyRate = paidDays.length === 0 ? hourlyRateOn(person, endsOn)
      : rates.size === 1 ? rates.values().next().value : null;
    const notes = [seconds ? 'Clocked hours from completed shifts are prefilled.' : 'Enter hours manually or add a missed shift from the payroll roster.'];
    if (open.size) notes.push('An open shift needs a clock-out time if it belongs in this check.');
    if (rates.size > 1) notes.push('Regular gross pay uses each payroll day’s rate.');
    if (!hasAllRates) notes.push('Enter any missing hours or hourly rate to calculate regular gross pay.');
    return payrollTaxPreview.open({
      kind:'office', mode:'preview', reference:person.user_id, fleet:data.fleet_id, name:person.name,
      hourlyPay:true, startsOn, endsOn, payPeriod:payrollDateLabel(startsOn) + ' to ' + payrollDateLabel(endsOn),
      payDate:hourlyPeriod.period?.payDate,payPeriodsPerYear:hourlyPeriod.period?.payPeriodsPerYear,
      workedHours:seconds ? Number((seconds / 3600).toFixed(4)) : null,
      hourlyRate,
      gross, hourlyNote:notes.join(' ')
    });
  }

  function paint(expanded = new Set()) {
    const people = data?.employees || [];
    const selected = byId('officePayrollEmployee').value;
    const rows = selected ? people.filter(person => person.user_id === selected) : people;
    const totalSeconds = rows.reduce((sum, person) => sum + (Number(person.seconds) || 0), 0);
    byId('officePayrollTotal').textContent = 'Hours in this period: ' + hours(totalSeconds);

    const cards = rows.map(person => {
      const card = document.createElement('section');
      card.className = 'panel office-payroll-employee';
      const heading = document.createElement('div');
      heading.className = 'office-payroll-employee-heading';
      const name = document.createElement('h2');
      name.textContent = person.name;
      const total = document.createElement('strong');
      total.textContent = hours(person.seconds);
      heading.append(name, total);
      card.append(heading);
      const identity = document.createElement('p');
      identity.className = 'muted';
      identity.textContent = [data.fleet_id + '-' + person.employee_id, person.office_role].filter(Boolean).join(' · ');
      card.append(identity);
      const actions = element('div', '', 'dispatch-actions');
      actions.append(action('Create Paycheck', () => createPaycheck(person), 'primary-btn'),
        action('Add Missed Shift', () => openShift(person)),
        action('HR Tax Forms', () => hrTaxForms.open(data.fleet_id,{kind:'office',reference:person.user_id},
          () => showPage('officePayrollPage'))));
      card.append(actions);
      const days = daysFor(person, expanded);
      if (days.length) {
        const list = element('div', '', 'office-payroll-shifts');
        list.append(...days);
        card.append(list);
      } else card.append(element('p', 'No clock entries in this period.', 'muted'));
      return card;
    });
    byId('officePayrollRows').replaceChildren(...(cards.length ? cards : [
      Object.assign(document.createElement('p'), { className: 'muted', textContent: 'No hourly employee records to display.' })
    ]));
  }

  byId('officePayrollEmployee').addEventListener('change', () => paint());
  for (const input of [hourlyFrom, hourlyTo]) input.addEventListener('change', () => {
    hourlyPeriod.sync();
    void refresh();
  });
  for (const input of [salaryForm.elements.starts, salaryForm.elements.ends]) input.addEventListener('change', salaryPeriod.sync);
  const loadTab = {Hourly:refresh,Salary:loadSalaryRoster,Stubs:loadStubs,Schedules:loadSchedules};
  for (const control of tabs) control.addEventListener('click', () => {
    const tab = control.dataset.officePayroll;
    if (tab === payrollTab) return;
    showTab(tab);
    void loadTab[tab]();
  });
  stubRange.addEventListener('submit',event => {
    event.preventDefault();
    void loadStubs();
  });
  byId('officePayrollRefresh').addEventListener('click', () => void loadTab[payrollTab]());
  return { open, refresh, back, reset };
})();
