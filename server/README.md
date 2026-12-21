# DeskDock Hub Server

DeskDock 轻量级自建服务端（纯 Node.js `>=18`，**零第三方依赖**），统一承载：
1. **模块插件商店**（`GET /api/modules`、`GET /api/modules/:id/package`，自动计算 SHA-256 与统计下载量）
2. **应用商店顶部固定轮播公告**（支持一键复制 QQ 群号、外链推广、直达插件，随时热更新）
3. **意见反馈收集**（`POST /api/feedback`，含 IP 限流防刷与可选机器人 Webhook 提醒）
4. **内置 Web 管理后台**（`/admin`，可视化管理公告、反馈收件箱与插件上下架）

## 本地运行（零安装直接启动）

```powershell
cd server
node index.mjs
```

启动后访问：
- 管理后台：`http://127.0.0.1:8787/admin`（本地默认口令：`deskdock-admin-2026`）
- 商店目录：`http://127.0.0.1:8787/api/modules`
- 健康检查：`http://127.0.0.1:8787/health`

## 部署到正式域名 `https://deskdock.sixuw.cn`

### 方式一：Docker Compose（推荐）
```bash
cd server
cp .env.example .env
# 编辑 .env，务必修改 ADMIN_TOKEN
docker compose up -d --build
```

### 方式二：Nginx 反向代理示例
```nginx
server {
    listen 443 ssl http2;
    server_name deskdock.sixuw.cn;

    # 替换为你的 SSL 证书路径
    ssl_certificate     /etc/letsencrypt/live/deskdock.sixuw.cn/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/deskdock.sixuw.cn/privkey.pem;

    client_max_body_size 4m;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```
