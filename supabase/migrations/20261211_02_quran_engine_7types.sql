-- Persist Quran engine adjustments (7 approved types, 3 difficulty levels).
alter table public.thimar_quran_questions drop constraint if exists thimar_quran_questions_qtype_check;
alter table public.thimar_quran_questions
  add constraint thimar_quran_questions_qtype_check
  check (qtype = any (array['mcq','truefalse','complete','order','write','error','mutashabihat']));

-- Validation/assignment/generation wrappers were updated in-place:
-- - thimar_quran_validate_question (+_old): allowed types reduced to 7; semantic duplicate threshold raised.
-- - thimar_quran_assign_batch: level 1..3; qtype list reduced to 7.
-- - thimar_quran_question_batch: difficulty 1..3; qtype list reduced to 7.
-- - thimar_quran_bank_batch: level 1..3; qtype list expanded to 7.
-- - thimar_quran_generate_batch/_service (+_old): difficulty 1..3; distractors prefer neighboring surahs.
