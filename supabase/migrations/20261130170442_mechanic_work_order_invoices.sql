-- Earlier standalone invoices have no work-order reference and remain valid.
create unique index mechanic_workspace_work_order_invoice_idx
  on public.mechanic_workspace (owner_id, (data->>'work_order_id'))
  where kind = 'invoice';
