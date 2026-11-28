-- 青衣游戏：游客昵称评分（无需注册/登录）
-- 在 Supabase > SQL Editor 中完整运行一次。

-- 1. 游客评价不关联 Supabase Auth 用户，因此 user_id 必须允许 NULL。
ALTER TABLE public.game_reviews
  ALTER COLUMN user_id DROP NOT NULL;

-- 2. 移除旧的“仅登录用户可提交”策略。
DROP POLICY IF EXISTS "Users can submit their own game reviews"
  ON public.game_reviews;

-- 3. 游客只能新增评价，且 user_id 必须为 NULL。
DROP POLICY IF EXISTS "Guests can submit game reviews"
  ON public.game_reviews;

CREATE POLICY "Guests can submit game reviews"
ON public.game_reviews
FOR INSERT
TO anon
WITH CHECK (
  user_id IS NULL
  AND char_length(trim(display_name)) BETWEEN 2 AND 24
  AND rating BETWEEN 1 AND 5
  AND char_length(trim(comment)) BETWEEN 1 AND 1000
);

-- 4. anon 角色只开放读取和新增，不开放修改或删除。
GRANT SELECT, INSERT ON TABLE public.game_reviews TO anon;

-- 5. 确保公开读取策略存在（若已存在则无需重复创建）。
-- 你之前已建立 Public can read game reviews，因此这里不重复创建。
