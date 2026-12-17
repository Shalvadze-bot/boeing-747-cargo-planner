-- Execute only after restoring custom audience and redeploying V69.
-- Do not erase or alter cargo data; do not drop new-user links.
begin;
revoke execute on function public.cargo_auth_session(text,text,text,boolean) from authenticated;
revoke execute on function cargo_auth_api_private.cargo_auth_session(text,text,text,boolean) from authenticated;
commit;
