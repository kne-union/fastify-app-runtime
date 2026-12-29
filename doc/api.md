### 配置项

| 属性名 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| name | string | 否 | `appRuntime` | 命名空间名，挂载为 `fastify[name]` |
| root | string | 否 | `{cwd}/build` | 前端构建产物目录 |
| packageJson | object | 否 | `{}` | 应用 `package.json`，取 `name`、`version` |
| env | string | 否 | `fastify.config.ENV`，再缺省为 `local` | 运行环境 |
| origin | string | 否 | `fastify.config.ORIGIN` | 应用对外地址，用于补全远程组件 url，末尾 `/` 会被去掉 |
| runtime | object | 否 | `{}` | 合并进 `/app-config.json` 的 `runtime` 字段 |
| cors | string / boolean | 否 | `*` | 公开接口的 `Access-Control-Allow-Origin`，`false` 不设置 |
| static | object / boolean | 否 | `{ prefix: '/' }` | 前端托管配置，`false` 不托管 |
| static.prefix | string | 否 | `/` | 静态资源路由前缀 |
| static.fallback | boolean | 否 | `true` | 是否注册 NotFound 回落入口页；宿主已有 `setNotFoundHandler` 时设为 `false` |
| static.manifestFiles | string[] | 否 | `[]` | 以 `application/manifest+json` 返回的 manifest 文件名（相对 `root`），文件不存在时回落入口页 |
| pwa | object | 否 | `null` | 入口页 PWA 注入配置，不传则原样返回入口 HTML |
| pwa.entries | object[] | 否 | `[]` | `{ path, manifest, icon, title }`，回落到入口页时按路径前缀匹配（最长优先），命中则用 `@kne/pwa-document` 改写入口 HTML 的 manifest、图标与标题 |
| getEntry | function | 否 | 见下 | `({ env, config }) => string`，返回入口 HTML 文件名 |
| setting | object | 否 | `{}` | 透传给 `@kne/fastify-setting` 的参数（`name` 默认 `setting`） |
| readyChecks | object | 否 | `{}` | 自定义就绪检查，`{ 名称: () => Promise }` |
| timeout | number | 否 | `3000` | 读取设置与每项就绪检查的超时（毫秒） |
| openApi | object / boolean | 否 | `{}` | OpenAPI 文档接口配置，`false` 不注册 |
| openApi.path | string | 否 | `/open-api.json` | 文档接口路径 |
| openApi.serviceScope | string | 否 | `open-api:read` | 默认鉴权中放行的 OIDC 服务令牌 scope |
| openApi.getAuthenticate | function | 否 | OIDC 服务令牌，或 `fastify.account` 的 user + admin | 返回 `onRequest` 鉴权数组；返回空值或空数组时不注册接口 |
| openApi.scopedDocs | object / boolean | 否 | `{}` | 按密钥 scopes 输出文档的接口；`false` 不注册。宿主已注册 `@kne/fastify-signature` 且有 swagger 时开启 |
| openApi.scopedDocs.path | string | 否 | `/open-api-docs.json` | 按密钥范围输出文档的路径 |
| openApi.scopedDocs.getAuthenticate | function | 否 | 无 | 签名校验之后追加的 `onRequest` 钩子，例如宿主自己的密钥启用检查 |
| menus | object / boolean | 否 | `{}` | 菜单 manifest 接口配置，`false` 不注册；鉴权复用 `openApi.getAuthenticate`（`openApi` 为 `false` 或无鉴权时不注册） |
| menus.path | string | 否 | `/open-menus.json` | 菜单接口路径 |
| menus.file | string | 否 | `{cwd}/menus.json` | manifest 文件（即 `server/menus.json`），不存在则接口返回 404 |
| menus.manifest | object / function | 否 | `null` | 直接提供 manifest，或 `({ fastify }) => manifest`；优先于 `file` |

默认 `getEntry`：

| env | 入口 | 远程组件配置 |
| --- | --- | --- |
| `staging` | `entry.html` | `remote-module-config.json` |
| `prod` | `entry-prod.html` | `remote-module-config-prod.json` |
| 其它 | `index.html` | `remote-module-config.json` |

自定义入口时配置文件名按同一规则推导：`entry-cn-prod.html` → `remote-module-config-cn-prod.json`，`main.html` → `remote-module-config-main.json`。

`setting` 常用参数（完整参数见 `@kne/fastify-setting`）：

| 属性名 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| prefix | string | `/api/setting` | 设置接口前缀 |
| name | string | `setting` | 命名空间名 |
| setting | object | `{}` | 固定设置值，覆盖数据库中的同名项 |
| getAuthenticate | function | `fastify.account` 的 user + admin | 保存设置接口的鉴权 |

> **注意**：本插件内部注册 `@kne/fastify-setting`，业务项目不要再单独注册，否则命名空间重复导致启动失败。

### 接口

以下接口均挂在根路径（`openApi.path` 可自定义），返回原始 JSON（不经 `{ code, data }` 包装），带 `Cache-Control: no-cache` 与 `cors` 指定的跨域头。

#### GET /remote-module-config.json

按当前入口读取构建产物中的远程组件配置，`url` 为空或相对路径时以 `origin` 补全。文件不存在返回 404。

```json
{
  "name": "ai-interview-flowup",
  "url": "https://cdn.example.com/ai-interview-flowup/cn-staging/adf8e0d",
  "tpl": "{{url}}",
  "version": "0_1_194"
}
```

#### GET /health

进程存活即返回 200，不检查外部依赖。

```json
{ "status": "ok", "name": "ai-interview-flowup", "version": "0.1.194", "uptime": 3600 }
```

#### GET /ready

并行执行就绪检查：已注册 `fastify-sequelize` 时自动包含 `database`（`sequelize.authenticate()`），再加上 `readyChecks`。全部通过返回 200，任一失败返回 503；单项结果为 `ok`、`error` 或 `timeout`，错误详情只写日志。

```json
{ "status": "error", "checks": { "database": "ok", "redis": "timeout" } }
```

#### GET /app-config.json

返回运行信息与已启用的设置项。读取设置失败或超时时 `settings` 为 `null`，接口仍返回 200。

```json
{
  "runtime": { "name": "ai-interview-flowup", "version": "0.1.194", "env": "staging", "origin": "https://staging.example.com" },
  "settings": { "systemType": "saas", "siteTitle": { "zh": "演示系统" } }
}
```

#### GET /open-api.json

返回 `@fastify/swagger` 收集的当前系统 OpenAPI 文档（即 `fastify.swagger()`），未通过鉴权返回 401。默认满足以下任一即可访问：

| 凭证 | 说明 |
| --- | --- |
| OIDC 服务令牌 | 宿主已注册 `@kne/fastify-oidc`；`Authorization: Bearer` 为 IdP 以 client_credentials 签发给本应用 audience 的令牌，且 scope 含 `openApi.serviceScope`。应用中心 MCP 用此方式读取子应用文档 |
| 登录用户 | `account` 的 user |

注册条件（任一不满足则不注册，访问返回 404）：

| 条件 | 说明 |
| --- | --- |
| `openApi` 不为 `false` | 显式关闭时不注册 |
| `openApi.getAuthenticate()` 返回非空数组 | 默认宿主未注册 `fastify.account` 时返回 `null` |
| 宿主已注册 `@fastify/swagger` | 存在 `fastify.swagger`；有鉴权但缺少 swagger 时打 warn 日志 |

> **注意**：`@fastify/swagger` 通过 `onRoute` 钩子收集路由，只能收集到它之后定义的路由，须在 `server.js` 最前面注册；本插件不注册 swagger，宿主需自行安装。

#### GET /open-api-docs.json

给第三方用 Open API 签名拉取「当前密钥能调哪些接口」的文档。与 `/open-api.json` 分开：后者仍给登录用户和应用中心 MCP 返回整站文档。

鉴权：读取 `x-openapi-*` 请求头（或宿主 `signature.options.getOpenApiParams`），调用 `fastify.signature.services.verify`。文档路由自身**不**做 `assertRequestInScope`，受限密钥仍可取自己的目录。签名失败返回 401。

输出规则（唯一）：

| 密钥 scopes | 返回 |
| --- | --- |
| `null` / `[]` / 缺省 | `paths` 为空的文档 |
| 非空 `[{ method, path }]` | 只保留命中的 method + path；swagger 的 `{id}` 与 scopes 的 `:id` 视为同一路径 |

业务调用里空 scopes 仍表示不限制，这条规则只作用于文档输出。

注册条件（任一不满足则不注册，访问返回 404）：

| 条件 | 说明 |
| --- | --- |
| `openApi` 不为 `false` | 显式关闭时不注册 |
| `openApi.scopedDocs` 不为 `false` | 可单独关闭这条接口 |
| 宿主已注册 `@fastify/swagger` | 存在 `fastify.swagger` |
| 宿主已注册 `@kne/fastify-signature` | 存在 `fastify.signature.services.verify` |

宿主若还有业务侧启用检查，通过 `openApi.scopedDocs.getAuthenticate` 追加。路径可用 `openApi.scopedDocs.path` 改到例如 `/api/v1/open-api/api-docs.json`。接口带 `x-mcp-deny`，不以 MCP 工具暴露。

```js
// server.js：在注册其它插件与路由之前注册 @fastify/swagger
fastify.register(require('@fastify/swagger'), {
  openapi: {
    info: { title: packageJson.name, version: packageJson.version }
  }
});

// ...@kne/fastify-sequelize、@kne/fastify-account、业务模块

fastify.register(require('@kne/fastify-app-runtime'), {
  root: path.join(__dirname, './build'),
  packageJson
});
```

```json
{
  "openapi": "3.0.3",
  "info": { "title": "ai-interview-flowup", "version": "0.1.194" },
  "paths": {
    "/health": { "get": { "summary": "存活检查" } }
  }
}
```


#### GET /open-menus.json

子应用声明要接入租户端左菜单的菜单。应用中心在应用就绪与 linked 同步时拉取并保存快照，未声明返回 404。鉴权同 `/open-api.json`（OIDC 服务令牌 scope 含 `openApi.serviceScope`，或登录用户）。linked 应用经 App Ops 读取同一内容：`GET /app-ops/menus`（scope `app-ops:permissions:read`）。

来源为 `server/menus.json`（或 `menus.manifest`）。结构（规范见《应用菜单集成规范》）：

```json
{
  "schemaVersion": 1,
  "integration": "remote",
  "remote": { "name": "orders-app", "preset": "ComponentPreset" },
  "labelI18n": { "zh-CN": "订单中心", "en-US": "Order Center" },
  "menus": [
    { "key": "orders", "label": "订单", "permission": "orders:view", "component": "OrderList" },
    { "key": "report", "label": "报表", "children": [{ "key": "sales", "label": "销售", "permission": "report:sales:view", "component": "SalesReport" }] }
  ]
}
```

要点：顶层 `labelI18n`（可选）声明子应用自己的多语言名称，建议至少提供 `zh-CN` 与 `en-US`；应用中心与租户可覆盖（优先级：租户配置 > 应用中心配置 > 此处声明 > 应用 `label`）；`remote.name` 必须等于应用 slug；菜单最多两级；叶子菜单 remote 模式需 `component`（`src/components` 下的目录名），iframe / blank 模式需 `path`；`permission` 为子应用权限树内的相对码。runtime 只原样返回，格式校验由应用中心与 `packApp` 负责。

#### 前端托管

| 请求 | 行为 |
| --- | --- |
| `GET {prefix}` 下存在的文件 | 由 `@fastify/static` 返回 |
| `GET {prefix}` | 返回入口 HTML |
| `GET {prefix}{manifestFiles}` | 以 `application/manifest+json` 返回 |
| 其它未匹配的 GET / HEAD | 返回入口 HTML（`static.fallback` 为 `true` 时）；命中 `pwa.entries` 时注入对应 PWA 标签 |
| 其它未匹配的请求 | 404 |

### 程序化 API

挂载于 `fastify[name].services`：

| 方法签名 | 说明 |
| --- | --- |
| `getEnv()` | 当前环境 |
| `getOrigin()` | 去掉末尾 `/` 的 origin，未配置为空字符串 |
| `getEntry()` | 当前入口 HTML 文件名 |
| `getRemoteModuleConfig()` | 补全后的远程组件配置，文件不存在返回 `null` |
| `getAppConfig()` | `{ runtime, settings }` |
| `getHealth()` | `/health` 返回内容 |
| `checkReady()` | `{ status, checks }` |

挂载于 `fastify[name].utils`：

| 方法签名 | 说明 |
| --- | --- |
| `getRemoteModuleConfigFile(entry)` | 入口文件名 → 远程组件配置文件名 |
| `resolveConfigUrl(url, origin)` | 补全远程组件 url |
| `withTimeout(task, ms)` | 带超时执行，超时错误 `code` 为 `TIMEOUT` |
| `sendJson(reply, { statusCode, data, cors })` | 以流返回 JSON |
| `filterOpenApiByScopes(spec, scopes)` | 按 scopes 裁剪 OpenAPI；空 scopes 返回空 `paths` |
| `verifyServiceToken(oidc, request, scope)` | 校验请求是否携带本应用 audience、含指定 scope 的 OIDC client 令牌 |

### 机制说明

| 机制 | 说明 |
| --- | --- |
| 依赖声明 | 插件名 `fastify-app-runtime`，依赖 `fastify-sequelize`，未先注册时启动报错 |
| OpenAPI 文档 | `/open-api.json` 依赖宿主提前注册的 `@fastify/swagger` 与 `fastify.account`；`/open-api-docs.json` 依赖 swagger 与 `@kne/fastify-signature`。均在注册本插件时判断，须先于本插件注册 |
| 建表 | `@kne/fastify-setting` 的设置表随 `fastify.sequelize.sync()` 创建，须在 sync 之前注册本插件 |
| 版本兼容 | `@fastify/static`、`fastify-plugin` 为 peer 依赖，沿用业务项目已安装版本（fastify 4 / 5） |
