"""用户系统端到端测试（HTTP 层，真实走 Nginx -> FastAPI -> MySQL）。"""

import json
import time
import urllib.error
import urllib.request
import http.cookiejar

BASE = "http://localhost:8080"
results = []
SUFFIX = str(int(time.time()) % 100000)


def client():
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar)), jar


def call(opener, method, path, body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Accept", "application/json")
    if data:
        req.add_header("Content-Type", "application/json")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with opener.open(req, timeout=15) as resp:
            raw = resp.read().decode()
            headers = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, (json.loads(raw) if raw else None), headers
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode()
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            payload = raw
        return exc.code, payload, {k.lower(): v for k, v in exc.headers.items()}


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS " if cond else "FAIL ") + name + (f"  -> {detail}" if detail and not cond else ""))


user = f"tester_{SUFFIX}"
password = "abc12345"
op, jar = client()

# 1. 游客
st, body, _ = call(op, "GET", "/api/auth/me")
check("游客 me 返回 user=null", st == 200 and body.get("user") is None, f"{st} {body}")

# 2. 注册
st, body, hdrs = call(op, "POST", "/api/auth/register", {"username": user, "password": password, "nickname": "测试玩家"})
check("注册成功 201", st == 201, f"{st} {body}")
check("注册返回用户信息", body.get("user", {}).get("username") == user, str(body))
cookie_header = hdrs.get("set-cookie", "")
check("Cookie 为 HttpOnly", "httponly" in cookie_header.lower(), cookie_header)
check("Cookie 为 SameSite=Lax", "samesite=lax" in cookie_header.lower(), cookie_header)

# 3. 登录态
st, body, _ = call(op, "GET", "/api/auth/me")
check("注册后自动登录", st == 200 and body.get("user", {}).get("nickname") == "测试玩家", str(body))

# 4. 重复用户名
st, body, _ = call(client()[0], "POST", "/api/auth/register", {"username": user.upper(), "password": password})
check("重复用户名 409（大小写不敏感）", st == 409, f"{st} {body}")

# 5. 密码规则
st, body, _ = call(client()[0], "POST", "/api/auth/register", {"username": f"cnpwd_{SUFFIX}", "password": "中文密码123"})
check("中文密码被拒绝", st == 400 and "英文" in str(body), f"{st} {body}")
st, body, _ = call(client()[0], "POST", "/api/auth/register", {"username": f"short_{SUFFIX}", "password": "abc"})
check("过短密码被拒绝", st == 400, f"{st} {body}")
st, body, _ = call(client()[0], "POST", "/api/auth/register", {"username": "ab", "password": password})
check("非法用户名被拒绝", st == 400, f"{st} {body}")

# 6. 弱密码可以通过（无大小写/符号要求）
st, body, _ = call(client()[0], "POST", "/api/auth/register", {"username": f"weak_{SUFFIX}", "password": "111111"})
check("纯数字 6 位密码可注册（无复杂度要求）", st == 201, f"{st} {body}")

# 7. 错误密码
st, body, _ = call(client()[0], "POST", "/api/auth/login", {"username": user, "password": "wrong-pass"})
check("错误密码 401", st == 401, f"{st} {body}")

# 8. 正确登录
op2, jar2 = client()
st, body, hdrs = call(op2, "POST", "/api/auth/login", {"username": user.upper(), "password": password})
check("大小写不同的用户名可登录", st == 200, f"{st} {body}")

# 9. 资料更新
st, body, _ = call(op2, "PATCH", "/api/users/me", {"nickname": "改过的昵称", "avatar": "aurora"})
check("更新昵称与头像", st == 200 and body["user"]["nickname"] == "改过的昵称" and body["user"]["avatar"] == "aurora", f"{st} {body}")
st, body, _ = call(op2, "PATCH", "/api/users/me", {"avatar": "not-exist"})
check("非法头像被拒绝", st == 400, f"{st} {body}")
st, body, _ = call(op2, "PATCH", "/api/users/me", {"nickname": "   "})
check("空昵称被拒绝", st == 400, f"{st} {body}")

# 10. 未登录不能改资料
st, body, _ = call(client()[0], "PATCH", "/api/users/me", {"nickname": "hacker"})
check("未登录改资料 401", st == 401, f"{st} {body}")

# 11. 修改密码
st, body, _ = call(op2, "POST", "/api/users/me/password", {"current_password": "bad", "new_password": "newpass123"})
check("当前密码错误被拒绝", st == 400, f"{st} {body}")
st, body, _ = call(op2, "POST", "/api/users/me/password", {"current_password": password, "new_password": "中文新密码"})
check("新密码含中文被拒绝", st == 400, f"{st} {body}")
st, body, _ = call(op2, "POST", "/api/users/me/password", {"current_password": password, "new_password": "newpass123"})
check("修改密码成功", st == 200, f"{st} {body}")

# 12. 旧密码失效、新密码可用
st, body, _ = call(client()[0], "POST", "/api/auth/login", {"username": user, "password": password})
check("旧密码失效 401", st == 401, f"{st} {body}")
op3, _ = client()
st, body, _ = call(op3, "POST", "/api/auth/login", {"username": user, "password": "newpass123"})
check("新密码可登录", st == 200, f"{st} {body}")

# 13. 退出登录
st, body, _ = call(op3, "POST", "/api/auth/logout")
check("退出成功", st == 200, f"{st} {body}")
st, body, _ = call(op3, "GET", "/api/auth/me")
check("退出后 me 为游客", st == 200 and body.get("user") is None, f"{st} {body}")

# 14. 注销后旧 Cookie 失效（用之前的 op2 会话）
st, body, _ = call(op2, "GET", "/api/auth/me")
check("修改密码后旧会话仍有效（当前设备保留）", st == 200 and body.get("user") is not None, str(body)[:120])

# 15. CSRF：跨站 Origin 被拒绝
st, body, _ = call(client()[0], "POST", "/api/auth/login", {"username": user, "password": "newpass123"}, {"Origin": "http://evil.example"})
check("跨站 Origin 被拒绝 403", st == 403, f"{st} {body}")

# 16. 限流
limited = False
for i in range(14):
    st, body, _ = call(client()[0], "POST", "/api/auth/login", {"username": "nobody_here", "password": "x" * 6})
    if st == 429:
        limited = True
        break
check("登录失败次数触发限流 429", limited, f"last={st}")

print()
failed = [r for r in results if not r[1]]
print(f"总计 {len(results)} 项，失败 {len(failed)} 项")
raise SystemExit(1 if failed else 0)
