# AUTH rollback (V69)
1. Restore Site audience to its previous custom policy (owner and Murat). Never deploy V69 to Public.
2. Redeploy the archived V69 source/deployment and preserve existing environment settings.
3. The AUTH registry is additive; no owner keys, lists, plan parts, history or archives are rewritten. Leave the registry intact for forward recovery; revoke authenticated EXECUTE on public.cargo_auth_session(text,text,text,boolean) if disabling the new API.
4. A separate private checkpoint contains the pre-AUTH cargo tables. Do not restore blindly: compare current revisions and retain newer writes. Restore only a verified missing record in a transaction using its original ownership, project IDs and existing revision-backup procedures.
5. Never drop the registry while any new independent subscriber has data; rollback to V69 does not provide independent subscriber access, but their saved data remains in the database.
