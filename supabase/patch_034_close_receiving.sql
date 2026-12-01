-- Patch 034: close Amazon receiving for a SKU that will never be received in full (returned, rejected or cut short).
-- The received quantity stays as Amazon reported it; the rest is recorded with a type and a reason.
-- Inventory and admin only. Safe to run more than once. Run patch_033 first.
alter table shipment_lines add column if not exists receive_short_qty int check (receive_short_qty > 0);
alter table shipment_lines add column if not exists receive_short_type text check (receive_short_type in ('Returned', 'Rejected', 'Cut short'));
alter table shipment_lines add column if not exists receive_short_reason text;
alter table shipment_lines add column if not exists receive_closed_by text;
alter table shipment_lines add column if not exists receive_closed_at timestamptz;

-- p_type null reopens the line. The short quantity is worked out here: ordered minus received.
create or replace function close_receiving(p_line uuid, p_type text, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare ln shipment_lines; short int; v text := nullif(trim(coalesce(p_reason, '')), '');
begin
  perform _require_role(array['inventory']); -- admin passes every role check
  select * into ln from shipment_lines where id = p_line for update;
  if not found then raise exception 'Line not found'; end if;
  if ln.status = 'Cancelled' then raise exception 'This line is cancelled'; end if;
  if p_type is not null then
    if p_type not in ('Returned', 'Rejected', 'Cut short') then raise exception 'Choose returned, rejected or cut short'; end if;
    if v is null then raise exception 'A remark is required to close receiving'; end if;
    if not exists (select 1 from dispatches where shipment_id = ln.shipment_id) then
      raise exception 'Nothing has been dispatched yet';
    end if;
    short := ln.unit_qty - coalesce(ln.received_qty, 0);
    if short <= 0 then raise exception 'All units of this line are already received'; end if;
  end if;
  update shipment_lines set
    receive_short_qty    = short,
    receive_short_type   = p_type,
    receive_short_reason = case when p_type is null then null else v end,
    receive_closed_by    = case when p_type is null then null else app_name() end,
    receive_closed_at    = case when p_type is null then null else now() end
  where id = p_line;
  perform _audit('shipment_line', p_line, case when p_type is null then 'receiving_reopen' else 'receiving_close' end,
                 jsonb_build_object('type', ln.receive_short_type, 'qty', ln.receive_short_qty, 'reason', ln.receive_short_reason),
                 jsonb_build_object('type', p_type, 'qty', short, 'reason', v));
end $$;
revoke all on function close_receiving(uuid, text, text) from public, anon;
grant execute on function close_receiving(uuid, text, text) to authenticated;

-- set_received as in patch_033, and a changed quantity drops the old closure (its short count would be wrong).
create or replace function set_received(p_line uuid, p_qty int) returns void
language plpgsql security definer set search_path = public as $$
declare ln shipment_lines;
begin
  perform _require_role(array['inventory']);
  select * into ln from shipment_lines where id = p_line for update;
  if not found then raise exception 'Line not found'; end if;
  if ln.status = 'Cancelled' then raise exception 'This line is cancelled'; end if;
  if p_qty is not null and p_qty < 0 then raise exception 'Received units cannot be negative'; end if;
  update shipment_lines set
    received_qty = p_qty,
    received_at  = case when p_qty is null then null else now() end,
    received_by  = case when p_qty is null then null else app_name() end
  where id = p_line;
  if p_qty is distinct from ln.received_qty and ln.receive_short_type is not null then
    update shipment_lines set receive_short_qty = null, receive_short_type = null, receive_short_reason = null,
      receive_closed_by = null, receive_closed_at = null where id = p_line;
  end if;
  perform _audit('shipment_line', p_line, 'received',
                 jsonb_build_object('received_qty', ln.received_qty),
                 jsonb_build_object('received_qty', p_qty));
end $$;
revoke all on function set_received(uuid, int) from public, anon;
grant execute on function set_received(uuid, int) to authenticated;
notify pgrst, 'reload schema';
