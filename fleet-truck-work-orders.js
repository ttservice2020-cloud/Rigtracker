const fleetTruckWorkOrders = (() => {
  const byId = id => document.getElementById(id);
  const page = byId('fleetTruckWorkOrdersPage');
  const filters = byId('fleetTruckWorkOrderFilters');
  const host = byId('fleetTruckWorkOrderList');
  const status = byId('fleetTruckWorkOrderStatus');
  const more = byId('fleetTruckWorkOrderMore');
  const pageSize = 30;
  let queue;

  function active(view) {
    return queue === view && currentUser === view.user && page.classList.contains('active');
  }

  function element(tag,text,className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function row(view,order) {
    const card = element('article','','dispatch-load-row');
    const details = element('div');
    details.append(
      element('strong',(order.test ? 'Test work order #' : 'Work order #') + order.number + ' · Truck ' + order.unit_number),
      element('p',(order.completed_at ? 'Repairs completed' : 'Open') + ' · Inspected ' + order.inspection_date,'muted')
    );
    const button = element('button','View work order','outline');
    button.type = 'button';
    button.addEventListener('click',() => {
      if (active(view)) void annualDotInspections.openQueuedWorkOrder(order.equipment_id,order.report_id,host,() => read(view));
    });
    const send = element('button','Send to Mechanic','outline');
    send.type = 'button';
    send.addEventListener('click',() => {
      if (active(view)) void mechanicLinkSettings.send(view.fleet,order);
    });
    const actions = element('div','','dispatch-actions');
    actions.append(button,send);
    card.append(details,actions);
    return card;
  }

  async function read(view,append = false) {
    if (!active(view) || (append && (!view.cursor || view.request))) return;
    const token = view.request = {};
    if (!append) {
      view.filters = {order_status:filters.elements.status.value,unit_search:filters.elements.unit.value.trim()};
      view.cursor = null;
      annualDotInspections.clear(host);
      more.classList.add('hidden');
    }
    const current = () => active(view) && view.request === token;
    more.disabled = true;
    status.textContent = 'Loading truck work orders…';
    try {
      const {data,error} = await supabaseClient.rpc('fleet_truck_work_orders',{
        target_fleet:view.fleet,...view.filters,before_order:view.cursor
      });
      if (error) throw error;
      if (!current()) return;
      const orders = data.slice(0,pageSize);
      host.append(...orders.map(order => row(view,order)));
      view.cursor = data.length > pageSize ? orders.at(-1).number : null;
      more.classList.toggle('hidden',!view.cursor);
      status.textContent = host.childElementCount ? '' : 'No ' + view.filters.order_status + ' truck work orders found.';
    } catch (error) {
      if (current()) status.textContent = error.message || 'Could not load truck work orders.';
    } finally {
      if (current()) {
        view.request = null;
        more.disabled = false;
      }
    }
  }

  function reset() {
    queue = null;
    filters.reset();
    annualDotInspections.clear(host);
    status.textContent = '';
    more.classList.add('hidden');
  }

  function open(fleet) {
    if (!currentUser || accountTypeFor(currentUser) !== 'fleet') return;
    if (!fleet) return showFleetSection('settings');
    if (queue?.user !== currentUser || queue.fleet !== fleet) reset();
    const view = queue = {fleet,user:currentUser};
    showPage(page.id);
    return read(view);
  }

  filters.addEventListener('submit',event => {
    event.preventDefault();
    if (queue) void read(queue);
  });
  filters.elements.status.addEventListener('change',() => { if (queue) void read(queue); });
  more.addEventListener('click',() => { if (queue) void read(queue,true); });
  return {open,reset};
})();
