"use strict";

(() => {
  const get = id => document.getElementById(id);
  const sections = ["fleet", "owner", "driver", "office"];
  const names = ["Morgan Lee", "Jordan Rivera"];
  const milestones = ["Assigned", "En Route to Pickup", "At Pickup", "In Transit", "At Receiver", "Complete"];
  const driverActions = ["Start trip to pickup", "Arrived at pickup", "Confirm loaded", "Arrived at receiver", "Confirm delivered"];
  const loads = [
    {number: "DEMO-1042", pickup: "Louisville, KY", drop: "Indianapolis, IN", driver: names[0], stage: 0},
    {number: "DEMO-1038", pickup: "Lexington, KY", drop: "Cincinnati, OH", driver: names[1], stage: 5},
  ];
  const employees = [{name: "Jamie Brooks", role: "Dispatch"}, {name: "Taylor Kim", role: "Payroll"}];
  const settlements = [];
  const reviewed = new Set();
  const usd = new Intl.NumberFormat("en-US", {style: "currency", currency: "USD"});
  const money = cents => usd.format(cents / 100);
  const cents = value => Math.round(Number(value) * 100);
  const date = new Date();
  const today = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, "0")).join("-");

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(label, handler) {
    const node = element("button", label);
    node.type = "button";
    node.addEventListener("click", handler);
    return node;
  }

  function record(title, description, control) {
    const row = element("div");
    row.className = "record";
    const text = element("div");
    text.append(element("strong", title), element("p", description));
    row.append(text);
    if (control) row.append(control);
    return row;
  }

  function notify(form, message) {
    const status = form.querySelector("[data-status]");
    status.textContent = message;
    status.hidden = false;
  }

  function loadText(load) {
    return load.pickup + " → " + load.drop + " · " + milestones[load.stage];
  }

  function showLoads() {
    for (const board of document.querySelectorAll("[data-load-board]")) {
      board.replaceChildren(...loads.map(load => {
        if (load.stage === milestones.length - 1) return record(load.number, loadText(load) + " · " + load.driver);
        const field = element("label", "Driver");
        const picker = element("select");
        picker.setAttribute("aria-label", "Assign driver for " + load.number);
        picker.append(...names.map(name => new Option(name, name)));
        picker.value = load.driver;
        picker.addEventListener("change", () => {
          load.driver = picker.value;
          showLoads();
        });
        field.append(picker);
        return record(load.number, loadText(load), field);
      }));
    }
    const assigned = loads.filter(load => load.driver === names[0]);
    get("driver-loads").replaceChildren(...assigned.map(load => record(load.number, loadText(load),
      load.stage < milestones.length - 1 ? button(driverActions[load.stage], () => {
        load.stage += 1;
        showLoads();
      }) : null)));
    if (!assigned.length) get("driver-loads").append(element("p", "No loads assigned to Morgan Lee."));
    const delivered = loads.filter(load => load.stage === milestones.length - 1);
    get("delivery-documents").replaceChildren(...delivered.map(load => record(load.number + " · Sample proof of delivery",
      reviewed.has(load.number) ? "Reviewed" : "Ready for review",
      reviewed.has(load.number) ? null : button("Mark reviewed", () => {
        reviewed.add(load.number);
        showLoads();
      }))));
  }

  const loadForm = document.querySelector("[data-load-form]");
  loadForm.addEventListener("submit", event => {
    event.preventDefault();
    const fields = Object.fromEntries([...new FormData(loadForm)].map(([key,value]) => [key,value.trim()]));
    if (!fields.number || !fields.pickup || !fields.drop) return notify(loadForm, "Enter a load number, pickup, and delivery.");
    if (loads.some(load => load.number.toLowerCase() === fields.number.toLowerCase())) {
      return notify(loadForm, "That load number is already in the demo.");
    }
    loads.unshift({...fields, stage: 0});
    loadForm.reset();
    showLoads();
    notify(loadForm, fields.number + " assigned to " + fields.driver + ".");
  });
  showLoads();

  const settlementForm = get("settlement");
  settlementForm.elements.date.value = today;
  function settlementValues() {
    const fields = new FormData(settlementForm);
    const gross = cents(fields.get("gross"));
    const items = ["Fuel", "Insurance", "Other"].map(name => ({name, amount: Number(fields.get(name))}));
    const deductions = items.reduce((sum, item) => sum + cents(item.amount), 0);
    return {date: fields.get("date"), gross: gross / 100, deductions: deductions / 100, net: (gross - deductions) / 100, items};
  }
  function showSettlements() {
    const year = settlementForm.elements.date.value.slice(0, 4);
    const totals = ownerSettlementRecords.taxTotals(settlements, [], year, entry => entry.items);
    get("settlement-summary").textContent = settlements.length ? year + " net payouts " + money(totals.net) : "No sample settlements saved yet.";
    get("settlement-list").replaceChildren(...settlements.map(entry => record(entry.date, "Net payout " + money(cents(entry.net)))));
  }
  settlementForm.addEventListener("input", () => {
    get("net").textContent = money(cents(settlementValues().net));
    showSettlements();
  });
  settlementForm.addEventListener("submit", event => {
    event.preventDefault();
    settlements.unshift(settlementValues());
    showSettlements();
    notify(settlementForm, "Sample settlement saved.");
  });
  showSettlements();

  const payroll = get("payroll");
  payroll.addEventListener("submit", event => event.preventDefault());
  payroll.addEventListener("input", () => {
    const {regular, overtime, rate} = payroll.elements;
    get("gross-pay").textContent = money(Math.round((Number(regular.value) + Number(overtime.value) * 1.5) * cents(rate.value)));
  });

  function showEmployees() {
    get("employees").replaceChildren(...employees.map(employee => record(employee.name, employee.role)));
  }
  const employeeForm = get("employee");
  employeeForm.addEventListener("submit", event => {
    event.preventDefault();
    const name = employeeForm.elements.employeeName.value.trim();
    if (!name) return notify(employeeForm, "Enter a sample employee name.");
    employees.push({name, role: employeeForm.elements.role.value});
    employeeForm.reset();
    showEmployees();
    notify(employeeForm, "Sample employee added.");
  });
  showEmployees();

  const officeButtons = [...get("office-tools").querySelectorAll("button")];
  const officePanels = [...document.querySelectorAll("[data-office]")];
  for (const button of officeButtons) {
    button.addEventListener("click", () => {
      for (const item of officeButtons) item.setAttribute("aria-pressed", String(item === button));
      for (const panel of officePanels) panel.hidden = panel.dataset.office !== button.dataset.tool;
    });
  }

  function route() {
    const selected = location.hash.slice(1);
    for (const section of sections) get(section).hidden = selected !== section;
    for (const link of get("roles").querySelectorAll("a")) {
      link.setAttribute("aria-current", link.hash === "#" + selected && selected ? "page" : "false");
    }
    if (sections.includes(selected)) get(selected).scrollIntoView({block: "start"});
  }
  window.addEventListener("hashchange", route);
  route();
})();
