-- 海信期末复习题练习：GitHub Pages 静态前端迁移脚本
-- 适用于已经执行过原 schema.sql 的数据库。
-- 作用：浏览器注册、禁用账号保护、服务端判分、主观题保存/批改、管理员用户操作。

begin;

-- 1. 主观题在线作答与教师批改字段
alter table public.user_answers
  add column if not exists subjective_answer text,
  add column if not exists teacher_score numeric(5,2),
  add column if not exists teacher_comment text,
  add column if not exists review_status text not null default 'unreviewed',
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid;

-- 补充约束（重复执行安全）
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'user_answers_teacher_score_check'
      and conrelid = 'public.user_answers'::regclass
  ) then
    alter table public.user_answers
      add constraint user_answers_teacher_score_check
      check (teacher_score is null or (teacher_score >= 0 and teacher_score <= 100));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'user_answers_review_status_check'
      and conrelid = 'public.user_answers'::regclass
  ) then
    alter table public.user_answers
      add constraint user_answers_review_status_check
      check (review_status in ('unreviewed', 'reviewed', 'redo'));
  end if;
end $$;

-- 2. 浏览器注册后自动建立 profiles；角色强制为 student，不能从前端伪造管理员
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student_no text := trim(coalesce(new.raw_user_meta_data ->> 'student_no', ''));
  v_name text := trim(coalesce(new.raw_user_meta_data ->> 'name', ''));
  v_class_name text := trim(coalesce(new.raw_user_meta_data ->> 'class_name', ''));
begin
  if v_student_no !~ '^[0-9]{9}$' then
    raise exception '学号必须为9位数字';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    raise exception '姓名格式不正确';
  end if;
  if char_length(v_class_name) < 1 or char_length(v_class_name) > 80 then
    raise exception '班级格式不正确';
  end if;

  insert into public.profiles (
    id, student_no, name, class_name, role, disabled
  ) values (
    new.id, v_student_no, v_name, v_class_name, 'student', false
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_create_profile on auth.users;
create trigger on_auth_user_created_create_profile
after insert on auth.users
for each row execute function public.handle_new_auth_user();

-- 3. 活跃用户/管理员判断
create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and disabled = false
  );
$$;

grant execute on function public.is_active_user() to authenticated;

-- 禁止浏览器直接更新 profiles 任意列，防止学生把自己的 role 改为 admin。
-- 管理员角色/停用操作统一通过 admin_update_user RPC。
revoke update on public.profiles from authenticated;
drop policy if exists "profiles_update_self_or_admin" on public.profiles;

-- 4. 重新收紧读取策略：被停用账号除自己的 profile 外不能读取业务数据
-- profiles 保留“本人可读”，用于登录后识别账号已停用。
drop policy if exists "profiles_select_self_or_admin" on public.profiles;
create policy "profiles_select_self_or_admin" on public.profiles
for select to authenticated
using (id = auth.uid() or public.is_admin());

drop policy if exists "questions_read_active" on public.questions;
create policy "questions_read_active" on public.questions
for select to authenticated
using ((active and public.is_active_user()) or public.is_admin());

drop policy if exists "sessions_own_or_admin" on public.practice_sessions;
create policy "sessions_own_or_admin" on public.practice_sessions
for select to authenticated
using ((user_id = auth.uid() and public.is_active_user()) or public.is_admin());

drop policy if exists "answers_own_or_admin" on public.user_answers;
create policy "answers_own_or_admin" on public.user_answers
for select to authenticated
using ((user_id = auth.uid() and public.is_active_user()) or public.is_admin());

drop policy if exists "wrong_own_or_admin" on public.wrong_questions;
create policy "wrong_own_or_admin" on public.wrong_questions
for select to authenticated
using ((user_id = auth.uid() and public.is_active_user()) or public.is_admin());

drop policy if exists "favorites_own_or_admin" on public.favorites;
create policy "favorites_own_or_admin" on public.favorites
for select to authenticated
using ((user_id = auth.uid() and public.is_active_user()) or public.is_admin());

drop policy if exists "feedback_select_own_or_admin" on public.feedback;
create policy "feedback_select_own_or_admin" on public.feedback
for select to authenticated
using ((user_id = auth.uid() and public.is_active_user()) or public.is_admin());

drop policy if exists "feedback_insert_own" on public.feedback;
create policy "feedback_insert_own" on public.feedback
for insert to authenticated
with check (user_id = auth.uid() and public.is_active_user());

drop policy if exists "replies_read_related_or_admin" on public.feedback_replies;
create policy "replies_read_related_or_admin" on public.feedback_replies
for select to authenticated
using (
  public.is_admin() or (
    public.is_active_user() and exists (
      select 1 from public.feedback f
      where f.id = feedback_id and f.user_id = auth.uid()
    )
  )
);

-- 管理员可批改主观题；学生不能篡改已提交答卷/分数。
drop policy if exists "answers_admin_update" on public.user_answers;
create policy "answers_admin_update" on public.user_answers
for update to authenticated
using (public.is_admin())
with check (public.is_admin());

-- 5. 登录时间更新 RPC
create or replace function public.mark_login()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception '未登录';
  end if;
  update public.profiles
  set last_login_at = now()
  where id = auth.uid() and disabled = false;
end;
$$;

grant execute on function public.mark_login() to authenticated;

-- 6. 服务端判分并保存练习（浏览器只能提交答案，不能伪造正确答案或得分）
create or replace function public.submit_practice(
  p_mode text,
  p_chapter_scope text,
  p_elapsed_seconds integer,
  p_answers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_session_id uuid;
  v_total integer := 0;
  v_objective integer := 0;
  v_objective_correct integer := 0;
  v_correct integer := 0;
  v_wrong integer := 0;
  v_score numeric(5,2) := 0;
  v_input jsonb;
  v_selected text;
  v_subjective text;
  v_self_mark text;
  v_is_correct boolean;
  v_elapsed integer;
  q record;
begin
  if v_user_id is null or not public.is_active_user() then
    raise exception '未登录或账号已停用';
  end if;

  if p_answers is null
     or jsonb_typeof(p_answers) <> 'array'
     or jsonb_array_length(p_answers) < 1
     or jsonb_array_length(p_answers) > 331 then
    raise exception '提交内容为空或超出限制';
  end if;

  -- 第一遍：服务端读取正确答案并计算汇总
  for q in
    select id, type, correct_answer
    from public.questions
    where active = true
      and id in (
        select distinct (item ->> 'questionId')::integer
        from jsonb_array_elements(p_answers) item
        where (item ->> 'questionId') ~ '^[0-9]+$'
      )
    order by id
  loop
    select item into v_input
    from jsonb_array_elements(p_answers) item
    where (item ->> 'questionId')::integer = q.id
    limit 1;

    v_selected := nullif(trim(coalesce(v_input ->> 'selectedAnswer', '')), '');
    v_self_mark := nullif(trim(coalesce(v_input ->> 'selfMark', '')), '');
    v_is_correct := null;
    v_total := v_total + 1;

    if q.type = 'choice' then
      v_objective := v_objective + 1;
      v_is_correct := v_selected is not null and v_selected = q.correct_answer;
      if v_is_correct then
        v_objective_correct := v_objective_correct + 1;
      end if;
    elsif v_self_mark in ('correct', 'wrong') then
      v_is_correct := v_self_mark = 'correct';
    end if;

    if v_is_correct is true then
      v_correct := v_correct + 1;
    elsif v_is_correct is false or q.type = 'choice' then
      v_wrong := v_wrong + 1;
    end if;
  end loop;

  if v_total < 1 then
    raise exception '没有有效题目';
  end if;

  if v_objective > 0 then
    v_score := round((v_objective_correct::numeric / v_objective::numeric) * 100, 2);
  end if;

  insert into public.practice_sessions (
    user_id, mode, chapter_scope, total_questions, objective_questions,
    correct_answers, wrong_answers, score_percent, elapsed_seconds
  ) values (
    v_user_id,
    left(coalesce(nullif(trim(p_mode), ''), 'sequence'), 30),
    left(coalesce(nullif(trim(p_chapter_scope), ''), 'all'), 30),
    v_total, v_objective, v_correct, v_wrong, v_score,
    greatest(0, least(coalesce(p_elapsed_seconds, 0), 86400))
  ) returning id into v_session_id;

  -- 第二遍：保存明细、维护错题本
  for q in
    select id, type, correct_answer
    from public.questions
    where active = true
      and id in (
        select distinct (item ->> 'questionId')::integer
        from jsonb_array_elements(p_answers) item
        where (item ->> 'questionId') ~ '^[0-9]+$'
      )
    order by id
  loop
    select item into v_input
    from jsonb_array_elements(p_answers) item
    where (item ->> 'questionId')::integer = q.id
    limit 1;

    v_selected := nullif(trim(coalesce(v_input ->> 'selectedAnswer', '')), '');
    v_subjective := nullif(left(coalesce(v_input ->> 'subjectiveAnswer', ''), 5000), '');
    v_self_mark := nullif(trim(coalesce(v_input ->> 'selfMark', '')), '');
    v_elapsed := greatest(0, least(coalesce((v_input ->> 'elapsedSeconds')::integer, 0), 86400));
    v_is_correct := null;

    if q.type = 'choice' then
      v_is_correct := v_selected is not null and v_selected = q.correct_answer;
    elsif v_self_mark in ('correct', 'wrong') then
      v_is_correct := v_self_mark = 'correct';
    end if;

    insert into public.user_answers (
      session_id, user_id, question_id, selected_answer, subjective_answer,
      self_mark, is_correct, elapsed_seconds, review_status
    ) values (
      v_session_id, v_user_id, q.id, v_selected, v_subjective,
      case when v_self_mark in ('correct', 'wrong') then v_self_mark else null end,
      v_is_correct, v_elapsed,
      case when q.type = 'subjective' and v_subjective is not null then 'unreviewed' else 'unreviewed' end
    );

    if v_is_correct is false or (q.type = 'choice' and v_is_correct is not true) then
      insert into public.wrong_questions (user_id, question_id, wrong_count, last_wrong_at)
      values (v_user_id, q.id, 1, now())
      on conflict (user_id, question_id)
      do update set
        wrong_count = public.wrong_questions.wrong_count + 1,
        last_wrong_at = now();
    elsif v_is_correct is true then
      delete from public.wrong_questions
      where user_id = v_user_id and question_id = q.id;
    end if;
  end loop;

  return jsonb_build_object(
    'sessionId', v_session_id,
    'total', v_total,
    'objective', v_objective,
    'correct', v_correct,
    'wrong', v_wrong,
    'score', v_score
  );
end;
$$;

grant execute on function public.submit_practice(text, text, integer, jsonb) to authenticated;

-- 7. 管理员更新用户状态/角色/清空练习数据
create or replace function public.admin_update_user(
  p_user_id uuid,
  p_disabled boolean default null,
  p_role text default null,
  p_reset_data boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid := auth.uid();
begin
  if v_admin_id is null or not public.is_admin() then
    raise exception '无管理员权限';
  end if;

  if p_user_id is null or not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception '用户不存在';
  end if;

  if p_user_id = v_admin_id and (p_disabled is true or p_role = 'student') then
    raise exception '不能停用当前管理员或取消自己的管理员权限';
  end if;

  if p_role is not null and p_role not in ('student', 'admin') then
    raise exception '角色参数错误';
  end if;

  if p_reset_data then
    delete from public.practice_sessions where user_id = p_user_id;
    delete from public.wrong_questions where user_id = p_user_id;
    delete from public.favorites where user_id = p_user_id;
  end if;

  update public.profiles
  set
    disabled = coalesce(p_disabled, disabled),
    role = case when p_role is null then role else p_role::public.user_role end
  where id = p_user_id;

  insert into public.admin_logs (admin_id, action, target_type, target_id, details)
  values (
    v_admin_id,
    'admin_update_user',
    'profile',
    p_user_id::text,
    jsonb_build_object('disabled', p_disabled, 'role', p_role, 'reset_data', p_reset_data)
  );
end;
$$;

grant execute on function public.admin_update_user(uuid, boolean, text, boolean) to authenticated;

commit;
