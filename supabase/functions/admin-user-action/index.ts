import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response({ message: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return response({ message: "服务端环境变量缺失" }, 500);
  }

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return response({ message: "未登录" }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: userData, error: userError } = await admin.auth.getUser(token);
  const currentUser = userData.user;
  if (userError || !currentUser) return response({ message: "登录状态无效" }, 401);

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id,role,disabled")
    .eq("id", currentUser.id)
    .single();

  if (profileError || !profile || profile.role !== "admin" || profile.disabled) {
    return response({ message: "无管理员权限" }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return response({ message: "请求格式错误" }, 400);
  }

  const action = String(body.action || "");
  const userId = String(body.userId || "");
  if (!userId) return response({ message: "缺少用户ID" }, 400);

  if (action === "reset_password") {
    const newPassword = String(body.newPassword || "");
    if (newPassword.length < 8) return response({ message: "新密码至少8位" }, 400);

    const { error } = await admin.auth.admin.updateUserById(userId, { password: newPassword });
    if (error) return response({ message: error.message }, 500);

    await admin.from("admin_logs").insert({
      admin_id: currentUser.id,
      action: "reset_password",
      target_type: "auth_user",
      target_id: userId,
      details: {},
    });
    return response({ ok: true, message: "密码已重置" });
  }

  if (action === "delete_user") {
    if (userId === currentUser.id) return response({ message: "不能删除当前管理员账号" }, 400);

    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) return response({ message: error.message }, 500);

    await admin.from("admin_logs").insert({
      admin_id: currentUser.id,
      action: "delete_user",
      target_type: "auth_user",
      target_id: userId,
      details: {},
    });
    return response({ ok: true, message: "用户已删除" });
  }

  return response({ message: "不支持的操作" }, 400);
});
