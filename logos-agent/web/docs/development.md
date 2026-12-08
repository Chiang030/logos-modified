# LOGOS web workspace development

Updated: 2026-11-11. Integrated branch: `Chiang030/logos/web-v0315`.
Integrated release: `v0.3.15`, including web, CLI/domain, and VS Code sources.
The pre-web baseline was `e2bc89f` / `v0.3.14`.

## Current execution policy

The user explicitly requested shared server-account execution. All Agent tasks
run directly as the configured Linux service account. No per-user Linux
identities, bubblewrap namespaces, network
isolation, read-only filesystem mounts or project-only command permissions
are applied. The worker service no longer sets NoNewPrivileges or custom
CPU/memory/process resource caps. The normal operating system account
permissions still apply; tasks are not automatically elevated to root.

The file explorer, project/session lists and their HTTP routes continue to show
the logged-in user's own data. This is application organization, not a boundary
for Agent shell commands: those commands can reach any file or network service
available to the shared Linux account, including other users' directories.

Model configuration is still administrator-managed in the UI. API responses
do not return model keys, and the normal model route uses the per-run broker for
accounting. Since all tasks share the server account, this is not a security
boundary against code that reads server configuration or calls a provider
directly. Only calls through the broker are included in the token ledger.

The previous bubblewrap implementation, installer and isolation tests were
removed from the repository. The previously installed system bwrap copy and
AppArmor profile are unused; no global OS policy was disabled.

## Features

- The browser reuses the extension React App through HostBridge.
- Lark international / Feishu OAuth uses an explicit enterprise and administrator
  allowlist. The pilot uses Lark and a verified real employee account.
- Users select a personal folder to establish a project. The browser supports
  folder/file upload, text/image/PDF, video/audio and interactive 3D previews,
  downloads and persistent sessions.
- Administrators manage API URL, protocol, encrypted key, enabled models,
  thinking support and context/output limits. Protocols: OpenAI Chat Completions,
  OpenAI Responses and Anthropic Messages.
- Durable tasks queue with at most five active globally, one per user and
  project, and up to ten queued per user. Submission retries are idempotent.
- Streaming task events replay after reconnect. Completed tasks refresh files.
  Absolute links under the project's real server path open as project files.
- Usage is attributed to user/project/session/run/model/configuration version,
  with date/user/model filters, request details and CSV export.
- Input tokens include cache tokens; cache columns are breakdowns. Missing
  provider usage stays unknown rather than being reported as zero.

## Host tools and discovery

The worker imports the server login-shell environment and the optional
`logos-agent/.env`, following the CLI. HOME remains the actual server home.
Per-session Pi configuration and transcripts keep model selection/conversations
separate; they do not restrict filesystem access. Unneeded Lark/web environment
variables are omitted from child environments.

The LOGOS domain extension is explicitly loaded with its software discovery,
simulation, simulation discovery, web search and observability handlers.
The domain skills/prompts are loaded as before. Existing account-level
`~/.pi/agent/mcp.json` (or the source PI_CODING_AGENT_DIR) is copied into the
session profile without removing literal tool configuration. Actual MCP
availability still depends on the account's configured services.

The **服务器工具** button opens the reused plugin software panel. All logged-in
users may run discovery and update the shared executable paths. Discovery uses
the server account, not the browser workstation. Global scanning starts a
background job and the UI polls its status, so a long scan does not depend on
one Cloudflare HTTP request staying open. Scans are deduplicated.

Shared configuration and cache:
```text
<data>/state/software-paths.json
<data>/state/software-cache.json
```

Selected executable wrappers are generated inside each session profile. Their
directory precedes discovered application directories on PATH, so FreeCAD's
bundled gmsh cannot silently override the selected Gmsh installation. Wrappers
preserve arguments and quoted installation paths.

Live discovery found Blender, KiCad, FreeCAD, Gmsh, SolidCraft, Fluent,
Workbench and HFSS. Quick and global discovery now include /srv shared software
installations. The pilot explicitly selects /srv/shared/ansys_inc/v261/fluent/bin/fluent
from ANSYS 2026 R1. Mechanical was not found by the supported executable names. Discovery
is installation evidence, not proof of SDK, license or remote MCP readiness.
The simulation CLI help command and Gmsh 4.15.2 executed successfully.

## Runtime and lifecycle

A separate systemd worker claims jobs transactionally from SQLite WAL.
A flock lock prevents duplicate managers. Worker restart marks previously active
jobs interrupted without replaying them; queued jobs remain eligible.

Each task has a short private Unix socket and an ephemeral loopback TCP proxy.
This preserves central model routing and allows concurrent runs without port
collisions. The broker accepts the selected model/protocol and observes provider
usage. DeepSeek's provider identity is retained for request compatibility.

Cancellation sends Pi's abort command before stopping the runtime. Shutdown
also enumerates descendant process groups, including detached bash tool groups,
and terminates them. The queue slot is released after process shutdown. Requests
are aborted and recorded with known or unknown consumption. Jobs retain the
60-minute task limit. External services or deliberately daemonized processes
are not guaranteed to stop with the task and require their own lifecycle control.

## Files and remaining product limits

Uploads are limited to 64 MiB per file and reject existing names without
overwriting. Folder uploads preserve relative paths. Web file routes use held
directory descriptors and reject traversal/symlinks to keep the explorer scoped
to its user's data. Agent commands are unrestricted by these route checks.

Text previews include line numbers and up to 512 KiB. Markdown/CSV currently
use text preview. Video (MP4/M4V, WebM, OGV, MOV) and audio (MP3, WAV,
OGG/OGA, M4A, AAC, FLAC) use browser controls and authenticated byte-range reads;
playback depends on browser codec support. STL, OBJ (geometry only), PLY
(surfaces or point clouds), GLB and glTF 2.0 use a lazy-loaded Three.js viewer
with orbit, zoom, pan and camera reset. Three.js is required for WebGL rendering
and its maintained format loaders; it is widely adopted and regularly released.
glTF sidecars must be uploaded at their relative paths within the same project;
external URLs and paths outside the project are rejected. Combined model/sidecar
downloads are limited to 64 MiB and 256 sidecars. Draco/Meshopt/KTX2 decoders
are not bundled; export uncompressed GLB for these models. Animations are shown
at their initial pose. Closing the preview cancels downloads and releases GPU
resources. Opening a STEP/STP in the file panel or clicking a ready attachment
starts its authenticated preview conversion automatically. Loading can be cancelled
and failures retried; closing the panel aborts the request. The selected Gmsh
creates a read-only tessellation and the source stays unchanged. Preview
inputs are limited to 32 MiB, binary STL output to 64 MiB / one million triangles;
Linux util-linux `prlimit` bounds virtual memory to 2 GiB, output file size and CPU.
The converter uses one thread, including BLAS, and a 60-second execution timeout.
There are at most two conversions globally and one per user; no preview cache is
currently maintained. IGES and other native CAD formats still require export or
download. Download failures stay visible in the workbench; project links handle
encoded filenames and server absolute paths inside the project, not invented
`sandbox:` paths. There is no general CAD/text editor, user quota, project-deletion
UI or automatic backup scheduler.

## Improvements verified and deployed on 2026-11-12

- Web image attachments support ClipboardEvent paste on private HTTP, file choice,
  preview/remove, crop/rotate/red-pen edits. Up to four PNG/JPEG/WebP images, 4 MiB
  each and 8 MiB total, pass as real Pi RPC image content. File-panel upload alone
  only saves a project file; the image preview has an explicit add-to-chat action.
- Known official models use the installed provider capability catalog. Custom model
  aliases require administrator `visionModels`; unknown/text-only models reject
  image runs. The broker rejects the first request if the latest user turn lost
  an image during decoding, rather than silently calling a text-only request.
- Feedback supports own submissions and administrator review. The authenticated
  home has active-day and accepted-feedback rankings over 30 Beijing calendar days;
  no prompt, project, token or cost details are published. Self-review is denied.
- A persistent top-right “标准算例” button opens an accessible gallery dialog from
  both the home view and active projects; the home gallery remains available.
  Both create private copies of verified APDL beam, Fluent
  axisymmetric air-pipe and KiCad LED evidence plus rerun scripts. Import does not
  invoke a solver or model. Deploy `logos-agent/examples/validated-demos` with source.
  Its `structure`, `air-pipe`, and `kicad-led` subfolders each contain a README,
  scripts, public results, and redacted `.txt` logs; native solver databases with
  machine metadata are not distributed. See the [example index](../../examples/validated-demos/README.md).
  Failed imports may retain an unregistered partial folder for inspection; imports
  are rate-limited. There is no automatic disk quota or cleanup.
- Reply completion is labeled separately from simulation acceptance. Agent guidance
  requires executing promised authorized recovery instead of ending with a promise.
  This is not an autonomous continuation engine or a physical-result validator.
- The simulation tool exposes read-only `ps`. Defaults are 240 s for connect/launch
  and 660 s for run/exec (previously 60 s, below the underlying CLI timeouts).
  Timeouts retain unknown remote state; inspect before retrying. SIM `run` is
  one-shot; local `connect` can start a server; `exec` needs an existing session.

Verification: isolated Linux candidate typecheck/build and 58 Node tests pass,
including real Pi with a local fake image provider, damaged-image rejection,
actual private demo imports, authorization/CSRF and existing runtime regressions.
Headless Chromium exercised paste/edit/send, feedback, rankings, demo import,
STEP WebGL and Unicode download names/errors with mocked APIs. Actual Gmsh
converted an actual KiCad STEP under the resource bounds. Solvers ran independently
in temporary directories. After explicit user approval and a verified empty queue,
production web/worker were restarted. Source hashes, readiness, database integrity
and anonymous authorization checks passed at the existing deployment origin.
Chromium also tested the deployed assets on that origin with mocked APIs;
real visual-model interpretation and logged-in production workflow acceptance are
not claimed. See the individual example validation documents for quantitative
results, failed attempts and scope limits.

## Unified attachment composer (2026-11-14)

The chat composer has one attachment picker plus file drag-and-drop anywhere in
the chat panel. PNG/JPEG/WebP images retain inline vision preview and editing;
other files upload through the existing project-scoped authenticated file route
and are referenced as JSON metadata in the submitted message, not sent as inline
file contents. The original image limits remain unchanged. Ordinary files are
limited to eight, 64 MiB each and 128 MiB per message. UTF-8 filenames are bounded
without truncating extensions. Upload errors can be retried or removed; incomplete
uploads block Send. File-only messages are supported. Switching project/session
aborts uploads and discards late results. Removing a ready attachment only removes
the draft reference; its uploaded project file remains. Folders continue to use
the file explorer's folder upload. Dropping files does not navigate the browser.

This update does not change backend APIs. Typecheck, web/plugin builds, 64 Linux
tests and browser picker/drop/mixed-file/retry/context regressions passed. The
browser-only update was deployed after user confirmation without restarting web
or worker. The original production URL and authentication guard were checked;
deployed-asset interaction tests used mocked business APIs, not an impersonated
production user.

## Feedback maintenance history

The feedback dialog includes an authenticated “更新与解决记录” view. Maintenance
entries live in separate `feedback_updates` and `feedback_update_audit` tables,
not in user-owned feedback. Entries preserve multiple reporters or an empty list
when attribution is unknown. Resolution and deployment states are independent:
resolved, partial, verification, planned; deployed, source-only, not applicable.
Maintenance entries never count toward feedback leaderboards and cannot expose
private project or conversation references.

A local-only maintenance command imports a reviewed JSON array idempotently by
stable ID and records changes with an explicit audit source:

```sh
node --experimental-strip-types scripts/import-feedback-updates.ts DATABASE JSON_FILE AUDIT_SOURCE
```

Back up the database with SQLite's backup API first. Confirm attribution and
status with the requester; never invent accounts, authenticate as another user,
or label unverified work fully resolved. No HTTP write route is added. The import
requires an existing initialized feedback database; reporter names and production
backfill payloads are private operational data, not source fixtures.

## Engineering tool usage columns

The administrator usage table and CSV include `structureCalls`, `fluidCalls`,
`circuitCalls` and `unclassifiedToolCalls`, calculated read-only from retained
run/tool events. A `(run ID, tool call ID)` is counted once per recognized domain,
including failed attempts; start/progress/end snapshots and multiple model
requests do not multiply the count. The date window uses the task's creation time
for tool calls, while existing token metrics retain request-time semantics.

Attribution is conservative: explicit simulation solver arguments/structured
results, known MCP server names, or recognizable direct shell commands. Help,
software discovery and environment diagnostics are excluded. Simple quoting,
command separators, environment/timeout wrappers and redirects are understood;
Python/cat heredoc bodies are not treated as executable shell text. Arbitrary
Python scripts, unsupported control flow and unrecognized wrappers remain
unclassified. These are recognized tool-call counts, not process-start counts,
successful solves, CPU hours or physical acceptance. KiCad includes its design,
ERC/DRC and export calls, not only SPICE.

Missing event coverage is `null` (UI: unknown; CSV: empty), not a fabricated zero.
A recognized count of zero with unclassified calls does not prove no simulation
was performed. Raw commands, tool output and prompts are not included in the
usage report. Existing administrator authorization and CSV escaping apply.
Historical classification is best-effort; exact internal calls from opaque
scripts would require explicit instrumentation in their execution backends.

## Build and tests

Linux and Node.js >=22.19 are required. Node's SQLite experimental warning is
retained. No backend framework or ORM was added.

```sh
export PATH="$HOME/.local/bin:$PATH"
cd logos-agent/vscode-extension
npm ci
cd ../web
npm ci
npm run typecheck
npm test
npm run build
```

The HTTP service runs source TypeScript with --experimental-strip-types;
the browser and worker are compiled by scripts/build.mjs. Rebuild after worker
or UI changes, and drain active tasks before restarting the worker.

Twenty-two tests cover identity/file-route ownership, OAuth/tenant/CSRF, encrypted
model configuration, admin APIs, the five-slot queue, token normalization,
unknown usage, no-overwrite uploads and CSV escaping. New host-runtime coverage:
- Actual Pi calls can read a fixture outside the project and reach host networking.
- LOGOS software/simulation/web-search tools appear in model tool definitions.
- Two real concurrent runtimes use different proxy ports and retain accounting.
- Cancelling both a hanging provider request and a real shell with a sleeping
  child leaves no running test child.
- Shared software path changes are visible to another logged-in user.
- A selected Gmsh executable wins over a fake CAD-bundled version, including
  installation paths containing spaces and apostrophes.

The folder picker commits its path and directory entries together after a successful
read, disables navigation/project creation while loading, and preserves the last
verified location on failure. Browser regression coverage lives in
tests/browser/folder-navigation.mjs: call its default export with a Playwright
Page and a running web origin. It intercepts every /api request (including
mutations), so it does not create live projects or modify user files. It covers
delayed double-clicks, empty-folder project creation, failed navigation/retry and
real same-name nested folders. This case is run with a supplied browser; it is
separate from the Node test suite.

The main file explorer also commits the project, path, and entries together only
after a successful read. Pending navigation blocks stale row clicks and uploads;
failed navigation retains the verified parent, failed refresh requires retry, and
responses from previous projects are ignored. Browser coverage in
`tests/browser/file-navigation.mjs` mocks every API route and checks rapid clicks,
file previews, failed reads/retry, empty and real same-name directories, selecting
the current project again, and project switching during a delayed response.

`tests/browser/media-preview.mjs` accepts a Playwright Page, built web origin and
optional screenshot path. It mocks all API traffic and uses the small generated
VP8 fixture in `tests/fixtures/preview.webm` to verify real playback and seeking,
audio metadata, five 3D formats, glTF buffers/textures, camera interaction,
lazy loading, failed-model retry, path rejection, cleanup and text fallback.
The Node media tests cover real HTTP range bodies, MIME types and downloads.

Initial browser acceptance displayed five installed software categories; after
adding /srv discovery, the server inventory contains eight. A real
DeepSeek task successfully called software_discover and bash, confirmed the
configured service account and executed Gmsh. Its calls were recorded under the
logged-in user. A subsequent direct runtime-environment check verified the
PATH correction selects Gmsh 4.15.2. Simulated tests use separate databases.

## Configuration and deployment

| Variable | Meaning |
| --- | --- |
| LOGOS_WEB_HOST | Default 127.0.0.1 |
| LOGOS_WEB_PORT | Default 18880; pilot uses 18882 |
| LOGOS_WEB_PUBLIC_URL | Exact public origin, without a subpath |
| LOGOS_WEB_DATA_DIR | Default ~/.local/share/logos-web, outside the checkout |
| LOGOS_WEB_PREVIEW | Default 0; 1 permits loopback static UI preview |
| LOGOS_WEB_IDENTITY_PLATFORM | feishu or lark; pilot uses lark |
| LARK_APP_ID / LARK_APP_SECRET / LARK_TENANT_KEY | Lark application and allowed enterprise |
| FEISHU_APP_ID / FEISHU_APP_SECRET / FEISHU_TENANT_KEY | Domestic Feishu alternative |
| LOGOS_WEB_ADMIN_OPEN_IDS | Explicit app-scoped open IDs; no first-user promotion |

Environment file: `~/.config/logos-web-pilot/server.env` (mode 0600).
Repository: `/path/to/logos-server` (replace with the actual checkout).
Data: `~/.local/share/logos-web-pilot`.

The callback stays `/auth/feishu/callback` for both identity platforms.
Lark uses accounts.larksuite.com authorization and open.larksuite.com token/
profile APIs. The application must be published and available to employees.
Browser login cookies and database sessions last 30 days. An authenticated
bootstrap (opening or refreshing the workbench) renews both for another 30 days.
Expired or logged-out sessions cannot be renewed; admin status refreshes at login. Identity binds
platform/application, tenant and open ID. A second real employee login remains
an operational rollout check.

Services: logos-web-pilot (HTTP), logos-web-worker (tasks), logos-web-ngrok.
The deploy templates use @REPOSITORY@ as an absolute-path placeholder.

```sh
systemctl --user status logos-web-pilot logos-web-worker logos-web-ngrok
journalctl --user -u logos-web-pilot -u logos-web-worker -n 100
```

The previous temporary public pilot endpoint was retired after private-VPN login verification; do not reuse its address.

See [fixed ngrok deployment](ngrok.md) for the previous endpoint, quota limits,
and restart verification. The Cloudflare notes below describe the retired pilot.

The Quick Tunnel has no automatic restart or boot enable because a restart can
change its hostname and invalidate the OAuth callback. It is a temporary public
HTTPS pilot with enterprise login. A stable domain/named tunnel is needed for
unattended reboot recovery. Preserve the public Host header through proxies.

## Backup and recovery

```text
<data>/state/application.sqlite
<data>/state/model-master.key
<data>/state/software-{paths,cache}.json
<data>/state/sessions/<session-id>/{home,transcripts}/
<data>/users/<user-id>/workspace/<project-folder>/
```

The master key is necessary to decrypt model credentials. For a full consistent
manual backup, drain active tasks, stop HTTP and worker, and copy the entire data
directory plus protected environment/service definitions into a private backup.
Restart HTTP/worker without restarting the Quick Tunnel. Preserve ownership and
the matching key, files and transcripts on restore. Validate login, model
decryption and a controlled task before reopening access.

For a database-only online snapshot use SQLite's backup API, not a copy of only
the live main DB. A pre-runtime snapshot is under the pilot backups directory.
No automated backup scheduler or restore drill is claimed.

## Local service recovery on 2026-11-10

The old pilot port 18881 was occupied by another service. LOGOS now listens on
127.0.0.1:18882. The HTTP and task units are enabled under the account user
manager, with lingering already enabled and Restart=on-failure. Local bootstrap
responds successfully and reports the task worker ready. The old Quick Tunnel
is inactive. The fixed ngrok endpoint now targets port 18882, and its Lark
callback has been added by the administrator. Persistent-login tests pass;
a real browser session should retain login when refreshed on that domain.

## Project/study/run layout

See [workspace layout](workspace-layout.md) for initialization, study configuration,
input snapshots, execution records, browser behavior, and legacy compatibility.
The shared project_workspace tool is loaded with the LOGOS domain extension.

## NetBird deployment (current)

The private workbench uses `http://<vpn-address>:<port>`, bound only to the
configured NetBird interface. The administrator confirmed the replacement
Lark callback and access. Users must connect to NetBird. The shared data and
worker remain unchanged; login persists for 30 days and renews on bootstrap.

The enabled user services are `logos-web-netbird` and `logos-web-worker`.
The HTTP service reads `~/.config/logos-web-pilot/netbird.env` (0600).
`logos-web-pilot` and `logos-web-ngrok` are stopped and disabled; their protected
configuration remains available for rollback. See [NetBird setup](netbird.md).

The system service `logos-ansys-license` is enabled and runs as the existing
installation owner. Both `lmgrd` and `ansyslmd` reported UP after stale,
unheld lock files were preserved under backup names. License files were not
modified. A licensed solver computation has not been claimed by this check.
