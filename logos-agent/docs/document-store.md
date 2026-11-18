# 项目私有文本存储（SQLite）

## 范围

本地 `Documents` 服务沿用 `Store.db` / Node 内置 SQLite，无新增依赖，不限定或接入 resql 产品。它保存调用方已经抽取的原始文本，提供关键词子串查询；**不是向量检索，不执行 OCR，也不自动解析 PDF/图片/办公附件**。已接入默认关闭的 `/api/platform/documents` HTTP 试点（沿用登录/CSRF和本人项目授权），支持 put/get/search/retract；尚未接入 Agent 工具或上传解析链路，不是已上线功能。

没有经授权的会话清单，因此本轮不创建会话样本、不读取或导入真实会话。单元测试全部使用显式合成文本与合成来源引用，不代表真实工程证据。

## 契约

实现：[`documents.ts`](../web/server/platform/documents.ts)。构造 `new Documents(store)` 后调用：

- `put(user, project, input)`：存储版本或返回相同版本的幂等结果。
- `get(user, project, document_id, version)`：显式历史版本查询，包含已撤回版本，便于授权审计。
- `search(user, project, query, limit = 20)`：返回未撤回版本，最多 `limit` 条。
- `retract(user, project, document_id, version)`：撤回指定版本；重复撤回保留最初时间。

输入示意（仅合成示例）：

```ts
const input = {
  document_id: "synthetic-note",
  version: "v1",
  title: "合成说明",
  text: "合成旋翼气动文本，保留换行和原有空白。\n",
  sources: [{ source: "fixture://synthetic-original.txt", sha256: originalBytesSha256 }],
};
```

每一版本存 `document_id`、显式字符串 `version`、标题、原始抽取文本、1–20 个来源引用及原件 SHA-256，并由服务计算 UTF-8 文本的 `text_sha256`。两种 hash 含义不同：来源 hash 由调用方提供，服务未取得原件字节，**不能证明原件存在、引用可访问或其 hash 真实**；文本 hash 对应实际保留的文本。服务不访问路径/URL，不下载或执行引用。需要原件校验/保留时，由将来的授权导入边界另做字节验证，不能把引用当作原件备份。

`(owner, project, document_id, version)` 唯一；同版本相同标准字段重试返回原有记录（来源数组顺序属于内容），不会新增版本或改时间；不同内容返回 409，必须显式用新版本。标题、文本、来源及创建时间不可经服务修改；只有独立的撤回时间是可变生命周期元数据。撤回不删除审计原文，重复 `put` 不能恢复撤回版本。需要重新发布时使用新版本。当前没有删除/恢复功能，也不宣称数据库管理员无法直接修改 SQLite。

## 权限与检索语义

所有公开业务操作在校验输入、读取或写入文档前，先调用 `Store.project(user.id, project)`。后续 SQL 均绑定 owner/project，其他用户即便 admin 标志为真也不能绕过项目所有权。调用方必须传入已认证身份，不能让客户端自行填写可信 `user.id`；本模块不是身份认证层。构造器只创建空表/索引，不读取项目内容。项目授权模型沿用现有 Store，不提供共享项目成员权限或强操作系统多租户隔离。

查询在 SQL 中对 owner、project、未撤回状态过滤后，以参数化 `instr(lower(title), lower(?))` / `instr(lower(text), lower(?))` 匹配，带 SQL `LIMIT`；不加载所有项目记录再用 JS 过滤。中文按字面子串可搜，ASCII 字母不区分大小写。SQLite 内置 `lower` 不提供完整 Unicode case folding。`%`、`_`、引号均为字面字符，不是通配符或 SQL；来源/JSON 元数据不参与匹配。查询不分词、不排序相关度、不做语义推断或全文检索扩展。没有 FTS/分词器依赖。

结果按创建时间倒序，再按文档 ID/版本稳定排序。**所有未撤回版本都可匹配**，不自动只取“最新版本”，版本字符串也不隐含时间先后。撤回一个版本不影响其他版本，若整份资料不应再被检索，调用方须撤回其全部相关版本。`get` 的历史审计访问与 `search` 的检索排除是不同契约。

## 资源限制与存储

- 文档 ID：1–100 个 ASCII 字母/数字/`_`/`-`；版本：1–64 个 ASCII 字母/数字/`_`/`-`/`.`。
- 标题最多 200、抽取文本最多 100,000、来源引用最多 2,048 个 JavaScript UTF-16 code units；原样保存，不做 trim/规范化，但禁止全空白和 NUL。
- 来源最多 20 个，原件 sha256 必须为 64 位小写十六进制。
- 每项目最多 1,000 个版本（含撤回/历史），不因撤回释放配额；相同版本重试在满额时仍可成功。
- 查询须非空白、无 NUL，最多 200 code units；结果 limit 必须为 1–100 整数，默认 20。不提供无界列表。

写入使用 `BEGIN IMMEDIATE`，在同一事务中判重、计数和插入，避免并发突破版本配额。SQLite `platform_documents` 表和 scope 索引由服务构造器惰性创建，不改 `Store` 或其他 schema/version；不会启动独立数据库、扫描历史会话或迁移已有资料。`payload` 与检索列同事务写入同一 SQLite 行，非双存储权威。文本和检索列会占用数据库空间，项目限额不是全局磁盘配额或每用户配额，生产接入前应确认备份、留存与总量治理。

## 验证

合成、离线测试覆盖：权限先行、跨用户/跨项目隔离、中文与字面关键词、SQL 注入字面输入、文本及来源 hash 保留、不可变版本、幂等、撤回及历史审计、各类输入和查询边界、项目版本配额。

在 `logos-agent/web` 下运行：

```sh
node --experimental-strip-types --test --test-isolation=none tests/unit_tests/platform-documents.test.ts
```

本模块不声称完成真实资料接入、真实账号生产验证、向量检索、OCR 或工程验收。
