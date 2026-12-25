-- ============================================================================
-- MAGICLY — db/128: انضمام للجروبات بكود دعوة (C21)
-- ============================================================================
-- conversations.group_code — كود قصير فريد لكل جروب، الأعضاء يشاركوه
-- والمستخدم ينضم بنفسه عبر /api/conversations/group/join (بيضيف صفه بنفسه
-- — سياسة RLS "insert own participation" بتسمح بـ auth.uid() = participant_id).
-- ============================================================================

alter table public.conversations
  add column if not exists group_code text;

-- كود فريد: حروف وأرقام كبيرة من غير حروف ملتبسة (بدون O/0/I/1)
create unique index if not exists idx_conversations_group_code
  on public.conversations (group_code)
  where group_code is not null;

-- ترجيع أكواد للجروبات الموجودة
do $$
declare
  r record;
  v_code text;
begin
  for r in select id from public.conversations where is_group = true and group_code is null
  loop
    loop
      v_code := upper(substr(replace(replace(encode(gen_random_bytes(8), 'base64'), '+', ''), '/', ''), 1, 6));
      v_code := regexp_replace(v_code, '[O0I1]', 'X', 'g');
      exit when length(v_code) = 6 and not exists (
        select 1 from public.conversations where group_code = v_code
      );
    end loop;
    update public.conversations set group_code = v_code where id = r.id;
  end loop;
end $$;
