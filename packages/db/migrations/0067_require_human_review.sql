-- The policy is already fail-closed on reads and writes. Keep the previous
-- policy in the normal agent_profiles audit record and never rewrite a run.
DO $$
DECLARE
  prior_actor text := current_setting('taff.actor_id', true);
  changed integer;
BEGIN
  PERFORM set_config('taff.actor_id', 'system:require-human-review', true);
  LOOP
    WITH batch AS (
      SELECT id FROM agent_profiles WHERE review_policy = 'ask_only'
      ORDER BY id LIMIT 250 FOR UPDATE
    )
    UPDATE agent_profiles p SET review_policy = 'always_review', updated_at = now()
      FROM batch WHERE p.id = batch.id;
    GET DIAGNOSTICS changed = ROW_COUNT;
    EXIT WHEN changed = 0;
  END LOOP;
  PERFORM set_config('taff.actor_id', coalesce(prior_actor, ''), true);
END $$;
