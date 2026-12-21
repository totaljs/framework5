// Pipeline
// A global pipeline for editing a remote code via the MCP tools for AI LLM (BETA)
// The MIT License
// Copyright 2026 (c) Peter Širka <petersirka@gmail.com> | Total.js

// Usage (the framework, it loads this module when it's called, it works in the bundled version too):
// F.pipeline(url, [dir]);                      connects the directory
// F.pipeline().proxy(socket);                  returns the module
//
// Usage (CLI):
// total5 pipeline <url> [dir]
// node pipeline.js <url> [dir]
// node pipeline.js "https://yourmcpserver.com/?id=myproject" /www/myproject/
//
// Usage (module):
// require('./pipeline').connect(url, [dir]);   connects the directory to the MCP proxy
// require('./pipeline').proxy(socket);         the MCP proxy: it forwards the tools to the connected clients
// require('./pipeline').tools();               registers the tools only
//
// Optional files:
// <dir>/cookbook.md                 own rules of the server for AI (Markdown with the sections "## Name")
// <dir>/www/<project>/cookbook.md   own rules of the project for AI
// total5.md (next to this script)   the Total.js 5 cookbook for the tool "Pipeline_docs" (a part of the framework)
//
// The file has three parts:
// 1. Connection      the WebSocket client of the MCP proxy
// 2. MCP proxy       the server side, it forwards the tools to the connected clients
// 3. Tools           the actions "Pipeline_*"

// The framework is already loaded when this script is a module of a Total.js app (e.g. the bundled version in the proxy)
if (!global.Total)
	require('./index');

const DIVIDER = '----------------------------------------------------';
const HEADER = '> Pipeline';
const VERSION = 1;
const RULE = 'pipeline';
const ERR_OFFLINE = 'Pipeline is offline.';
const ERR_ACCESS = 'Access denied';
const ERR_PATH = 'Invalid path: the path must be relative to the project root and it can\'t contain "..".';
const ERR_SERVER = 'Access denied: you can\'t work with this server.';
const ERR_SHELL = 'Access denied: you can\'t execute shell commands.';
const INSTRUCTIONS = 'The tools "Pipeline_*" work with a remote project (a directory on a remote computer). Call "Pipeline_info" first. Call "Pipeline_projects" for the list of projects with their paths, URL addresses and types. Before writing or changing a code of a project, call "Pipeline_docs" with the path of the project for the list of sections of its rules and documentation (most of the projects are Total.js applications) and read the sections related to the task.';
const WSCLIENTS = [];
const CONCAT = [];

// A hidden directory in the root of the project with the revisions
const STORAGE = '.pipeline';

// The tools which change the project, their calls are written to "/.pipeline/changelog.log"
const CHANGELOG = { Pipeline_write: 1, Pipeline_delete: 1, Pipeline_move: 1, Pipeline_mkdir: 1, Pipeline_shell: 1 };
const CHANGELOG_INLINE = 200; // a longer command of the shell is written in own lines
const CHANGELOG_MAX = 8000; // max. length of a logged command (with decoded Base64 values)

// Directories which are skipped in "tree" and "search" in any depth
const SKIP = ['/.git/', '/' + STORAGE + '/', '/node_modules/'];

// Directories which are skipped in "tree" and "search" in the listed directory only
const SKIPROOT = ['/tmp/'];

// Directories with projects in the root: "/www/www/", "/www/www2/", "/www/www_something/", etc.
const PROJECTS = /^www/;

// Types of projects, they are names of the modules of the Total.js framework
const TYPES = ['total5', 'total4', 'total.js'];

// Own rules of the server (in the root) or of a project (in the directory of the project), they are optional
const COOKBOOK = ['cookbook.md', 'COOKBOOK.md'];

// Total.js 5 cookbook for the tool "Pipeline_docs": the file "total5.md" next to this script (in the root of the framework)
// The file is not downloaded from the internet, it's updated with the framework
const DOCS_FILENAME = 'total5.md';
const DOCS = { filename: Total.Path.join(__dirname, DOCS_FILENAME), sections: null, modified: 0 };

// Extensions of files for "search"
const SEARCH = { txt: 1, md: 1, js: 1, css: 1, htm: 1, html: 1 };

// A root directory of the edited project
let ROOT = process.cwd();
let ADMIN = null;
let isPROXY = false;

// Meta data of revisions (a count of revisions for each path), they are stored in "/.pipeline/revisions.json"
const REVISIONS = { paths: {}, writing: false, pending: false };

REVISIONS.filename = () => Total.Path.join(backup(), 'revisions.json');
REVISIONS.serialize = () => JSON.stringify({ paths: REVISIONS.paths }, null, '\t');

REVISIONS.load = function() {

	let data = null;

	try {
		data = Total.Fs.readFileSync(REVISIONS.filename(), 'utf8').parseJSON();
	} catch {}

	REVISIONS.paths = data && data.paths && typeof(data.paths) === 'object' ? data.paths : {};
};

// Writes changes immediately (a next change during writing is written when the writing ends)
REVISIONS.save = function() {

	if (REVISIONS.writing) {
		REVISIONS.pending = true;
		return;
	}

	let filename = REVISIONS.filename();

	REVISIONS.writing = true;
	REVISIONS.pending = false;

	Total.Fs.mkdir(Total.Path.dirname(filename), { recursive: true }, function() {
		Total.Fs.writeFile(filename, REVISIONS.serialize(), function(err) {
			REVISIONS.writing = false;
			err && console.log(HEADER + ':', err.message);
			REVISIONS.pending && REVISIONS.save();
		});
	});
};

// Writes changes synchronously
REVISIONS.flush = function() {

	let filename = REVISIONS.filename();

	REVISIONS.pending = false;

	try {
		Total.Fs.mkdirSync(Total.Path.dirname(filename), { recursive: true });
		Total.Fs.writeFileSync(filename, REVISIONS.serialize());
	} catch (e) {
		console.log(HEADER + ':', e.message);
	}
};

// ====================================================
// 1. Connection
// ====================================================

// Connects the directory to the MCP proxy and keeps the connection alive
// url {String} e.g. "https://yourmcpserver.com/?id=myproject"
// dir {String} optional, a root directory of the edited project (default: the current working directory)
exports.connect = function(url, dir) {

	isPROXY = false;

	if (dir)
		ROOT = Total.Path.resolve(dir);

	tools();
	connect(url);
};

function connect(url) {

	const client = Total.websocketclient();
	let isopen = false;
	let initialized = false;
	let interval = null;

	client.options.reconnect = 10000;
	client.options.reconnectserver = true;

	client.on('message', async function(msg) {

		if (msg.TYPE === 'redirect') {
			if (msg.url) {
				clearInterval(interval);
				client.close(3001);
				connect(msg.url);
			}
			return;
		}

		if (msg.TYPE === 'init') {
			console.log(DIVIDER);
			console.log(HEADER + ': ' + msg.name + ' (' + msg.version + ')');
			console.log('> Directory: ' + ROOT);
			console.log(DIVIDER);
			initialized = true;
			return;
		}

		if (!initialized)
			return;

		// INPUT:
		// msg.id {String}
		// msg.name {String}
		// msg.input {Object}
		// msg.user {String} a name of the user who called the tool
		// msg.ip {String} an IP address of the user
		// msg.ua {String} a parsed User-Agent of the user

		// OUTPUT:
		// res.id {String}
		// res.error {String}
		// res.output {Object}

		let name = msg.name || msg.action;
		let action = Total.actions[name];
		let res = {};

		res.id = msg.id;

		if (!action || action.internal !== RULE) {
			res.error = 'Unknown tool: ' + name;
			client.send(res);
			return;
		}

		// The caller is available in the tools as $.user.name, $.user.ip and $.user.ua
		let user = { id: ADMIN.id, name: msg.user || ADMIN.name, sa: true, ip: msg.ip, ua: msg.ua };

		// Permissions of the caller: "paths" (null: all paths) and "shell"
		user.paths = msg.paths instanceof Array ? msg.paths.filter(m => m && typeof(m) === 'string').map(m => m.toLowerCase()) : null;
		user.shell = msg.shell !== false;

		let ts = Date.now();

		try {
			res.output = await ACTION(name, msg.input).user(user).promise();
		} catch (e) {
			res.error = e.toString();
		}

		// The tools which change the project are written to "/.pipeline/changelog.log"
		CHANGELOG[name] && changelog(msg, name, res, Date.now() - ts);
		client.send(res);
	});

	client.on('open', function() {
		isopen = true;
		client.send({ TYPE: 'init', version: VERSION, total: Total.version, node: Total.version_node });
	});

	client.on('close', function(code) {
		initialized = false;
		isopen = false;
		code && console.log(HEADER + ': ' + code.toString().replace('00', '0'));
	});

	client.on('error', function(err) {
		console.log(HEADER + ':', err.message);
	});

	client.connect(url.replace(/^http/, 'ws'));

	interval = setInterval(function() {
		isopen && client.ping();
	}, 30000);
}

// Decodes Base64 values in a shell command for the changelog, e.g. "echo <base64> | base64 -d | bash"
// A command is executed without changes, the decoding is only for reading of the changelog.
// It returns { cmd, decoded: [String] }, the decoded values are replaced with "<base64:N>" in "cmd"
function changelogdecode(cmd) {

	let output = { cmd: cmd, decoded: [] };

	// Values are decoded only when the command decodes them too
	if (!(/base64\s+(-d|-D|--decode)\b/).test(cmd))
		return output;

	output.cmd = cmd.replace(/[A-Za-z0-9+/]{16,}={0,2}/g, function(value) {

		let buffer = Buffer.from(value, 'base64');

		// A valid Base64 value with a text (not a path, a hash or binary data)
		if (buffer.toString('base64').replace(/=+$/, '') !== value.replace(/=+$/, ''))
			return value;

		let text = buffer.toString('utf8');
		if (text.indexOf('�') !== -1 || (/[\x00-\x08\x0B\x0C\x0E-\x1F]/).test(text))
			return value;

		output.decoded.push(text);
		return '<base64:' + output.decoded.length + '>';
	});

	return output;
}

// Appends a change of the project to "/.pipeline/changelog.log": date | user | IP | User-Agent | tool | detail | duration | OK or ERROR
// The content of files is not logged, it is stored in the revisions (the revision of the written file is in the detail)
// A short command of the shell is in the detail. A command with more lines or with Base64 values is written in the next
// lines (indented with a tab) and the Base64 values are decoded, so the changelog is readable:
// 2026-12-09 08:10:43 | Peter | 10.0.0.1 | Claude | Pipeline_shell | / | 0.4 s | OK
// 	echo <base64:1> | base64 -d | bash
// 	# base64:1
// 	set -e
// 	cp -p $F $B
function changelog(msg, name, res, duration) {

	let input = msg.input || EMPTYOBJECT;
	let output = res.output || EMPTYOBJECT;
	let detail = [];
	let block = [];

	input.path && detail.push(input.path);
	input.from && detail.push(input.from + ' --> ' + input.to);

	if (input.cmd && typeof(input.cmd) === 'string') {
		let cmd = changelogdecode(input.cmd.replace(/\r/g, '').trim());
		if (cmd.decoded.length || cmd.cmd.indexOf('\n') !== -1 || cmd.cmd.length > CHANGELOG_INLINE) {
			block.push(cmd.cmd);
			for (let i = 0; i < cmd.decoded.length; i++)
				block.push('# base64:' + (i + 1) + '\n' + cmd.decoded[i].replace(/\r/g, '').trim());
		} else
			detail.push(cmd.cmd);
	}

	output.revision && detail.push('revision: ' + output.revision + (output.created ? ' (created)' : ''));

	// The tools return errors of operations in the output too (e.g. "ENOENT")
	let error = res.error || (typeof(output.error) === 'string' ? output.error : '');

	let line = [];
	line.push(new Date().format('yyyy-MM-dd HH:mm:ss'));
	line.push(msg.user || '-');
	line.push(msg.ip || '-');
	line.push(msg.ua || '-');
	line.push(name);
	line.push(detail.join(' | ').replace(/\s+/g, ' ').max(500, '...') || '-');
	line.push(duration == null ? '-' : ((duration / 1000).toFixed(1) + ' s'));
	line.push(error ? ('ERROR: ' + (error + '').replace(/\s+/g, ' ').max(300, '...')) : 'OK');

	let body = line.join(' | ') + '\n';

	if (block.length) {
		let text = block.join('\n');
		if (text.length > CHANGELOG_MAX)
			text = text.substring(0, CHANGELOG_MAX) + '\n... (' + text.length + ' characters)';
		// Each line is indented, so a command can't create a fake line of the changelog
		body += '\t' + text.replace(/\n/g, '\n\t') + '\n';
	}

	// Synchronously, so the changes are written in the order in which they were made
	try {
		Total.Fs.mkdirSync(backup(), { recursive: true });
		Total.Fs.appendFileSync(Total.Path.join(backup(), 'changelog.log'), body);
	} catch (e) {
		console.log(HEADER + ':', e.message);
	}
}

// ====================================================
// 2. MCP proxy
// ====================================================

// The MCP proxy: the tools are forwarded to the connected clients
// "?id=APPID" identifies the client (for the WebSocket clients and for the MCP endpoint)
//
// ROUTE('SOCKET /$pipeline/', function($) {
// 	require('./pipeline').proxy($);
// });
exports.proxy = function(socket) {

	isPROXY = true;
	tools();

	for (let key in Total.actions) {
		let action = Total.actions[key];
		if (action.internal === RULE)
			action.mcp = true;
	}

	if (Total.mcp) {

		Total.mcp.refresh && Total.mcp.refresh();

		// Instructions for the AI (sent in the answer of "initialize"), custom instructions are kept
		if (!Total.mcp.instructions)
			Total.mcp.instructions = INSTRUCTIONS;
	}

	socket.on('close', function(client) {
		console.log(HEADER + ' --> disconnected:', client.ip, client.query.id);
		if (client.callbacks) {
			for (let key in client.callbacks)
				client.callbacks[key].invalid('Timeout');
			delete client.callbacks;
		}
		const index = WSCLIENTS.indexOf(client);
		if (index !== -1)
			WSCLIENTS.splice(index, 1);
	});

	socket.on('message', function(client, msg) {

		if (msg.TYPE === 'init') {
			// client.query.id --> APPID
			console.log(HEADER + ' --> connected:', client.ip, client.query.id);
			WSCLIENTS.push(client);
			client.send({ TYPE: 'init', name: CONF.name, version: CONF.version });
			return;
		}

		if (msg.id) {

			let $ = null;

			if (client.callbacks)
				$ = client.callbacks[msg.id];

			if ($) {
				if (msg.error)
					$.invalid(msg.error);
				else
					$.callback(msg.output);
				delete client.callbacks[msg.id];
			}
		}
	});
};

// Finds the connected client according to "?id=APPID" of the MCP endpoint
function findclient($) {
	let id = $.config.id;
	for (let client of WSCLIENTS) {
		if (client.query.id === id) {
			if (!client.callbacks)
				client.callbacks = {};
			return client;
		}
	}
}

// The MCP proxy forwards the tool to the connected client, it returns "true" when the tool is forwarded
function forward($, model) {

	if (!isPROXY)
		return false;

	const user = $.user || EMPTYOBJECT;
	const permissions = exports.permissions(user, $.config.id);

	if (!permissions) {
		$.invalid(ERR_SERVER);
		return true;
	}

	if ($.id === 'Pipeline_shell' && !permissions.shell) {
		$.invalid(ERR_SHELL);
		return true;
	}

	const client = findclient($);

	if (client) {
		let id = GUID(10);
		client.callbacks[id] = $;
		client.send({ id: id, name: $.id, input: model, user: user.name, ip: $.ip || undefined, ua: $.ua || undefined, paths: permissions.paths instanceof Array ? permissions.paths : undefined, shell: permissions.shell });
	} else
		$.invalid(ERR_OFFLINE);

	return true;
}

// Returns permissions of the user for the server (the client with "?id=APPID"): { paths, shell } or "null" (no access)
// Permissions of the user (e.g. from "users.json" of the proxy):
// user.paths {String Array} optional, the user works only with paths which contain some of these texts
// user.shell {Boolean} optional, the user can execute shell commands
// user.servers {Array} optional, the user works only with these servers: ["id"] or [{ id: 'id', shell: true, paths: [] }],
//                      "shell" and "paths" of the server replace "shell" and "paths" of the user
// A shell command can read and change everything on the computer, so a user with restricted
// paths can't execute shell commands unless "shell: true" is defined explicitly.
exports.permissions = function(user, id) {

	let paths = user.paths;
	let shell = user.shell;

	if (user.servers instanceof Array) {

		let server = null;

		for (let m of user.servers) {
			if (m && (m === id || m.id === id)) {
				server = m;
				break;
			}
		}

		if (!server)
			return null;

		if (server.paths !== undefined)
			paths = server.paths;

		if (server.shell !== undefined)
			shell = server.shell;
	}

	return { paths: paths, shell: shell === true || (shell !== false && !(paths instanceof Array)) };
};

// Can the caller work with the path? The path must contain some of the texts in "$.user.paths" (case insensitive)
// path {String} a normalized path relative to the root
function allowed($, path) {

	let paths = $.user ? $.user.paths : null;

	if (!(paths instanceof Array))
		return true;

	path = path.toLowerCase();

	for (let m of paths) {
		if (path.indexOf(m) !== -1)
			return true;
	}

	return false;
}

// Refuses the tool when the caller can't work with the path, it returns "true" when the tool is refused
function denied($, path) {

	if (invalidpath($, path))
		return true;

	if (allowed($, path))
		return false;

	$.invalid(ERR_ACCESS + ': ' + path);
	return true;
}

// ====================================================
// 3. Tools
// ====================================================

// Registers the tools "Pipeline_*" (once)
function tools() {

	if (tools.registered)
		return;

	tools.registered = true;

	ADMIN = { id: 'ai', name: 'AI', sa: true };

	if (!isPROXY) {
		REVISIONS.load();
		// A change which is just being written is written again when the app is exiting
		ON('exit', () => (REVISIONS.writing || REVISIONS.pending) && REVISIONS.flush());
	}

	NEWACTION('Pipeline_info', {
		summary: 'Returns metadata about the remote project and runtime, including the project name, root directory, Node.js version, and operating-system platform. Use it to understand the remote editing environment before inspecting or changing files.',
		output: 'name,directory,type,hostname,node,platform',
		internal: RULE,
		action: async function($) {

			if (forward($))
				return;

			let response = {};
			response.name = Total.Path.basename(ROOT);
			response.directory = ROOT;

			// The root can be a project itself: "total5", "total4", "total.js" or empty
			response.type = await projecttype(ROOT);
			response.hostname = Total.Os.hostname();
			response.node = process.version;
			response.platform = Total.Os.platform();
			$.callback(response);
		}
	});

	NEWACTION('Pipeline_projects', {
		summary: 'Lists all projects (web applications) on the remote computer with their project-relative paths, hostnames, URL addresses, and types. Use it to find a project and to know which URL address the project runs on before inspecting, editing, or testing it. The "type" is "total5", "total4" or "total.js" for a Total.js application (empty for other projects) and "cookbook" says that the project has its own rules. Call "Pipeline_docs" with the path of the project before writing or changing its code.',
		output: 'items:[name,path,hostname,url,type,cookbook:Boolean]',
		internal: RULE,
		action: async function($) {

			if (forward($))
				return;

			let builder = [];
			let dirs = [];

			// Projects are stored in the directories "/www/", "/www*/" in the root: "/www/www/", "/www/www2/", etc.
			try {
				dirs = await Total.FsPromises.readdir(ROOT);
			} catch {}

			dirs = dirs.filter(name => PROJECTS.test(name));
			dirs.sort();

			for (let dir of dirs) {

				let names = [];

				try {
					names = await Total.FsPromises.readdir(root(dir));
				} catch {}

				names.sort();

				for (let name of names) {

					if (name[0] === '.')
						continue;

					let path = root(dir + '/' + name);
					let stat = null;

					// "stat" follows symbolic links
					try {
						stat = await Total.FsPromises.stat(path);
					} catch {}

					if (!stat || !stat.isDirectory())
						continue;

					let item = {};
					item.name = name;
					item.path = '/' + dir + '/' + name + '/';

					// Only projects which the caller can work with
					if (!allowed($, item.path))
						continue;

					item.hostname = hostname(name);
					item.url = 'https://' + item.hostname;
					item.type = await projecttype(path);
					item.cookbook = (await cookbookfile(path)) ? true : false;
					builder.push(item);
				}
			}

			$.callback({ items: builder });
		}
	});

	NEWACTION('Pipeline_tree', {
		summary: 'Lists files and directories in the remote project as a flat structure, including file sizes and modification times. Use it to inspect the project and locate files before reading or editing them; file contents are not included. The optional "path" restricts the list to a directory, e.g. to the path of a project from "Pipeline_projects".',
		input: 'path',
		output: 'items:[path,type,size:Number,modified:Date]',
		internal: RULE,
		action: function($, model) {

			if (forward($, model))
				return;

			const path = normalize(model.path || '/');

			if (invalidpath($, path))
				return;

			const dir = root(path);

			Utils.ls2(dir, function(files, dirs) {

				let builder = [];

				// Only paths which the caller can work with
				for (let m of dirs) {
					let path = relative(m);
					if (allowed($, path))
						builder.push({ path: path, type: 'directory' });
				}

				for (let m of files) {
					if (m.stats.isFile()) {
						let path = relative(m.filename);
						if (allowed($, path))
							builder.push({ path: path, type: 'file', size: m.stats.size, modified: m.stats.mtime });
					}
				}

				$.callback({ items: builder });

			}, (path, isdir) => !skip(relative(path, dir), isdir));
		}
	});

	NEWACTION('Pipeline_read', {
		summary: 'Reads the contents and revision numbers of one or more files from the remote project. Use it to inspect existing source code or configuration before making changes.',
		input: '*paths:[String]',
		output: 'items:[path,error:String2,content,revision:Number]',
		internal: RULE,
		action: function($, model) {

			if (forward($, model))
				return;

			let builder = [];

			model.paths.wait(function(filename, next) {

				let path = normalize(filename);

				if (path == null) {
					builder.push({ path: filename, error: 'INVALID_PATH' });
					next();
					return;
				}

				if (!allowed($, path)) {
					builder.push({ path: filename, error: 'ACCESS_DENIED' });
					next();
					return;
				}

				Total.Fs.readFile(root(path), 'utf8', function(err, response) {

					let obj = {};

					obj.path = filename;

					if (err) {
						obj.error = 'FILE_NOT_FOUND';
					} else {
						obj.content = response;
						obj.revision = REVISIONS.paths[path] || 0;
					}

					builder.push(obj);
					next();
				});

			}, () => $.callback({ items: builder }));
		}
	});

	NEWACTION('Pipeline_write', {
		summary: 'Creates or replaces a file in the remote project and automatically creates missing parent directories. Use it to create new files or edit existing files; the path must be project-relative and must not end with a slash. Before writing a code, read the related sections of the rules and documentation of the project via "Pipeline_docs".',
		// "content" is "Text": the content of the file can't be trimmed (white-spaces at the beginning and the new line at the end are kept)
		input: '*path // Path to the file relative to the project root, content:Text',
		output: 'path,error:String2,revision:Number,created:Boolean',
		internal: RULE,
		action: async function($, model) {

			if (forward($, model))
				return;

			model.path = normalize(model.path);

			if (denied($, model.path))
				return;

			const filename = root(model.path);

			try {
				await Total.FsPromises.mkdir(Total.Path.dirname(filename), { recursive: true });
			} catch {}

			let stat = null;

			try {
				stat = await Total.FsPromises.lstat(filename);
			} catch {}

			let created = stat == null;

			try {
				await Total.FsPromises.writeFile(filename, model.content || '', 'utf8');
			} catch (e) {
				delete model.content;
				model.error = e.code;
				$.callback(model);
				return;
			}

			let rev = (REVISIONS.paths[model.path] || 0) + 1;

			try {
				await Total.FsPromises.mkdir(backup(), { recursive: true });
				await Total.FsPromises.copyFile(filename, revision(model.path, rev));
			} catch (e) {
				delete model.content;
				model.error = e.code;
				$.callback(model);
				return;
			}

			REVISIONS.paths[model.path] = rev;
			REVISIONS.save();

			let response = {};
			response.path = model.path;
			response.revision = rev;
			response.created = created;
			$.callback(response);
		}
	});

	NEWACTION('Pipeline_shell', {
		summary: 'Executes a shell command on the remote computer in the remote project root and returns its output or error. Use it to inspect the environment, run project commands, build, test, or manage the remote project. The optional "path" is a working directory of the command, e.g. the path of a project from "Pipeline_projects".',
		input: '*cmd,path',
		output: 'response,error:String2',
		internal: RULE,
		action: async function($, model) {

			if (forward($, model))
				return;

			if ($.user && $.user.shell === false) {
				$.invalid(ERR_SHELL);
				return;
			}

			const path = normalize(model.path || '/');

			if (invalidpath($, path))
				return;

			try {
				const response = await SHELL(model.cmd, root(path));
				$.callback({ response: response });
			} catch (e) {
				$.callback({
					response: e.stdout || '',
					error: e.stderr || e.message || String(e)
				});
			}
		}
	});

	NEWACTION('Pipeline_delete', {
		summary: 'Deletes a file or directory from the remote project. Use it only when the requested change requires removing existing remote content.',
		input: '*path',
		output: 'path,error:String2,deleted:Boolean',
		internal: RULE,
		action: async function($, model) {

			if (forward($, model))
				return;

			model.path = normalize(model.path);

			if (denied($, model.path))
				return;

			if (model.path === '/') {
				model.error = 'You can\'t delete all files.';
				$.callback(model);
				return;
			}

			const path = root(model.path);
			let stat = null;

			try {
				stat = await Total.FsPromises.stat(path);
			} catch (e) {
				model.error = e.code;
				$.callback(model);
				return;
			}

			// Removes all revisions of the file or of all files in the directory
			const isdir = stat.isDirectory();
			const prefix = model.path.endsWith('/') ? model.path : (model.path + '/');
			let is = false;

			for (const key in REVISIONS.paths) {
				if (isdir ? key.startsWith(prefix) : key === model.path) {
					for (let i = 1; i <= REVISIONS.paths[key]; i++) {
						try {
							await Total.FsPromises.unlink(revision(key, i));
						} catch {}
					}
					delete REVISIONS.paths[key];
					is = true;
				}
			}

			is && REVISIONS.save();

			try {
				if (isdir)
					await Total.FsPromises.rm(path, { recursive: true });
				else
					await Total.FsPromises.unlink(path);
				model.deleted = true;
			} catch (e) {
				model.error = e.code;
			}

			$.callback(model);
		}
	});

	NEWACTION('Pipeline_restore', {
		summary: 'Returns the content of a file in the remote project from one of its saved historical revisions. Use it to recover an earlier version of a modified or deleted file.',
		input: '*path,*revision:Number',
		output: 'path,revision:Number,content,error:String2',
		internal: RULE,
		action: async function($, model) {

			if (forward($, model))
				return;

			model.path = normalize(model.path);

			if (denied($, model.path))
				return;

			try {
				model.content = await Total.FsPromises.readFile(revision(model.path, model.revision), 'utf8');
			} catch {
				model.error = 'REVISION_NOT_FOUND';
			}

			$.callback(model);
		}
	});

	NEWACTION('Pipeline_move', {
		summary: 'Moves or renames a file or directory within the remote project. Use it to change the location or name of existing remote project files and directories.',
		input: '*from,*to',
		output: 'from,to,error:String2,moved:Boolean',
		internal: RULE,
		action: async function($, model) {

			if (forward($, model))
				return;

			model.from = normalize(model.from);
			model.to = normalize(model.to);

			if (denied($, model.from) || denied($, model.to))
				return;

			const frompath = root(model.from);
			const topath = root(model.to);
			let stat;

			try {
				stat = await Total.FsPromises.stat(frompath);
			} catch (e) {
				model.error = e.code;
				$.callback(model);
				return;
			}

			try {
				await Total.FsPromises.mkdir(Total.Path.dirname(topath), { recursive: true });
				await Total.FsPromises.rename(frompath, topath);
			} catch (e) {
				model.error = e.code;
				$.callback(model);
				return;
			}

			// Moves all revisions of the file or of all files in the directory
			const isdir = stat.isDirectory();
			const prefix = model.from.endsWith('/') ? model.from : (model.from + '/');
			let is = false;

			for (const key of Object.keys(REVISIONS.paths)) {
				if (isdir ? key.startsWith(prefix) : key === model.from) {

					const target = isdir ? normalize(model.to + '/' + key.substring(prefix.length)) : model.to;
					const count = REVISIONS.paths[key];

					for (let i = 1; i <= count; i++) {
						try {
							await Total.FsPromises.rename(revision(key, i), revision(target, i));
						} catch {}
					}

					delete REVISIONS.paths[key];
					REVISIONS.paths[target] = count;
					is = true;
				}
			}

			is && REVISIONS.save();
			model.moved = true;
			$.callback(model);
		}
	});

	NEWACTION('Pipeline_mkdir', {
		summary: 'Creates a directory in the remote project at the specified project-relative path, including any missing parent directories.',
		input: '*path',
		output: 'path,error:String2,created:Boolean',
		internal: RULE,
		action: function($, model) {

			if (forward($, model))
				return;

			model.path = normalize(model.path);

			if (denied($, model.path))
				return;

			Total.Fs.mkdir(root(model.path), { recursive: true }, function(err) {
				if (err)
					model.error = err.code;
				else
					model.created = true;
				$.callback(model);
			});
		}
	});

	NEWACTION('Pipeline_logs', {
		summary: 'Returns the latest 4 KB of the project\'s console output and runtime logs. Use this action to inspect recent errors, warnings, application output, and runtime behavior after making changes. The optional "path" is the path of a project from "Pipeline_projects".',
		input: 'path',
		output: 'output,truncated:Boolean',
		internal: RULE,
		action: function($, model) {

			if (forward($, model))
				return;

			let path = normalize((model.path || '') + '/logs/debug.log');

			if (denied($, path))
				return;

			let filename = root(path);
			Total.Fs.stat(filename, function(err, stats) {

				const response = {};

				response.truncated = true;
				response.output = '';

				if (stats) {

					let start = stats.size - (1024 * 4); // Max. 4 kB
					if (start < 0)
						start = 0;

					const buffer = [];

					Total.Fs.createReadStream(filename, { start: start < 0 ? 0 : start }).on('data', chunk => buffer.push(chunk)).on('end', function() {
						response.output = Buffer.concat(buffer).toString('utf8');
						$.callback(response);
					});

				} else
					$.callback(response);

			});
		}
	});

	NEWACTION('Pipeline_docs', {
		summary: `Returns the rules and the documentation for writing a code of a project: the own cookbook of the project (source "project"), the cookbook of the server (source "server") and the Total.js 5 cookbook (source "total5", recipes and conventions for building apps on this framework).

- "path" is the path of a project from "Pipeline_projects"; the Total.js 5 cookbook is included when the project is a Total.js 5 application or when the path is not defined
- without "section" and "search" it returns the list of sections, call it first
- "section" (an id or a part of the name of the section) returns the whole text of the section
- "search" returns the lines that contain the text, with the ids of their sections

IMPORTANT: read the related sections before implementing or modifying a code and prefer them over assumptions or general framework knowledge. The sources "project" and "server" take precedence over "total5".`,
		input: 'path,section,search',
		output: 'sections:[id,source,name,size:Number],id,source,name,content,items:[id,source,name,text],truncated:Boolean,warning',
		internal: RULE,
		action: async function($, model) {

			if (forward($, model))
				return;

			const response = {};
			const path = model.path ? normalize(model.path) : '/';

			if (invalidpath($, path))
				return;

			const dir = root(path);
			let sections = [];
			let type = 'total5';
			let body;

			if (path !== '/' && denied($, path))
				return;

			if (path !== '/') {
				type = await projecttype(dir);
				body = await cookbook(dir);
				if (body)
					sections = sections.concat(docsparse(body, 'project', 'P'));
			}

			body = await cookbook(ROOT);

			if (body)
				sections = sections.concat(docsparse(body, 'server', 'S'));

			if (type === 'total5') {
				// The Total.js 5 cookbook doesn't have to be available (the file "total5.md" is missing next to this script)
				let doc = await new Promise(resolve => docs((err, doc) => resolve(err ? null : doc)));
				if (doc)
					sections = sections.concat(doc.sections);
				else
					response.warning = 'The Total.js 5 cookbook is not available on this computer (the file "' + DOCS_FILENAME + '" is missing in the framework).';
			}

			if (model.section) {

				let section = docssection(sections, model.section + '');
				if (section) {
					response.id = section.id;
					response.source = section.source;
					response.name = section.name;
					response.content = section.content;
					$.callback(response);
				} else
					$.invalid('The section "' + model.section + '" not found, call the tool without "section" for the list of sections.');

				return;
			}

			if (model.search) {

				const search = (model.search + '').toLowerCase();
				const limit = 50;

				response.items = [];
				response.truncated = false;

				for (let section of sections) {
					for (let line of section.lines) {
						if (line.toLowerCase().indexOf(search) !== -1) {
							if (response.items.length >= limit) {
								response.truncated = true;
								break;
							}
							response.items.push({ id: section.id, source: section.source, name: section.name, text: line.trim().max(200, '...') });
						}
					}
				}

				$.callback(response);
				return;
			}

			response.sections = [];

			for (let section of sections)
				response.sections.push({ id: section.id, source: section.source, name: section.name, size: section.content.length });

			$.callback(response);
		}
	});

	NEWACTION('Pipeline_search', {
		summary: 'Searches for text across files in the remote project and returns matching paths, line numbers, character indexes, and lines. Use it to locate code, references, routes, functions, variables, or configuration before reading or editing files. The optional "path" restricts the search to a directory, e.g. to the path of a project from "Pipeline_projects".',
		input: '*search,path',
		output: 'items:[path,line:Number,ch:Number,text],truncated:Boolean',
		internal: RULE,
		action: function($, model) {

			if (forward($, model))
				return;

			const response = {};
			const limit = 100;
			const path = normalize(model.path || '/');

			if (invalidpath($, path))
				return;

			const dir = root(path);

			response.items = [];
			response.truncated = false;

			Utils.ls(dir, function(files) {

				files.wait(function(filename, next) {

					if (response.items.length >= limit) {
						response.truncated = true;
						next();
						return;
					}

					const stream = Total.Fs.createReadStream(filename);
					const name = relative(filename);
					let count = 0;
					let done = false;

					const end = function() {
						if (!done) {
							done = true;
							next();
						}
					};

					stream.on('error', end);
					stream.on('data', customstreamer(function(line, lineindex) {

						if (count > 20 || response.items.length >= limit)
							return;

						const index = line.indexOf(model.search);

						if (index !== -1) {
							let beg = index - 20;
							if (beg < 0)
								beg = 0;
							response.items.push({ path: name, line: lineindex + 1, ch: index, text: line.substring(beg).max(50, '...').trim() });
							count++;
						}

					}, stream, end));

				}, function() {
					$.callback(response);
				}, 3);

			}, function(filename, isdir) {

				let path = relative(filename, dir);

				if (skip(path, isdir))
					return false;

				// Only files which the caller can work with
				if (!isdir)
					return SEARCH[Utils.getExtension(path)] === 1 && allowed($, relative(filename));

				return true;
			});
		}
	});
}

exports.tools = tools;

// ====================================================
// Helpers
// ====================================================

// Returns an absolute path of the project path
function root(path) {
	return Total.Path.join(ROOT, path || '');
}

// Returns a project path (with "/") of the absolute path
// dir {String} optional, the path is relative to this directory (default: the root)
function relative(path, dir) {
	path = path.substring((dir || ROOT).length).replace(/\\/g, '/');
	return path[0] === '/' ? path : ('/' + path);
}

// Returns a directory with the revisions
function backup() {
	return Total.Path.join(ROOT, STORAGE);
}

// Returns a filename of the revision
function revision(path, rev) {
	return Total.Path.join(backup(), HASH(path, true) + '_' + rev + '.rev');
}

// Skips internal directories in "tree" and "search"
// path {String} a path relative to the listed directory
function skip(path, isdir) {

	if (isdir && !path.endsWith('/'))
		path += '/';

	// In any depth, because the root can contain more projects
	for (let m of SKIP) {
		if (path.includes(m))
			return true;
	}

	// In the listed directory only
	for (let m of SKIPROOT) {
		if (path.startsWith(m))
			return true;
	}

	return false;
}

// Returns a hostname of the project according to the name of its directory
// Key: "domain_tld-subdomain1-subdomain2" --> "subdomain2.subdomain1.domain.tld"
// "openplatform_cloud-metrostav-api" --> "api.metrostav.openplatform.cloud"
// "my-company_sk-api" --> "api.my-company.sk"
function hostname(name) {

	name = name.toLowerCase();

	// The first "_" separates the domain from the TLD, so the domain can contain "-"
	let index = name.indexOf('_');
	let domain = index === -1 ? '' : name.substring(0, index);
	let arr = name.substring(index + 1).split('-');

	// The TLD can have more parts: "company_co_uk" --> "company.co.uk"
	let tld = arr.shift().replace(/_/g, '.');

	arr.reverse();
	arr.push(domain ? (domain + '.' + tld) : tld);
	return arr.join('.');
}

// Returns a type of the project: "total5", "total4", "total.js" (Total.js 3 and older) or "" (unknown)
// It is detected from the dependencies in "package.json" or from "require()" in "index.js"
async function projecttype(dir) {

	try {
		let meta = (await Total.FsPromises.readFile(Total.Path.join(dir, 'package.json'), 'utf8')).parseJSON();
		for (let type of TYPES) {
			if ((meta.dependencies && meta.dependencies[type]) || (meta.devDependencies && meta.devDependencies[type]))
				return type;
		}
	} catch {}

	try {
		let body = await Total.FsPromises.readFile(Total.Path.join(dir, 'index.js'), 'utf8');
		// require('total5'), require("total5") or require('total4/debug')
		for (let type of TYPES) {
			if (new RegExp('require\\([\'"]' + type.replace('.', '\\.') + '[\'"/]').test(body))
				return type;
		}
	} catch {}

	return '';
}

// Returns a filename of the own cookbook in the directory (or "")
async function cookbookfile(dir) {

	for (let name of COOKBOOK) {
		let filename = Total.Path.join(dir, name);
		try {
			await Total.FsPromises.access(filename);
			return filename;
		} catch {}
	}

	return '';
}

// Returns a content of the own cookbook in the directory (or "")
async function cookbook(dir) {

	let filename = await cookbookfile(dir);

	if (filename) {
		try {
			return await Total.FsPromises.readFile(filename, 'utf8');
		} catch {}
	}

	return '';
}

// Parses a cookbook to sections
// source {String} "total5", "server" or "project"
// prefix {String} optional, a prefix of ids of sections
// Without the prefix the sections are the headers "## 1. Name" (the Total.js 5 cookbook), their numbers are ids.
// With the prefix the sections are all headers "## Name", ids are generated: "P1", "P2", etc.
function docsparse(body, source, prefix) {

	const sections = [];
	const lines = body.split('\n');
	let section = null;
	let code = false;

	for (let line of lines) {

		// Headers inside a block of code are not headers
		if (line.substring(0, 3) === '```')
			code = !code;

		let match = code ? null : line.match(prefix ? (/^## (.+)$/) : (/^## (\d+)\. (.+)$/));

		if (match) {
			section = { id: prefix ? (prefix + (sections.length + 1)) : match[1], source: source, name: (prefix ? match[1] : match[2]).trim(), lines: [] };
			sections.push(section);
		} else if (!section && prefix && line.trim()) {
			// A text before the first header
			section = { id: prefix + '1', source: source, name: 'Introduction', lines: [] };
			sections.push(section);
		}

		section && section.lines.push(line);
	}

	for (let section of sections)
		section.content = section.lines.join('\n').trim();

	return sections;
}

// Finds a section according to its id or a part of its name
function docssection(sections, value) {

	value = value.trim().toLowerCase();

	for (let section of sections) {
		if (section.id.toLowerCase() === value || section.name.toLowerCase() === value)
			return section;
	}

	for (let section of sections) {
		if (section.name.toLowerCase().indexOf(value) !== -1)
			return section;
	}
}

// Returns the Total.js 5 cookbook: callback(err, doc)
// The cookbook is the file "total5.md" next to this script. It's parsed once and kept in the memory,
// a changed file (e.g. after an update of the framework) is read again.
function docs(callback) {
	Total.Fs.stat(DOCS.filename, function(err, stat) {

		if (err) {
			DOCS.sections = null;
			callback('The documentation is not available: ' + DOCS.filename);
			return;
		}

		let modified = stat.mtimeMs;

		if (DOCS.sections && DOCS.modified === modified) {
			callback(null, DOCS);
			return;
		}

		Total.Fs.readFile(DOCS.filename, 'utf8', function(err, body) {

			let sections = err ? null : docsparse(body, 'total5');

			if (sections && sections.length) {
				DOCS.sections = sections;
				DOCS.modified = modified;
				callback(null, DOCS);
			} else {
				DOCS.sections = null;
				callback(err ? ('The documentation is not available: ' + DOCS.filename) : ('The documentation has an unexpected format: ' + DOCS.filename));
			}
		});
	});
}

// Returns a project path: it starts with "/" and it is relative to the project root
// - an absolute path of the project is converted to the project path ("/www/app/index.js" --> "/index.js")
// - a path with ".." returns "null", the tool must refuse it (see "denied()" and "invalidpath()")
// - dots in names are kept ("file..min.js")
function normalize(path) {

	path = (path || '').replace(/\\/g, '/');

	// An absolute path of the project
	let dir = ROOT.replace(/\\/g, '/');
	if (dir.length > 1 && dir[dir.length - 1] === '/')
		dir = dir.substring(0, dir.length - 1);

	if (dir.length > 1 && (path === dir || path.substring(0, dir.length + 1) === dir + '/'))
		path = path.substring(dir.length);

	let arr = path.split('/');
	let output = '';

	for (let m of arr) {

		if (!m || m === '.')
			continue;

		if (m === '..')
			return null;

		output += '/' + m;
	}

	return output || '/';
}

// Refuses the tool when the path is invalid, it returns "true" when the tool is refused
function invalidpath($, path) {
	if (path == null) {
		$.invalid(ERR_PATH);
		return true;
	}
}

function customstreamer(callback, stream, done) {

	let indexer = 0;
	let buffer = Buffer.alloc(0);
	let canceled = false;
	let beg = Buffer.from('\n', 'utf8');
	let length = beg.length;

	let fn = function(chunk) {

		if (!chunk || canceled)
			return;

		CONCAT[0] = buffer;
		CONCAT[1] = chunk;

		let f = 0;

		if (buffer.length) {
			f = buffer.length - beg.length;
			if (f < 0)
				f = 0;
		}

		buffer = Buffer.concat(CONCAT);

		let index = buffer.indexOf(beg, f);
		if (index === -1)
			return;

		while (index !== -1) {

			if (callback(buffer.toString('utf8', 0, index + length), indexer++) === false)
				canceled = true;

			if (canceled)
				return;

			buffer = buffer.slice(index + length);
			index = buffer.indexOf(beg);
			if (index === -1)
				return;
		}
	};

	stream && stream.on('end', function() {
		callback(buffer.toString('utf8'), indexer);
		done && done();
	});

	return fn;
}

// ====================================================
// CLI
// ====================================================

// For testing purposes
exports.changelogdecode = changelogdecode;

if (require.main === module) {

	const url = process.argv[2] || process.env.PIPELINE_URL;
	const dir = process.argv[3] || process.env.PIPELINE_DIR;

	if (url) {
		exports.connect(url, dir);
	} else {
		console.log('Usage: node pipeline.js <url> [dir]');
		console.log('       node pipeline.js "https://yourmcpserver.com/?id=myproject" /www/');
		process.exit(1);
	}
}
