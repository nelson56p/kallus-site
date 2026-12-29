-- Kallus v164: Get started "Add your trade, town and status" requires work_status to be set
-- (previously s_profile only checked city + trade, so it auto-checked immediately after onboarding).

CREATE OR REPLACE FUNCTION private.get_started_for(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.profiles;
  o public.member_onboarding;
  n_conn int;
  has_post boolean;
  s_profile boolean;
  s_post boolean;
  s_ai boolean;
  s_conn boolean;
begin
  select * into p from profiles where id = p_user;
  if not found then return jsonb_build_object('eligible', false); end if;
  select * into o from member_onboarding where user_id = p_user;
  s_profile := nullif(btrim(coalesce(p.city, '')), '') is not null
    and p.trade is not null
    and nullif(btrim(coalesce(p.work_status, '')), '') is not null;
  select exists (
    select 1 from posts x
     where x.author_id = p_user
       and not coalesce(x.hidden, false)
       and (coalesce(array_length(x.photo_paths, 1), 0) > 0 or x.video_path is not null)
  ) into s_post;
  s_ai := o.ai_fill_used_at is not null;
  select count(*)::int into n_conn
    from connections c
   where c.status = 'accepted'
     and p_user in (c.requester_id, c.addressee_id);
  s_conn := n_conn >= 3;
  return jsonb_build_object(
    'eligible', p.kind::text = 'worker' and p.onboarded_at is not null,
    'profile', s_profile, 'post', s_post, 'ai', s_ai, 'connect', s_conn, 'connections', n_conn,
    'done', (s_profile::int + s_post::int + s_ai::int + s_conn::int),
    'dismissed', o.checklist_dismissed_at is not null,
    'completed', o.checklist_done_at is not null,
    'intro_seen', o.intro_seen_at is not null,
    'a2hs_seen', o.a2hs_seen_at is not null
  );
end $function$;
