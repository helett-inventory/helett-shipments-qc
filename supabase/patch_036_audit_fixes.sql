-- Patch 036: audit fixes. Safe to run more than once. Run patch_035 first.

-- 1) Only people with a profile can read anything. Before this, any login (including a self sign-up) could.
--    Also turn off "Allow new users to sign up" in Supabase: Authentication > Sign In / Providers.
create or replace function _has_profile() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid())
$$;
revoke all on function _has_profile() from public, anon;
grant execute on function _has_profile() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['profiles','shipments','shipment_lines','inspections','box_label_checks','dispatches','dispatch_lines']
  loop
    execute format('drop policy if exists read_all on %I', t);
    execute format('create policy read_all on %I for select to authenticated using (_has_profile())', t);
  end loop;
  foreach t in array array['audit_log','scan_log','fnsku_checks']
  loop
    execute format('drop policy if exists read_all on %I', t);
    execute format('create policy read_all on %I for select to authenticated using (_has_profile() and not _is_view_only())', t);
  end loop;
end $$;

drop policy if exists sku_map_read on sku_map;
create policy sku_map_read on sku_map for select to authenticated using (_has_profile());
drop policy if exists sig_read on storage.objects;
create policy sig_read on storage.objects for select to authenticated using (bucket_id = 'signatures' and _has_profile());

-- 2) Edit quantity now recalculates the line and shipment status (otherwise as patch_031).
create or replace function update_line(p_line uuid, p_units int, p_boxes int) returns void
language plpgsql security definer set search_path = public as $$
declare old_row shipment_lines; iid uuid; dispatched int;
begin
  perform _require_role(array['inventory']);
  select * into old_row from shipment_lines where id = p_line for update;
  if not found then raise exception 'Line not found'; end if;
  select coalesce(sum(units), 0) into dispatched from dispatch_lines where line_id = p_line;
  if p_units < dispatched then raise exception 'Units (%) cannot be less than units already dispatched (%)', p_units, dispatched; end if;
  update shipment_lines set unit_qty = p_units, box_qty = p_boxes where id = p_line;
  -- With a dispatch on file the scans are evidence of what shipped, so they are kept.
  if p_units <> old_row.unit_qty and dispatched = 0 then
    select id into iid from inspections where line_id = p_line;
    delete from fnsku_checks where inspection_id = iid;
    insert into fnsku_checks(inspection_id, sample_no, unit_no)
    select iid, sample_no, v from _random_samples(p_units);
    update inspections set needs_recheck = (status <> 'Open'), inspected_qty = p_units where id = iid;
  end if;
  -- The new quantity can change where the line and the shipment stand.
  if p_units <> old_row.unit_qty and dispatched > 0 then
    perform refresh_line(p_line);
    update inspections set status = 'Submitted' where line_id = p_line and status = 'Closed'
      and exists (select 1 from shipment_lines where id = p_line and status = 'Partially Dispatched');
  end if;
  perform refresh_shipment(old_row.shipment_id);
  perform _audit('shipment_line', p_line, 'edit', to_jsonb(old_row),
                 jsonb_build_object('unit_qty', p_units, 'box_qty', p_boxes));
end $$;

-- 3) Repair lines left in the wrong status by an earlier quantity edit. Only edited lines that have a dispatch.
do $$
declare r record;
begin
  for r in
    select l.id, l.shipment_id from shipment_lines l
    where l.status in ('Partially Dispatched', 'Dispatched', 'Closed')
      and exists (select 1 from dispatch_lines d where d.line_id = l.id)
      and exists (select 1 from audit_log a where a.entity = 'shipment_line' and a.entity_id = l.id and a.action = 'edit')
  loop
    perform refresh_line(r.id);
    update inspections set status = 'Submitted' where line_id = r.id and status = 'Closed'
      and exists (select 1 from shipment_lines where id = r.id and status = 'Partially Dispatched');
    perform refresh_shipment(r.shipment_id);
  end loop;
end $$;

notify pgrst, 'reload schema';
