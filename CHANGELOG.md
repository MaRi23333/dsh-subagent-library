# 更新日志 / Changelog

本文件记录 dsh-subagent-library 的面向用户的重要变化。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

This file documents user-facing changes. Format loosely follows [Keep a Changelog]; versions follow [SemVer].

## [0.4.6] — 2026-12-28

### 修复 / Fixed

- 适配 DSH `0.4.0-rc.1` 的按次选模授权：改为读取官方 `subagentModelSelection` 的实时允许路由；关闭选模时仅允许主会话当前模型，设置无效或服务异常时拒绝显式覆盖且仍可使用角色默认模型；默认路由不授权显式覆盖，派遣预检前后都会复核实时设置。旧宿主仍回退到旧会话投影。
  - Adapt per-dispatch model authorization to DSH `0.4.0-rc.1`: read the official live `subagentModelSelection` allowlist, limit overrides to the parent route when disabled, fail closed on invalid or broken settings while keeping role defaults usable, never treat `defaultRoute()` as authorization, and re-check live settings around preflight. Older hosts keep the legacy session-projection fallback.
- 客户端按 DSH `0.4` 的冒号服务名 `remote:models` / `remote:session` 读取模型目录，并兼容旧版点号名称；延迟挂载只触发一次刷新，失败的模型目录不会回退到旧会话目录。移除客户端注入声明中已不存在的 `@deepseek-ai/dsh-client-runtime`。
  - Read the model catalog from DSH `0.4` colon service keys `remote:models` / `remote:session` with legacy dot-name fallback, refresh once per late mount, and never fall back from a failing model catalog. Remove the removed `@deepseek-ai/dsh-client-runtime` from the client inject declaration.
- 设置接口继续仅允许 DSH 所有者读写：`0.4` 的 `share-viewer` 等非所有者身份统一返回 `403`，已中止的对端信号返回 `401`，身份验证不可用时返回 `503`，且拒绝请求前不会读取或写入名册。
  - Keep the settings API owner-only: DSH `0.4` non-owner peers such as `share-viewer` receive `403`, aborted peer signals receive `401`, and unavailable authentication returns `503`, all before any roster read, write or lock.

## [0.4.5] — 2026-12-20

- 修复新版 DSH 中角色编辑页只显示手填框的问题。可再次从下拉列表搜索并选择默认模型。
  - Restore the searchable default model picker in the role editor on newer DSH hosts.

## [0.4.4] — 2026-12-17

### 修复 / Fixed

- 修复 DSH `0.3.0-rc.2` 上已保存角色显示不可派遣的问题，继续兼容旧版宿主。
  - Restore dispatch for saved roles on DSH `0.3.0-rc.2` while retaining compatibility with older hosts.

## [0.4.3] — 2026-12-08

### 修复 / Fixed

- 查询角色和派遣时，把可选参数的空串及 `null` 视为省略。空 `group_id` 可正常查询角色，空选模参数沿用角色默认配置。 [Issue #7](https://github.com/MaRi23333/dsh-subagent-library/issues/7)
  - Treat empty strings and `null` in optional roster and dispatch arguments as omitted. An empty `group_id` allows role lookup, and empty model overrides use the role’s defaults.
- 改善角色和编队的并发保存，恢复同机已退出进程留下的写锁，并保留仍在运行的进程持有的锁。
  - Improve concurrent saves for roles and groups, recover write locks left by exited processes on the same machine, and preserve locks held by running processes.
- 改善设置页错误提示对比度及键盘操作，修复从 GitHub 安装时触发的打包脚本问题，支持 Web 子路径下的设置接口。
  - Improve error contrast and keyboard behavior in Settings, fix the packaging hook for GitHub installs, and resolve the settings API under the Web URL prefix.

## [0.4.2] — 2026-12-04

### 新增 / Added

- 可在角色编辑器按供应商搜索当前 DSH 模型目录，并选择角色默认模型。支持手动填写与跟随主会话。
  - Search the current DSH model catalog by provider and choose a role default. Manual entry and following the parent session remain available.

### 修复 / Fixed

- 改进委派工具引导，优先查询名册。临时选模参数不全时，提示如何查授权模型或沿用角色默认配置。
  - Guide the parent agent to look up saved roles before delegating. Incomplete model overrides now explain how to find authorized models or use the role defaults.

## [0.4.1] — 2026-11-30

### 变更 / Changed

- 角色和编队卡片支持直接启停，启用项置前，页签显示条目数与未保存状态。
  - Toggle roles and groups directly from their cards. Enabled entries appear first, and tabs show counts and unsaved changes.
- 新增编队成员时可从角色 ID 建议代号，角色卡片显示模型选择来源。
  - Suggest member slots from role IDs and show the source of the model selection on role cards.

### 安全 / Security

- 子代理库设置的读取和修改均要求 DSH 所有者身份。身份验证服务不可用时，设置接口会拒绝访问。
  - Reading or changing the subagent library settings requires an authenticated DSH owner. The settings API denies access when host authentication is unavailable.

## [0.4.0] — 2026-11-25

### 新增 / Added

- 在设置页管理「角色名册」与「编队」。编队可为成员设置代号、默认分工和顺序，并查看每个成员引用的角色及其模型配置。可复制角色 ID 或直接用作成员代号，格式和重名问题随输入提示。
  - Manage the role roster and groups in Settings. Set member slots and default assignments, reorder members, and see each member’s role and model configuration. Copy a role ID or use it as a slot, with format and duplicate checks as you type.
- 每次派遣可为独立角色或编队成员选择 DSH 已向当前会话开放的模型和思考等级。下次派遣仍按角色的默认配置启动。
  - Choose a session-authorized model and reasoning effort for a direct or group dispatch. Later dispatches continue to use the role defaults.

### 变更 / Changed

- 按角色 ID 或编队成员代号启动一名可续聊的原生子代理。同一轮可分别派遣多位成员。关闭智能体团队时仍可使用编队、分工和向父会话汇报，开启后可使用官方共享任务板。
  - Start a resumable native subagent by role ID or group slot. Dispatch multiple members in one turn with one call per member. Groups, assignments, and parent-session reporting work with Agent Teams off. Enabling Agent Teams adds the native shared task board.
- `delegate` 返回成员名、会话 ID 和启动路由，任务结果随后交付到父会话。原生成员列表和 `list_agents` 显示启动模型及已知思考等级。旧的前台正文、后台 Job 和 `run_in_background` 调用方式见[迁移指南](./MIGRATION.md)。
  - `delegate` returns the member name, session ID, and launch route. Results arrive separately in the parent session. Native member titles and `list_agents` show the launch model and known reasoning effort. See the [migration guide](./MIGRATION.md) for callers that used foreground results, background jobs, or `run_in_background`.
- 本版自有代码采用 [Apache-2.0](./LICENSE)。既有已发布版本及内联第三方代码沿用原有许可，见[第三方许可声明](./THIRD_PARTY_NOTICES.md)。
  - Project-owned code in this release adopts [Apache-2.0](./LICENSE). Previously published versions and bundled third-party code retain their original licenses. See the [third-party notices](./THIRD_PARTY_NOTICES.md).

### 修复 / Fixed

- 主会话切换模型后，继承历史并跟随主会话的成员即使在切换当轮启动，也会从首个请求起采用当前模型和思考等级。角色已有模型配置或本次派遣临时选模时，首个请求也会使用本次选定的模型。
  - A child that inherits the parent’s history and follows its model uses the parent’s current model and reasoning effort from the first request, even when dispatched in the same turn as the model switch. Configured role models and one-time overrides also take effect on the first request.
- 直接派遣时，成员标题保留角色 ID，并在有值时显示启动模型、思考等级和简短任务描述。设置编辑遇到配置冲突时保留草稿。
  - Direct dispatch titles retain the role ID, followed by the launch model, reasoning effort, and task summary when available. Settings keep the draft if a save encounters a configuration conflict.
- 名册浏览和普通派遣减少写锁争用，Windows 遇到文件暂时被占用时会重试解锁。宿主未使用 profile 时，可在设置页编辑共享模型配置。
  - Browsing the roster and dispatching members take fewer write locks. Lock cleanup retries when a file is briefly busy on Windows. On hosts without profiles, shared model settings can be edited in Settings.

## [0.3.6] — 2026-11-06

### 修复 / Fixed

- 通过 DSH 0.2.2 的原生设置图标插槽显示子代理库机器人图标，修复新版设置侧栏中的图标回退；尺寸与颜色随宿主显示。
  - Use the native DSH 0.2.2 settings icon slot to restore the library's robot icon in the updated sidebar, with host-controlled sizing and theme colors.

## [0.3.5] — 2026-10-17

### 修复 / Fixed

- **适配 DSH `0.2.1-rc.2`**：修复可续聊与前台一次性委派的启动失败，以及后台一次性任务报 `has no live agent` 的问题。旧宿主启动分支仍保留，名册与 profile 路由无需迁移。
  - Adapts to DSH `0.2.1-rc.2`: fixes startup failures for continuable and foreground one-shot delegation, and `has no live agent` errors for background one-shot jobs. Legacy start paths remain; no roster or profile-route migration is needed.
- **取消会停止子代理**：修复后台任务已经启动后取消未生效的问题，并处理取消与启动同时发生的情况；前台调用中止时也会释放子代理。
  - Cancellation now stops the child after a background job has started, including cancellation during startup. Aborting a foreground call also disposes its child.
- **工具过滤限制会明确提示**：DSH 0.2.1 系列不支持逐条目 `toolFilter`。含该字段的条目会拒绝委派，不会无视限制直接启动；名册列表会标注原因，设置页保存时也会提示。仅删除该字段不能保证只读，请在宿主中配置所需权限。
  - Tool-filter limitations are now explicit: the DSH 0.2.1 series cannot enforce per-entry `toolFilter`. Entries containing it are refused, not started without their restrictions. The roster marks them and saving shows a warning. Removing the field does not guarantee read-only access; configure the required host permissions.
- **角色提示词的行为有变化**：DSH 0.2.1 系列通过首条任务消息传递角色，不再作为系统 persona，也不插值 `{{…}}` 模板；续聊或上下文压缩后不保证仍保留。README 已同步说明。
  - Role prompts on the DSH 0.2.1 series are sent in the first task message, rather than as a system persona. `{{…}}` templates are not interpolated, and the role is not guaranteed to persist across follow-up turns or compaction. The README documents these limits.

## [0.3.4] — 2026-10-14

### 修复 / Fixed

- 读取名册失败（目录不可读、单文件不可读、YAML 损坏）不会删除任何 profile 的路由覆盖。只有目录列出成功、并且复查确认共享文件确实不存在时，才清理对应覆盖；设置页明确删除仍会清理。
  - A failed roster read (unreadable directory, unreadable file, or broken YAML) does not delete any profile's route overlay. Overlays are removed on read only after a successful listing and a confirmed ENOENT re-check; an explicit settings delete still cleans them.
- **desktop 与 web 不再共用对方的模型路由**。名册文件仍在 `~/.dsh/subagents/`（角色、提示词、工具范围继续共享），但 `provider` / `model` 按当前 profile 解析：本 profile 没注册的 provider 不再拿去调用，子代理改用本会话的模型；在设置页相对当前显示改过的路由才写到 `_profiles/<profile>/<id>.yaml`。只改描述、或保存时回显被隐藏的外端路由，不会写成 `inherit`，之后本 profile 注册了该 provider 仍会用共享路由。不会改写另一个 profile 的路由。
  - Desktop and web no longer call each other's model routes. Roster files stay in `~/.dsh/subagents/` (role, persona, and tool scope remain shared), but `provider` / `model` resolve against the current profile. A provider that is not registered here is not sent; the child inherits this session's model. Only a route the user changed relative to what this profile displayed is stored in `_profiles/<profile>/<id>.yaml`. Saving a description, or echoing a hidden foreign route, does not pin `inherit`, so a later registration of that provider still uses the shared route. It does not overwrite the other profile's route.

## [0.3.3] — 2026-10-09

### 变更 / Changed

- **设置页重做为分层折叠卡片**：名称与启用开关、角色描述、模型与 Provider、执行标签各自排布；长名称和路由自动换行，描述最多展示两行，不再与标签争抢宽度。展开后字段按「概述 / 路由与执行 / 工具与提示词」分组，宽面板两列、窄面板单列。
  - **Reworked Settings as layered, collapsible cards**: identity and enable state, description, model/provider, and execution tags each have their own space. Long names and routes wrap; descriptions show up to two lines without competing with tags. The grouped editor uses two columns in wide panels and one in narrow panels.
- 设置页新增顶部摘要带（条目 / 启用 / 已停用 / 未保存计数 + 名册目录）、筛选框（匹配 id、描述、模型…）、全部展开 / 收起，以及新增条目的折叠卡。
  - Added a summary band (entry / enabled / disabled / unsaved counts + roster directory), a filter box (matches id, description, model…), expand/collapse all, and a collapsed add-entry card.
- 切换启用状态后，折叠卡片直接显示「未保存 / 还原 / 保存修改」；保存后生效，其他条目的未保存草稿继续保留。停用条目排在列表末尾。
  - Toggling enable state exposes an unsaved badge and Revert / Save changes directly on the collapsed card. Changes take effect on save and other drafts are preserved; disabled entries appear last.
- 界面使用宿主 `--dsw-alias-*` 主题变量并提供回退；统一间距、字号与标签样式，存储和备份说明移入页尾折叠区。
  - Host theme tokens with fallbacks support light/dark modes; spacing, typography and tags are consistent, with storage and backup details in a footer disclosure.
- 字段校验失败时自动展开出错的那一行，便于定位。
  - A failed field validation now opens the offending row so the problem is visible.
- 折叠按钮与启用开关使用独立原生控件，补齐字段标签与键盘焦点提示；修复「还原」无法移除新加可选字段的问题。
  - Separate native disclosure and switch controls improve keyboard operation and field labeling. Revert now removes newly added optional fields.
- 本次变化限于设置页展示与交互：名册 YAML、委派、迁移、存储位置与 API 均未改动。
  - Changes are confined to Settings presentation and interaction: roster YAML, delegation, migration, storage location, and the API are unchanged.

## [0.3.2] — 2026-10-04

### 变更 / Changed

- 插件列表和详情页新增随 DeepSeek Harness 界面语言切换的中英文名称与简介。
  - Added localized English and Chinese names and descriptions for the plugin list and detail page.
- 仅修改展示元数据；YAML 名册、委派、迁移和设置页行为不变。
  - Display metadata only; YAML roster, delegation, migration, and Settings behavior are unchanged.

## [0.3.1] — 2026-09-29（DSH 0.1.7-rc.2 适配）

### 修复 / Fixed

- **适配 DSH 0.1.7-rc.2**：0.3.0 的旧设置 seam 在新宿主上调用不存在的 `register()`，因此插件启动失败并返回整体 503；这不是由 bundle 中的 `settingsNamespace` 命名导入直接造成的。插件现在**运行时结构探测两代宿主**：≤0.1.6 走原 `register()` 通道；≥0.1.7 直接使用 Loader 活配置，旧条目兜底的清除改经官方 `ctx.configEditor` 通道。名册文件（`~/.dsh/subagents/*.yaml`）在两代宿主上行为一致。
  - Adapts to DSH 0.1.7-rc.2: 0.3.0's legacy settings seam called `register()`, which the new host does not provide, so startup failed with an overall 503; the direct cause was not a named `settingsNamespace` import from the bundle. The plugin now detects the host generation at runtime: ≤0.1.6 keeps the `register()` channel; ≥0.1.7 uses the Loader live config plus the official `ctx.configEditor` for legacy cleanup. Roster files behave identically on both.
- `.yml` 条目收敛死锁修复：内容未变的 `.yml` 条目此前会因跳过写入而永远保持双文件冲突；现在非规范后缀行即使内容未变也会收敛为 `.yaml`，原 `.yml` 的手写注释会丢失。
  - Fixed a convergence deadlock for unchanged `.yml` rows: they now converge to generated `.yaml` even when their content is unchanged, losing hand-written comments from the `.yml` file.
- 收敛写入失败现在明确返回 HTTP 500（可能已经部分完成）；规范 `.yaml` 的跳过路径若残留 `.yml` 清扫失败，则返回 200 并带 warning，故障解除后可重试收敛。
  - Convergence failures now return HTTP 500 and may be partial; a failed `.yml` sweep on the canonical `.yaml` skip path returns 200 with a warning and can be retried after the fault clears.
- 修复本次未发布适配候选引入的旧宿主（≤0.1.6）回归：`describe()` 恢复方法调用形态（detached 调用会因 `this` 丢失被吞错，导致 legacyCount 误报 0、清除假成功）。
  - Fixed a legacy-host regression introduced in this unreleased compatibility candidate: `describe()` retains its receiver, preventing swallowed errors, a false zero legacy count, and cleanup that reports success without removing legacy copies.
- 修复本次未发布适配候选中暴露的 SUB-COMPAT-017-004：ConfigEditor 的 raw 配置不含 schema 默认值，整表 reconcile 会丢掉默认 provider（如 `spawn`），清除旧条目后委派报 "provider not registered"；现在 reconcile 按配置定义的字段恢复默认值（默认值只进活配置实例，绝不写回 raw patch），并在编辑完成后立即反射到当前实例。
  - Fixed SUB-COMPAT-017-004 exposed by this unreleased compatibility candidate: the raw ConfigEditor layer carries no schema defaults, so a wholesale reconcile dropped the default provider (delegation then failed with "provider not registered"); reconcile now restores defaults for the fields defined by the configuration into the live instance only (never the raw patch) and reflects the result immediately after the edit.

### 文档 / Docs

- 配置位置与回滚说明按宿主版本分述（≥0.1.7 的插件级配置在 profile `cordis.patch.yml`；0.2.8 仅适用于旧宿主，宿主降级及 `settings.yaml.imported` 恢复路径未经验证，不提供降级操作步骤）。
  - Config-location and rollback docs now distinguish host versions: 0.2.8 requires an older host; host downgrade and `settings.yaml.imported` restoration are unverified, so no downgrade sequence is prescribed.

## [0.3.0] — 2026-09-24

### 变更 / Changed（重要：存储位置变化）

- **名册存储目录化**：具名子代理从 `settings.yaml` 的 `subagent-library.entries` 迁移为 **一个子代理一个 YAML 文件**，默认目录 `~/.dsh/subagents/`（可用 `subagent-library.entriesDir` 自定义，支持 `~` 与相对路径）。
  - **The roster now lives as one YAML file per named subagent** (default `~/.dsh/subagents/`), replacing the inline `entries` map in settings.yaml.
- **旧条目自动迁移**：升级后首次使用名册时，settings 里的旧 `entries` 会被**逐条**导出为 `<id>.yaml`（已存在同名文件绝不覆盖；重复重启幂等）。settings 中的旧副本**保留**作回滚兜底，文件优先生效；0.3.x 内旧配置仍可读，**0.4 起停止读取**。
  - On first use the legacy `entries` are exported entry-by-entry (never overwriting hand-written files); the legacy copies are kept as a rollback fallback and win nothing — files take precedence. Legacy reading is removed in 0.4.
- **一键清除旧条目**：设置页「子代理库」卡片新增迁移横幅与「清除旧条目」按钮（只清除已被文件覆盖的旧副本，不碰名册文件）；也可手动删除 settings 中的旧 `entries` 段。详见 [MIGRATION.md](./MIGRATION.md)。
  - The settings page gains a migration banner with a one-click "clear legacy copies" action. See [MIGRATION.md](./MIGRATION.md).
- 设置页 UI 重排：对齐个性化指令编辑器的视觉风格（主题中性 rgba 配色、8px 圆角卡片、蓝色主操作/红色危险按钮、tinted 横幅、chip 徽标），整卡加宽至 860px；**角色提示词编辑区按内容自适应高度**（110–440px 夹紧，短文本紧凑、长文本展开），描述/persona 等正文字段换回界面字体并加大字号，长文本可读性优先；描述字段为单行 textarea 可拖展；后台模式挪至思考强度行，固定宽度控件不再被挤压。
  - Settings-page restyle: aligned with the personal-instruction editor (theme-neutral rgba palette, 8px rounded cards, blue primary / red danger buttons, tinted banners, chip badges), card widened to 860px; the persona textarea auto-sizes to its content (clamped 110-440px); description/persona body text is back to the UI face at a larger size; the description field is a one-line textarea you can drag taller; background mode moved next to reasoning effort so fixed-width controls stop getting squeezed.

### 新增 / Added

- **`reasoningEffort` 条目字段**：为单个具名子代理指定思考强度（adapter 自有值，如 `max` / `high` / `medium` / `low`；留空随父会话默认）。走官方 `agentOptions.reasoningEffort` 覆盖通道；子代理换了模型路由时，官方会自动丢弃继承来的思考强度，因此未显式设置不会跨模型泄漏。
  - New per-entry `reasoningEffort` field (adapter-owned id, e.g. `max`), passed through the official `agentOptions.reasoningEffort` override; inherited efforts are auto-dropped by the harness when the child's route differs.
- **`enabled` 条目字段**：文件内写 `enabled: false` 停用条目——目录与设置页仍可见，`delegate` 明确拒绝；设置页提供启用开关。
  - New `enabled` flag to disable an entry without deleting its file.
- **坏文件不炸名册**：解析/校验失败、`.yaml`/`.yml` 同 id 冲突、大写文件名等一律跳过并以 diagnostics 呈现在 `list_subagents`、`/subagent` 与设置页。
  - Broken roster files are skipped and surfaced as diagnostics instead of breaking the roster.
- 设置页：迁移横幅、legacy 徽标、diagnostics 面板；409 冲突保留未保存草稿，仅切换到最新基线（响应带回新视图），再次保存即为覆盖。
  - Settings page: migration banner, legacy badge, diagnostics panel; a 409 conflict keeps your unsaved draft and only switches to the latest baseline (the response carries the fresh view) — saving again overwrites.
- 名册目录新增 **`_backups/` 备份约定**：插件不做自动备份，按惯例 agent/人在改条目前把原文件复制进 `_backups/`；`_` 前缀的文件/目录（`_backups/`、`_draft.yaml`…）一律视为非名册内容，**静默忽略**（不再产生诊断噪音）。
  - Roster-directory `_backups/` convention: the plugin never auto-backs up — by convention, agents (or humans) copy the original file into `_backups/` before editing; anything `_`-prefixed (files or directories) is treated as non-roster content and silently ignored (no more diagnostic noise).

### 修复 / Fixed

- **`.yml` 名册生命周期修复**：名册同时读取 `.yaml`/`.yml`；设置页保存有变化的条目统一收敛为 `<id>.yaml` 并移除同 id 的 `.yml`，删除条目同时清理两个后缀，避免删除 `.yaml` 后旧 `.yml` 复活。
  - **`.yml` roster lifecycle fixed**: the roster reads both `.yaml` and `.yml`; saving changed content through the settings page converges to `<id>.yaml` and removes the same-id `.yml`; deleting an entry removes both suffixes, preventing an old `.yml` from resurrecting after `.yaml` is deleted.
- **修复设置页保存/删除的 HTTP 重复响应**：补齐分支返回，确保 delete/save 每次只发送一次 HTTP 响应，避免真实服务触发 `ERR_HTTP_HEADERS_SENT`。
  - **Duplicate HTTP responses fixed**: delete/save handlers now return after sending their response, so each request is answered exactly once and the real server avoids `ERR_HTTP_HEADERS_SENT`.
- **双审加固（K3 实现复审 + GLM 红队）**：设置页保存**跳过内容未变的条目**——不再把未触碰的手写 YAML 文件重写为生成格式（手写注释得以保留）；名册文件损坏且存在同名 legacy 副本时，升级为 **error 级诊断**并明确提示「delegate 使用的是旧配置」（不再静默回退）；409 冲突**保留用户未保存的草稿**（只切换到最新基线，再次保存才会覆盖）；迁移失败（整体或单条）**自动重试**而非进程内永久搁浅；`reasoningEffort` 保存时校验为 effort id 形态（字母数字与 `._-`）；设置页只读时「清除旧条目」响亮 403 而非假成功；客户端补齐 wire 契约测试（parseView 此前丢失 legacyCount 导致迁移横幅不渲染的 bug 即在此层）。
  - Dual-review hardening (K3 implementation review + GLM red team): settings-page saves **skip unchanged entries** (untouched hand-written YAML files are no longer rewritten into generated format, preserving comments); a broken roster file with a same-id legacy copy now surfaces an **error-level** diagnostic saying delegation is using the old config (no more silent fallback); a 409 conflict **keeps the unsaved draft** (only the baseline switches — saving again overwrites); failed migration (whole-batch or per-entry) **retries automatically** instead of latching for the process lifetime; `reasoningEffort` is validated as an effort id on save (alphanumerics and `._-`); the read-only settings page refuses "clear legacy" loudly with 403 instead of faking success; client wire-contract tests added (parseView previously dropped legacyCount, which was exactly where the migration banner failed to render).

### 内部 / Internal

- 每次操作实时读目录（无缓存、无 watcher）；单条目写入原子化（临时文件 + rename 带重试）；id 规则加长度 ≤64 与 Windows 保留设备名黑名单；BOM 兼容；未知字段大声拒绝。
  - Fresh directory reads per operation; atomic per-file writes with rename retries; id length cap + Windows reserved-name blacklist; BOM tolerance; loud unknown-field rejection.

## [0.2.8] — 2026-09-09

- 设置页导航图标装饰（decorateSettingsNavIcon）。

## [0.2.7] — 2026-09-09

- 修复：`toolFilter` 改为按**调用方会话的可限制集合**解析（此前按可见性，`subagent` 等 scope-local 工具会让委派整单失败）；忽略的名字带原因标注；`allow` 全不可应用时拒绝委派；`list_subagents` 目录同步展示生效后的过滤摘要。

## [0.2.6] — 2026-09-06

- DSH 0.1.2-rc.1 兼容性验证与声明（devDependencies 仍锁 rc.6）。

## [0.2.5] — 2026-09-05

- 修复设置页保存 400（移除保存期工具名预检，委派期 `tools.restrict` 为准）；新条目卡补齐缺失字段。

[0.4.6]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.4.5...v0.4.6
[0.4.5]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.4.4...v0.4.5
[0.4.4]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.4.3...v0.4.4
[0.4.3]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.3.6...v0.4.0
[0.3.6]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.3.5...v0.3.6
[0.3.5]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.3.4...v0.3.5
[0.3.4]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.3.3...v0.3.4
[0.3.3]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.2.8...v0.3.0
[0.2.8]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.2.7...v0.2.8
[0.2.7]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/MaRi23333/dsh-subagent-library/compare/v0.2.4...v0.2.5
