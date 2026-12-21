-- Patch 035: new role "ceo" (leadership: sees everything, edits nothing).
-- Every write function checks for another role, so a ceo login is refused if it tries to change anything.
-- Reads are open to all signed-in users, and ceo is not on the view-only list, so it also reads QC records, scans and the audit log.
-- Run once in the Supabase SQL Editor.
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('inventory', 'qc', 'wm', 'finance', 'marketplace', 'ceo'));

-- Then add the person: create the login first (Authentication > Users > Add user, tick Auto Confirm User), then:
-- insert into profiles (id, name, role, role_label)
-- select id, 'Full Name', 'ceo', 'CEO' from auth.users where email = 'their-email@example.com';
