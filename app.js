/* 海信期末复习题练习——GitHub Pages 静态版 */
(() => {
  "use strict";

  const app = document.getElementById("app");
  const cfg = window.APP_CONFIG || {};
  const configReady =
    typeof cfg.supabaseUrl === "string" &&
    /^https:\/\/.+\.supabase\.co\/?$/.test(cfg.supabaseUrl) &&
    typeof cfg.supabasePublishableKey === "string" &&
    !cfg.supabasePublishableKey.includes("请替换");

  if (!configReady || !window.supabase?.createClient) {
    app.innerHTML = `
      <main class="container page" style="max-width:820px">
        <div class="card">
          <span class="pill">首次配置</span>
          <h1>请先填写 Supabase 公开连接参数</h1>
          <p class="muted">打开仓库中的 <code>config.js</code>，填写 Project URL 和 Publishable key 后重新加载页面。</p>
          <div class="code-note">window.APP_CONFIG = {\n  siteName: "海信期末复习题练习——测试版",\n  supabaseUrl: "https://项目编号.supabase.co",\n  supabasePublishableKey: "sb_publishable_..."\n};</div>
          <div class="alert alert-warning">不要把 <code>sb_secret_...</code> 或 service_role 密钥写入静态网页。</div>
        </div>
      </main>`;
    return;
  }

  const db = window.supabase.createClient(
    cfg.supabaseUrl.replace(/\/$/, ""),
    cfg.supabasePublishableKey,
    {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    }
  );

  const state = {
    session: null,
    profile: null,
    profileLoaded: false,
    rendering: 0,
    practice: null,
    modalClose: null
  };

  const chapters = [
    [1, "单片机基础知识", 21],
    [2, "80C51单片机结构和原理", 35],
    [3, "80C51指令系统与程序设计", 52],
    [4, "中断、定时器及串行通信", 52],
    [5, "单片机系统扩展", 28],
    [6, "键盘与显示器接口", 25],
    [7, "A/D与D/A转换接口", 25],
    [8, "串行总线及其扩展", 56],
    [9, "单片机应用系统设计", 37]
  ];

  const modeNames = {
    sequence: "顺序练习",
    random: "随机练习",
    exam: "模拟考试",
    wrong: "错题重练"
  };

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (m) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    })[m]);
  }

  function nl(value) {
    return esc(value).replace(/\n/g, "<br>");
  }

  function safeImage(src) {
    const s = String(src || "");
    return /^(data:image\/(png|jpeg|jpg|webp|gif);base64,|https:\/\/)/i.test(s) ? s : "";
  }

  function dateText(value) {
    if (!value) return "—";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("zh-CN", { hour12: false });
  }

  function timeText(seconds) {
    const n = Math.max(0, Number(seconds || 0));
    return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
  }

  function studentEmail(no) {
    return `${String(no).trim()}@student.local`;
  }

  function shuffle(items) {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function currentRoute() {
    const raw = location.hash.slice(1) || "/";
    const u = new URL(raw, location.origin);
    return { path: u.pathname.replace(/\/+$/, "") || "/", params: u.searchParams };
  }

  function go(path) {
    const target = path.startsWith("#") ? path : `#${path}`;
    if (location.hash === target) render();
    else location.hash = target;
  }

  function setLoading(text = "正在加载……") {
    app.innerHTML = `<main class="container page"><div class="card empty"><div class="loader"></div>${esc(text)}</div></main>`;
  }

  function siteHeader() {
    const logged = Boolean(state.session && state.profile);
    const admin = state.profile?.role === "admin";
    return `
      <header class="topbar">
        <div class="container topbar-inner">
          <a class="brand" href="#/">
            <span class="brand-mark">51</span>
            <span>${esc(cfg.siteName || "海信期末复习题练习")}<small style="display:block;color:var(--muted);font-size:11px;margin-top:2px">GitHub Pages 测试版</small></span>
          </a>
          <nav class="nav">
            ${logged ? `
              <a href="#/dashboard">练习中心</a>
              <a href="#/history">练习记录</a>
              <a href="#/wrong">错题本</a>
              <a href="#/feedback">反馈</a>
              ${admin ? `<a href="#/admin">管理后台</a>` : ""}
              <button id="logoutBtn">退出</button>
            ` : `
              <a href="#/login">登录</a>
              <a href="#/register">注册</a>
            `}
          </nav>
        </div>
      </header>`;
  }

  function setPage(content) {
    app.innerHTML = `${siteHeader()}${content}`;
    document.getElementById("logoutBtn")?.addEventListener("click", async () => {
      await db.auth.signOut();
      state.session = null;
      state.profile = null;
      state.profileLoaded = true;
      state.practice = null;
      go("/");
    });
  }

  function showMessage(target, message, kind = "error") {
    const el = typeof target === "string" ? document.querySelector(target) : target;
    if (!el) return;
    el.innerHTML = message ? `<div class="alert alert-${kind}">${esc(message)}</div>` : "";
  }

  async function loadProfile(force = false) {
    if (!state.session?.user) {
      state.profile = null;
      state.profileLoaded = true;
      return null;
    }
    if (state.profileLoaded && !force) return state.profile;
    const { data, error } = await db
      .from("profiles")
      .select("*")
      .eq("id", state.session.user.id)
      .maybeSingle();
    state.profileLoaded = true;
    if (error) throw error;
    state.profile = data || null;
    return state.profile;
  }

  async function requireUser() {
    if (!state.session) {
      go("/login");
      return false;
    }
    const profile = await loadProfile();
    if (!profile) {
      await db.auth.signOut();
      throw new Error("用户资料不存在。请先执行 GitHub Pages 数据库迁移脚本，或联系管理员。");
    }
    if (profile.disabled) {
      await db.auth.signOut();
      state.session = null;
      state.profile = null;
      go("/login?disabled=1");
      return false;
    }
    return true;
  }

  async function requireAdmin() {
    if (!(await requireUser())) return false;
    if (state.profile?.role !== "admin") {
      go("/dashboard");
      return false;
    }
    return true;
  }

  function homePage() {
    setPage(`
      <main class="container page">
        <section class="hero">
          <div class="card">
            <span class="pill">静态前端＋Supabase云后端</span>
            <h1>单片机期末复习<br>在线练习系统</h1>
            <p>使用学号登录，支持章节练习、随机练习、模拟考试、主观题作答、错题本、练习历史、反馈和管理后台。网页由 GitHub Pages 托管，账号与数据保存在 Supabase。</p>
            <div class="actions" style="margin-top:20px">
              <a class="btn btn-primary" href="${state.session ? "#/dashboard" : "#/login"}">${state.session ? "进入练习中心" : "学号登录"}</a>
              ${state.session ? "" : `<a class="btn" href="#/register">注册账号</a>`}
            </div>
          </div>
          <div class="card">
            <div class="grid grid-2">
              <div class="stat"><strong>331</strong><span>课后习题</span></div>
              <div class="stat"><strong>9</strong><span>教材章节</span></div>
              <div class="stat"><strong>9位</strong><span>学号登录</span></div>
              <div class="stat"><strong>云端</strong><span>成绩与反馈</span></div>
            </div>
          </div>
        </section>
        <section class="grid grid-3">
          <div class="card mode-card"><h3>学生练习</h3><p>选择题自动判分；大题支持输入答案、查看参考答案并自评。</p></div>
          <div class="card mode-card"><h3>管理后台</h3><p>查看用户、成绩、主观题答卷和反馈，并维护题库。</p></div>
          <div class="card mode-card"><h3>无需自有服务器</h3><p>GitHub Pages提供静态网页，Supabase提供认证、数据库和高权限函数。</p></div>
        </section>
      </main>`);
  }

  function loginPage(params) {
    if (state.session) return go("/dashboard");
    setPage(`
      <main class="auth-shell">
        <section class="card auth-card">
          <span class="pill">账号登录</span>
          <h1 class="auth-title">使用学号登录</h1>
          <p class="auth-subtitle">请输入9位学号和密码。</p>
          ${params.get("disabled") ? `<div class="alert alert-error">账号已被停用，请联系管理员。</div>` : ""}
          <form id="loginForm">
            <div class="field"><label class="label">学号</label><input class="input" name="studentNo" inputmode="numeric" pattern="[0-9]{9}" minlength="9" maxlength="9" required autocomplete="username" placeholder="例如：242510130"></div>
            <div class="field"><label class="label">密码</label><input class="input" type="password" name="password" minlength="8" required autocomplete="current-password"></div>
            <div id="loginMessage"></div>
            <button class="btn btn-primary btn-block" type="submit">登录</button>
          </form>
          <p class="help" style="margin-top:15px">没有账号？<a href="#/register" style="color:var(--primary)">立即注册</a></p>
        </section>
      </main>`);
    document.getElementById("loginForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const studentNo = String(form.get("studentNo") || "").trim();
      const password = String(form.get("password") || "");
      if (!/^\d{9}$/.test(studentNo)) return showMessage("#loginMessage", "学号必须是9位数字");
      const btn = event.currentTarget.querySelector("button[type=submit]");
      btn.disabled = true;
      btn.textContent = "正在登录……";
      showMessage("#loginMessage", "");
      try {
        const { data, error } = await db.auth.signInWithPassword({ email: studentEmail(studentNo), password });
        if (error || !data.session) throw new Error("学号或密码错误");
        state.session = data.session;
        state.profileLoaded = false;
        const profile = await loadProfile(true);
        if (!profile) throw new Error("用户资料不存在，请确认已执行迁移脚本");
        if (profile.disabled) {
          await db.auth.signOut();
          throw new Error("账号已被停用，请联系管理员");
        }
        const { error: markLoginError } = await db.rpc("mark_login");
        if (markLoginError) {
          console.warn("mark_login failed:", markLoginError);
        }
        go(profile.role === "admin" ? "/admin" : "/dashboard");
      } catch (error) {
        await db.auth.signOut().catch(() => null);
        state.session = null;
        state.profile = null;
        showMessage("#loginMessage", error.message || "登录失败");
      } finally {
        btn.disabled = false;
        btn.textContent = "登录";
      }
    });
  }

  function registerPage() {
    if (state.session) return go("/dashboard");
    setPage(`
      <main class="auth-shell">
        <section class="card auth-card">
          <span class="pill">学生注册</span>
          <h1 class="auth-title">创建练习账号</h1>
          <p class="auth-subtitle">姓名、班级、9位学号和密码均为必填项。</p>
          <form id="registerForm">
            <div class="field"><label class="label">姓名</label><input class="input" name="name" maxlength="40" required></div>
            <div class="field"><label class="label">班级</label><input class="input" name="className" maxlength="80" required placeholder="例如：24级电子信息1班"></div>
            <div class="field"><label class="label">学号</label><input class="input" name="studentNo" inputmode="numeric" pattern="[0-9]{9}" minlength="9" maxlength="9" required placeholder="9位数字"></div>
            <div class="field"><label class="label">密码</label><input class="input" type="password" name="password" minlength="8" required autocomplete="new-password"><div class="help">至少8位。</div></div>
            <div class="field"><label class="label">确认密码</label><input class="input" type="password" name="confirmPassword" minlength="8" required autocomplete="new-password"></div>
            <div id="registerMessage"></div>
            <button class="btn btn-primary btn-block" type="submit">注册并登录</button>
          </form>
          <p class="help" style="margin-top:15px">已有账号？<a href="#/login" style="color:var(--primary)">返回登录</a></p>
        </section>
      </main>`);
    document.getElementById("registerForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const name = String(form.get("name") || "").trim();
      const className = String(form.get("className") || "").trim();
      const studentNo = String(form.get("studentNo") || "").trim();
      const password = String(form.get("password") || "");
      const confirm = String(form.get("confirmPassword") || "");
      if (!/^\d{9}$/.test(studentNo)) return showMessage("#registerMessage", "学号必须是9位数字");
      if (!name || !className) return showMessage("#registerMessage", "请填写姓名和班级");
      if (password.length < 8) return showMessage("#registerMessage", "密码至少8位");
      if (password !== confirm) return showMessage("#registerMessage", "两次输入的密码不一致");
      const btn = event.currentTarget.querySelector("button[type=submit]");
      btn.disabled = true;
      btn.textContent = "正在注册……";
      showMessage("#registerMessage", "");
      try {
        const { data, error } = await db.auth.signUp({
          email: studentEmail(studentNo),
          password,
          options: { data: { student_no: studentNo, name, class_name: className } }
        });
        if (error) {
          const message = /already|registered/i.test(error.message) ? "该学号已注册" : error.message;
          throw new Error(message);
        }
        let session = data.session;
        if (!session) {
          const login = await db.auth.signInWithPassword({ email: studentEmail(studentNo), password });
          if (login.error) throw new Error("账号已创建，但无法自动登录。请返回登录页。请确认 Supabase 已关闭邮箱确认。");
          session = login.data.session;
        }
        state.session = session;
        state.profileLoaded = false;
        const profile = await loadProfile(true);
        if (!profile) throw new Error("注册完成但用户资料未创建，请确认数据库迁移脚本已执行");
        go("/dashboard");
      } catch (error) {
        showMessage("#registerMessage", error.message || "注册失败");
      } finally {
        btn.disabled = false;
        btn.textContent = "注册并登录";
      }
    });
  }

  async function dashboardPage() {
    if (!(await requireUser())) return;
    setLoading("正在读取练习数据……");
    const userId = state.profile.id;
    const [sessionsResult, wrongResult] = await Promise.all([
      db.from("practice_sessions").select("score_percent", { count: "exact" }).eq("user_id", userId),
      db.from("wrong_questions").select("question_id", { count: "exact", head: true }).eq("user_id", userId)
    ]);
    if (sessionsResult.error) throw sessionsResult.error;
    const scores = sessionsResult.data || [];
    const average = scores.length ? Math.round(scores.reduce((sum, x) => sum + Number(x.score_percent || 0), 0) / scores.length) : 0;
    setPage(`
      <main class="container page">
        <section class="section-head">
          <div><span class="pill">练习中心</span><h1>${esc(state.profile.name)}，开始期末复习</h1><p class="help">学号 ${esc(state.profile.student_no)} · ${esc(state.profile.class_name)}</p></div>
        </section>
        <section class="grid grid-4" style="margin-bottom:22px">
          <div class="card stat"><strong>331</strong><span>题库总量</span></div>
          <div class="card stat"><strong>${sessionsResult.count || 0}</strong><span>已完成练习</span></div>
          <div class="card stat"><strong>${wrongResult.count || 0}</strong><span>当前错题</span></div>
          <div class="card stat"><strong>${average}%</strong><span>历史平均分</span></div>
        </section>
        <section class="grid grid-3" style="margin-bottom:22px">
          ${modeCard("sequence", "顺序练习", "按照教材题号依次练习，适合系统复习。", 20)}
          ${modeCard("random", "随机练习", "从全部章节随机抽题，检查综合掌握情况。", 20)}
          ${modeCard("exam", "模拟考试", "答题期间隐藏答案，提交后统一判分。", 50)}
          ${modeCard("wrong", "错题重练", "只抽取当前账号的错题，答对后自动移除。", 100)}
          <a class="card mode-card" href="#/history"><h3>练习记录</h3><p>查看每次练习的分数、用时和提交时间。</p><span class="badge">查看记录</span></a>
          <a class="card mode-card" href="#/feedback"><h3>提交反馈</h3><p>报告题目、答案、解析或网页功能问题。</p><span class="badge">联系管理员</span></a>
        </section>
        <section class="card">
          <div class="section-head"><h2>章节专项练习</h2><span class="help">每章默认随机抽取20题</span></div>
          <div class="grid grid-3">
            ${chapters.map(([number, title, count]) => `<a class="chapter-card" href="#/practice?mode=random&chapter=${number}&count=20"><span class="chapter-no">${number}</span><span><strong>${esc(title)}</strong><small style="display:block;margin-top:4px">${count}道课后习题</small></span></a>`).join("")}
          </div>
        </section>
      </main>`);
  }

  function modeCard(mode, title, text, count) {
    return `<a class="card mode-card" href="#/practice?mode=${mode}&chapter=all&count=${count}"><h3>${esc(title)}</h3><p>${esc(text)}</p><span class="badge">立即开始</span></a>`;
  }

  async function historyPage() {
    if (!(await requireUser())) return;
    setLoading("正在读取练习记录……");
    const { data, error } = await db
      .from("practice_sessions")
      .select("*")
      .eq("user_id", state.profile.id)
      .order("submitted_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    setPage(`
      <main class="container page">
        <div class="section-head"><div><span class="pill">学习档案</span><h1>练习记录</h1></div><a class="btn" href="#/dashboard">返回练习中心</a></div>
        <section class="card table-wrap">
          ${(data || []).length ? `<table><thead><tr><th>时间</th><th>模式</th><th>章节</th><th>题量</th><th>得分</th><th>用时</th></tr></thead><tbody>${data.map((x) => `<tr><td>${dateText(x.submitted_at)}</td><td>${esc(modeNames[x.mode] || x.mode)}</td><td>${x.chapter_scope === "all" ? "全部" : `第${esc(x.chapter_scope)}章`}</td><td>${x.total_questions}</td><td><strong>${Number(x.score_percent).toFixed(0)}%</strong></td><td>${timeText(x.elapsed_seconds)}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">还没有练习记录。</div>`}
        </section>
      </main>`);
  }

  async function wrongPage() {
    if (!(await requireUser())) return;
    setLoading("正在读取错题本……");
    const { data, error } = await db
      .from("wrong_questions")
      .select("question_id,wrong_count,last_wrong_at,questions(*)")
      .eq("user_id", state.profile.id)
      .order("last_wrong_at", { ascending: false });
    if (error) throw error;
    setPage(`
      <main class="container page">
        <div class="section-head"><div><span class="pill">专项订正</span><h1>错题本</h1></div><a class="btn btn-primary" href="#/practice?mode=wrong&chapter=all&count=100">开始错题重练</a></div>
        <section class="stack">
          ${(data || []).length ? data.map((item) => {
            const q = Array.isArray(item.questions) ? item.questions[0] : item.questions;
            if (!q) return "";
            return `<details class="card"><summary class="clickable"><strong>第${q.chapter}章 第${q.question_number || "—"}题</strong>　<span class="badge">累计错误${item.wrong_count}次</span><div class="question-mini" style="margin-top:8px">${nl(q.stem)}</div></summary><div class="answer-box"><strong>参考答案：${esc(q.answer)}</strong><br><br>${nl(q.explanation)}</div></details>`;
          }).join("") : `<div class="card empty">当前没有错题。</div>`}
        </section>
      </main>`);
  }

  async function feedbackPage() {
    if (!(await requireUser())) return;
    setLoading("正在读取反馈……");
    const { data, error } = await db
      .from("feedback")
      .select("*,questions(stem,chapter,question_number),feedback_replies(id,content,created_at)")
      .eq("user_id", state.profile.id)
      .order("created_at", { ascending: false });
    if (error) throw error;
    setPage(`
      <main class="container page">
        <div class="section-head"><div><span class="pill">问题反馈</span><h1>我的反馈</h1></div><a class="btn" href="#/dashboard">返回练习中心</a></div>
        <section class="grid grid-2">
          <div class="card">
            <h2>提交新反馈</h2>
            <form id="generalFeedbackForm">
              <div class="field"><label class="label">类型</label><select class="select" name="category"><option value="question">题目有误</option><option value="answer">答案有误</option><option value="explanation">解析不清楚</option><option value="image">图片问题</option><option value="feature">功能问题</option><option value="other">其他建议</option></select></div>
              <div class="field"><label class="label">内容</label><textarea class="textarea" name="content" minlength="2" maxlength="2000" required></textarea></div>
              <div id="feedbackMessage"></div><button class="btn btn-primary" type="submit">提交反馈</button>
            </form>
          </div>
          <div class="card"><h2>处理说明</h2><p class="muted prewrap">管理员可以在后台查看并回复。状态包括：待处理、处理中、已解决、已关闭。</p></div>
        </section>
        <section class="stack" style="margin-top:18px">
          ${(data || []).length ? data.map((f) => {
            const q = Array.isArray(f.questions) ? f.questions[0] : f.questions;
            const replies = f.feedback_replies || [];
            return `<div class="card"><div class="section-head"><div><span class="badge badge-${esc(f.status)}">${statusName(f.status)}</span> <span class="badge">${categoryName(f.category)}</span></div><small class="muted">${dateText(f.created_at)}</small></div>${q ? `<p class="help">关联题目：第${q.chapter}章 第${q.question_number || "—"}题</p>` : ""}<p class="prewrap">${nl(f.content)}</p>${f.admin_note ? `<div class="answer-box"><strong>管理员备注</strong><br>${nl(f.admin_note)}</div>` : ""}${replies.length ? `<div class="answer-box"><strong>管理员回复</strong>${replies.map((r) => `<p style="margin:10px 0 0">${nl(r.content)}<br><small class="muted">${dateText(r.created_at)}</small></p>`).join("")}</div>` : ""}</div>`;
          }).join("") : `<div class="card empty">暂未提交反馈。</div>`}
        </section>
      </main>`);
    document.getElementById("generalFeedbackForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const content = String(form.get("content") || "").trim();
      if (content.length < 2) return showMessage("#feedbackMessage", "反馈内容至少2个字符");
      const btn = event.currentTarget.querySelector("button");
      btn.disabled = true;
      const { error: insertError } = await db.from("feedback").insert({
        user_id: state.profile.id,
        question_id: null,
        category: String(form.get("category") || "other"),
        content
      });
      btn.disabled = false;
      if (insertError) return showMessage("#feedbackMessage", insertError.message);
      showMessage("#feedbackMessage", "反馈已提交", "success");
      setTimeout(() => render(), 700);
    });
  }

  function statusName(value) {
    return ({ pending: "待处理", processing: "处理中", resolved: "已解决", closed: "已关闭" })[value] || value;
  }
  function categoryName(value) {
    return ({ question: "题目", answer: "答案", explanation: "解析", image: "图片", feature: "功能", other: "其他" })[value] || value;
  }

  async function loadPractice(mode, chapter, count) {
    let questionIds = null;
    if (mode === "wrong") {
      const { data: wrong, error } = await db.from("wrong_questions").select("question_id").eq("user_id", state.profile.id);
      if (error) throw error;
      questionIds = (wrong || []).map((x) => x.question_id);
      if (!questionIds.length) return [];
    }
    let query = db.from("questions").select("*").eq("active", true).order("chapter").order("question_number").order("id");
    if (chapter !== "all") query = query.eq("chapter", Number(chapter));
    if (questionIds) query = query.in("id", questionIds);
    const { data, error } = await query;
    if (error) throw error;
    let result = data || [];
    if (mode === "random" || mode === "exam" || mode === "wrong") result = shuffle(result);
    const n = count === "all" ? result.length : Math.max(1, Number(count || 20));
    return result.slice(0, n);
  }

  async function practicePage(params) {
    if (!(await requireUser())) return;
    const mode = ["sequence", "random", "exam", "wrong"].includes(params.get("mode")) ? params.get("mode") : "sequence";
    const chapter = params.get("chapter") || "all";
    const count = params.get("count") || "20";
    const key = `${mode}:${chapter}:${count}`;
    if (!state.practice || state.practice.key !== key) {
      setLoading("正在抽取题目……");
      const questions = await loadPractice(mode, chapter, count);
      state.practice = {
        key, mode, chapter, count, questions, index: 0, answers: {}, revealed: {}, elapsed: 0, startedAt: Date.now(), timer: null, result: null
      };
      state.practice.timer = setInterval(() => {
        if (state.practice && !state.practice.result) {
          state.practice.elapsed = Math.floor((Date.now() - state.practice.startedAt) / 1000);
          const t = document.getElementById("practiceTimer");
          if (t) t.textContent = timeText(state.practice.elapsed);
        }
      }, 1000);
    }
    drawPractice();
  }

  function drawPractice() {
    const p = state.practice;
    if (!p?.questions.length) {
      setPage(`<main class="container page"><div class="card empty">${p?.mode === "wrong" ? "当前没有错题。" : "没有找到符合条件的题目。"}<br><br><a class="btn" href="#/dashboard">返回练习中心</a></div></main>`);
      return;
    }
    if (p.result) return drawPracticeResult();
    const q = p.questions[p.index];
    const answer = p.answers[q.id] || {};
    const revealed = Boolean(p.revealed[q.id]);
    const exam = p.mode === "exam";
    const progress = ((p.index + 1) / p.questions.length) * 100;
    setPage(`
      <main class="container page" style="max-width:940px">
        <div class="quiz-toolbar"><div class="actions"><span class="badge">${esc(modeNames[p.mode])}</span><span class="badge">${p.chapter === "all" ? "全部章节" : `第${esc(p.chapter)}章`}</span><span class="badge">${p.index + 1} / ${p.questions.length}</span><span class="badge" id="practiceTimer">${timeText(p.elapsed)}</span></div><a class="btn" href="#/dashboard">退出练习</a></div>
        <div class="progress-track" style="margin-bottom:14px"><div class="progress-bar" style="width:${progress}%"></div></div>
        <section class="card question-card">
          <p class="help">第${q.chapter}章 · ${esc(q.section)} · 第${q.question_number || "—"}题</p>
          <div class="question-stem">${nl(q.stem)}</div>
          ${(q.images || []).map((src, i) => safeImage(src) ? `<img class="question-image" src="${esc(safeImage(src))}" alt="题目图${i + 1}">` : "").join("")}
          ${q.type === "choice" ? `<div style="margin-top:17px">${(q.options || []).map((option) => {
            const selected = answer.selectedAnswer === option.key;
            const show = !exam && revealed;
            const correct = show && option.key === q.correct_answer;
            const wrong = show && selected && option.key !== q.correct_answer;
            return `<button class="option ${selected ? "selected" : ""} ${correct ? "correct" : ""} ${wrong ? "wrong" : ""}" data-option="${esc(option.key)}"><span class="letter">${esc(option.key)}</span><span>${esc(option.text)}</span></button>`;
          }).join("")}</div>` : `<div class="field" style="margin-top:17px"><label class="label">我的作答</label><textarea class="textarea subjective-input" id="subjectiveAnswer" maxlength="5000" placeholder="在这里输入主观题答案，也可以在纸上完成后填写要点。">${esc(answer.subjectiveAnswer || "")}</textarea></div>`}
          ${!exam && q.type === "subjective" && !revealed ? `<button class="btn btn-primary" id="revealAnswer" style="margin-top:10px">显示参考答案</button>` : ""}
          ${!exam && revealed ? `<div class="answer-box"><strong>参考答案：${esc(q.answer)}</strong><br><br>${nl(q.explanation)}${q.type === "subjective" ? `<div class="actions" style="margin-top:15px"><button class="btn ${answer.selfMark === "correct" ? "btn-primary" : ""}" data-selfmark="correct">我已掌握</button><button class="btn ${answer.selfMark === "wrong" ? "btn-danger" : ""}" data-selfmark="wrong">仍未掌握</button></div>` : ""}</div>` : ""}
          <div class="feedback-inline"><button class="btn" id="questionFeedbackBtn">反馈本题问题</button></div>
        </section>
        <div class="quiz-nav"><button class="btn" id="prevQuestion" ${p.index === 0 ? "disabled" : ""}>← 上一题</button><button class="btn btn-primary" id="nextQuestion">${p.index === p.questions.length - 1 ? "提交练习" : "下一题 →"}</button></div>
      </main>`);

    document.querySelectorAll("[data-option]").forEach((button) => button.addEventListener("click", () => {
      p.answers[q.id] = { ...p.answers[q.id], selectedAnswer: button.dataset.option };
      if (!exam) p.revealed[q.id] = true;
      drawPractice();
    }));
    document.getElementById("subjectiveAnswer")?.addEventListener("input", (e) => {
      p.answers[q.id] = { ...p.answers[q.id], subjectiveAnswer: e.target.value };
    });
    document.getElementById("revealAnswer")?.addEventListener("click", () => {
      p.revealed[q.id] = true;
      drawPractice();
    });
    document.querySelectorAll("[data-selfmark]").forEach((button) => button.addEventListener("click", () => {
      p.answers[q.id] = { ...p.answers[q.id], selfMark: button.dataset.selfmark };
      drawPractice();
    }));
    document.getElementById("prevQuestion").addEventListener("click", () => { p.index -= 1; drawPractice(); window.scrollTo(0, 0); });
    document.getElementById("nextQuestion").addEventListener("click", async () => {
      const input = document.getElementById("subjectiveAnswer");
      if (input) p.answers[q.id] = { ...p.answers[q.id], subjectiveAnswer: input.value };
      if (p.index < p.questions.length - 1) { p.index += 1; drawPractice(); window.scrollTo(0, 0); }
      else await submitPractice();
    });
    document.getElementById("questionFeedbackBtn").addEventListener("click", () => openQuestionFeedback(q));
  }

  async function submitPractice() {
    const p = state.practice;
    if (!p) return;
    if (p.mode === "exam") {
      const unanswered = p.questions.filter((q) => q.type === "choice" && !p.answers[q.id]?.selectedAnswer).length;
      if (unanswered && !confirm(`还有 ${unanswered} 道选择题未作答，确定提交吗？`)) return;
    }
    setLoading("正在判分并保存练习记录……");
    clearInterval(p.timer);
    p.elapsed = Math.floor((Date.now() - p.startedAt) / 1000);
    const answers = p.questions.map((q) => ({
      questionId: q.id,
      selectedAnswer: p.answers[q.id]?.selectedAnswer || null,
      subjectiveAnswer: p.answers[q.id]?.subjectiveAnswer || null,
      selfMark: p.answers[q.id]?.selfMark || null,
      elapsedSeconds: 0
    }));
    const { data, error } = await db.rpc("submit_practice", {
      p_mode: p.mode,
      p_chapter_scope: p.chapter,
      p_elapsed_seconds: p.elapsed,
      p_answers: answers
    });
    if (error) {
      drawPractice();
      alert(`提交失败：${error.message}\n请确认已执行 GitHub Pages 数据库迁移脚本。`);
      return;
    }
    p.result = data;
    drawPracticeResult();
  }

  function drawPracticeResult() {
    const p = state.practice;
    const r = p.result || {};
    setPage(`
      <main class="container page" style="max-width:940px">
        <section class="card" style="text-align:center">
          <span class="pill">练习已提交</span><h1 style="font-size:48px">${Number(r.score || 0).toFixed(0)}%</h1><p class="muted">选择题正确率；主观题按自评或等待教师批改。</p>
          <div class="grid grid-4" style="margin:22px 0"><div class="stat"><strong>${r.total || 0}</strong><span>总题量</span></div><div class="stat"><strong>${r.objective || 0}</strong><span>选择题</span></div><div class="stat"><strong>${r.correct || 0}</strong><span>答对/掌握</span></div><div class="stat"><strong>${r.wrong || 0}</strong><span>答错/未掌握</span></div></div>
          <div class="actions" style="justify-content:center"><a class="btn btn-primary" href="#/dashboard">返回练习中心</a><a class="btn" href="#/history">查看记录</a><a class="btn" href="#/practice?mode=wrong&chapter=all&count=100">重练错题</a></div>
        </section>
      </main>`);
    state.practice = null;
  }

  function openQuestionFeedback(q) {
    openModal(`
      <div class="modal-head"><h2>反馈第${q.chapter}章第${q.question_number || "—"}题</h2><button class="btn" data-close-modal>关闭</button></div>
      <form id="questionFeedbackForm">
        <div class="field"><label class="label">反馈类型</label><select class="select" name="category"><option value="question">题目有误</option><option value="answer">答案有误</option><option value="explanation">解析不清楚</option><option value="image">图片问题</option><option value="feature">功能问题</option><option value="other">其他</option></select></div>
        <div class="field"><label class="label">具体说明</label><textarea class="textarea" name="content" minlength="2" maxlength="2000" required></textarea></div>
        <div id="modalMessage"></div><button class="btn btn-primary" type="submit">提交</button>
      </form>`);
    document.getElementById("questionFeedbackForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const content = String(form.get("content") || "").trim();
      if (content.length < 2) return showMessage("#modalMessage", "请填写具体内容");
      const { error } = await db.from("feedback").insert({ user_id: state.profile.id, question_id: q.id, category: form.get("category"), content });
      if (error) return showMessage("#modalMessage", error.message);
      showMessage("#modalMessage", "反馈已提交", "success");
      setTimeout(closeModal, 800);
    });
  }

  function openModal(content) {
    closeModal();
    const wrap = document.createElement("div");
    wrap.className = "modal-backdrop";
    wrap.innerHTML = `<div class="modal">${content}</div>`;
    document.body.appendChild(wrap);
    wrap.addEventListener("click", (event) => {
      if (event.target === wrap || event.target.closest("[data-close-modal]")) closeModal();
    });
    state.modalClose = () => wrap.remove();
  }
  function closeModal() {
    state.modalClose?.();
    state.modalClose = null;
  }

  async function adminPage(params) {
    if (!(await requireAdmin())) return;
    const tab = params.get("tab") || "overview";
    setLoading("正在读取管理数据……");
    const body = await ({
      overview: adminOverview,
      users: adminUsers,
      questions: adminQuestions,
      feedback: adminFeedback,
      subjective: adminSubjective
    }[tab] || adminOverview)();
    setPage(`
      <main class="container page">
        <div class="section-head"><div><span class="pill">管理员</span><h1>管理后台</h1><p class="help">当前管理员：${esc(state.profile.name)}（${esc(state.profile.student_no)}）</p></div><a class="btn" href="#/dashboard">学生端</a></div>
        <div class="tabs">${adminTab("overview", "数据总览", tab)}${adminTab("users", "用户管理", tab)}${adminTab("questions", "题库管理", tab)}${adminTab("subjective", "主观题批改", tab)}${adminTab("feedback", "反馈处理", tab)}</div>
        ${body}
      </main>`);
    bindAdmin(tab);
  }

  function adminTab(key, title, active) {
    return `<a class="btn ${key === active ? "active" : ""}" href="#/admin?tab=${key}">${title}</a>`;
  }

  async function adminOverview() {
    const [profiles, sessions, questions, feedback] = await Promise.all([
      db.from("profiles").select("id", { count: "exact", head: true }),
      db.from("practice_sessions").select("score_percent", { count: "exact" }),
      db.from("questions").select("id", { count: "exact", head: true }),
      db.from("feedback").select("id", { count: "exact", head: true }).in("status", ["pending", "processing"])
    ]);
    [profiles, sessions, questions, feedback].forEach((x) => { if (x.error) throw x.error; });
    const scoreRows = sessions.data || [];
    const avg = scoreRows.length ? Math.round(scoreRows.reduce((s, x) => s + Number(x.score_percent || 0), 0) / scoreRows.length) : 0;
    return `<section class="grid grid-4"><div class="card stat"><strong>${profiles.count || 0}</strong><span>注册用户</span></div><div class="card stat"><strong>${sessions.count || 0}</strong><span>练习次数</span></div><div class="card stat"><strong>${avg}%</strong><span>平均得分</span></div><div class="card stat"><strong>${feedback.count || 0}</strong><span>待处理反馈</span></div></section><section class="card" style="margin-top:18px"><h2>运行状态</h2><p class="muted">题库共 ${questions.count || 0} 题。静态网页托管在 GitHub Pages，高权限账号操作通过 Supabase Edge Function 执行。</p></section>`;
  }

  async function adminUsers() {
    const [{ data: users, error }, { data: sessions, error: sessionError }] = await Promise.all([
      db.from("profiles").select("*").order("created_at", { ascending: false }),
      db.from("practice_sessions").select("user_id,score_percent")
    ]);
    if (error) throw error;
    if (sessionError) throw sessionError;
    const stats = new Map();
    (sessions || []).forEach((s) => {
      const old = stats.get(s.user_id) || { count: 0, total: 0 };
      old.count += 1; old.total += Number(s.score_percent || 0); stats.set(s.user_id, old);
    });
    return `<section class="card"><div class="section-head"><h2>用户列表</h2><button class="btn" id="exportUsers">导出CSV</button></div><div class="table-wrap"><table><thead><tr><th>学号/姓名</th><th>班级</th><th>角色</th><th>状态</th><th>练习/均分</th><th>最后登录</th><th>操作</th></tr></thead><tbody>${(users || []).map((u) => {
      const s = stats.get(u.id); const avg = s?.count ? Math.round(s.total / s.count) : 0;
      return `<tr><td><strong>${esc(u.student_no)}</strong><br>${esc(u.name)}</td><td>${esc(u.class_name)}</td><td>${u.role === "admin" ? "管理员" : "学生"}</td><td>${u.disabled ? `<span class="badge badge-pending">已停用</span>` : `<span class="badge badge-resolved">正常</span>`}</td><td>${s?.count || 0}次 / ${avg}%</td><td>${dateText(u.last_login_at)}</td><td><div class="actions"><button class="btn" data-user-toggle="${u.id}" data-disabled="${u.disabled}">${u.disabled ? "恢复" : "停用"}</button><button class="btn" data-user-role="${u.id}" data-role="${u.role}">${u.role === "admin" ? "降为学生" : "设为管理员"}</button><button class="btn" data-user-reset-data="${u.id}">清空练习</button><button class="btn" data-user-password="${u.id}">重置密码</button><button class="btn btn-danger" data-user-delete="${u.id}">删除</button></div></td></tr>`;
    }).join("")}</tbody></table></div></section>`;
  }

  async function adminQuestions() {
    const { data, error } = await db.from("questions").select("*").order("id");
    if (error) throw error;
    window.__ADMIN_QUESTIONS__ = data || [];
    return `<section class="card"><div class="section-head"><h2>题库管理</h2><span class="help">共${(data || []).length}题</span></div><div class="field"><input class="input" id="questionSearch" placeholder="搜索题干、章节或题号"></div><div id="questionAdminList">${questionRows((data || []).slice(0, 100))}</div></section>`;
  }

  function questionRows(items) {
    return `<div class="table-wrap"><table><thead><tr><th>ID</th><th>章节/题型</th><th>题干</th><th>状态</th><th>操作</th></tr></thead><tbody>${items.map((q) => `<tr><td>${q.id}</td><td>第${q.chapter}章<br>${q.type === "choice" ? "选择题" : "主观题"}</td><td><div class="question-mini">${nl(q.stem)}</div></td><td>${q.active ? "启用" : "停用"}</td><td><button class="btn" data-edit-question="${q.id}">编辑</button></td></tr>`).join("")}</tbody></table></div>`;
  }

  async function adminFeedback() {
    const { data, error } = await db.from("feedback").select("*,profiles(name,student_no,class_name),questions(stem,chapter,question_number),feedback_replies(id,content,created_at)").order("created_at", { ascending: false }).limit(200);
    if (error) throw error;
    window.__ADMIN_FEEDBACK__ = data || [];
    return `<section class="stack">${(data || []).length ? data.map((f) => {
      const user = Array.isArray(f.profiles) ? f.profiles[0] : f.profiles;
      const q = Array.isArray(f.questions) ? f.questions[0] : f.questions;
      return `<div class="card"><div class="section-head"><div><span class="badge badge-${esc(f.status)}">${statusName(f.status)}</span> <span class="badge">${categoryName(f.category)}</span> <strong>${esc(user?.student_no || "")}</strong> ${esc(user?.name || "")}</div><small>${dateText(f.created_at)}</small></div>${q ? `<p class="help">关联：第${q.chapter}章第${q.question_number || "—"}题</p>` : ""}<p class="prewrap">${nl(f.content)}</p>${f.admin_note ? `<div class="answer-box">备注：${nl(f.admin_note)}</div>` : ""}<div class="actions"><button class="btn" data-edit-feedback="${f.id}">处理/回复</button></div></div>`;
    }).join("") : `<div class="card empty">暂无反馈。</div>`}</section>`;
  }

  async function adminSubjective() {
    const { data, error } = await db.from("user_answers").select("id,user_id,subjective_answer,teacher_score,teacher_comment,review_status,created_at,profiles(name,student_no,class_name),questions(stem,chapter,question_number,answer,explanation)").not("subjective_answer", "is", null).order("created_at", { ascending: false }).limit(200);
    if (error) throw error;
    window.__SUBJECTIVE_ANSWERS__ = data || [];
    return `<section class="stack">${(data || []).length ? data.map((a) => {
      const u = Array.isArray(a.profiles) ? a.profiles[0] : a.profiles;
      const q = Array.isArray(a.questions) ? a.questions[0] : a.questions;
      return `<div class="card"><div class="section-head"><div><strong>${esc(u?.student_no || "")} ${esc(u?.name || "")}</strong><p class="help" style="margin:4px 0 0">${esc(u?.class_name || "")} · 第${q?.chapter || "—"}章第${q?.question_number || "—"}题</p></div><span class="badge">${a.review_status === "reviewed" ? "已批改" : "待批改"}</span></div><details><summary class="clickable question-mini"><strong>题目：</strong>${nl(q?.stem || "")}</summary><div class="answer-box"><strong>参考答案：</strong>${nl(q?.answer || "")}<br><br>${nl(q?.explanation || "")}</div></details><div class="answer-box"><strong>学生作答：</strong><br>${nl(a.subjective_answer || "")}</div>${a.teacher_score != null || a.teacher_comment ? `<p><strong>评分：</strong>${a.teacher_score ?? "—"}<br><strong>评语：</strong>${nl(a.teacher_comment || "")}</p>` : ""}<button class="btn btn-primary" data-grade-answer="${a.id}">批改</button></div>`;
    }).join("") : `<div class="card empty">暂无主观题在线作答。</div>`}</section>`;
  }

  function bindAdmin(tab) {
    if (tab === "users") {
      document.getElementById("exportUsers")?.addEventListener("click", exportUsersCsv);
      document.querySelectorAll("[data-user-toggle]").forEach((b) => b.addEventListener("click", async () => {
        const disabled = b.dataset.disabled === "true";
        await adminUpdateUser(b.dataset.userToggle, { disabled: !disabled }); render();
      }));
      document.querySelectorAll("[data-user-role]").forEach((b) => b.addEventListener("click", async () => {
        const role = b.dataset.role === "admin" ? "student" : "admin";
        if (!confirm(`确定将该账号设置为${role === "admin" ? "管理员" : "学生"}吗？`)) return;
        await adminUpdateUser(b.dataset.userRole, { role }); render();
      }));
      document.querySelectorAll("[data-user-reset-data]").forEach((b) => b.addEventListener("click", async () => {
        if (!confirm("确定清空该用户的练习记录、错题和收藏吗？")) return;
        await adminUpdateUser(b.dataset.userResetData, { reset_data: true }); render();
      }));
      document.querySelectorAll("[data-user-password]").forEach((b) => b.addEventListener("click", async () => {
        const password = prompt("输入新密码（至少8位）："); if (!password) return;
        const result = await callAdminEdge({ action: "reset_password", userId: b.dataset.userPassword, newPassword: password });
        alert(result.message || "密码已重置");
      }));
      document.querySelectorAll("[data-user-delete]").forEach((b) => b.addEventListener("click", async () => {
        if (!confirm("删除后账号和全部关联数据无法恢复，确定继续吗？")) return;
        const result = await callAdminEdge({ action: "delete_user", userId: b.dataset.userDelete });
        alert(result.message || "用户已删除"); render();
      }));
    }
    if (tab === "questions") {
      document.getElementById("questionSearch")?.addEventListener("input", (e) => {
        const k = e.target.value.trim().toLowerCase();
        const list = (window.__ADMIN_QUESTIONS__ || []).filter((q) => !k || `${q.id} ${q.chapter} ${q.question_number} ${q.stem} ${q.answer}`.toLowerCase().includes(k)).slice(0, 150);
        document.getElementById("questionAdminList").innerHTML = questionRows(list);
        bindQuestionEditButtons();
      });
      bindQuestionEditButtons();
    }
    if (tab === "feedback") {
      document.querySelectorAll("[data-edit-feedback]").forEach((b) => b.addEventListener("click", () => editFeedback(b.dataset.editFeedback)));
    }
    if (tab === "subjective") {
      document.querySelectorAll("[data-grade-answer]").forEach((b) => b.addEventListener("click", () => gradeSubjective(b.dataset.gradeAnswer)));
    }
  }

  async function adminUpdateUser(userId, changes) {
    const { error } = await db.rpc("admin_update_user", {
      p_user_id: userId,
      p_disabled: Object.prototype.hasOwnProperty.call(changes, "disabled") ? changes.disabled : null,
      p_role: changes.role || null,
      p_reset_data: Boolean(changes.reset_data)
    });
    if (error) throw new Error(error.message);
  }

  async function callAdminEdge(body) {
    const { data: sessionData } = await db.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) throw new Error("登录状态已失效");
    const response = await fetch(`${cfg.supabaseUrl.replace(/\/$/, "")}/functions/v1/admin-user-action`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": cfg.supabasePublishableKey,
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify(body)
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(json.message || `Edge Function调用失败（${response.status}）`);
    return json;
  }

  async function exportUsersCsv() {
    const [{ data: users, error }, { data: sessions, error: sError }] = await Promise.all([
      db.from("profiles").select("*").order("created_at"),
      db.from("practice_sessions").select("user_id,score_percent")
    ]);
    if (error || sError) return alert(error?.message || sError?.message);
    const stats = new Map();
    (sessions || []).forEach((s) => { const x = stats.get(s.user_id) || { n: 0, sum: 0 }; x.n += 1; x.sum += Number(s.score_percent || 0); stats.set(s.user_id, x); });
    const rows = [["学号", "姓名", "班级", "角色", "状态", "练习次数", "平均分", "注册时间"], ...(users || []).map((u) => { const x = stats.get(u.id); return [u.student_no, u.name, u.class_name, u.role, u.disabled ? "停用" : "正常", x?.n || 0, x?.n ? (x.sum / x.n).toFixed(2) : "", u.created_at]; })];
    const csv = "\uFEFF" + rows.map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `users-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  function bindQuestionEditButtons() {
    document.querySelectorAll("[data-edit-question]").forEach((b) => b.addEventListener("click", () => editQuestion(Number(b.dataset.editQuestion))));
  }

  function editQuestion(id) {
    const q = (window.__ADMIN_QUESTIONS__ || []).find((x) => x.id === id);
    if (!q) return;
    openModal(`
      <div class="modal-head"><h2>编辑题目 #${q.id}</h2><button class="btn" data-close-modal>关闭</button></div>
      <form id="questionEditForm">
        <div class="field"><label class="label">题干</label><textarea class="textarea" name="stem" required>${esc(q.stem)}</textarea></div>
        ${q.type === "choice" ? `<div class="field"><label class="label">选项（JSON）</label><textarea class="textarea" name="options">${esc(JSON.stringify(q.options, null, 2))}</textarea></div><div class="field"><label class="label">正确选项</label><input class="input" name="correct_answer" value="${esc(q.correct_answer || "")}"></div>` : ""}
        <div class="field"><label class="label">参考答案</label><textarea class="textarea" name="answer" required>${esc(q.answer)}</textarea></div>
        <div class="field"><label class="label">解析</label><textarea class="textarea" name="explanation">${esc(q.explanation)}</textarea></div>
        <label class="actions"><input type="checkbox" name="active" ${q.active ? "checked" : ""}> 启用该题</label>
        <div id="modalMessage"></div><button class="btn btn-primary" type="submit" style="margin-top:14px">保存修改</button>
      </form>`);
    document.getElementById("questionEditForm").addEventListener("submit", async (event) => {
      event.preventDefault(); const form = new FormData(event.currentTarget); let options = q.options;
      if (q.type === "choice") { try { options = JSON.parse(String(form.get("options") || "[]")); } catch { return showMessage("#modalMessage", "选项JSON格式错误"); } }
      const changes = { stem: String(form.get("stem") || "").trim(), options, answer: String(form.get("answer") || "").trim(), correct_answer: q.type === "choice" ? String(form.get("correct_answer") || "").trim() || null : null, explanation: String(form.get("explanation") || "").trim(), active: form.get("active") === "on" };
      const { error } = await db.from("questions").update(changes).eq("id", id);
      if (error) return showMessage("#modalMessage", error.message);
      showMessage("#modalMessage", "保存成功", "success"); setTimeout(() => { closeModal(); render(); }, 700);
    });
  }

  function editFeedback(id) {
    const f = (window.__ADMIN_FEEDBACK__ || []).find((x) => x.id === id);
    if (!f) return;
    openModal(`
      <div class="modal-head"><h2>处理反馈</h2><button class="btn" data-close-modal>关闭</button></div>
      <p class="prewrap">${nl(f.content)}</p>
      <form id="feedbackEditForm">
        <div class="field"><label class="label">状态</label><select class="select" name="status">${["pending", "processing", "resolved", "closed"].map((s) => `<option value="${s}" ${f.status === s ? "selected" : ""}>${statusName(s)}</option>`).join("")}</select></div>
        <div class="field"><label class="label">管理员备注</label><textarea class="textarea" name="adminNote">${esc(f.admin_note || "")}</textarea></div>
        <div class="field"><label class="label">给用户的回复（可留空）</label><textarea class="textarea" name="reply"></textarea></div>
        <div id="modalMessage"></div><button class="btn btn-primary" type="submit">保存</button>
      </form>`);
    document.getElementById("feedbackEditForm").addEventListener("submit", async (event) => {
      event.preventDefault(); const form = new FormData(event.currentTarget);
      const { error } = await db.from("feedback").update({ status: form.get("status"), admin_note: String(form.get("adminNote") || "").trim() }).eq("id", id);
      if (error) return showMessage("#modalMessage", error.message);
      const reply = String(form.get("reply") || "").trim();
      if (reply) {
        const { error: replyError } = await db.from("feedback_replies").insert({ feedback_id: id, author_id: state.profile.id, content: reply });
        if (replyError) return showMessage("#modalMessage", replyError.message);
      }
      showMessage("#modalMessage", "保存成功", "success"); setTimeout(() => { closeModal(); render(); }, 700);
    });
  }

  function gradeSubjective(id) {
    const a = (window.__SUBJECTIVE_ANSWERS__ || []).find((x) => String(x.id) === String(id));
    if (!a) return;
    openModal(`
      <div class="modal-head"><h2>批改主观题</h2><button class="btn" data-close-modal>关闭</button></div>
      <div class="answer-box"><strong>学生作答</strong><br>${nl(a.subjective_answer || "")}</div>
      <form id="gradeForm">
        <div class="field"><label class="label">分数（0—100，可留空）</label><input class="input" name="score" type="number" min="0" max="100" step="0.5" value="${a.teacher_score ?? ""}"></div>
        <div class="field"><label class="label">评语</label><textarea class="textarea" name="comment">${esc(a.teacher_comment || "")}</textarea></div>
        <div id="modalMessage"></div><button class="btn btn-primary" type="submit">保存批改</button>
      </form>`);
    document.getElementById("gradeForm").addEventListener("submit", async (event) => {
      event.preventDefault(); const form = new FormData(event.currentTarget); const raw = String(form.get("score") || "").trim(); const score = raw === "" ? null : Number(raw);
      if (score != null && (score < 0 || score > 100)) return showMessage("#modalMessage", "分数必须在0到100之间");
      const { error } = await db.from("user_answers").update({ teacher_score: score, teacher_comment: String(form.get("comment") || "").trim(), review_status: "reviewed", reviewed_at: new Date().toISOString(), reviewed_by: state.profile.id }).eq("id", id);
      if (error) return showMessage("#modalMessage", error.message);
      showMessage("#modalMessage", "批改已保存", "success"); setTimeout(() => { closeModal(); render(); }, 700);
    });
  }

  async function render() {
    const token = ++state.rendering;
    closeModal();
    try {
      const route = currentRoute();
      if (route.path !== "/practice" && state.practice?.timer) {
        clearInterval(state.practice.timer);
        state.practice = null;
      }
      const map = {
        "/": () => homePage(),
        "/login": () => loginPage(route.params),
        "/register": () => registerPage(),
        "/dashboard": () => dashboardPage(),
        "/history": () => historyPage(),
        "/wrong": () => wrongPage(),
        "/feedback": () => feedbackPage(),
        "/practice": () => practicePage(route.params),
        "/admin": () => adminPage(route.params)
      };
      const fn = map[route.path] || (() => setPage(`<main class="container page"><div class="card empty"><h1>页面不存在</h1><a class="btn" href="#/">返回首页</a></div></main>`));
      await fn();
    } catch (error) {
      if (token !== state.rendering) return;
      console.error(error);
      setPage(`<main class="container page" style="max-width:820px"><div class="card"><span class="pill">运行错误</span><h1>页面加载失败</h1><div class="alert alert-error">${esc(error.message || String(error))}</div><div class="actions"><button class="btn btn-primary" id="retryBtn">重试</button><a class="btn" href="#/">返回首页</a></div></div></main>`);
      document.getElementById("retryBtn")?.addEventListener("click", render);
    }
  }

  async function init() {
    const { data } = await db.auth.getSession();
    state.session = data.session;
    state.profileLoaded = false;
    if (state.session) {
      try { await loadProfile(true); } catch (error) { console.warn(error); }
    }
    db.auth.onAuthStateChange((event, session) => {
      state.session = session;
      state.profileLoaded = false;
      if (event === "SIGNED_OUT") state.profile = null;
    });
    window.addEventListener("hashchange", render);
    await render();
  }

  init().catch((error) => {
    console.error(error);
    app.innerHTML = `<main class="container page"><div class="card alert alert-error">初始化失败：${esc(error.message || String(error))}</div></main>`;
  });
})();
