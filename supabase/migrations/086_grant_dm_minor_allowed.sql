-- Migration 086: Grant EXECUTE on private.dm_minor_allowed to authenticated
-- Required so the dm_messages_insert RLS policy can invoke private.dm_minor_allowed().
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.dm_minor_allowed(uuid, uuid) TO authenticated;
