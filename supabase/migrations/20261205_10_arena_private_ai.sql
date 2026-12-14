-- ============================================================================
-- ثمار — تحدي الجماعة: منافس الذكاء الاصطناعي في الغرفة الخاصة وواقعية المستوى
--
-- * الغرفة الخاصة: يمكن للمضيف إضافة منافس ذكاء اصطناعي (أكثر من واحد).
-- * المباراة العامة: مستوى الذكاء الاصطناعي يتبع مستوى الغرفة
--   (مبتدئ ٥٠٪ … خبير ٩٢٪ صواب، والباقي إجابات محيرة/خاطئة).
-- لا يحذف أي بيانات قائمة.
-- ============================================================================

do $migration$
declare d text;
begin
  select pg_get_functiondef('public.thimar_arena_api(text,text,jsonb)'::regprocedure) into d;
  if d is null or d = '' then
    raise exception 'thimar_arena_api missing';
  end if;

  /* إضافة «addai»: منافس ذكاء اصطناعي في غرفة خاصة (المضيف فقط، وقبل البدء). */
  if position('addai' in d) = 0 then
    d := replace(d,
      '  if v_op = ''history'' then',
      '  if v_op = ''addai'' then
    if v_room.mode <> ''private'' then raise exception ''PRIVATE_ONLY'' using errcode = ''22023''; end if;
    if v_room.host_id <> v_me then raise exception ''FORBIDDEN'' using errcode = ''42501''; end if;
    if v_room.status <> ''waiting'' then raise exception ''ROOM_NOT_WAITING'' using errcode = ''55000''; end if;
    insert into public.thimar_arena_players (room_id, user_id, name, avatar, ready)
    values (v_room.id, ''ai-'' || substr(md5(random()::text || v_room.id::text || clock_timestamp()::text), 1, 12), ''منافس الذكاء الاصطناعي'', ''lantern'', true)
    on conflict (room_id, user_id) do nothing;
    return public.thimar_arena_state(v_room.id, v_me);
  end if;

  if v_op = ''history'' then');
  end if;

  /* واقعية الذكاء الاصطناعي حسب مستوى الغرفة، بدل ٧٠٪ الثابتة. */
  if position('when random() < 0.7 then' in d) > 0 then
    d := replace(d,
      'when random() < 0.7 then',
      'when random() < (case coalesce(v_room.config->>''difficulty'', ''intermediate'') when ''beginner'' then 0.5 when ''easy'' then 0.6 when ''intermediate'' then 0.7 when ''advanced'' then 0.82 else 0.92 end) then');
  end if;

  execute d;
end;
$migration$;

notify pgrst, 'reload schema';
