# 海信期末复习题练习——GitHub Pages 测试版

本版本采用：

- **GitHub Pages**：静态网页前端
- **Supabase Auth**：学号映射内部邮箱后的账号登录
- **Supabase PostgreSQL + RLS**：题库、成绩、错题、反馈、主观题答卷
- **Supabase Edge Function**：管理员重置他人密码、删除用户

不需要 NAS、Vercel、独立域名或长期运行的个人电脑。

## 已实现功能

- 姓名、班级、9位学号、密码注册
- 学号＋密码登录
- 顺序练习、随机练习、章节专项、模拟考试、错题重练
- 选择题由数据库函数服务端判分
- 主观题输入答案、保存答卷、自评
- 管理员查看并批改主观题
- 练习记录、错题本
- 用户提交反馈、管理员回复
- 用户列表、停用/恢复、角色管理、清空练习数据
- 管理员重置密码、删除用户（需部署 Edge Function）
- 题库编辑、启用/停用
- CSV用户数据导出

## 安全边界

`config.js` 中只能出现：

- Supabase Project URL
- Supabase Publishable key

**绝对不能**写入 `sb_secret_...`、`service_role` 或数据库密码。Publishable key 本身用于浏览器，数据权限由 RLS 控制。

---

# 部署顺序

## 1. 执行数据库迁移

进入 Supabase：

```text
SQL Editor → New query
```

打开并复制：

```text
supabase/github_pages_migration.sql
```

粘贴后只点击一次 `Run`。成功应显示：

```text
Success. No rows returned
```

该脚本不会删除现有用户、331道题、练习记录或反馈。

## 2. 检查注册设置

进入：

```text
Authentication → Providers → Email
```

保持：

```text
Allow new users to sign up：开启
Confirm email：关闭
```

本系统使用 `9位学号@student.local` 作为内部认证邮箱，不能依赖邮件确认。

## 3. 部署管理员 Edge Function

Edge Function 只负责两项高权限操作：重置他人密码、删除用户。未部署时，学生练习和绝大多数后台功能仍然可用。

在本项目根目录打开 PowerShell：

```powershell
npx supabase@latest login
```

浏览器完成授权后，取得 Supabase Project Ref。它通常是 Project URL 中的项目编号：

```text
https://项目编号.supabase.co
```

然后执行：

```powershell
npx supabase@latest link --project-ref 你的项目编号
npx supabase@latest functions deploy admin-user-action --no-verify-jwt
```

成功后在 Supabase：

```text
Edge Functions
```

应能看到 `admin-user-action`。

> 函数使用 Supabase 托管环境自动提供的服务端密钥，不需要将 Secret key 放入 GitHub。

## 4. 修改公开配置

打开：

```text
config.js
```

填写：

```js
window.APP_CONFIG = {
  siteName: "海信期末复习题练习——测试版",
  supabaseUrl: "https://你的项目编号.supabase.co",
  supabasePublishableKey: "sb_publishable_你的公开密钥"
};
```

## 5. 本地测试

不要直接双击 HTML。使用本地 HTTP 服务：

```powershell
cd 你的项目目录
python -m http.server 8080
```

浏览器打开：

```text
http://localhost:8080
```

建议测试：

1. 已有管理员登录；
2. 新学生注册；
3. 完成一次选择题练习；
4. 完成一道主观题并输入答案；
5. 管理后台查看用户、答卷和反馈；
6. Edge Function 已部署后测试重置密码。

## 6. 上传 GitHub Pages

建议新建一个公开仓库：

```text
hisense-exam-pages
```

原来的 `hisense-exam` 私有源码仓库可以保持不变。

将本压缩包中的全部内容上传到新仓库根目录，确认仓库中能直接看到：

```text
index.html
app.js
styles.css
config.js
assets/
supabase/
.nojekyll
```

进入新仓库：

```text
Settings → Pages
```

设置：

```text
Source：Deploy from a branch
Branch：main
Folder：/(root)
```

保存后等待部署，网址通常为：

```text
https://你的GitHub用户名.github.io/hisense-exam-pages/
```

对于当前账号示例：

```text
https://kkonwhy.github.io/hisense-exam-pages/
```

本项目使用 Hash 路由，例如：

```text
https://kkonwhy.github.io/hisense-exam-pages/#/login
```

因此刷新子页面不会产生 GitHub Pages 404。

## 7. 配置 Supabase 网址

进入：

```text
Authentication → URL Configuration
```

设置：

```text
Site URL：你的 GitHub Pages 根地址
Redirect URLs：添加根地址及通配路径
```

例如：

```text
https://kkonwhy.github.io/hisense-exam-pages/
https://kkonwhy.github.io/hisense-exam-pages/**
```

当前账号密码登录不依赖跳转，但建议完整配置。

---

# 大题处理方式

主观题页面包含多行输入框。提交后保存到：

```text
user_answers.subjective_answer
```

管理员后台的“主观题批改”可以填写：

- 0—100分
- 教师评语
- 批改状态

学生在非考试模式下也可查看参考答案并自评“已掌握/仍未掌握”。

# 升级方式

静态前端升级只需要修改文件并推送到 GitHub，Pages 会自动重新发布。数据库结构升级应新建独立 SQL 迁移，不要重复执行原始 `schema.sql`。

# 回退

部署前建议给 GitHub 提交打标签。发生问题时恢复上一个提交即可；Supabase 数据不会因前端回退而丢失。
