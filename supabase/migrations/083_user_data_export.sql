-- 083_user_data_export.sql
-- Server-side full user data export helper (Phase 1 enterprise readiness).
-- Strictly scoped to p_user (invoked only by kallus-account Edge Function after JWT auth.getUser verification).
-- Never leaks another user's private email, phone, hidden crew posts, who blocked the user, or reports filed against them.

create or replace function private.export_user_data(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile jsonb;
  v_contact jsonb;
  v_passport jsonb;
  v_content jsonb;
  v_crews jsonb;
  v_messages jsonb;
  v_network jsonb;
  v_companies jsonb;
  v_reports jsonb;
  v_settings jsonb;
begin
  if p_user is null then
    raise exception 'User id required' using errcode = '22023';
  end if;

  -- Own profile + own private contact
  select to_jsonb(p.*) into v_profile
  from public.profiles p where p.id = p_user;

  select jsonb_build_object('email', c.email, 'phone', c.phone) into v_contact
  from public.profile_contacts c where c.user_id = p_user;

  -- Passport
  v_passport := jsonb_build_object(
    'credentials', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.created_at desc)
      from public.credentials x where x.worker_id = p_user
    ), '[]'::jsonb),
    'tools', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.position asc, x.created_at desc)
      from public.passport_tools x where x.user_id = p_user
    ), '[]'::jsonb),
    'tool_prefs', (
      select to_jsonb(x.*) from public.passport_tool_prefs x where x.user_id = p_user
    ),
    'work_entries', coalesce((
      select jsonb_agg(to_jsonb(x.*) - 'search_tsv' order by x.work_date desc nulls last, x.created_at desc)
      from public.work_entries x where x.worker_id = p_user
    ), '[]'::jsonb),
    'hour_entries', coalesce((
      select jsonb_agg(to_jsonb(x.*) - 'confirm_token' order by x.work_date desc nulls last, x.created_at desc)
      from public.hour_entries x where x.worker_id = p_user
    ), '[]'::jsonb),
    'engagements', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.started_on desc nulls last, x.created_at desc)
      from public.engagements x where x.worker_id = p_user
    ), '[]'::jsonb),
    'highlights', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.position asc, x.created_at desc)
      from public.passport_highlights x where x.user_id = p_user
    ), '[]'::jsonb),
    'highlight_groups', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.position asc, x.created_at desc)
      from public.highlight_groups x where x.user_id = p_user
    ), '[]'::jsonb),
    'collections', coalesce((
      select jsonb_agg(
        to_jsonb(c.*) || jsonb_build_object(
          'items', coalesce((
            select jsonb_agg(to_jsonb(ci.*) order by ci.sort_order asc, ci.added_at asc)
            from public.passport_collection_items ci where ci.collection_id = c.id
          ), '[]'::jsonb)
        )
        order by c.sort_order asc, c.created_at desc
      )
      from public.passport_collections c where c.user_id = p_user
    ), '[]'::jsonb),
    'visibility', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.field asc)
      from public.passport_visibility x where x.worker_id = p_user
    ), '[]'::jsonb),
    'share_grants', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.created_at desc)
      from public.share_grants x where x.worker_id = p_user
    ), '[]'::jsonb),
    'endorsements_received', coalesce((
      select jsonb_agg(
        to_jsonb(e.*) || jsonb_build_object('instructor_handle', ip.handle)
        order by e.created_at desc
      )
      from public.instructor_endorsements e
      left join public.profiles ip on ip.id = e.instructor_id
      where e.student_id = p_user
    ), '[]'::jsonb),
    'endorsements_given', coalesce((
      select jsonb_agg(
        to_jsonb(e.*) || jsonb_build_object('student_handle', sp.handle)
        order by e.created_at desc
      )
      from public.instructor_endorsements e
      left join public.profiles sp on sp.id = e.student_id
      where e.instructor_id = p_user
    ), '[]'::jsonb),
    'travel_trips', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.arrive_on desc nulls last, x.created_at desc)
      from public.travel_trips x where x.user_id = p_user
    ), '[]'::jsonb),
    'seeker_profile', (
      select to_jsonb(x.*) from public.seeker_profiles x where x.worker_id = p_user
    )
  );

  -- Content authored or liked by user
  v_content := jsonb_build_object(
    'posts', coalesce((
      select jsonb_agg(to_jsonb(x.*) - 'search_tsv' order by x.created_at desc)
      from public.posts x where x.author_id = p_user
    ), '[]'::jsonb),
    'comments', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.created_at desc)
      from public.post_comments x where x.author_id = p_user
    ), '[]'::jsonb),
    'post_likes', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.created_at desc)
      from public.post_likes x where x.user_id = p_user
    ), '[]'::jsonb),
    'comment_likes', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.created_at desc)
      from public.comment_likes x where x.user_id = p_user
    ), '[]'::jsonb),
    'stream_uploads', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.created_at desc)
      from public.stream_uploads x where x.user_id = p_user
    ), '[]'::jsonb)
  );

  -- Crews & own crew messages (never leaks other users' hidden crew posts)
  v_crews := jsonb_build_object(
    'memberships', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'crew_id', cm.crew_id,
          'role', cm.role,
          'joined_at', cm.joined_at,
          'crew_name', c.name,
          'crew_slug', c.slug,
          'crew_type', c.crew_type,
          'school_name', c.school_name,
          'program', c.program,
          'cohort_term', c.cohort_term
        )
        order by cm.joined_at desc
      )
      from public.crew_members cm
      left join public.crews c on c.id = cm.crew_id
      where cm.user_id = p_user
    ), '[]'::jsonb),
    'crews_created', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'slug', c.slug,
          'kind', c.kind,
          'trade', c.trade,
          'description', c.description,
          'crew_type', c.crew_type,
          'crew_only', c.crew_only,
          'school_name', c.school_name,
          'program', c.program,
          'cohort_term', c.cohort_term,
          'created_at', c.created_at
        )
        order by c.created_at desc
      )
      from public.crews c where c.created_by = p_user
    ), '[]'::jsonb),
    'crew_messages_sent', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'crew_id', m.crew_id,
          'body', m.body,
          'photo_path', m.photo_path,
          'created_at', m.created_at,
          'deleted_at', m.deleted_at
        )
        order by m.created_at desc
      )
      from public.crew_messages m where m.sender_id = p_user
    ), '[]'::jsonb),
    'crew_chat_prefs', coalesce((
      select jsonb_agg(to_jsonb(x.*))
      from public.crew_chat_prefs x where x.user_id = p_user
    ), '[]'::jsonb)
  );

  -- Direct messages: ONLY conversations where p_user is a participant.
  -- Other participants expose display_name and handle only (never email/phone).
  v_messages := jsonb_build_object(
    'conversations', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', dc.id,
          'kind', dc.kind,
          'created_at', dc.created_at,
          'last_message_at', dc.last_message_at,
          'my_status', dp_me.status,
          'my_joined_at', dp_me.joined_at,
          'participants', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'user_id', dp2.user_id,
                'handle', p2.handle,
                'display_name', p2.display_name,
                'is_me', (dp2.user_id = p_user)
              )
            )
            from public.dm_participants dp2
            left join public.profiles p2 on p2.id = dp2.user_id
            where dp2.conversation_id = dc.id
          ), '[]'::jsonb),
          'messages', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id', m.id,
                'sender_id', m.sender_id,
                'sender_handle', ps.handle,
                'sent_by_me', (m.sender_id = p_user),
                'body', m.body,
                'photo_path', m.photo_path,
                'created_at', m.created_at,
                'deleted_at', m.deleted_at
              )
              order by m.created_at asc
            )
            from public.dm_messages m
            left join public.profiles ps on ps.id = m.sender_id
            where m.conversation_id = dc.id
          ), '[]'::jsonb)
        )
        order by dc.last_message_at desc nulls last, dc.created_at desc
      )
      from public.dm_participants dp_me
      join public.dm_conversations dc on dc.id = dp_me.conversation_id
      where dp_me.user_id = p_user
    ), '[]'::jsonb)
  );

  -- Network (connections, follows, own blocks only, referrals)
  v_network := jsonb_build_object(
    'connections', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', cn.id,
          'status', cn.status,
          'created_at', cn.created_at,
          'responded_at', cn.responded_at,
          'direction', case when cn.requester_id = p_user then 'outgoing' else 'incoming' end,
          'other_user_id', case when cn.requester_id = p_user then cn.addressee_id else cn.requester_id end,
          'other_handle', op.handle,
          'other_display_name', op.display_name
        )
        order by cn.created_at desc
      )
      from public.connections cn
      left join public.profiles op on op.id = case when cn.requester_id = p_user then cn.addressee_id else cn.requester_id end
      where cn.requester_id = p_user or cn.addressee_id = p_user
    ), '[]'::jsonb),
    'follows', coalesce((
      select jsonb_agg(to_jsonb(f.*) order by f.created_at desc)
      from public.follows f where f.follower_id = p_user
    ), '[]'::jsonb),
    'blocks_created_by_me', coalesce((
      select jsonb_agg(
        jsonb_build_object('blocked_id', b.blocked_id, 'blocked_handle', bp.handle, 'created_at', b.created_at)
        order by b.created_at desc
      )
      from public.user_blocks b
      left join public.profiles bp on bp.id = b.blocked_id
      where b.blocker_id = p_user
    ), '[]'::jsonb),
    'referrals', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'role', case when r.referrer_id = p_user then 'referrer' else 'invitee' end,
          'source', r.source,
          'via', r.via,
          'channel', r.channel,
          'created_at', r.created_at
        )
        order by r.created_at desc
      )
      from public.referrals r where r.referrer_id = p_user or r.invitee_id = p_user
    ), '[]'::jsonb)
  );

  -- Company affiliations & jobs
  v_companies := jsonb_build_object(
    'company_memberships', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'company_id', cm.company_id,
          'role', cm.role,
          'created_at', cm.created_at,
          'company_name', c.name,
          'company_slug', c.slug,
          'company_trade', c.trade,
          'company_city', c.city
        )
        order by cm.created_at desc
      )
      from public.company_members cm
      left join public.companies c on c.id = cm.company_id
      where cm.user_id = p_user
    ), '[]'::jsonb),
    'companies_owned', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug, 'trade', c.trade, 'city', c.city, 'verified', c.verified, 'created_at', c.created_at)
        order by c.created_at desc
      )
      from public.companies c where c.owner_id = p_user
    ), '[]'::jsonb),
    'employer_memberships', coalesce((
      select jsonb_agg(
        jsonb_build_object('employer_id', em.employer_id, 'role', em.role, 'employer_name', e.name)
      )
      from public.employer_members em
      left join public.employers e on e.id = em.employer_id
      where em.user_id = p_user
    ), '[]'::jsonb),
    'job_applications', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.created_at desc)
      from public.job_applications x where x.worker_id = p_user
    ), '[]'::jsonb),
    'reach_outs', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.created_at desc)
      from public.reach_outs x where x.worker_id = p_user or x.sender_id = p_user
    ), '[]'::jsonb),
    'dispatch_posts', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.created_at desc)
      from public.dispatch_posts x where x.posted_by = p_user
    ), '[]'::jsonb)
  );

  -- Reports filed BY the user only (never reports filed against them)
  v_reports := jsonb_build_object(
    'post_reports', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'post_id', r.post_id, 'reason', r.reason, 'note', r.note, 'status', r.status, 'created_at', r.created_at) order by r.created_at desc)
      from public.post_reports r where r.reporter_id = p_user
    ), '[]'::jsonb),
    'user_reports', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'reported_id', r.reported_id, 'reason', r.reason, 'note', r.note, 'status', r.status, 'created_at', r.created_at) order by r.created_at desc)
      from public.user_reports r where r.reporter_id = p_user
    ), '[]'::jsonb),
    'comment_reports', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'comment_id', r.comment_id, 'reason', r.reason, 'note', r.note, 'status', r.status, 'created_at', r.created_at) order by r.created_at desc)
      from public.comment_reports r where r.reporter_id = p_user
    ), '[]'::jsonb),
    'crew_reports', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'crew_id', r.crew_id, 'reason', r.reason, 'note', r.note, 'status', r.status, 'created_at', r.created_at) order by r.created_at desc)
      from public.crew_reports r where r.reporter_id = p_user
    ), '[]'::jsonb),
    'tool_reports', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'tool_id', r.tool_id, 'reason', r.reason, 'note', r.note, 'status', r.status, 'created_at', r.created_at) order by r.created_at desc)
      from public.tool_reports r where r.reporter_id = p_user
    ), '[]'::jsonb),
    'content_reports', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'target_type', r.target_type, 'target_id', r.target_id, 'reason', r.reason, 'note', r.note, 'status', r.status, 'created_at', r.created_at) order by r.created_at desc)
      from public.content_reports r where r.reporter_id = p_user
    ), '[]'::jsonb),
    'feedback', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'route', f.route, 'app_version', f.app_version, 'created_at', f.created_at) order by f.created_at desc)
      from public.feedback f where f.user_id = p_user
    ), '[]'::jsonb)
  );

  -- Settings, notifications & consent records
  v_settings := jsonb_build_object(
    'notification_prefs', (
      select to_jsonb(x.*) from public.notification_prefs x where x.user_id = p_user
    ),
    'notifications', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.created_at desc)
      from (
        select id, kind, actor_name, post_id, work_entry_id, comment_id, crew_id, snippet, created_at, read_at
        from public.notifications where user_id = p_user
        order by created_at desc limit 500
      ) x
    ), '[]'::jsonb),
    'member_onboarding', (
      select to_jsonb(x.*) from public.member_onboarding x where x.user_id = p_user
    ),
    'user_consents', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.terms_accepted_at desc)
      from public.user_consents x where x.user_id = p_user
    ), '[]'::jsonb),
    'tos_acceptances', coalesce((
      select jsonb_agg(to_jsonb(x.*) order by x.accepted_at desc)
      from public.tos_acceptances x where x.user_id = p_user
    ), '[]'::jsonb),
    'push_subscriptions', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', ps.id, 'platform', ps.platform, 'created_at', ps.created_at, 'updated_at', ps.updated_at)
        order by ps.created_at desc
      )
      from public.push_subscriptions ps where ps.user_id = p_user
    ), '[]'::jsonb),
    'ai_events', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', a.id, 'feature', a.feature, 'field', a.field, 'outcome', a.outcome, 'suggested_at', a.suggested_at, 'decided_at', a.decided_at)
        order by a.suggested_at desc
      )
      from public.ai_events a where a.user_id = p_user
    ), '[]'::jsonb)
  );

  return jsonb_build_object(
    'schema_version', '1.0',
    'exported_at', now(),
    'profile', coalesce(v_profile, '{}'::jsonb),
    'private_contact', coalesce(v_contact, '{}'::jsonb),
    'passport', v_passport,
    'content', v_content,
    'crews', v_crews,
    'messages', v_messages,
    'network', v_network,
    'companies_and_jobs', v_companies,
    'reports_filed_by_me', v_reports,
    'settings_and_consents', v_settings
  );
end;
$$;

revoke all on function private.export_user_data(uuid) from public, anon, authenticated;

-- Service-role callable wrapper in public? No: expose a strictly auth.uid()-scoped RPC
-- public.export_my_data() with server-side rate limiting (max 5 exports per hour per user)
-- so BOTH kallus-account (which adds auth metadata + signed media links) and direct RPC calls
-- are strictly locked to auth.uid() and rate-limited.
create or replace function public.export_my_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  v_hits integer;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  -- Rate limit: max 5 exports per hour per user (stored in private.rate_hits)
  insert into private.rate_hits (bucket, key, win, hits)
  values ('data_export', me::text, date_trunc('hour', now()), 1)
  on conflict (bucket, key, win) do update
    set hits = private.rate_hits.hits + 1
  returning hits into v_hits;

  if v_hits > 5 then
    raise exception 'Rate limit exceeded: wait a bit before exporting again' using errcode = 'P0429';
  end if;

  return private.export_user_data(me);
end;
$$;

revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;
