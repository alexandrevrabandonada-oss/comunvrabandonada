-- Execute only against the verified, newly created disposable local database.
-- Read-only aggregate inventory of the #585 fixture lifecycle; no row contents.
BEGIN TRANSACTION READ ONLY;
SELECT jsonb_build_object(
  'auth_users', (SELECT count(*) FROM auth.users),
  'legacy_profiles', (SELECT count(*) FROM public.profiles),
  'member_profiles', (SELECT count(*) FROM public.comun_member_profiles),
  'member_inbox', (SELECT count(*) FROM public.comun_member_inbox),
  'community_audit_log', (SELECT count(*) FROM public.comun_community_audit_log),
  'community_memberships', (SELECT count(*) FROM public.comun_community_memberships),
  'pautas', (SELECT count(*) FROM public.comun_pauta_spaces),
  'pauta_memberships', (SELECT count(*) FROM public.comun_pauta_memberships),
  'pauta_tasks', (SELECT count(*) FROM public.comun_pauta_tasks),
  'actions', (SELECT count(*) FROM public.comun_collective_actions),
  'participations', (SELECT count(*) FROM public.comun_collective_action_participations),
  'tasks', (SELECT count(*) FROM public.comun_collective_action_tasks),
  'assignments', (SELECT count(*) FROM public.comun_collective_action_task_assignments),
  'fixture_users', (SELECT count(*) FROM auth.users WHERE email LIKE 's36-1-community-%@comun.test'),
  'fixture_pautas', (SELECT count(*) FROM public.comun_pauta_spaces WHERE slug LIKE 'p2-pauta-%'),
  'fixture_actions', (SELECT count(*) FROM public.comun_collective_actions WHERE slug LIKE 'p2-acao-%')
);
COMMIT;
