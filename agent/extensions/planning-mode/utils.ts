const WRITE_REDIRECTION_PATTERN = /(^|[^<])>(?![>&|])/;
const HERE_DOC_PATTERN = /<<-?/;
const COMMAND_SUBSTITUTION_PATTERN = /(^|[^\\])\$\(|`/;

const SAFE_SIMPLE_COMMANDS = new Set([
	"cat",
	"head",
	"tail",
	"grep",
	"egrep",
	"fgrep",
	"find",
	"ls",
	"pwd",
	"echo",
	"printf",
	"wc",
	"file",
	"stat",
	"du",
	"df",
	"tree",
	"which",
	"whereis",
	"type",
	"printenv",
	"uname",
	"whoami",
	"id",
	"date",
	"cal",
	"uptime",
	"ps",
	"free",
	"jq",
	"rg",
	"fd",
	"eza",
]);

const SHELL_BUILTIN_PREFIXES = new Set(["builtin", "command", "time"]);

const BLOCKED_COMMANDS = new Set([
	"rm",
	"rmdir",
	"mv",
	"cp",
	"mkdir",
	"touch",
	"chmod",
	"chown",
	"chgrp",
	"ln",
	"tee",
	"truncate",
	"dd",
	"shred",
	"sudo",
	"su",
	"kill",
	"pkill",
	"killall",
	"reboot",
	"shutdown",
	"vim",
	"vi",
	"nano",
	"emacs",
	"code",
	"subl",
]);

const BLOCKED_PACKAGE_SUBCOMMANDS = new Set([
	"install",
	"uninstall",
	"update",
	"upgrade",
	"ci",
	"link",
	"publish",
	"add",
	"remove",
]);

const SAFE_GIT_SUBCOMMANDS = new Set([
	"status",
	"log",
	"diff",
	"show",
	"branch",
	"remote",
	"config",
	"ls-files",
	"ls-tree",
	"ls-remote",
	"rev-parse",
	"describe",
	"blame",
]);

const PLAN_HEADER_PATTERN = /^\s*(?:#{1,6}\s*)?(?:\*\*)?plan(?:\*\*)?\s*:?\s*$/i;
const NUMBERED_STEP_PATTERN = /^\s*(?:[-*]\s*)?(\d+)[.)]\s+(?:\[([^\]]+)\]\s*)?(.+)$/;
const STATUS_PREFIX_PATTERN = /^\s*(?:pending|todo|to do|in progress|doing|current|blocked|done|completed)\s*[:：-]\s*/i;
const PLAN_ID_PATTERN = /^s([1-9]\d*)$/;

export type PlanStatus = "pending" | "in_progress" | "blocked" | "completed";

export interface PlanItem {
	id: string;
	step: number;
	text: string;
	status: PlanStatus;
	completed: boolean;
	note?: string;
}

export interface RawPlanItem {
	id?: string;
	step?: number;
	text?: string;
	status?: PlanStatus | string;
	completed?: boolean;
	note?: string;
}

export interface ReconciledPlan {
	items: PlanItem[];
	nextPlanId: number;
	error?: string;
}

function stripQuotedStrings(command: string): string {
	let output = "";
	let quote: '"' | "'" | "`" | undefined;
	let escaped = false;

	for (const char of command) {
		if (escaped) {
			escaped = false;
			output += quote ? " " : char;
			continue;
		}

		if (char === "\\") {
			escaped = true;
			output += quote ? " " : char;
			continue;
		}

		if (quote) {
			if (char === quote) quote = undefined;
			output += " ";
			continue;
		}

		if (char === '"' || char === "'" || char === "`") {
			quote = char;
			output += " ";
			continue;
		}

		output += char;
	}

	return output;
}

function splitShellCommands(command: string): string[] {
	return stripQuotedStrings(command)
		.split(/\s*(?:&&|\|\||;|\|\s*|\n)\s*/g)
		.map((part) => part.trim())
		.filter(Boolean);
}

function tokenize(part: string): string[] {
	return part.match(/(?:[^\s"'`\\]+|\\.)+/g) ?? [];
}

function stripEnvAssignments(tokens: string[]): string[] {
	let index = 0;
	while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index] ?? "")) {
		index += 1;
	}
	return tokens.slice(index);
}

function commandName(raw: string): string {
	return raw.split(/[\/]/).pop()?.toLowerCase() ?? raw.toLowerCase();
}

function hasAnyArg(tokens: string[], blocked: string[]): boolean {
	return tokens.some((token) => blocked.includes(token));
}

function hasOption(tokens: string[], options: string[], compactShortOptions: string[] = []): boolean {
	return tokens.some((token) =>
		options.some((option) => token === option || token.startsWith(`${option}=`)) ||
		compactShortOptions.some((option) => token.startsWith(option) && token.length > option.length),
	);
}

function isSafeGit(tokens: string[]): boolean {
	const subcommandIndex = tokens.findIndex((token) => !token.startsWith("-"));
	const subcommand = tokens[subcommandIndex]?.toLowerCase();
	if (!subcommand) return false;
	if (!SAFE_GIT_SUBCOMMANDS.has(subcommand)) return false;
	const args = tokens.slice(subcommandIndex + 1);
	if (hasOption(args, ["--output"], ["-o"])) return false;
	if (subcommand === "branch") {
		return args.every((token) => token.startsWith("-")) &&
			!args.some(
				(token) =>
					/^-[^-]*[cCdDmM]/.test(token) ||
					["--copy", "--move", "--delete", "--edit-description", "--create-reflog", "--set-upstream-to"].includes(token),
			);
	}
	if (subcommand === "remote") {
		return args.length === 0 || args.every((token) => token === "-v" || token === "--verbose");
	}
	if (subcommand === "config") {
		const readFlags = ["--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list"];
		return readFlags.some((flag) => args.includes(flag));
	}
	return true;
}

function isSafePackageManager(command: string, tokens: string[]): boolean {
	const subcommand = tokens.find((token) => !token.startsWith("-"))?.toLowerCase();
	if (!subcommand) return false;
	if (BLOCKED_PACKAGE_SUBCOMMANDS.has(subcommand)) return false;
	if (tokens.includes("--fix")) return false;
	if (subcommand === "audit" && tokens.some((token) => token.toLowerCase() === "fix")) return false;

	if (command === "npm") return ["list", "ls", "view", "info", "search", "outdated", "audit", "why"].includes(subcommand);
	if (command === "pnpm") return ["list", "ls", "view", "info", "why", "outdated", "audit"].includes(subcommand);
	if (command === "yarn") return ["list", "info", "why", "outdated", "audit"].includes(subcommand);
	return false;
}

function isSafeNetworkRead(command: string, tokens: string[]): boolean {
	// wget has many independent file-writing options; curl's output behavior is
	// easier to constrain defensively, so require curl for network inspection.
	if (command === "wget") return false;
	if (command !== "curl") return false;
	if (
		hasOption(
			tokens,
			[
				"-o", "--output", "-O", "--remote-name", "--remote-name-all", "--remote-header-name",
				"-T", "--upload-file", "-c", "--cookie-jar", "-D", "--dump-header", "--trace",
				"--trace-ascii", "--stderr",
			],
			["-o", "-T", "-c", "-D"],
		)
	) {
		return false;
	}
	const methodIndex = tokens.findIndex((token) => token === "-X" || token === "--request");
	if (methodIndex !== -1) {
		const method = tokens[methodIndex + 1]?.toUpperCase();
		if (method && !["GET", "HEAD", "OPTIONS"].includes(method)) return false;
	}
	const compactMethod = tokens.find((token) => /^-X.+/.test(token) || token.startsWith("--request="));
	if (compactMethod) {
		const method = compactMethod.replace(/^-X|^--request=/, "").toUpperCase();
		if (!["GET", "HEAD", "OPTIONS"].includes(method)) return false;
	}
	return !hasOption(tokens, ["-d", "--data", "--data-raw", "--data-binary", "-F", "--form"], ["-d", "-F"]);
}

function isSafeVersionProbe(command: string, tokens: string[]): boolean {
	if (!["node", "python", "python3", "ruby", "go", "rustc", "cargo"].includes(command)) return false;
	return tokens.length > 0 && tokens.every((token) => ["--version", "-v", "version"].includes(token));
}

function isSafePart(part: string): boolean {
	let tokens = stripEnvAssignments(tokenize(part));
	while (tokens.length > 1 && SHELL_BUILTIN_PREFIXES.has(commandName(tokens[0] ?? ""))) {
		tokens = tokens.slice(1);
	}

	const cmd = commandName(tokens[0] ?? "");
	if (!cmd) return false;
	if (BLOCKED_COMMANDS.has(cmd)) return false;

	const args = tokens.slice(1);
	if (cmd === "find" && hasAnyArg(args, ["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fls", "-fprint", "-fprint0", "-fprintf"])) return false;
	if (cmd === "fd" && hasAnyArg(args, ["-x", "--exec", "-X", "--exec-batch"])) return false;
	if (cmd === "rg" && hasOption(args, ["--pre"])) return false;
	if (cmd === "xargs") return false;
	if (cmd === "git") return isSafeGit(args);
	if (["npm", "yarn", "pnpm"].includes(cmd)) return isSafePackageManager(cmd, args);
	if (cmd === "apt" || cmd === "apt-get" || cmd === "brew" || cmd === "pip" || cmd === "pip3") return false;
	if (cmd === "curl" || cmd === "wget") return isSafeNetworkRead(cmd, args);
	if (isSafeVersionProbe(cmd, args)) return true;
	return SAFE_SIMPLE_COMMANDS.has(cmd);
}

export function isSafeCommand(command: string): boolean {
	const unquoted = stripQuotedStrings(command);
	if (!command.trim()) return false;
	if (COMMAND_SUBSTITUTION_PATTERN.test(command)) return false;
	if (WRITE_REDIRECTION_PATTERN.test(unquoted) || HERE_DOC_PATTERN.test(unquoted)) return false;
	return splitShellCommands(command).every(isSafePart);
}

export function normalizeStatus(status: unknown, completed?: boolean): PlanStatus {
	if (completed === true) return "completed";
	if (typeof status !== "string") return "pending";
	const normalized = status.toLowerCase().replace(/[\s-]+/g, "_");
	if (normalized === "completed" || normalized === "complete" || normalized === "done") return "completed";
	if (normalized === "in_progress" || normalized === "doing" || normalized === "current") return "in_progress";
	if (normalized === "blocked") return "blocked";
	return "pending";
}

export function cleanStepText(text: string): string {
	let cleaned = text
		.replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(STATUS_PREFIX_PATTERN, "")
		.replace(/\s+/g, " ")
		.trim();

	cleaned = cleaned.replace(/[.;:]\s*$/, "");
	if (cleaned.length > 0) {
		cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
	}
	return cleaned;
}

function cleanNote(note: unknown): string | undefined {
	if (typeof note !== "string") return undefined;
	const cleaned = note.replace(/\s+/g, " ").trim();
	return cleaned || undefined;
}

function planIdNumber(id: string | undefined): number | undefined {
	const match = id?.match(PLAN_ID_PATTERN);
	if (!match) return undefined;
	const value = Number(match[1]);
	return Number.isSafeInteger(value) ? value : undefined;
}

export function getNextPlanId(items: RawPlanItem[]): number {
	let highest = 0;
	for (const item of items) {
		highest = Math.max(highest, planIdNumber(item.id) ?? 0);
	}
	return highest + 1;
}

export function reconcilePlanItems(
	items: RawPlanItem[],
	previousItems: PlanItem[] = [],
	initialNextPlanId = getNextPlanId(previousItems),
): ReconciledPlan {
	let sawInProgress = false;
	const normalized = items
		.map((item, index) => {
			const text = cleanStepText(String(item.text ?? ""));
			if (!text) return undefined;
			let status = normalizeStatus(item.status, item.completed);
			if (status === "in_progress") {
				if (sawInProgress) status = "pending";
				sawInProgress = true;
			}
			return {
				requestedId: typeof item.id === "string" ? item.id.trim() : undefined,
				step: index + 1,
				text,
				status,
				completed: status === "completed",
				note: cleanNote(item.note),
			};
		})
		.filter((item): item is NonNullable<typeof item> => item !== undefined);

	const blockedWithoutNote = normalized.find((item) => item.status === "blocked" && !item.note);
	if (blockedWithoutNote) {
		return {
			items: [],
			nextPlanId: Math.max(1, initialNextPlanId),
			error: `Blocked step ${blockedWithoutNote.step} requires a non-empty note explaining the blocker.`,
		};
	}

	const usedIds = new Set<string>();
	const matchedPreviousIds = new Set<string>();
	let nextPlanId = Math.max(1, initialNextPlanId, getNextPlanId(previousItems));
	const allocateId = (): string => {
		let id = `s${nextPlanId++}`;
		while (usedIds.has(id)) id = `s${nextPlanId++}`;
		return id;
	};

	const reconciled = normalized.map((item) => {
		let id: string | undefined;
		if (planIdNumber(item.requestedId) !== undefined && !usedIds.has(item.requestedId!)) {
			id = item.requestedId;
			nextPlanId = Math.max(nextPlanId, (planIdNumber(id) ?? 0) + 1);
		}

		if (!id) {
			const matched = previousItems.find(
				(previous) => previous.text === item.text && !matchedPreviousIds.has(previous.id) && !usedIds.has(previous.id),
			);
			if (matched) id = matched.id;
		}

		id ??= allocateId();
		usedIds.add(id);
		matchedPreviousIds.add(id);
		return {
			id,
			step: item.step,
			text: item.text,
			status: item.status,
			completed: item.completed,
			note: item.note,
		} satisfies PlanItem;
	});

	return { items: reconciled, nextPlanId };
}

export function normalizePlanItems(items: RawPlanItem[]): PlanItem[] {
	return reconcilePlanItems(items).items;
}

export function extractPlanItems(message: string): PlanItem[] {
	const rawItems: RawPlanItem[] = [];
	const lines = message.split(/\r?\n/);
	const headerIndex = lines.findIndex((line) => PLAN_HEADER_PATTERN.test(line));
	if (headerIndex === -1) return [];

	for (let i = headerIndex + 1; i < lines.length; i++) {
		const line = lines[i]?.trim() ?? "";
		if (!line) {
			if (rawItems.length > 0) break;
			continue;
		}

		const match = line.match(NUMBERED_STEP_PATTERN);
		if (!match) {
			if (rawItems.length > 0) break;
			continue;
		}

		const rawStatus = match[2]?.trim();
		const completed = rawStatus !== undefined && /^(?:x|✓|✔|completed|complete|done)$/i.test(rawStatus);
		let text = match[3] ?? "";
		let id: string | undefined;
		let note: string | undefined;
		const modelFields = text.match(/^(.*?)\s+\(id:\s*(s\d+)\)(?:\s+—\s+(.+))?$/i);
		if (modelFields) {
			text = modelFields[1] ?? text;
			id = modelFields[2]?.toLowerCase();
			note = modelFields[3]?.trim();
		} else if (normalizeStatus(rawStatus, completed) === "blocked") {
			const blockerFields = text.match(/^(.*?)\s+—\s+(.+)$/);
			if (blockerFields) {
				text = blockerFields[1] ?? text;
				note = blockerFields[2]?.trim();
			}
		}
		rawItems.push({ id, text, status: rawStatus, completed, note });
	}

	return normalizePlanItems(rawItems);
}

export function extractDoneReferences(message: string): string[] {
	const references: string[] = [];
	for (const match of message.matchAll(/\[DONE:([a-z][a-z0-9_-]*|\d+)\]/gi)) {
		const reference = match[1]?.toLowerCase();
		if (reference) references.push(reference);
	}
	return [...new Set(references)];
}

export function markCompletedSteps(text: string, items: PlanItem[]): number {
	let updated = 0;
	for (const reference of extractDoneReferences(text)) {
		const numericStep = /^\d+$/.test(reference) ? Number(reference) : undefined;
		const item = items.find((candidate) => candidate.id.toLowerCase() === reference || candidate.step === numericStep);
		if (item && !item.completed) {
			item.status = "completed";
			item.completed = true;
			item.note = undefined;
			updated += 1;
		}
	}
	return updated;
}

export function plansEqual(a: PlanItem[], b: PlanItem[]): boolean {
	if (a.length !== b.length) return false;
	return a.every(
		(item, index) =>
			item.text === b[index]?.text && item.status === b[index]?.status && item.note === b[index]?.note,
	);
}

export function formatPlan(items: PlanItem[]): string {
	return items.map((item) => `${item.step}. ${item.text}`).join("\n");
}

export function formatPlanWithStatus(items: PlanItem[]): string {
	return items
		.map((item) => `${item.step}. [${item.status}] ${item.text}${item.note ? ` — ${item.note}` : ""}`)
		.join("\n");
}

export function formatPlanForModel(items: PlanItem[]): string {
	return items
		.map((item) => `${item.step}. [${item.status}] ${item.text} (id: ${item.id})${item.note ? ` — ${item.note}` : ""}`)
		.join("\n");
}

export function isProtectedEnvPath(path: string): boolean {
	const normalized = path.replace(/^@/, "").split(/[\\/]/).pop() ?? path;
	return /^\.env($|\.)/.test(normalized);
}
