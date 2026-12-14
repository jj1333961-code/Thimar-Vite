-- Drop the stale PostgREST function cache after the bank function replacements,
-- so anon clients can resolve `thimar_quran_bank_batch` with its default args.
notify pgrst, 'reload schema';
