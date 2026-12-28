import z from "@deepseek-ai/schemastery";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { homedir, hostname } from "node:os";
import * as nodePath from "node:path";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { promises } from "node:fs";

//#region src/entry-id.ts
/** Entry ids are lowercase DNS-like labels. Also enforced for file names. */
const ENTRY_ID = /^[a-z0-9][a-z0-9-]*$/;
/** NTFS single component cap is 255; `<id>.yaml` plus headroom stays far below. */
const MAX_ID_LENGTH = 64;
const RESERVED_NAMES = new Set([
	"con",
	"prn",
	"aux",
	"nul",
	...Array.from({ length: 9 }, (_, index) => `com${index + 1}`),
	...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`)
]);
function entryIdIssue(id) {
	if (!id) return "required";
	if (!/^[a-z0-9]/.test(id)) return "start";
	if (!ENTRY_ID.test(id)) return "characters";
	if (id.length > MAX_ID_LENGTH) return "length";
	if (RESERVED_NAMES.has(id)) return "reserved";
}
/** Validate one entry id; returns the error message, or undefined when valid. */
function validateEntryId(id) {
	switch (entryIdIssue(id)) {
		case "required":
		case "start":
		case "characters": return `id "${id}" must match ${String(ENTRY_ID)}`;
		case "length": return `id "${id}" exceeds ${MAX_ID_LENGTH} characters`;
		case "reserved": return `id "${id}" is a reserved Windows device name and cannot be a roster file`;
	}
}

//#endregion
//#region src/roster.ts
const EntrySchema = z.object({
	description: z.string().required(),
	provider: z.string(),
	model: z.string(),
	subagentProvider: z.string(),
	reasoningEffort: z.string(),
	maxTokens: z.natural().max(Number.MAX_SAFE_INTEGER),
	persona: z.string(),
	toolFilter: z.object({
		allow: z.array(z.string()).default(void 0),
		deny: z.array(z.string()).default(void 0)
	}).default(void 0),
	maxDepth: z.natural().max(Number.MAX_SAFE_INTEGER),
	backgroundMode: z.union(["one-shot", "continuable"])
});
const ENTRY_KEYS = new Set([
	"description",
	"provider",
	"model",
	"subagentProvider",
	"reasoningEffort",
	"maxTokens",
	"persona",
	"toolFilter",
	"maxDepth",
	"backgroundMode"
]);
/** Key under which a host/test may inject an `FsPort` on the plugin Context. */
const kFsPort = Symbol.for("dsh-subagent-library.fs-port");
const nodeFsPort = {
	readdir: (dir) => promises.readdir(dir),
	readFile: (path) => promises.readFile(path),
	writeFile: (path, data, flag) => promises.writeFile(path, data, {
		encoding: "utf8",
		flag
	}),
	rename: (from, to) => promises.rename(from, to),
	unlink: (path) => promises.unlink(path),
	mkdir: async (dir, options) => {
		await promises.mkdir(dir, options);
	}
};
const isEnoent$1 = (error) => error.code === "ENOENT";
const defaultDelay$1 = (ms) => new Promise((resolve) => {
	setTimeout(resolve, ms);
});
const WIN_RETRY_DELAYS = [
	50,
	150,
	300,
	500
];
const TRANSIENT_UNLINK_CODES = new Set([
	"EPERM",
	"EACCES",
	"EBUSY",
	"EMFILE",
	"ENFILE"
]);
/** Expand `~`, anchor relative paths at DSH_HOME (or `~/.dsh`), keep absolutes as-is. */
function resolveEntriesDir(entriesDir, home = homedir(), dshHome) {
	const base = dshHome?.trim() ? dshHome.trim() : nodePath.join(home, ".dsh");
	const raw = entriesDir?.trim();
	if (raw === void 0 || raw === "") return nodePath.join(base, "subagents");
	const expanded = raw === "~" || raw.startsWith("~/") || raw.startsWith("~\\") ? nodePath.join(home, raw.slice(2)) : raw;
	return nodePath.isAbsolute(expanded) ? expanded : nodePath.join(base, expanded);
}
const stripBom = (text) => text.charCodeAt(0) === 65279 ? text.slice(1) : text;
/**
* Parse and validate one entry document (file contents or a save payload).
* Unknown keys are LOUDLY rejected: a typo'd `backgroundmode` must not be
* silently dropped into a default. Returns the normalized entry and the
* enabled flag (default true).
*/
function parseEntryDocument(raw) {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("条目内容必须是对象（字段：description / provider / model / …）");
	const record$1 = raw;
	const unknownKeys = Object.keys(record$1).filter((key) => key !== "enabled" && !ENTRY_KEYS.has(key));
	if (unknownKeys.length > 0) throw new Error(`未知字段：${unknownKeys.join(", ")}（可用：${[...ENTRY_KEYS, "enabled"].join(", ")}）`);
	const { enabled = true,...rest } = record$1;
	if (typeof enabled !== "boolean") throw new Error("enabled 必须是布尔值");
	if (typeof record$1["reasoningEffort"] === "string" && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(record$1["reasoningEffort"])) throw new Error(`reasoningEffort 须为 effort id（如 max / high / medium / low），收到 "${record$1["reasoningEffort"]}"`);
	const entry = EntrySchema(rest);
	if (typeof entry !== "object" || entry === null) throw new Error("条目校验失败");
	return {
		entry,
		enabled
	};
}
/** Canonical JSON of one entry (recursively key-sorted) — hash input. */
function canonical(value) {
	if (Array.isArray(value)) return value.map(canonical);
	if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== void 0).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, canonical(item)]));
	return value;
}
function hashEntries(entries) {
	const payload = Object.keys(entries).sort().map((id) => [
		id,
		entries[id].enabled,
		canonical(entries[id].entry)
	]);
	return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}
/** Serialize an entry to YAML, preserving explicit legacy fields. */
function serializeEntry(entry, enabled = true) {
	const record$1 = entry;
	const doc = {};
	for (const key of [
		"description",
		"provider",
		"model",
		"subagentProvider",
		"reasoningEffort",
		"maxTokens",
		"persona",
		"toolFilter",
		"maxDepth",
		"backgroundMode"
	]) {
		const value = record$1[key];
		if (value === void 0) continue;
		doc[key] = value;
	}
	if (!enabled) doc["enabled"] = false;
	return stringify(doc, { lineWidth: 0 });
}
/** The CANONICAL file name for an id — always `.yaml` (SUB-ROSTER-YML-001:
*  save converges every entry onto this spelling). */
const entryFileName = (id) => `${id}.yaml`;
/** Every on-disk spelling that can serve one id. `loadRoster` READS both, so
*  writes and deletes must address both too — a `.yml`-only entry that
*  survives a delete would resurrect after every restart (SUB-ROSTER-YML-001). */
const entryFileNames = (id) => [`${id}.yaml`, `${id}.yml`];
/** A transient Windows file lock can delay unlink; ENOENT is already clean. */
async function unlinkWithRetry(file, fsp = nodeFsPort, delay = defaultDelay$1) {
	for (let attempt = 0;; attempt += 1) try {
		await fsp.unlink(file);
		return;
	} catch (error) {
		if (isEnoent$1(error)) return;
		const code = error.code;
		if (!(typeof code === "string" && TRANSIENT_UNLINK_CODES.has(code)) || attempt >= WIN_RETRY_DELAYS.length) throw error;
		await delay(WIN_RETRY_DELAYS[attempt]);
	}
}
/** Remove the noncanonical spelling after saving an entry. */
function removeYmlSibling(dir, id, fsp = nodeFsPort, delay = defaultDelay$1) {
	return unlinkWithRetry(nodePath.join(dir, `${id}.yml`), fsp, delay);
}
/** Atomic single-file write: temp name in the roster dir, then rename with
*  bounded retries (Windows AV/indexer transiently lock fresh files). */
async function writeEntryFile(options) {
	const fsp = options.fs ?? nodeFsPort;
	const wait = options.delay ?? defaultDelay$1;
	await writeYamlFile(options.dir, options.id, serializeEntry(options.entry, options.enabled ?? true), fsp, wait);
	await removeYmlSibling(options.dir, options.id, fsp, wait);
}
async function writeYamlFile(dir, id, contents, fsp, wait = defaultDelay$1) {
	const invalid = validateEntryId(id);
	if (invalid) throw new Error(invalid);
	await fsp.mkdir(dir, { recursive: true });
	const target = nodePath.join(dir, entryFileName(id));
	const temp = nodePath.join(dir, `.${id}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`);
	await fsp.writeFile(temp, contents);
	for (let attempt = 0;; attempt += 1) try {
		await fsp.rename(temp, target);
		break;
	} catch (error) {
		if (attempt >= WIN_RETRY_DELAYS.length) {
			await unlinkWithRetry(temp, fsp, wait).catch(() => {});
			throw error;
		}
		await wait(WIN_RETRY_DELAYS[attempt]);
	}
}
/** Remove every on-disk spelling that can serve one id (`.yaml` AND `.yml`);
*  a missing file is already the desired state (SUB-ROSTER-YML-001). */
async function deleteEntryFile(dir, id, fsp = nodeFsPort) {
	for (const name$1 of entryFileNames(id)) await unlinkWithRetry(nodePath.join(dir, name$1), fsp);
}
/**
* Read the whole roster fresh: directory files first (sorted), then legacy
* entries that no file shadows. Diagnostics carry every skip reason.
*/
async function loadRoster(options) {
	const fsp = options.fs ?? nodeFsPort;
	const diagnostics = [];
	const entries = Object.create(null);
	const revision = createHash("sha256");
	let names;
	let listing;
	try {
		names = (await fsp.readdir(options.dir)).slice().sort();
		listing = "ok";
	} catch (error) {
		if (isEnoent$1(error)) listing = "missing";
		else {
			listing = "unreadable";
			diagnostics.push({
				severity: "error",
				message: `名册目录不可读 ${options.dir}：${String(error)}`
			});
		}
		names = [];
	}
	/** Every roster id the listing named, before read/parse. A failed file is
	*  still present — overlay cleanup must not treat it as deleted. */
	const presentIds = /* @__PURE__ */ new Set();
	const owner = /* @__PURE__ */ new Map();
	/** A bad file blocks edits even when a sibling or legacy copy can still be displayed. */
	const failedFileIds = /* @__PURE__ */ new Set();
	for (const name$1 of names) {
		const lower = name$1.toLowerCase();
		if (!lower.endsWith(".yaml") && !lower.endsWith(".yml")) continue;
		const id = lower.endsWith(".yaml") ? lower.slice(0, -5) : lower.slice(0, -4);
		if (id.startsWith("_")) continue;
		revision.update(JSON.stringify(name$1));
		presentIds.add(id);
		if (lower !== name$1) {
			failedFileIds.add(id);
			diagnostics.push({
				severity: "warning",
				file: name$1,
				id,
				message: `文件名必须全小写，已跳过 "${name$1}"`
			});
			continue;
		}
		const idError = validateEntryId(id);
		if (idError !== void 0) {
			diagnostics.push({
				severity: "error",
				file: name$1,
				id,
				message: idError
			});
			continue;
		}
		const existing = owner.get(id);
		let text;
		try {
			text = (await fsp.readFile(nodePath.join(options.dir, name$1))).toString("utf8");
			revision.update(JSON.stringify(text));
		} catch (error) {
			diagnostics.push({
				severity: "error",
				file: name$1,
				id,
				message: `读取失败，条目已跳过：${String(error)}`
			});
			failedFileIds.add(id);
			continue;
		}
		if (existing !== void 0) {
			diagnostics.push({
				severity: "error",
				file: name$1,
				id,
				message: `与 "${existing}" 解析出相同 id（.yaml/.yml 只能保留一个），已跳过`
			});
			continue;
		}
		owner.set(id, name$1);
		try {
			const { entry, enabled } = parseEntryDocument(parse(stripBom(text)));
			entries[id] = {
				entry,
				enabled,
				source: "file",
				file: name$1
			};
		} catch (error) {
			diagnostics.push({
				severity: "error",
				file: name$1,
				id,
				message: `解析或校验失败，条目已跳过：${String(error)}`
			});
			failedFileIds.add(id);
		}
	}
	for (const [id, entry] of Object.entries(options.legacy ?? {})) {
		if (validateEntryId(id)) continue;
		const file = entries[id];
		if (file !== void 0) {
			diagnostics.push({
				severity: "info",
				id,
				message: `settings 中的旧条目已被名册文件 "${file.file}" 覆盖（旧条目可从 settings.yaml 删除）`
			});
			continue;
		}
		if (failedFileIds.has(id)) diagnostics.push({
			severity: "error",
			id,
			message: "名册文件损坏，settings 旧配置仅作展示兜底。修复或删除坏文件后才能派遣。"
		});
		entries[id] = {
			entry,
			enabled: true,
			source: "legacy"
		};
	}
	revision.update(JSON.stringify(diagnostics));
	return {
		dir: options.dir,
		entries,
		diagnostics,
		hash: hashEntries(entries),
		fileRevision: revision.digest("hex"),
		listing,
		presentIds,
		unreadableIds: failedFileIds
	};
}
/**
* One-time-per-directory, per-entry idempotent migration: every legacy entry
* that has no roster file yet (and a valid id) is written to `<id>.yaml`.
* Legacy settings entries are intentionally KEPT (rollback copy for users
* downgrading the plugin); re-running never duplicates or overwrites.
*/
async function migrateLegacyEntries(options) {
	const fsp = options.fs ?? nodeFsPort;
	const diagnostics = [];
	const imported = [];
	const skipped = [];
	let names;
	try {
		names = new Set((await fsp.readdir(options.dir)).map((name$1) => name$1.toLowerCase()));
	} catch (error) {
		if (!isEnoent$1(error)) throw error;
		names = /* @__PURE__ */ new Set();
	}
	for (const [id, entry] of Object.entries(options.legacy)) {
		const idError = validateEntryId(id);
		if (idError !== void 0) {
			skipped.push({
				id,
				reason: idError
			});
			continue;
		}
		if (names.has(`${id}.yaml`) || names.has(`${id}.yml`)) {
			skipped.push({
				id,
				reason: "roster file already exists"
			});
			continue;
		}
		try {
			await writeEntryFile({
				dir: options.dir,
				id,
				entry,
				fs: fsp,
				delay: options.delay
			});
			names.add(`${id}.yaml`);
			imported.push(id);
		} catch (error) {
			diagnostics.push({
				severity: "error",
				id,
				message: `迁移写入失败：${String(error)}`
			});
		}
	}
	return {
		imported,
		skipped,
		diagnostics
	};
}

//#endregion
//#region src/groups.ts
function record(value, fields) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("需要对象");
	const unknown = Object.keys(value).filter((key) => !fields.includes(key));
	if (unknown.length) throw new Error(`未知字段：${unknown.join(", ")}`);
	return value;
}
function idField(value, key) {
	if (typeof value !== "string" || validateEntryId(value)) throw new Error(`${key}无效，请使用小写字母、数字或短横线，以字母或数字开头，最长 64 个字符，并避开系统保留名称。`);
	return value;
}
function parseGroup(value, fromSettingsView = false) {
	const raw = record(value, [
		"name",
		"description",
		"enabled",
		"instructions",
		"members"
	]);
	if (typeof raw.description !== "string" || !raw.description.trim()) throw new Error("description 需要非空文字");
	if (raw.enabled !== void 0 && typeof raw.enabled !== "boolean") throw new Error("enabled 需要布尔值");
	for (const key of ["name", "instructions"]) if (raw[key] !== void 0 && typeof raw[key] !== "string") throw new Error(`${key} 需要文字`);
	if (!Array.isArray(raw.members) || !raw.members.length) throw new Error("请至少添加一名编队成员");
	const slots = /* @__PURE__ */ new Set();
	const memberFields = [
		"slot",
		"role",
		"assignment"
	];
	if (fromSettingsView) memberFields.push("launchable", "reason");
	const members = raw.members.map((value$1) => {
		const item = record(value$1, memberFields);
		const slot = idField(item.slot, "成员代号");
		if (slots.has(slot)) throw new Error(`成员代号 "${slot}" 在这个编队里已被使用，请换一个`);
		slots.add(slot);
		if (item.assignment !== void 0 && typeof item.assignment !== "string") throw new Error("assignment 需要文字");
		return {
			slot,
			role: idField(item.role, "角色 ID"),
			...item.assignment !== void 0 && { assignment: item.assignment }
		};
	});
	return {
		...typeof raw.name === "string" && { name: raw.name },
		description: raw.description,
		...raw.enabled !== void 0 && { enabled: raw.enabled },
		...typeof raw.instructions === "string" && { instructions: raw.instructions },
		members
	};
}
async function loadGroups(dir, fs) {
	const groupDir = join(dir, "_groups");
	const groups = Object.create(null);
	const groupDiagnostics = [];
	const revision = createHash("sha256");
	let names = [];
	try {
		names = (await fs.readdir(groupDir)).sort();
	} catch (error) {
		if (error.code !== "ENOENT") groupDiagnostics.push({
			severity: "error",
			file: "_groups",
			message: `编队目录不可读：${String(error)}`
		});
	}
	const seen = /* @__PURE__ */ new Set();
	for (const name$1 of names) {
		if (!/\.ya?ml$/i.test(name$1) || name$1.startsWith("_")) continue;
		const id = name$1.replace(/\.ya?ml$/i, "").toLowerCase();
		const file = `_groups/${name$1}`;
		revision.update(JSON.stringify(name$1));
		try {
			if (name$1 !== name$1.toLowerCase()) throw new Error("文件名必须全小写");
			const invalid = validateEntryId(id);
			if (invalid) throw new Error(invalid);
			const data = (await fs.readFile(join(groupDir, name$1))).toString("utf8");
			revision.update(JSON.stringify(data));
			if (seen.has(id)) throw new Error("同名编队文件重复");
			seen.add(id);
			groups[id] = parseGroup(parse(data));
		} catch (error) {
			groupDiagnostics.push({
				severity: "error",
				id,
				file,
				message: `编队 ${file} 无法使用：${String(error)}`
			});
		}
	}
	for (const problem of groupDiagnostics) if (problem.id) delete groups[problem.id];
	revision.update(JSON.stringify(groupDiagnostics));
	return {
		groups,
		groupDiagnostics,
		groupRevision: revision.digest("hex")
	};
}
function roleUsages(groups) {
	const result = Object.create(null);
	for (const [groupId, group] of Object.entries(groups)) for (const { slot, role } of group.members) (result[role] ??= []).push({
		groupId,
		slot
	});
	return result;
}
async function writeGroup(dir, id, group, fs) {
	const groupDir = join(dir, "_groups");
	await writeYamlFile(groupDir, id, stringify(group, { lineWidth: 0 }), fs);
	await removeYmlSibling(groupDir, id, fs);
}
const deleteGroup = (dir, id, fs) => deleteEntryFile(join(dir, "_groups"), id, fs);
const HOST_ID = createHash("sha256").update(`${process.platform}:${hostname()}`).digest("hex").slice(0, 16);
const MAX_REAP_GENS = 16;
const TRANSIENT_LOCK_CODES = new Set([
	"EEXIST",
	"EPERM",
	"EACCES",
	"EBUSY"
]);
const TRANSIENT_RETRY_CODES = new Set([
	"EPERM",
	"EACCES",
	"EBUSY",
	"EMFILE",
	"ENFILE"
]);
function defaultIsProcessAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code !== "ESRCH";
	}
}
/**
* Return true only when the lock belongs to this host+platform (or a legacy lock without `host`)
* and its holder PID is provably dead. A live process's lock is never reclaimed by age.
*/
function isProvablyDeadLock(raw, isProcessAlive, currentHost = HOST_ID) {
	try {
		const parsed = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
		const { pid, host, started } = parsed;
		if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0 || pid > 2147483647) return false;
		if (typeof started !== "string" || !Number.isFinite(Date.parse(started))) return false;
		if (host !== void 0 && (typeof host !== "string" || host !== currentHost)) return false;
		if (pid === process.pid) return false;
		return !isProcessAlive(pid);
	} catch {
		return false;
	}
}
/**
* Re-read and verify lock contents before every unlink attempt so retries on
* transient Windows errors never blindly delete a lock acquired by a new writer.
*/
async function unlinkVerified(file, shouldUnlink, fs, maxRetries = WIN_RETRY_DELAYS.length, throwOnError = false) {
	for (let attempt = 0;; attempt += 1) try {
		if (!shouldUnlink((await fs.readFile(file)).toString("utf8"))) return "mismatch";
		await fs.unlink(file);
		return "unlinked";
	} catch (error) {
		const errCode = error.code ?? "";
		if (errCode === "ENOENT") return "absent";
		if (!TRANSIENT_RETRY_CODES.has(errCode) || attempt >= maxRetries) {
			if (throwOnError) throw error;
			return "failed";
		}
		await new Promise((resolve) => setTimeout(resolve, WIN_RETRY_DELAYS[attempt]));
	}
}
async function checkLegacyReap(legacyReapFile, fs, isProcessAlive) {
	try {
		const raw = (await fs.readFile(legacyReapFile)).toString("utf8");
		return isProvablyDeadLock(raw, isProcessAlive) ? {
			status: "dead",
			raw
		} : { status: "blocked" };
	} catch (error) {
		return error.code === "ENOENT" ? { status: "absent" } : { status: "blocked" };
	}
}
/**
* Serialize dead-lock reclamation via append-only generational reap slots scoped
* to the observed dead main lock bytes. Dead `.reap` slots are never unlinked
* before acquiring mutual exclusion (`wx`), preventing TOCTOU double-reap races.
*/
async function tryReapDeadLock(file, observedRaw, fs, isProcessAlive, reapUnlinkRetries) {
	const legacyReapFile = `${file}.reap`;
	if ((await checkLegacyReap(legacyReapFile, fs, isProcessAlive)).status === "blocked") return false;
	const deadHash = createHash("sha256").update(observedRaw).digest("hex").slice(0, 12);
	const slotPath = (gen) => `${file}.reap.${deadHash}.${gen}`;
	const reapPayload = JSON.stringify({
		pid: process.pid,
		host: HOST_ID,
		started: (/* @__PURE__ */ new Date()).toISOString(),
		token: randomUUID()
	});
	let acquiredSlot;
	const deadPredecessors = [];
	for (let gen = 0; gen < MAX_REAP_GENS; gen += 1) {
		const candidate = slotPath(gen);
		try {
			await fs.writeFile(candidate, reapPayload, "wx");
			acquiredSlot = candidate;
			break;
		} catch (error) {
			if (error.code !== "EEXIST") return false;
			try {
				const slotRaw = (await fs.readFile(candidate)).toString("utf8");
				if (!isProvablyDeadLock(slotRaw, isProcessAlive)) return false;
				deadPredecessors.push({
					path: candidate,
					raw: slotRaw
				});
			} catch {
				return false;
			}
		}
	}
	if (acquiredSlot === void 0) return false;
	try {
		const legacy = await checkLegacyReap(legacyReapFile, fs, isProcessAlive);
		if (legacy.status === "blocked") return false;
		if (await unlinkVerified(file, (current) => current === observedRaw && isProvablyDeadLock(current, isProcessAlive), fs, reapUnlinkRetries) !== "unlinked") return false;
		for (const prev of deadPredecessors) await unlinkVerified(prev.path, (current) => current === prev.raw && isProvablyDeadLock(current, isProcessAlive), fs, WIN_RETRY_DELAYS.length);
		if (legacy.status === "dead") await unlinkVerified(legacyReapFile, (current) => current === legacy.raw && isProvablyDeadLock(current, isProcessAlive), fs, WIN_RETRY_DELAYS.length);
		return true;
	} finally {
		await unlinkVerified(acquiredSlot, (current) => current === reapPayload, fs, WIN_RETRY_DELAYS.length);
	}
}
/** All participating hosts use the same exclusive file. Reclaims locks only when the holder PID is provably dead, never live locks. */
async function lockRoster(dir, fs, waitMs = 3e3, isProcessAlive = defaultIsProcessAlive) {
	const file = join(dir, ".roster-write.lock");
	await fs.mkdir(dir, { recursive: true });
	const deadline = Date.now() + waitMs;
	const reapUnlinkRetries = waitMs > 0 ? WIN_RETRY_DELAYS.length : 0;
	let reapedOnce = false;
	for (;;) {
		const payload = JSON.stringify({
			pid: process.pid,
			host: HOST_ID,
			started: (/* @__PURE__ */ new Date()).toISOString(),
			token: randomUUID()
		});
		try {
			await fs.writeFile(file, payload, "wx");
			return async () => {
				await unlinkVerified(file, (current) => current === payload, fs, WIN_RETRY_DELAYS.length, true);
			};
		} catch (error) {
			const code = error.code ?? "";
			if (!TRANSIENT_LOCK_CODES.has(code)) throw error;
			if (code === "EEXIST" && !reapedOnce) {
				let reaped = false;
				try {
					const raw = (await fs.readFile(file)).toString("utf8");
					if (isProvablyDeadLock(raw, isProcessAlive)) reaped = await tryReapDeadLock(file, raw, fs, isProcessAlive, reapUnlinkRetries);
				} catch {}
				if (reaped) {
					reapedOnce = true;
					continue;
				}
			}
			if (Date.now() >= deadline) throw Object.assign(/* @__PURE__ */ new Error(`名册写锁正被占用：${file}。请重试；若宿主异常退出，确认无写入者后可移除该锁文件。`), { code: "ROSTER_BUSY" });
			await new Promise((resolve) => setTimeout(resolve, 35));
		}
	}
}

//#endregion
//#region src/profile-route.ts
/** Route fields that name an LLM, not the subagent transport. */
const ROUTE_KEYS = [
	"provider",
	"model",
	"reasoningEffort",
	"maxTokens"
];
/** Directory under the roster that holds per-profile route files. */
const PROFILE_ROUTES_DIR = "_profiles";
const EFFORT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BOUND_HASH = /^[a-f0-9]{16}$/;
/** Windows reserved device names. The stem before the first dot is what the OS checks. */
const RESERVED_BASENAMES = new Set([
	"con",
	"prn",
	"aux",
	"nul",
	...Array.from({ length: 9 }, (_, index) => `com${index + 1}`),
	...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`)
]);
const isEnoent = (error) => error.code === "ENOENT";
const isNotDir = (error) => error.code === "ENOTDIR";
const defaultDelay = (ms) => new Promise((resolve) => {
	setTimeout(resolve, ms);
});
/**
* Why this profile name cannot be a route-overlay directory, or undefined when
* it can. Matches the host's profile-name rules (empty, slashes, `.`, `..`,
* `node_modules` are invalid) and also rejects Windows path-segment traps
* (reserved device names, trailing dot/space, `|?*` and controls). A legal
* host name such as `my profile` is safe. An unsafe name must not fall back
* to writing this profile's route into the shared roster file.
*/
function profilePathProblem(name$1) {
	if (name$1 === "" || name$1.includes("/") || name$1.includes("\\") || name$1 === "." || name$1 === ".." || name$1 === "node_modules") return `profile name ${JSON.stringify(name$1)} is not a usable directory name`;
	if (name$1.length > 200) return `profile name ${JSON.stringify(name$1)} is too long to store a route file`;
	if (/[<>:"|?*]/.test(name$1) || [...name$1].some((char) => char.charCodeAt(0) < 32)) return `profile name ${JSON.stringify(name$1)} contains characters that cannot be a directory`;
	if (name$1.endsWith(".") || name$1.endsWith(" ")) return `profile name ${JSON.stringify(name$1)} cannot end with a dot or space`;
	const stem = name$1.split(".")[0]?.toLowerCase() ?? "";
	if (RESERVED_BASENAMES.has(stem)) return `profile name ${JSON.stringify(name$1)} is a reserved device name`;
}
/** Profile names that are safe as a single path segment under `_profiles/`. */
function isSafeProfileName(name$1) {
	return profilePathProblem(name$1) === void 0;
}
/** Stable id of the shared file's route. An overlay is bound to this value. */
function routeBinding(entry) {
	return createHash("sha256").update(JSON.stringify(pickRoute(entry ?? {}))).digest("hex").slice(0, 16);
}
/**
* Settings-page conflict hash. Includes this profile's overlays so two editors
* of the same profile cannot silently overwrite each other's route, while a
* route saved on another profile does not change this hash.
*/
function hashProfileView(sharedHash, profile, overlays) {
	const payload = Object.keys(overlays).sort().map((id) => [id, overlays[id]]);
	return createHash("sha256").update(JSON.stringify([
		sharedHash,
		profile,
		payload
	])).digest("hex").slice(0, 16);
}
function overlayDirectory(rosterDir, profile) {
	if (!isSafeProfileName(profile)) throw new Error(`unsafe profile name "${profile}"`);
	return nodePath.join(rosterDir, PROFILE_ROUTES_DIR, profile);
}
function pickRoute(entry) {
	const record$1 = entry;
	const route = {};
	const provider = record$1["provider"];
	const model = record$1["model"];
	const reasoningEffort = record$1["reasoningEffort"];
	const maxTokens = record$1["maxTokens"];
	if (typeof provider === "string" && provider !== "") route.provider = provider;
	if (typeof model === "string" && model !== "") route.model = model;
	if (typeof reasoningEffort === "string" && reasoningEffort !== "") route.reasoningEffort = reasoningEffort;
	if (typeof maxTokens === "number") route.maxTokens = maxTokens;
	return route;
}
function hasRoute(route) {
	return route.provider !== void 0 || route.model !== void 0 || route.reasoningEffort !== void 0 || route.maxTokens !== void 0;
}
function sameRoute(left, right) {
	return left.provider === right.provider && left.model === right.model && left.reasoningEffort === right.reasoningEffort && left.maxTokens === right.maxTokens;
}
/** Drop LLM route fields. Identity, transport, and tool scope stay. */
function stripRoute(entry) {
	const next = { ...entry };
	delete next.provider;
	delete next.model;
	delete next.reasoningEffort;
	delete next.maxTokens;
	return next;
}
function withRoute(entry, route) {
	const next = stripRoute(entry);
	if (route.provider !== void 0) next.provider = route.provider;
	if (route.model !== void 0) next.model = route.model;
	if (route.reasoningEffort !== void 0) next.reasoningEffort = route.reasoningEffort;
	if (route.maxTokens !== void 0) next.maxTokens = route.maxTokens;
	return next;
}
/**
* Shared-file body for a profile-scoped save: keep this profile's identity
* edit, but do not overwrite another profile's authored route.
*/
function preserveSharedRoute(incoming, previous) {
	return withRoute(stripRoute(incoming), pickRoute(previous ?? {}));
}
function isInherit(overlay) {
	return overlay.inherit === true;
}
/**
* Resolve the route this profile should actually call.
* `registered === undefined` means the host exposed no provider list, so a
* shared route cannot be classified as foreign and is left unchanged.
*/
function resolveEffectiveEntry(entry, overlay, registered) {
	if (overlay !== void 0 && isInherit(overlay)) return {
		entry: stripRoute(entry),
		note: "inherit"
	};
	if (overlay !== void 0 && hasRoute(overlay)) {
		const next = withRoute(entry, overlay);
		if (overlay.provider !== void 0 && registered !== void 0 && !registered.has(overlay.provider)) return {
			entry: next,
			note: "profile-missing"
		};
		return {
			entry: next,
			note: "profile"
		};
	}
	if (entry.provider !== void 0 && entry.provider !== "" && registered !== void 0 && !registered.has(entry.provider)) return {
		entry: stripRoute(entry),
		note: "foreign-ignored"
	};
	return {
		entry,
		note: "shared"
	};
}
/** Parse an overlay file, including the optional shared-route binding. */
function parseOverlayDocument(raw) {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("profile route must be an object");
	const record$1 = { ...raw };
	const bound = record$1["boundHash"];
	delete record$1["boundHash"];
	if (bound !== void 0 && (typeof bound !== "string" || !BOUND_HASH.test(bound))) throw new Error("boundHash must be 16 hex characters");
	return {
		overlay: parseRouteOverlay(record$1),
		...typeof bound === "string" ? { boundHash: bound } : {}
	};
}
function parseRouteOverlay(raw) {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("profile route must be an object");
	const record$1 = raw;
	const allowed = new Set(["inherit", ...ROUTE_KEYS]);
	const unknown = Object.keys(record$1).filter((key) => !allowed.has(key));
	if (unknown.length > 0) throw new Error(`unknown route fields: ${unknown.join(", ")}`);
	if (record$1["inherit"] === true) {
		if (Object.keys(record$1).filter((key) => key !== "inherit").length > 0) throw new Error("inherit: true cannot be combined with route fields");
		return { inherit: true };
	}
	if ("inherit" in record$1) throw new Error("inherit must be true when present");
	const route = {};
	if ("provider" in record$1) {
		if (typeof record$1["provider"] !== "string" || record$1["provider"] === "") throw new Error("provider must be a non-empty string");
		route.provider = record$1["provider"];
	}
	if ("model" in record$1) {
		if (typeof record$1["model"] !== "string" || record$1["model"] === "") throw new Error("model must be a non-empty string");
		route.model = record$1["model"];
	}
	if ("reasoningEffort" in record$1) {
		if (typeof record$1["reasoningEffort"] !== "string" || !EFFORT_ID.test(record$1["reasoningEffort"])) throw new Error("reasoningEffort must be an effort id");
		route.reasoningEffort = record$1["reasoningEffort"];
	}
	if ("maxTokens" in record$1) {
		const maxTokens = record$1["maxTokens"];
		if (typeof maxTokens !== "number" || !Number.isSafeInteger(maxTokens) || maxTokens < 1) throw new Error("maxTokens must be a positive integer");
		route.maxTokens = maxTokens;
	}
	if (!hasRoute(route)) throw new Error("profile route is empty");
	return route;
}
function serializeRouteOverlay(overlay, boundHash) {
	const doc = isInherit(overlay) ? { inherit: true } : {};
	if (!isInherit(overlay)) for (const key of ROUTE_KEYS) {
		const value = overlay[key];
		if (value !== void 0) doc[key] = value;
	}
	if (boundHash !== void 0) doc["boundHash"] = boundHash;
	return stringify(doc, { lineWidth: 0 });
}
async function atomicWrite(dir, fileName, text, fsp, delay) {
	await fsp.mkdir(dir, { recursive: true });
	const target = nodePath.join(dir, fileName);
	const temp = nodePath.join(dir, `.${fileName}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`);
	await fsp.writeFile(temp, text);
	for (let attempt = 0;; attempt += 1) try {
		await fsp.rename(temp, target);
		return;
	} catch (error) {
		if (attempt >= WIN_RETRY_DELAYS.length) {
			await unlinkWithRetry(temp, fsp, delay).catch(() => {});
			throw error;
		}
		await delay(WIN_RETRY_DELAYS[attempt]);
	}
}
/** Read one profile's route file. A missing file is "no overlay", not an error. */
async function readRouteOverlay(rosterDir, profile, id, fsp = nodeFsPort) {
	let dir;
	try {
		dir = overlayDirectory(rosterDir, profile);
	} catch (error) {
		return {
			ok: false,
			message: String(error)
		};
	}
	let text;
	let used;
	for (const name$1 of entryFileNames(id)) try {
		text = (await fsp.readFile(nodePath.join(dir, name$1))).toString("utf8");
		used = name$1;
		break;
	} catch (error) {
		if (!isEnoent(error)) return {
			ok: false,
			message: `profile route unreadable (${profile}/${name$1}): ${String(error)}`
		};
	}
	if (text === void 0 || used === void 0) return { ok: true };
	try {
		const stripped = text.charCodeAt(0) === 65279 ? text.slice(1) : text;
		const parsed = parseOverlayDocument(parse(stripped));
		return {
			ok: true,
			overlay: parsed.overlay,
			boundHash: parsed.boundHash,
			text: stripped
		};
	} catch (error) {
		return {
			ok: false,
			message: `profile route ${profile}/${used} is invalid: ${String(error)}`,
			text
		};
	}
}
async function writeRouteOverlay(rosterDir, profile, id, overlay, fsp = nodeFsPort, delay = defaultDelay, boundHash) {
	const dir = overlayDirectory(rosterDir, profile);
	await atomicWrite(dir, `${id}.yaml`, serializeRouteOverlay(overlay, boundHash), fsp, delay);
	await unlinkWithRetry(nodePath.join(dir, `${id}.yml`), fsp, delay);
}
async function deleteProfileOverlay(rosterDir, profile, id, fsp = nodeFsPort) {
	const dir = overlayDirectory(rosterDir, profile);
	for (const name$1 of entryFileNames(id)) try {
		await unlinkWithRetry(nodePath.join(dir, name$1), fsp);
	} catch (error) {
		if (!isNotDir(error)) throw error;
	}
}
/**
* Remove every profile's route file for one entry. Deleting the shared entry
* must not leave a stale overlay that reappears if the id is created again.
*/
async function deleteRouteOverlays(rosterDir, id, fsp = nodeFsPort) {
	const root = nodePath.join(rosterDir, PROFILE_ROUTES_DIR);
	let names;
	try {
		names = await fsp.readdir(root);
	} catch (error) {
		if (isEnoent(error) || isNotDir(error)) return;
		throw error;
	}
	for (const profile of names) {
		if (!isSafeProfileName(profile)) continue;
		await deleteProfileOverlay(rosterDir, profile, id, fsp);
	}
}
/**
* Persist a route edit relative to the route the settings page displayed.
* An echoed empty route — the page hid a provider this profile does not
* have — is not an edit and must not become `inherit: true`.
* @returns whether an overlay file was written.
*/
async function syncProfileRoute(options) {
	const fsp = options.fs ?? nodeFsPort;
	const clientRoute = pickRoute(options.client);
	if (sameRoute(clientRoute, pickRoute(options.shown))) return false;
	await writeRouteOverlay(options.dir, options.profile, options.id, hasRoute(clientRoute) ? clientRoute : { inherit: true }, fsp, defaultDelay, routeBinding(options.shared));
	return true;
}
/**
* Both roster spellings are confirmed missing. Any other outcome — the file
* exists, or the check itself failed — is not absence. A read/parse/permission
* error must not be turned into a delete (SUB-PROFILE-SEC-001).
*/
async function sharedEntryConfirmedAbsent(rosterDir, id, fsp) {
	for (const name$1 of entryFileNames(id)) try {
		await fsp.readFile(nodePath.join(rosterDir, name$1));
		return false;
	} catch (error) {
		if (!isEnoent(error)) return false;
	}
	return true;
}
/**
* Find overlay files only when this read proved the shared entry is gone.
*
* A successful directory listing plus a per-id ENOENT re-check is the only
* read-time signal. `unreadable` / `missing` listings, a file that was listed
* but failed to read or parse, and any non-ENOENT re-check keep every
* profile's overlay bytes. Explicit entry deletion still uses
* {@link deleteRouteOverlays}; this function is not that path.
*/
async function* orphanOverlayFiles(rosterDir, listing, presentIds, fsp = nodeFsPort, protectedIds) {
	if (listing !== "ok") return;
	const root = nodePath.join(rosterDir, PROFILE_ROUTES_DIR);
	let profiles;
	try {
		profiles = await fsp.readdir(root);
	} catch (error) {
		if (isEnoent(error) || isNotDir(error)) return;
		return;
	}
	for (const profile of profiles) {
		if (!isSafeProfileName(profile)) continue;
		const dir = overlayDirectory(rosterDir, profile);
		let names;
		try {
			names = await fsp.readdir(dir);
		} catch (error) {
			if (isEnoent(error) || isNotDir(error)) continue;
			continue;
		}
		for (const name$1 of names) {
			if (name$1.startsWith(".") || name$1.startsWith("_")) continue;
			const lower = name$1.toLowerCase();
			if (!lower.endsWith(".yaml") && !lower.endsWith(".yml")) continue;
			const id = lower.endsWith(".yaml") ? lower.slice(0, -5) : lower.slice(0, -4);
			if (validateEntryId(id)) continue;
			if (presentIds.has(id) || protectedIds?.has(id)) continue;
			if (!await sharedEntryConfirmedAbsent(rosterDir, id, fsp)) continue;
			yield nodePath.join(dir, name$1);
		}
	}
}
async function hasOrphanOverlays(rosterDir, listing, presentIds, fsp, protectedIds) {
	return !(await orphanOverlayFiles(rosterDir, listing, presentIds, fsp, protectedIds).next()).done;
}
async function deleteOrphanOverlays(rosterDir, listing, presentIds, fsp = nodeFsPort, protectedIds) {
	for await (const file of orphanOverlayFiles(rosterDir, listing, presentIds, fsp, protectedIds)) await unlinkWithRetry(file, fsp);
}

//#endregion
//#region src/model-policy.ts
const POLICY_KEY = "subagentModelSelectionPolicy";
function isModelId(value) {
	return typeof value === "string" && value.trim().length > 0;
}
function isPolicy(state) {
	if (!Array.isArray(state) || state.length === 0) return false;
	const seen = /* @__PURE__ */ new Set();
	for (const route of state) {
		if (typeof route !== "object" || route === null || Array.isArray(route) || Object.keys(route).length !== 2 || !Object.hasOwn(route, "provider") || !Object.hasOwn(route, "model")) return false;
		const { provider, model } = route;
		if (!isModelId(provider) || !isModelId(model)) return false;
		const key = JSON.stringify([provider, model]);
		if (seen.has(key)) return false;
		seen.add(key);
	}
	return true;
}
/** Enforce the official session policy for an explicit child model override. */
function assertSessionModelAllowed(ctx, parent, route) {
	const unavailable = () => /* @__PURE__ */ new Error("Cannot verify the official subagent model-selection policy for this session. Omit provider, model, and reasoning_effort to use the role's saved model.");
	const { provider, model } = route;
	if (!isModelId(provider) || !isModelId(model)) throw new Error("The child LLM provider and model must be non-empty.");
	const denied = `Child LLM route "${provider}/${model}" is not allowed for this session.${model.startsWith(`${provider}/`) ? ` Pass only the model ID without duplicating "${provider}/" unless the provider's own ID includes it.` : ""}`;
	let selection;
	try {
		selection = ctx.get("subagentModelSelection");
	} catch {
		throw unavailable();
	}
	if (selection !== void 0) {
		if (typeof selection?.allowedRoutes !== "function") throw unavailable();
		let policy$1;
		try {
			policy$1 = selection.allowedRoutes();
		} catch (error) {
			const detail = error instanceof Error && error.message ? ` ${error.message}` : "";
			throw new Error(`Cannot verify the official subagent model-selection settings for this session.${detail} Omit provider, model, and reasoning_effort to use the role's saved model.`);
		}
		if (policy$1 === void 0) {
			let current;
			try {
				if (typeof parent.model?.current === "function") current = parent.model.current();
				else {
					const requested = parent.session?.requestHeader?.()?.config;
					current = requested === void 0 ? parent.options : requested;
				}
			} catch {
				throw unavailable();
			}
			if (provider === current?.provider && model === current?.model) return;
			throw new Error(`${denied} While subagent model selection is disabled, explicit overrides are limited to the current parent model, or omit provider, model, and reasoning_effort to use the role's saved model.`);
		}
		if (!isPolicy(policy$1)) throw unavailable();
		if (!policy$1.some((allowed) => allowed.provider === provider && allowed.model === model)) throw new Error(`${denied} Omit provider, model, and reasoning_effort to use the role's saved model, or check list_subagent_models for authorized IDs.`);
		return;
	}
	if (!parent.session) throw unavailable();
	let policy;
	try {
		policy = ctx.get("sessionProjections")?.stateOf?.(parent.session, POLICY_KEY);
	} catch {
		throw unavailable();
	}
	if (policy === null) {
		const requested = parent.session.requestHeader?.()?.config;
		const current = requested === void 0 ? parent.options : requested;
		if (provider === current?.provider && model === current.model) return;
		throw new Error(`${denied} Explicit overrides are limited to the current parent model, or omit provider, model, and reasoning_effort to use the role's saved model. In the Subagent model selection page, select the allowed models, save, and start a new parent session.`);
	}
	if (!isPolicy(policy)) throw unavailable();
	if (!policy.some((allowed) => allowed.provider === provider && allowed.model === model)) throw new Error(`${denied} Omit provider, model, and reasoning_effort to use the role's saved model, or check list_subagent_models for authorized IDs (configure allowed models in Subagent model selection, save, and start a new parent session).`);
}

//#endregion
//#region src/dispatch.ts
function nativeHost(ctx) {
	const host = ctx.subagents;
	if (typeof host?.startActivation === "function" && typeof host.namesOf === "function" && typeof host.resolveName === "function" && typeof host.resolveMaxDepth === "function" && typeof host.getProvider === "function") return host;
}
function sameModelSelection(a, b) {
	return a.provider === b.provider && a.model === b.model && a.reasoningEffort === b.reasoningEffort;
}
async function startWithForkRoute(ctx, host, spec, route) {
	const { provider, model, reasoningEffort } = route;
	if (!spec.parent.id || !provider || !model) throw new Error("Cannot apply the selected model to this fork.");
	const childId = randomUUID();
	const lifetime = new AbortController();
	const signal = AbortSignal.any([spec.signal, lifetime.signal]);
	let finished = false;
	let applied = false;
	const detach = ctx.effect(function* () {
		yield ctx.on("agent/created", (event) => {
			const { agent } = event;
			if (agent.id !== childId) return;
			if (!("source" in event) || event.source !== "startup" || agent.session.header.parentSession !== spec.parent.id) throw new Error("The fork was not created under the expected parent.");
			const child = agent;
			if ("inheritedEventCount" in agent.session && agent.session.inheritedEventCount === 0) {
				const initial = child.model?.current?.();
				if (!initial || sameModelSelection(initial, route)) {
					applied = true;
					return;
				}
			}
			if (typeof child.model?.select !== "function") throw new Error("This host cannot select a model for a forked child.");
			child.model.select({
				provider,
				model,
				...reasoningEffort !== void 0 ? { reasoningEffort } : {}
			});
			applied = true;
		}, {
			global: true,
			prepend: true
		});
		yield () => {
			if (!finished) lifetime.abort();
		};
	}, "subagent-library: select fork model");
	try {
		const started = await host.startActivation({
			...spec,
			childId,
			signal
		});
		if (started.childId !== childId || !applied) {
			try {
				await started.dispose?.();
			} catch {}
			throw new Error("The fork transport did not confirm the requested launch model selection.");
		}
		return started;
	} finally {
		finished = true;
		await detach();
	}
}
const own = (record$1, id) => Object.hasOwn(record$1, id) ? record$1[id] : void 0;
function depthLimit(host, roleLimit) {
	const limit = host.resolveMaxDepth();
	if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("The host returned an invalid maxDepth.");
	return Math.min(limit, roleLimit ?? limit);
}
/** 0.3 providers set continuable; older local providers exposed prepareContinuable(). */
function supportsContinuableChildren(backend) {
	return backend.continuable === true || typeof backend.prepareContinuable === "function";
}
/** Availability knowable without a calling session, also used by the settings view. */
function roleUnavailable(ctx, lib, id, override) {
	if (validateEntryId(id)) return `entry id "${id}" is invalid (available: ${Object.keys(lib.view.entries).join(", ") || "none"}).${id.includes("/") ? " For group slots, pass group_id and slot separately." : ""}`;
	if (lib.raw.listing === "unreadable") return "The role directory is unreadable.";
	const broken = lib.raw.diagnostics.find((item) => item.severity === "error" && item.id === id);
	if (broken) return `Role "${id}" is unreadable: ${broken.message}`;
	const row = own(lib.view.entries, id);
	if (!row) return `subagent library has no entry "${id}" (available: ${Object.keys(lib.view.entries).join(", ") || "none"})`;
	if (!row.enabled) return `entry "${id}" is disabled`;
	if (row.entry.toolFilter !== void 0) return `This host cannot enforce a per-child toolFilter. Review and explicitly remove the saved toolFilter to enable "${id}".`;
	if (lib.notes[id] === "overlay-broken") return lib.overlayErrors[id] || "Invalid profile route.";
	if (lib.notes[id] === "profile-missing" && !override) return `Provider "${row.entry.provider}" is not registered in this profile. Edit the role route for "${lib.profile}".`;
	const host = nativeHost(ctx);
	if (!host) return "This host lacks the native named activations, member addressing, or delegation limits required for dispatch.";
	const transport = row.entry.subagentProvider ?? lib.subagentProvider;
	const backend = host.getProvider(transport);
	if (!backend) return `subagent transport provider "${transport}" is not registered`;
	if (!supportsContinuableChildren(backend)) return `Transport "${transport}" does not support continuable children.`;
	if (!backend.capabilities.depthLimit) return `Transport "${transport}" cannot enforce maxDepth.`;
	if ((override || Object.keys(pickRoute(row.entry)).length) && !backend.capabilities.agentOptions) return `Transport "${transport}" does not support agentOptions for this role.`;
	try {
		if (depthLimit(host, row.entry.maxDepth) === 0) return "maxDepth is 0. Child creation is disabled.";
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}
function groupById(lib, id) {
	if (validateEntryId(id)) throw new Error(`Invalid group_id "${id}". Use list_subagents({kind:"groups"}).`);
	const problem = lib.groupDiagnostics.find((d) => d.severity === "error" && (d.id === id || !d.id && d.file === "_groups"));
	if (problem) throw new Error(`Group "${id}" is unreadable: ${problem.message}`);
	const group = own(lib.groups, id);
	if (!group) throw new Error(`Unknown group_id "${id}". Use list_subagents({kind:"groups"}).`);
	return group;
}
function normalizeArguments(args, keys, required = []) {
	if (typeof args !== "object" || args === null || Array.isArray(args)) throw new Error("Expected an object with named arguments.");
	if (Object.hasOwn(args, "run_in_background")) throw new Error("Remove run_in_background. delegate now returns the native name immediately. Read the result through the host notification.");
	const extra = Object.keys(args).filter((key) => !keys.includes(key));
	if (extra.length) throw new Error(`Unknown arguments: ${extra.join(", ")}. Accepted: ${keys.join(", ")}.`);
	const normalized = Object.create(null);
	for (const [key, value] of Object.entries(args)) {
		if (!required.includes(key) && (value === void 0 || value === null || value === "")) continue;
		if (typeof value !== "string") throw new Error(`Argument "${key}" must be a string.`);
		normalized[key] = value;
	}
	return normalized;
}
function modelOverride(args) {
	const { provider, model, reasoning_effort } = args;
	if (provider === void 0 && model === void 0 && reasoning_effort === void 0) return void 0;
	const cleanProvider = provider?.trim();
	const cleanModel = model?.trim();
	if (!cleanProvider || !cleanModel) throw new Error("A model or reasoning_effort override requires both non-empty provider and model (call list_subagent_models if available to look up exact IDs), or omit provider, model, and reasoning_effort to use the role default.");
	const cleanEffort = reasoning_effort === void 0 ? void 0 : reasoning_effort.trim();
	if (reasoning_effort !== void 0 && !cleanEffort) throw new Error("Provide a non-empty reasoning_effort or omit it for the selected model default.");
	return {
		provider: cleanProvider,
		model: cleanModel,
		reasoningEffort: cleanEffort
	};
}
function childModelRoute(inherited, overrides = {}) {
	const provider = overrides.provider ?? inherited?.provider;
	const model = overrides.model ?? inherited?.model;
	const sameModel = provider === inherited?.provider && model === inherited?.model;
	return pickRoute({
		provider,
		model,
		reasoningEffort: Object.hasOwn(overrides, "reasoningEffort") ? overrides.reasoningEffort : sameModel ? inherited?.reasoningEffort : void 0
	});
}
async function preflight(ctx, host, entry, parent, signal, override) {
	signal.throwIfAborted();
	const maxDepth = depthLimit(host, entry.maxDepth);
	const depth = Math.max(parent.options?.subagentDepth ?? 0, parent.session?.header?.delegationDepth ?? 0);
	if (depth >= maxDepth) throw new Error(`Child depth ${depth + 1} exceeds maxDepth ${maxDepth}.`);
	const route = {
		...pickRoute(entry),
		...override
	};
	const options = {
		maxDepth,
		...Object.keys(route).length ? { agentOptions: route } : {}
	};
	if (route.provider !== void 0 || route.model !== void 0 || route.reasoningEffort !== void 0) {
		const requested = childModelRoute(parent.session?.requestHeader?.()?.config ?? parent.options, route);
		if (!requested.provider || !requested.model) throw new Error("Cannot resolve the saved child route without an effective provider and model.");
		const llm = ctx.get("llm");
		if (typeof llm?.resolveCallConfig !== "function") throw new Error("The host LLM service cannot validate the saved role route.");
		const resolved = await llm.resolveCallConfig(requested, signal);
		return {
			options,
			checked: {
				requested,
				display: pickRoute({
					provider: resolved?.provider ?? requested.provider,
					model: resolved?.model ?? requested.model,
					reasoningEffort: resolved?.reasoningEffort ?? requested.reasoningEffort
				})
			}
		};
	}
	return { options };
}
const SESSION_DEFAULT = "(session default)";
function registerLibraryTools(ctx, loadEffective, routeNoteText, getSettingsFailure) {
	const readLibrary = () => {
		const failure = getSettingsFailure();
		if (failure !== void 0) throw new Error(failure);
		return loadEffective();
	};
	async function catalog(args, parent, signal) {
		if (args.kind !== void 0 && args.kind !== "roles" && args.kind !== "groups") throw new Error("kind must be \"roles\" or \"groups\".");
		if (args.group_id !== void 0 && args.kind === "roles") throw new Error("group_id requires kind \"groups\" or no kind.");
		const lib = await readLibrary();
		const rows = [];
		const groups = args.group_id !== void 0 || args.kind === "groups";
		const reasons = /* @__PURE__ */ new Map();
		function configuredRoute(id, entry) {
			const routeNote = routeNoteText(lib, id);
			return {
				provider: entry.provider ?? SESSION_DEFAULT,
				model: entry.model ?? SESSION_DEFAULT,
				...entry.reasoningEffort ? { reasoningEffort: entry.reasoningEffort } : {},
				...routeNote ? { routeNote } : {}
			};
		}
		async function availability(id) {
			if (!reasons.has(id)) {
				let reason$1 = roleUnavailable(ctx, lib, id);
				if (!reason$1 && parent) try {
					await preflight(ctx, nativeHost(ctx), lib.view.entries[id].entry, parent, signal);
				} catch (error) {
					signal.throwIfAborted();
					reason$1 = error instanceof Error ? error.message : String(error);
				}
				reasons.set(id, reason$1);
			}
			const reason = reasons.get(id);
			return reason === void 0 ? { launchable: true } : {
				launchable: false,
				reason
			};
		}
		if (!groups) for (const [id, row] of Object.entries(lib.view.entries)) rows.push({
			id,
			description: row.entry.description,
			...configuredRoute(id, row.entry),
			...!row.enabled ? { enabled: false } : {},
			...await availability(id)
		});
		else if (args.group_id === void 0) for (const [id, group] of Object.entries(lib.groups)) rows.push({
			id,
			...group.name ? { name: group.name } : {},
			description: group.description,
			enabled: group.enabled !== false,
			memberCount: group.members.length
		});
		else {
			const group = groupById(lib, args.group_id);
			const members = [];
			for (const member of group.members) {
				const role = own(lib.view.entries, member.role);
				members.push({
					...member,
					...role ? configuredRoute(member.role, role.entry) : {},
					...group.enabled === false ? {
						launchable: false,
						reason: "Group is disabled."
					} : await availability(member.role)
				});
			}
			return [{
				id: args.group_id,
				...group.name ? { name: group.name } : {},
				description: group.description,
				enabled: group.enabled !== false,
				...group.instructions ? { instructions: group.instructions } : {},
				members
			}];
		}
		const diagnostics = (groups ? lib.groupDiagnostics : lib.view.diagnostics).filter((d) => d.severity !== "info").map((d) => `${d.severity}${d.id ? ` [${d.id}]` : ""}: ${d.message}`);
		if (diagnostics.length) rows.push({ diagnostics });
		return rows;
	}
	ctx.tools.register({
		name: "list_subagents",
		description: "List saved subagent roles or groups (with descriptions, configured models/efforts, and availability). Call before delegating to find a matching role or inspect group_id slots.",
		parameters: {
			type: "object",
			properties: {
				kind: {
					type: "string",
					enum: ["roles", "groups"],
					description: "Omit for roles. Use groups to browse saved groups."
				},
				group_id: {
					type: "string",
					description: "Inspect one group. Implies groups."
				}
			}
		},
		output: {
			schema: {
				type: "array",
				items: {}
			},
			render: (_args, rows) => [{
				type: "text",
				text: JSON.stringify(rows)
			}]
		},
		isConcurrencySafe: () => true,
		async execute(args, exec) {
			return catalog(normalizeArguments(args, ["kind", "group_id"]), exec.agent, exec.signal);
		}
	});
	ctx.tools.register({
		name: "delegate",
		description: "Start a saved role (by library_id) or group member (by group_id and exact slot). Prefer saved roles/groups over ad-hoc subagent tools when one fits. For independent tasks, issue separate delegate calls in the same response and address each member by its returned name. Omit provider, model, and reasoning_effort to use the role’s saved model and effort; pass an authorized provider and model pair only when overriding for this call.",
		parameters: {
			type: "object",
			required: ["prompt"],
			properties: {
				library_id: {
					type: "string",
					description: "Role ID for a direct start. Omit when selecting a group slot."
				},
				group_id: {
					type: "string",
					description: "Group containing the selected slot. Requires slot."
				},
				slot: {
					type: "string",
					description: "One exact slot key in group_id. Its saved assignment is included."
				},
				prompt: {
					type: "string",
					description: "Task and context for this member."
				},
				description: {
					type: "string",
					description: "Optional short display label."
				},
				provider: {
					type: "string",
					description: "LLM provider ID for an explicit override; must be paired with model. Call list_subagent_models if available to check exact authorized IDs, or omit to use the role default."
				},
				model: {
					type: "string",
					description: "Exact model ID for an explicit override; must be paired with provider, or omit to use the role default."
				},
				reasoning_effort: {
					type: "string",
					description: "Effort for an explicit override; requires both provider and model. Omit all three model fields to use the role’s saved default."
				}
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				required: [
					"kind",
					"library_id",
					"name",
					"subagentId"
				],
				properties: {
					kind: { type: "string" },
					library_id: { type: "string" },
					name: { type: "string" },
					subagentId: { type: "string" },
					group_id: { type: "string" },
					slot: { type: "string" },
					routeNote: { type: "string" },
					provider: { type: "string" },
					model: { type: "string" },
					reasoningEffort: { type: "string" }
				}
			},
			render: (_args, receipt) => [{
				type: "text",
				text: JSON.stringify(receipt)
			}]
		},
		isConcurrencySafe: () => true,
		async execute(args, exec) {
			const input = normalizeArguments(args, [
				"library_id",
				"group_id",
				"slot",
				"prompt",
				"description",
				"provider",
				"model",
				"reasoning_effort"
			], ["prompt"]);
			const prompt = input.prompt;
			if (!prompt?.trim()) throw new Error("Provide a non-empty prompt for this member.");
			const grouped = input.group_id !== void 0 && input.slot !== void 0 && input.library_id === void 0;
			if (!(input.library_id !== void 0 && input.group_id === void 0 && input.slot === void 0) && !grouped) {
				if (input.group_id !== void 0 && input.slot === void 0 && input.library_id === void 0) {
					const group$1 = groupById(await readLibrary(), input.group_id);
					throw new Error(`Group "${input.group_id}" requires exactly one slot. Available: ${group$1.members.map((member) => member.slot).join(", ")}.`);
				}
				throw new Error("Specify either library_id alone or group_id with exactly one slot (group_id + slot already selects the role).");
			}
			if (!exec.agent) throw new Error("delegate requires a calling agent.");
			const override = modelOverride(input);
			const lib = await readLibrary();
			let id = input.library_id;
			let group;
			let assignment;
			if (grouped) {
				group = groupById(lib, input.group_id);
				if (group.enabled === false) throw new Error(`Group "${input.group_id}" is disabled.`);
				const member = group.members.find((m) => m.slot === input.slot);
				if (!member) throw new Error(`Unknown slot "${input.slot}" in "${input.group_id}". Available: ${group.members.map((m) => m.slot).join(", ")}.`);
				id = member.role;
				assignment = member.assignment;
			}
			const library_id = id;
			const target = grouped ? `${input.group_id}/${input.slot} (${library_id})` : library_id;
			const unavailable = roleUnavailable(ctx, lib, library_id, override);
			if (unavailable) throw new Error(`delegate "${target}": ${unavailable}`);
			const entry = lib.view.entries[library_id].entry;
			const routeNote = override ? void 0 : routeNoteText(lib, library_id);
			const sections = [
				entry.persona && `Role persona:\n${entry.persona}`,
				group?.instructions && `Group instructions:\n${group.instructions}`,
				assignment && `Slot assignment:\n${assignment}`
			].filter(Boolean);
			const text = sections.length ? [...sections, `Task:\n${prompt}`].join("\n\n") : prompt;
			const parent = exec.agent;
			const host = nativeHost(ctx);
			const provider = entry.subagentProvider ?? lib.subagentProvider;
			const transport = host.getProvider(provider);
			try {
				if (override) assertSessionModelAllowed(ctx, parent, override);
				const { options, checked } = await preflight(ctx, host, entry, parent, exec.signal, override);
				exec.signal.throwIfAborted();
				if (host.getProvider(provider) !== transport) throw new Error("Transport changed during route validation. Retry the selected member.");
				if (override) assertSessionModelAllowed(ctx, parent, override);
				const header = parent.session?.requestHeader?.();
				const live = childModelRoute(header?.config ?? parent.options, options.agentOptions);
				const launch = checked && sameModelSelection(checked.requested, live) ? checked.display : live;
				const badge = launch.model ? ` [${[launch.model, launch.reasoningEffort].filter(Boolean).join(" · ")}]` : "";
				const description = input.description?.replace(/\s+/g, " ").trim().slice(0, 120);
				const label = `${grouped ? `${input.group_id}/${input.slot}` : library_id}${badge}${description ? ` · ${description}` : ""}`;
				const spec = {
					parent,
					signal: exec.signal,
					provider,
					label,
					delivery: "parent",
					prompt: [{
						type: "text",
						text
					}],
					...options
				};
				const forkRoute = !checked && header?.adapterDefaults?.reasoningEffort ? {
					...live,
					reasoningEffort: void 0
				} : live;
				const started = transport?.inheritsParentContext && (checked || live.provider && live.model) ? await startWithForkRoute(ctx, host, spec, forkRoute) : await host.startActivation(spec);
				if (!started.name || !started.childId) throw new Error("Missing native receipt. Check list_agents for this label before retrying.");
				return {
					kind: "activation",
					library_id,
					...grouped ? {
						group_id: input.group_id,
						slot: input.slot
					} : {},
					name: started.name,
					subagentId: started.childId,
					...launch,
					...routeNote ? { routeNote } : {}
				};
			} catch (error) {
				exec.signal.throwIfAborted();
				throw new Error(`delegate "${target}": ${error instanceof Error ? error.message : String(error)}`, { cause: error });
			}
		}
	});
	const promptSvc = ctx.systemPrompt;
	const toolVisible = (name$1, context) => ctx.tools.get(name$1, context.scope, context.toolSet) !== void 0;
	const sectionOrder = (promptSvc.getSectionOrder?.("TOOL_SUBAGENT") ?? 116.5) + 10;
	promptSvc.section({
		name: "subagent-library",
		order: sectionOrder,
		text: (context) => !toolVisible("list_subagents", context) || !toolVisible("delegate", context) ? "" : "Before delegating work, call `list_subagents` to check saved roles and groups, and prefer `delegate` over ad-hoc `subagent` or `subagent_fork` tools whenever a saved role or group fits (or when the user names one). Saved roles already configure their own persona, model, and reasoning effort — omit `provider`, `model`, and `reasoning_effort` on `delegate` unless overriding them for this call. Any explicit model or `reasoning_effort` override (on `delegate` or native subagent tools) requires non-empty `provider` and `model` together; call `list_subagent_models` (if available) first to look up exact authorized IDs instead of guessing. Independent `delegate` calls can run in parallel in the same turn."
	});
	promptSvc.context?.({
		name: "subagent-library:depth",
		order: promptSvc.getContextOrder?.("SUBAGENT_DELEGATION") ?? 100,
		text: (context) => {
			if (!context.agent || !toolVisible("delegate", context)) return "";
			const host = nativeHost(ctx);
			if (!host) return "";
			let maxDepth;
			try {
				maxDepth = depthLimit(host);
			} catch {
				return "";
			}
			const agent = context.agent;
			const depth = Math.max(agent.options?.subagentDepth ?? 0, agent.session?.header?.delegationDepth ?? 0);
			if (depth < maxDepth) return "";
			return `Delegation depth for \`delegate\`: current ${depth}, maximum ${maxDepth}, remaining levels 0. Do not call \`delegate\` at this depth; carry out the work directly.`;
		}
	});
	const registerCommand = (commands) => commands.register({
		name: "subagent",
		description: "Browse saved roles, groups and group slots.",
		input: { hint: "roles | groups [group-id]" },
		handler: async (invocation) => {
			const [kind = "roles", group_id, extra] = invocation.rawInput.trim().split(/\s+/).filter(Boolean);
			if (extra || kind !== "roles" && kind !== "groups" || group_id && kind !== "groups") return {
				kind: "error",
				text: "用法：/subagent roles 或 /subagent groups [group-id]"
			};
			try {
				return {
					kind: "success",
					text: formatCatalog(await catalog({
						kind,
						group_id
					}, invocation.agent, invocation.signal), kind, group_id).join("\n")
				};
			} catch (error) {
				return {
					kind: "error",
					text: error instanceof Error ? error.message : String(error)
				};
			}
		}
	});
	ctx.inject(["commands"], (cctx) => {
		const commands = cctx.commands;
		if (!commands) return;
		const dispose = registerCommand(commands);
		if (typeof dispose === "function") cctx.effect(() => () => {
			dispose();
		}, "subagent-library: command");
	});
}
function formatConfiguredRoute(row) {
	if (!row.model) return "";
	const model = row.model === SESSION_DEFAULT ? "跟随主会话模型" : row.model;
	return `${row.provider && row.provider !== SESSION_DEFAULT ? `${row.provider}/` : ""}${model}${row.reasoningEffort ? ` · ${row.reasoningEffort}` : ""}`;
}
/** Render the same on-demand catalog for the command palette. */
function formatCatalog(rows, kind, groupId) {
	const title = groupId ? `编队 ${groupId}` : kind === "groups" ? "编队目录" : "角色名册";
	const lines = [title];
	if (!rows.length) return [`${title}为空。`];
	for (const value of rows) {
		if (!value || typeof value !== "object" || Array.isArray(value)) continue;
		if (Array.isArray(value.diagnostics)) {
			for (const message of value.diagnostics) lines.push(`! ${message}`);
			continue;
		}
		if (value.id !== groupId) {
			const label = value.name ? `${value.id}（${value.name}）` : value.id;
			const status = value.reason ? ` · 不可派遣：${value.reason}` : value.enabled === false ? " · 已停用" : "";
			const detail = kind === "groups" ? `${value.memberCount} 名成员` : formatConfiguredRoute(value);
			lines.push(`${label} · ${value.description}（${detail}）${status}`);
			if (value.routeNote) lines.push(`  ${value.routeNote}`);
			continue;
		}
		lines.push(`${value.name ? `${value.name} · ` : ""}${value.description}${value.enabled === false ? " · 已停用" : ""}`);
		if (value.instructions) lines.push(`编队说明：${value.instructions}`);
		if (Array.isArray(value.members)) for (const member of value.members) {
			if (!member || typeof member !== "object" || Array.isArray(member)) continue;
			lines.push([
				`${member.slot} → ${member.role}`,
				formatConfiguredRoute(member),
				member.assignment,
				member.launchable ? "可派遣" : `不可派遣：${member.reason}`
			].filter(Boolean).join(" · "));
		}
	}
	return lines;
}

//#endregion
//#region src/settings-access.ts
/** New routers supply the admitted peer. Older ones delegate admission to Connection. */
function settingsAccessStatus(ctx, req, peer) {
	try {
		if (peer === void 0) {
			const admission = ctx.get("connection")?.admit(req);
			if (!admission) return 503;
			if ("rejection" in admission) return admission.rejection === 401 || admission.rejection === 403 ? admission.rejection : 503;
			peer = admission.peer;
		}
		if (peer?.signal?.aborted) return 401;
		const kind = peer?.principal?.kind;
		if (typeof kind !== "string" || !kind) return 503;
		return kind === "owner" ? 200 : 403;
	} catch {
		return 503;
	}
}

//#endregion
//#region src/index.ts
const name = "subagent-library";
const inject = [
	"subagents",
	"tools",
	"systemPrompt"
];
const Config = z.object({
	subagentProvider: z.string().default("spawn"),
	entriesDir: z.string(),
	entries: z.dict(EntrySchema).default({})
});
function apply(ctx, config) {
	const SETTINGS_NS = "subagent-library";
	let configEditorHost;
	let settings;
	/** Non-null when the settings seam could not initialize (e.g. a hand-edited
	*  stored section fails the Config schema on the legacy register path).
	*  Failures surface through every consumer instead of leaving the library
	*  silently degraded. */
	let settingsFailure;
	ctx.inject(["settings"], (sctx) => {
		/** Structural view covering both host generations (type deps stay pinned
		*  to 0.1.0-rc.6, so nothing here can rely on their static types). */
		const svc = sctx.settings;
		if (typeof svc?.register === "function") {
			try {
				const scope = svc.register(SETTINGS_NS, Config, { base: config });
				const legacyRaw = () => {
					try {
						return (svc.describe?.().find((candidate) => String(candidate.ns) === SETTINGS_NS))?.user ?? void 0;
					} catch {
						return;
					}
				};
				settings = {
					readConfig: () => scope.get(),
					legacyUserEntries: () => legacyRaw()?.entries,
					unsetEntries: async (ids) => {
						if (ids.length === 0) return "done";
						if (typeof svc.mutate !== "function") return "no-settings";
						if (svc.writable === false) return "skipped-readonly";
						await svc.mutate(SETTINGS_NS, ids.map((id) => ({
							op: "unset",
							path: ["entries", id]
						})));
						return "done";
					},
					isWritable: () => svc.writable !== false
				};
				settingsFailure = void 0;
				sctx.effect(() => () => {
					settings = void 0;
					settingsFailure = void 0;
				});
			} catch (error) {
				settingsFailure = `subagent-library 设置段注册失败：${String(error)}。请检查存储的 subagent-library 配置段（常见：description 缺失、entries 写成数组、YAML 布尔/字符串误写）。`;
				sctx.effect(() => () => {
					settingsFailure = void 0;
				});
			}
			return;
		}
		if (typeof svc?.register !== "function") {
			/** Resolved schema defaults, computed once. Used to RESTORE effective
			*  defaults in the apply()-closure when a raw patch `next` drops keys —
			*  the ConfigEditor raw layer does NOT carry schema defaults
			*  (e.g. `subagentProvider: 'spawn'`), and a wholesale overwrite of the
			*  resolved config with raw values silently removed them, breaking
			*  delegation with "provider not registered"
			*  (SUB-COMPAT-017-004). Defaults are restored in the closure ONLY —
			*  never written back into the raw patch. */
			let schemaDefaultsCache;
			const schemaDefaults = () => {
				if (schemaDefaultsCache === void 0) try {
					schemaDefaultsCache = Config({});
				} catch {
					schemaDefaultsCache = {
						subagentProvider: "spawn",
						entries: {}
					};
				}
				const cached = schemaDefaultsCache;
				return {
					...cached,
					entries: { ...cached["entries"] ?? {} }
				};
			};
			/** Reflect a reconciled RAW config into the apply()-closure, re-resolving
			*  schema defaults for keys the raw layer dropped. The Loader reconcile
			*  may restart this plugin asynchronously, but the in-flight HTTP
			*  response and later reads must not lose defaults in the meantime. */
			const applyReconciled = (next) => {
				const target = config;
				const defaults = schemaDefaults();
				const keys = new Set([
					...Object.keys(defaults),
					...Object.keys(target),
					...Object.keys(next)
				]);
				for (const key of keys) {
					if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
					if (Object.hasOwn(next, key)) target[key] = next[key];
					else if (defaults[key] !== void 0) target[key] = defaults[key];
					else if (key in target) delete target[key];
				}
			};
			settings = {
				readConfig: () => config,
				legacyUserEntries: () => config.entries ?? void 0,
				unsetEntries: async (ids) => {
					if (ids.length === 0) return "done";
					const editor = configEditorHost;
					if (editor === void 0) return "no-settings";
					if (svc.writable === false) return "skipped-readonly";
					const entry = editor.entries?.().find((row) => {
						const id = row.options?.id ?? row.id;
						return String(id ?? "") === SETTINGS_NS;
					});
					if (entry === void 0) return "no-settings";
					let applied;
					await editor.edit(entry, (current) => {
						const patchEntries = typeof current["entries"] === "object" && current["entries"] !== null ? { ...current["entries"] } : {};
						const merged = {
							...config.entries ?? {},
							...patchEntries
						};
						let changed = false;
						for (const id of ids) if (Object.hasOwn(merged, id)) {
							delete merged[id];
							changed = true;
						}
						const next = changed ? {
							...current,
							entries: merged
						} : { ...current };
						applied = next;
						return next;
					});
					if (applied !== void 0) applyReconciled(applied);
					return "done";
				},
				isWritable: () => svc.writable !== false
			};
			settingsFailure = void 0;
			sctx.effect(() => () => {
				settings = void 0;
				settingsFailure = void 0;
			});
			return;
		}
	});
	ctx.inject(["settings", "configEditor"], (ectx) => {
		const editor = ectx.configEditor;
		if (editor !== void 0) {
			configEditorHost = editor;
			ectx.effect(() => () => {
				if (configEditorHost === editor) configEditorHost = void 0;
			});
		}
	});
	/** Library entries restricted to schema-consistent ids: a hand-written key
	*  like `k3_reviewer` passes z.dict (any string key) but can never be
	*  delegated or deleted, so it is filtered out of every view. */
	const filterEntries = (raw) => Object.fromEntries(Object.entries(raw ?? {}).filter(([id]) => ENTRY_ID.test(id)));
	const resolveConfig = () => {
		const base = settings?.readConfig() ?? config;
		return {
			...base,
			entries: filterEntries(base.entries)
		};
	};
	const fsPort = () => ctx[kFsPort] ?? nodeFsPort;
	let migratedDir;
	let migrationFailure;
	/** Seed missing files once per directory, retaining the legacy settings.
	* Retry a partial migration on the next maintenance read. */
	const ensureMigrated = async (dir, cfg) => {
		const legacy = cfg.entries ?? {};
		if (Object.keys(legacy).length === 0) return;
		if (migratedDir === dir) return;
		try {
			const result = await migrateLegacyEntries({
				dir,
				legacy,
				fs: fsPort()
			});
			if (result.diagnostics.length === 0) {
				migratedDir = dir;
				migrationFailure = void 0;
			} else migrationFailure = `${result.diagnostics.map((item) => item.message).join("；")}（修复后将自动重试）`;
		} catch (error) {
			migrationFailure = `${String(error)}——下次使用名册时自动重试；重启 dsh web 亦可立即重试`;
		}
	};
	/** Fresh roster view for every consumer (tools, command, settings API):
	*  no cache — tens of small files read in milliseconds, and the cache layer
	*  is exactly where mtime/case/rename bugs live (v0.3.0 design review). */
	const loadLibrary = async (maintain, cfg, dir) => {
		if (settingsFailure !== void 0) throw new Error(settingsFailure);
		if (maintain) await ensureMigrated(dir, cfg);
		const view = await loadRoster({
			dir,
			legacy: cfg.entries,
			fs: fsPort()
		});
		if (migrationFailure !== void 0) view.diagnostics.unshift({
			severity: "warning",
			message: `旧条目自动迁移未完成：${migrationFailure}`
		});
		return {
			subagentProvider: cfg.subagentProvider,
			view
		};
	};
	/** Launcher-owned profile. Absent hosts keep the shared-file route. An
	*  unsafe name is still a profile — it must not silently write its route
	*  into the shared roster. */
	const currentProfile = () => {
		const profile = ctx.get("profileContext");
		if (profile == null) return { kind: "absent" };
		const name$1 = profile.name;
		if (typeof name$1 !== "string" || name$1 === "") return {
			kind: "unsafe",
			name: "",
			reason: "宿主提供的 profile 缺少名称，无法保存该配置的模型设置。"
		};
		const reason = profilePathProblem(name$1);
		return reason === void 0 ? {
			kind: "ready",
			name: name$1
		} : {
			kind: "unsafe",
			name: name$1,
			reason
		};
	};
	const currentDshHome = () => {
		const home = ctx.get("profileContext")?.home;
		return typeof home === "string" && home.trim() !== "" ? home.trim() : void 0;
	};
	const entriesDirOf = (entriesDir) => resolveEntriesDir(entriesDir, void 0, currentDshHome());
	/** Provider ids registered in THIS process. Undefined when the host has no
	*  `llm` service — a missing list must not be treated as "no providers",
	*  or every shared route would be dropped. */
	const registeredProviderIds = () => {
		const llm = ctx.get("llm");
		if (typeof llm?.listProviders !== "function") return void 0;
		try {
			const ids = llm.listProviders().map((item) => item?.id).filter((id) => typeof id === "string" && id !== "");
			return new Set(ids);
		} catch {
			return;
		}
	};
	/** Only the directory lock owner may migrate or clean up overlays. */
	const readEffective = async (maintain, cfg, dir) => {
		const lib = await loadLibrary(maintain, cfg, dir);
		const { groups, groupDiagnostics, groupRevision } = await loadGroups(lib.view.dir, fsPort());
		const sharedHash = createHash("sha256").update(JSON.stringify([
			dir,
			lib.view.hash,
			lib.view.fileRevision,
			groupRevision
		])).digest("hex").slice(0, 16);
		const state = currentProfile();
		if (state.kind === "absent") return {
			...lib,
			groups,
			groupDiagnostics,
			raw: lib.view,
			view: {
				...lib.view,
				hash: sharedHash
			},
			notes: {},
			ignoredProviders: {},
			overlayErrors: {},
			overlayTexts: {}
		};
		const registered = registeredProviderIds();
		const notes = Object.create(null);
		const ignoredProviders = Object.create(null);
		const overlayErrors = Object.create(null);
		const overlayTexts = Object.create(null);
		const entries = Object.create(null);
		const diagnostics = [...lib.view.diagnostics];
		let staleProfileOverlay = false;
		if (state.kind === "unsafe") diagnostics.unshift({
			severity: "error",
			message: `${state.reason}。本 profile 不会把模型路由写进共享名册；未注册的共享 provider 仍不会被调用。`
		});
		else if (maintain) {
			const legacyIds = new Set(Object.keys(cfg.entries ?? {}).filter((id) => !validateEntryId(id)));
			await deleteOrphanOverlays(lib.view.dir, lib.view.listing, lib.view.presentIds, fsPort(), legacyIds);
		}
		for (const [id, row] of Object.entries(lib.view.entries)) {
			let overlay = void 0;
			if (state.kind === "ready") {
				const read = await readRouteOverlay(lib.view.dir, state.name, id, fsPort());
				if (!read.ok) {
					notes[id] = "overlay-broken";
					overlayErrors[id] = read.message;
					if (read.text !== void 0) overlayTexts[id] = read.text;
					entries[id] = {
						...row,
						entry: stripRoute(row.entry)
					};
					diagnostics.push({
						severity: "error",
						id,
						message: read.message
					});
					continue;
				}
				if (read.overlay !== void 0 && read.boundHash !== void 0 && read.boundHash !== routeBinding(row.entry)) {
					const readable = row.source === "file" && !lib.view.diagnostics.some((d) => d.id === id && d.severity === "error");
					if (readable) staleProfileOverlay = true;
					if (maintain && readable) await deleteProfileOverlay(lib.view.dir, state.name, id, fsPort());
					else if (read.text !== void 0) overlayTexts[id] = read.text;
					diagnostics.push({
						severity: "warning",
						id,
						message: `profile "${state.name}" 的路由覆盖已失效（共享名册路由已变），已忽略。`
					});
				} else {
					overlay = read.overlay;
					if (read.text !== void 0 && read.overlay !== void 0) overlayTexts[id] = read.text;
				}
			}
			const resolved = resolveEffectiveEntry(row.entry, overlay, registered);
			notes[id] = resolved.note;
			entries[id] = {
				...row,
				entry: resolved.entry
			};
			if (resolved.note === "foreign-ignored" && row.entry.provider !== void 0) ignoredProviders[id] = row.entry.provider;
		}
		const hash = hashProfileView(sharedHash, state.name, Object.fromEntries(Object.keys(entries).map((id) => [id, JSON.stringify([
			notes[id],
			overlayTexts[id],
			overlayErrors[id]
		])])));
		return {
			groups,
			groupDiagnostics,
			subagentProvider: lib.subagentProvider,
			raw: lib.view,
			view: {
				...lib.view,
				entries,
				diagnostics,
				hash
			},
			...state.kind === "ready" ? { profile: state.name } : {
				profile: state.name,
				profileProblem: state.reason
			},
			notes,
			ignoredProviders,
			overlayErrors,
			overlayTexts,
			staleProfileOverlay,
			...registered === void 0 ? {} : { registeredProviders: [...registered] }
		};
	};
	const loadEffective = async () => {
		const config$1 = resolveConfig();
		const dir = entriesDirOf(config$1.entriesDir);
		const opened = await readEffective(false, config$1, dir);
		const { listing, presentIds } = opened.raw;
		const legacy = Object.keys(config$1.entries ?? {}).filter((id) => !validateEntryId(id));
		const legacyIds = new Set(legacy);
		let needsMaintenance = opened.staleProfileOverlay === true;
		if (dir !== migratedDir && listing !== "unreadable") {
			if (legacy.length) if (legacy.some((id) => !presentIds.has(id)) || migrationFailure !== void 0) needsMaintenance = true;
			else migratedDir = dir;
		}
		if (!needsMaintenance && opened.profile !== void 0 && !opened.profileProblem) needsMaintenance = await hasOrphanOverlays(dir, listing, presentIds, fsPort(), legacyIds);
		if (!needsMaintenance) return opened;
		let unlock;
		try {
			unlock = await lockRoster(dir, fsPort(), 0);
		} catch {
			return opened;
		}
		let result = opened;
		try {
			const latest = resolveConfig();
			if (entriesDirOf(latest.entriesDir) === dir) result = await readEffective(true, latest, dir);
		} catch {
			return opened;
		} finally {
			await unlock().catch(() => {});
		}
		return result;
	};
	const routeNoteText = (lib, id) => {
		const note = lib.notes[id];
		const profile = lib.profile ?? "this profile";
		if (note === "foreign-ignored") return `provider "${lib.ignoredProviders[id] ?? "?"}" is not registered in profile "${profile}"; this call uses the session model`;
		if (note === "profile") return `route is pinned to profile "${profile}"`;
		if (note === "inherit") return `profile "${profile}" inherits the session model`;
		if (note === "profile-missing") return `profile "${profile}" route provider is not registered in this profile`;
		if (note === "overlay-broken") return lib.overlayErrors[id];
	};
	const MAX_BODY_BYTES = 1 << 20;
	const readJsonBody = async (req) => {
		const chunks = [];
		let size = 0;
		try {
			for await (const chunk of req) {
				const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
				size += buffer.length;
				if (size > MAX_BODY_BYTES) return {
					ok: false,
					error: "too-large"
				};
				chunks.push(buffer);
			}
		} catch {
			return {
				ok: false,
				error: "bad-json"
			};
		}
		if (chunks.length === 0) return {
			ok: true,
			body: {}
		};
		try {
			const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
			return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? {
				ok: true,
				body: parsed
			} : {
				ok: false,
				error: "bad-json"
			};
		} catch {
			return {
				ok: false,
				error: "bad-json"
			};
		}
	};
	const sendJson = (res, status, value) => {
		const body = JSON.stringify(value);
		res.writeHead(status, {
			"content-type": "application/json; charset=utf-8",
			"content-length": Buffer.byteLength(body),
			"cache-control": "no-store"
		});
		res.end(body);
	};
	const isLoopbackHost = (hostname$1) => {
		const lower = hostname$1.toLowerCase();
		return lower === "127.0.0.1" || lower === "localhost" || lower === "::1" || lower === "[::1]";
	};
	const guardWrite = (req, res) => {
		if ((req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() !== "application/json") {
			sendJson(res, 415, {
				ok: false,
				error: "content-type-json-required"
			});
			return false;
		}
		const origin = req.headers.origin;
		if (origin !== void 0) {
			let originUrl;
			if (!origin.endsWith("/")) try {
				const parsed = new URL(origin);
				if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.username === "" && parsed.password === "" && parsed.pathname === "/" && parsed.search === "" && parsed.hash === "") originUrl = parsed;
			} catch {
				originUrl = void 0;
			}
			let hostUrl;
			const rawHost = req.headers.host?.trim() ?? "";
			if (originUrl !== void 0 && rawHost !== "" && !/[\s/@?#]/.test(rawHost)) try {
				const parsed = new URL(`${originUrl.protocol}//${rawHost}`);
				if (parsed.username === "" && parsed.password === "" && parsed.pathname === "/" && parsed.search === "" && parsed.hash === "") hostUrl = parsed;
			} catch {
				hostUrl = void 0;
			}
			const sameOrigin = originUrl !== void 0 && hostUrl !== void 0 && originUrl.host.toLowerCase() === hostUrl.host.toLowerCase();
			const loopback = originUrl !== void 0 && hostUrl !== void 0 && isLoopbackHost(originUrl.hostname) && isLoopbackHost(hostUrl.hostname);
			if (!sameOrigin && !loopback) {
				sendJson(res, 403, {
					ok: false,
					error: "cross-origin-forbidden"
				});
				return false;
			}
		}
		return true;
	};
	/** Wire shape of one roster row for the settings editor: the stored entry
	*  plus the enabled flag when false and a `source` marker for legacy rows. */
	const availability = (reason) => reason ? {
		launchable: false,
		reason
	} : { launchable: true };
	/** Legacy settings entries currently shadowed by a roster file — the safe
	*  one-click cleanup set for the 0.2→0.3 transition (a legacy row WITHOUT a
	*  file is still serving and must survive). */
	const legacyShadowedIds = (view) => {
		const raw = settings?.legacyUserEntries();
		if (raw === void 0) return [];
		return Object.keys(raw).filter((id) => ENTRY_ID.test(id) && view.entries[id]?.source === "file");
	};
	const profileRouteWarnings = (lib) => {
		if (lib.profile === void 0) return [];
		return Object.entries(lib.ignoredProviders).map(([id, provider]) => ({
			severity: "warning",
			id,
			message: `共享名册路由 provider "${provider}" 未在当前 profile "${lib.profile}" 注册，调用将改用本会话模型。在此填写的 Provider/模型只保存到这个 profile。`
		}));
	};
	const wireView = (lib, legacySkipWarning = false, extraWarnings = []) => {
		const reasons = /* @__PURE__ */ new Map();
		const reasonFor = (id) => {
			if (!reasons.has(id)) reasons.set(id, roleUnavailable(ctx, lib, id));
			return reasons.get(id);
		};
		const diagnostics = [
			...extraWarnings.map((message) => ({
				severity: "warning",
				message
			})),
			...legacySkipWarning ? [{
				severity: "warning",
				message: "设置服务只读：settings 中的旧副本未能同步移除，被删条目可能以旧副本复活"
			}] : [],
			...profileRouteWarnings(lib),
			...lib.view.diagnostics,
			...lib.groupDiagnostics
		];
		return {
			ok: true,
			writable: true,
			dir: lib.view.dir,
			hash: lib.view.hash,
			...lib.profile !== void 0 ? { profile: lib.profile } : {},
			...lib.profileProblem && { routeWriteProblem: lib.profileProblem },
			entries: Object.fromEntries(Object.entries(lib.view.entries).map(([id, row]) => [id, {
				...row.entry,
				...row.enabled ? {} : { enabled: false },
				...row.source === "legacy" && { source: "legacy" },
				...lib.notes[id] && lib.notes[id] !== "shared" && { routeNote: lib.notes[id] },
				...availability(reasonFor(id))
			}])),
			sharedEntries: Object.fromEntries(Object.entries(lib.raw.entries).map(([id, row]) => [id, {
				...row.entry,
				...row.enabled ? {} : { enabled: false }
			}])),
			groups: Object.fromEntries(Object.entries(lib.groups).map(([id, group]) => [id, {
				...group,
				members: group.members.map((member) => ({
					...member,
					...availability(group.enabled === false ? `编队 "${id}" 已停用` : reasonFor(member.role))
				}))
			}])),
			groupDiagnostics: lib.groupDiagnostics,
			roleUsages: roleUsages(lib.groups),
			diagnostics,
			legacyCount: legacyShadowedIds(lib.view).length
		};
	};
	ctx.inject(["webServer"], (wctx) => {
		const web = wctx.webServer;
		/** Best-effort removal of legacy-only settings entries (the file half is
		*  already gone). No expectedRevision: last-write-wins — a racing settings
		*  writer must not fail a delete that mostly succeeded. Returns whether
		*  the unset actually ran, so a read-only settings service can be surfaced
		*  instead of a silent false success (red team A7 / k3 #4). */
		const unsetLegacy = async (ids) => {
			if (ids.length === 0) return "done";
			return settings?.unsetEntries(ids) ?? "no-settings";
		};
		class WriteProblem extends Error {
			constructor(status, code, message, details = {}) {
				super(message);
				this.status = status;
				this.code = code;
				this.details = details;
			}
		}
		const applyWrite = async (body, opened) => {
			const current = opened.raw;
			const fs = fsPort();
			const op = body.op;
			const id = typeof body.id === "string" ? body.id : "";
			const warnings = [];
			const unreadable = (diagnostics) => new WriteProblem(503, "references-unreadable", "引用或角色无法完整读取，请修复后重试。", { diagnostics });
			const checkDeletion = (ids) => {
				if (!ids.length) return;
				if (opened.groupDiagnostics.length) throw unreadable(opened.groupDiagnostics);
				const usages = roleUsages(opened.groups);
				const references = ids.flatMap((roleId) => (usages[roleId] ?? []).map((ref) => ids.length === 1 ? ref : {
					roleId,
					...ref
				}));
				if (references.length) throw new WriteProblem(409, "role-in-use", "有编队成员还在使用这个角色。请先给他们换个角色，或将他们移出编队。", { references });
			};
			const readErrors = (role) => current.unreadableIds.has(role) ? current.diagnostics.filter((d) => d.id === role && d.severity !== "info") : [];
			const deleteRoles = async (ids) => {
				for (const role of ids) {
					await deleteEntryFile(current.dir, role, fs);
					await deleteRouteOverlays(current.dir, role, fs);
				}
				return await unsetLegacy(ids) === "skipped-readonly";
			};
			if (op === "clear-legacy") {
				if (settings && !settings.isWritable()) throw new WriteProblem(403, "readonly", "设置服务只读，无法清除旧副本");
				await unsetLegacy(legacyShadowedIds(current));
				return {};
			}
			if (op !== "save" && op !== "delete" && op !== "save-entry" && op !== "save-group" && op !== "delete-group") throw new WriteProblem(400, "unknown-op", "未知的保存操作");
			const invalidId = op === "save" ? void 0 : validateEntryId(id);
			if (invalidId) throw new WriteProblem(400, "invalid-id", invalidId);
			if (op === "save-group" || op === "delete-group") {
				if (opened.groupDiagnostics.some((d) => !d.id)) throw unreadable(opened.groupDiagnostics);
				const groupProblems = opened.groupDiagnostics.filter((d) => d.id === id);
				if (op === "save-group" && groupProblems.length) throw unreadable(groupProblems);
				if (groupProblems.some((d) => d.file !== `_groups/${id}.yaml` && d.file !== `_groups/${id}.yml`)) throw unreadable(groupProblems);
				if (op === "delete-group") {
					await deleteGroup(current.dir, id, fs);
					return {};
				}
				let group;
				try {
					group = parseGroup(body.group, true);
				} catch (error) {
					throw new WriteProblem(400, "invalid-group", String(error));
				}
				const oldMembers = new Map(opened.groups[id]?.members.map((m) => [m.slot, m.role]));
				for (const { role, slot } of group.members) {
					if (oldMembers.get(slot) === role) continue;
					if (current.listing === "unreadable") throw unreadable(current.diagnostics);
					const problems = current.diagnostics.filter((d) => d.id === role && d.severity === "error");
					if (!problems.length) problems.push(...readErrors(role));
					if (problems.length) throw unreadable(problems);
					if (!current.entries[role]) throw new WriteProblem(400, "invalid-reference", `成员 "${slot}" 使用的角色 "${role}" 不在名册里`, {
						slot,
						role
					});
				}
				if (!isDeepStrictEqual(group, opened.groups[id])) await writeGroup(current.dir, id, group, fs);
				return {};
			}
			if (current.listing === "unreadable") throw unreadable(current.diagnostics);
			if (op === "delete") {
				checkDeletion([id]);
				return { skipped: await deleteRoles([id]) };
			}
			const single = op === "save-entry";
			const candidate = single ? { [id]: body.entry } : body.entries;
			if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new WriteProblem(400, "entries-object-required", "entries 需要对象");
			const documents = /* @__PURE__ */ new Map();
			let route;
			if (single && body.route !== void 0) {
				if (opened.profileProblem) throw new WriteProblem(400, "profile-path", opened.profileProblem);
				try {
					route = parseRouteOverlay(body.route);
				} catch (error) {
					throw new WriteProblem(400, "invalid-route", String(error));
				}
			}
			if (single && body.clearToolFilter !== void 0 && typeof body.clearToolFilter !== "boolean") throw new WriteProblem(400, "rejected", "clearToolFilter 需要布尔值");
			const deletedIds = single ? [] : Object.keys(current.entries).filter((role) => !Object.hasOwn(candidate, role));
			checkDeletion(deletedIds);
			if (!single) {
				const damaged = [...current.unreadableIds].flatMap(readErrors);
				if (damaged.length) throw unreadable(damaged);
				if (deletedIds.some((role) => current.entries[role].entry.toolFilter !== void 0)) throw new WriteProblem(409, "tool-filter-protected", "请在角色行显式删除带有工具限制的角色。");
			}
			for (const [role, value] of Object.entries(candidate)) {
				const invalid = validateEntryId(role);
				if (invalid) throw new WriteProblem(400, "invalid-entry-id", invalid);
				const problems = readErrors(role);
				if (problems.length) throw unreadable(problems);
				if (!value || typeof value !== "object" || Array.isArray(value)) throw new WriteProblem(400, "rejected", "条目需要对象");
				const payload = { ...value };
				for (const key of [
					"source",
					"routeNote",
					"launchable",
					"reason"
				]) delete payload[key];
				const previous = current.entries[role]?.entry;
				if (previous?.backgroundMode && !Object.hasOwn(payload, "backgroundMode")) payload.backgroundMode = previous.backgroundMode;
				if (single && body.clearToolFilter === true) delete payload.toolFilter;
				else if (single && previous?.toolFilter !== void 0 && !Object.hasOwn(payload, "toolFilter")) payload.toolFilter = previous.toolFilter;
				let parsed;
				try {
					parsed = parseEntryDocument(payload);
				} catch (error) {
					throw new WriteProblem(400, "rejected", `条目 "${role}"：${String(error)}`);
				}
				if (previous?.toolFilter !== void 0 && !(single && body.clearToolFilter === true) && !isDeepStrictEqual(previous.toolFilter, parsed.entry.toolFilter)) throw new WriteProblem(409, "tool-filter-protected", `角色 "${role}" 的工具限制需要单独确认移除。`);
				if (!single && opened.profileProblem && !sameRoute(pickRoute(parsed.entry), pickRoute(opened.view.entries[role]?.entry ?? {}))) throw new WriteProblem(400, "profile-path", opened.profileProblem);
				documents.set(role, parsed);
			}
			for (const [role, doc] of documents) {
				const prev = current.entries[role];
				let shared = single || opened.profile !== void 0 ? preserveSharedRoute(doc.entry, prev?.entry) : doc.entry;
				if (!opened.profile && route !== void 0) shared = "inherit" in route ? stripRoute(doc.entry) : withRoute(doc.entry, route);
				if (prev?.source === "file" && prev.file === entryFileName(role) && serializeEntry(prev.entry, prev.enabled) === serializeEntry(shared, doc.enabled)) try {
					await removeYmlSibling(current.dir, role, fs);
				} catch (error) {
					warnings.push(`条目 "${role}" 的同名 .yml 残留清除失败：${String(error)}`);
				}
				else await writeEntryFile({
					dir: current.dir,
					id: role,
					entry: shared,
					enabled: doc.enabled,
					fs
				});
				if (doc.entry.toolFilter !== void 0) warnings.push(`条目 "${role}" 带 toolFilter，当前宿主无法强制执行逐条目工具过滤。`);
				if (opened.profile && !opened.profileProblem) {
					if (single && route !== void 0) await writeRouteOverlay(current.dir, opened.profile, role, route, fs, void 0, routeBinding(shared));
					else if (!single) await syncProfileRoute({
						dir: current.dir,
						profile: opened.profile,
						id: role,
						client: doc.entry,
						shown: opened.view.entries[role]?.entry ?? { description: doc.entry.description },
						shared,
						fs
					});
				}
			}
			return {
				skipped: await deleteRoles(deletedIds),
				warnings
			};
		};
		const settingsRoute = {
			kind: "exact",
			path: "/subagent-library/api",
			auth: "required",
			handler: async (req, res, peer) => {
				const access = settingsAccessStatus(ctx, req, peer);
				if (access !== 200) {
					const error = {
						401: "unauthorized",
						403: "forbidden",
						503: "host-authentication-unavailable"
					}[access];
					sendJson(res, access, {
						ok: false,
						error
					});
					return;
				}
				if (req.method === "GET") {
					if (settingsFailure !== void 0) {
						sendJson(res, 503, {
							ok: false,
							error: "not-ready",
							message: settingsFailure
						});
						return;
					}
					try {
						sendJson(res, 200, wireView(await loadEffective()));
					} catch (error) {
						sendJson(res, 500, {
							ok: false,
							error: "roster-unreadable",
							message: String(error)
						});
					}
					return;
				}
				if (req.method !== "POST") {
					sendJson(res, 405, {
						ok: false,
						error: "method-not-allowed"
					});
					return;
				}
				if (!guardWrite(req, res)) return;
				if (settingsFailure !== void 0) {
					sendJson(res, 503, {
						ok: false,
						error: "not-ready",
						message: settingsFailure
					});
					return;
				}
				const read = await readJsonBody(req);
				if (!read.ok) {
					if (read.error === "too-large") sendJson(res, 413, {
						ok: false,
						error: "body-too-large"
					});
					else sendJson(res, 400, {
						ok: false,
						error: "bad-json"
					});
					return;
				}
				const body = read.body;
				const expectedHash = typeof body.expectedHash === "string" ? body.expectedHash : void 0;
				if ([
					"save-entry",
					"save-group",
					"delete-group"
				].includes(String(body.op)) && !expectedHash) {
					sendJson(res, 400, {
						ok: false,
						error: "expected-hash-required"
					});
					return;
				}
				let response;
				let status = 200;
				const config$1 = { ...resolveConfig() };
				const dir = entriesDirOf(config$1.entriesDir);
				const latestConfig = () => {
					const latest = resolveConfig();
					return entriesDirOf(latest.entriesDir) === dir ? latest : config$1;
				};
				try {
					const unlock = await lockRoster(dir, fsPort());
					try {
						const opened = await readEffective(body.op === "clear-legacy" && expectedHash === void 0, latestConfig(), dir);
						if (expectedHash !== void 0 && expectedHash !== opened.view.hash) throw new WriteProblem(409, "conflict", "名册已变更，请核对最新内容。");
						const result = await applyWrite(body, opened);
						response = wireView(await readEffective(true, latestConfig(), dir), result.skipped, result.warnings);
					} finally {
						await unlock();
					}
				} catch (error) {
					const busy = error.code === "ROSTER_BUSY";
					status = error instanceof WriteProblem ? error.status : busy ? 503 : 500;
					const code = error instanceof WriteProblem ? error.code : busy ? "roster-busy" : "write-failed";
					const view = await readEffective(false, latestConfig(), dir).then(wireView).catch(() => void 0);
					response = {
						ok: false,
						error: code,
						message: String(error),
						...error instanceof WriteProblem && error.details,
						view
					};
				}
				sendJson(res, status, response);
			}
		};
		wctx.effect(() => web.register(settingsRoute), "subagent-library: settings api route");
	});
	registerLibraryTools(ctx, loadEffective, routeNoteText, () => settingsFailure);
}

//#endregion
export { Config, apply, inject, name };
//# sourceMappingURL=index.js.map