/* eslint-disable */

const Fs = require('fs');
const Path = require('path');

// The state before the framework and the MCP tools are loaded
const DATABASES = Path.join(__dirname, 'databases');
const REVISIONS = Path.join(__dirname, 'revisions');
const HASDATABASES = Fs.existsSync(DATABASES);
const HASREVISIONS = Fs.existsSync(REVISIONS);
const OLDFILE = Path.join(DATABASES, 'memorize_revisions.json');
const NEWFILE = Path.join(REVISIONS, 'revisions.json');
const NAME = 'tmp-mcp-revisions-' + Date.now();

function remove(path) {
	try {
		Fs.rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	} catch (e) {}
}

// The test needs a clean state, it does nothing in a directory with real revisions
const CAN = !HASREVISIONS && !Fs.existsSync(OLDFILE);

if (CAN) {
	// Meta data of an older version: MEMORIZE('revisions')
	Fs.mkdirSync(DATABASES, { recursive: true });
	Fs.writeFileSync(OLDFILE, JSON.stringify({ paths: { '/old/file.txt': 3 } }));
}

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8510;
const LOGFILE = Path.join(REVISIONS, 'revisions.log');

CONF.$imprint = false;

process.on('exit', function() {
	if (CAN) {
		remove(REVISIONS);
		remove(OLDFILE);
		!HASDATABASES && remove(DATABASES);
		remove(Path.join(__dirname, NAME));
	}
});

const Remote = require('../../remote');
Remote.tools();

// A fake MCP proxy: the project connects here and the test sends tools to it
var proxy = { client: null, callbacks: {}, index: 0 };

ROUTE('SOCKET /proxy/', function($) {
	$.on('message', function(client, msg) {
		if (msg.TYPE === 'init') {
			proxy.client = client;
			client.send({ TYPE: 'init', name: 'Test', version: '1' });
		} else if (msg.id && proxy.callbacks[msg.id]) {
			proxy.callbacks[msg.id](msg);
			delete proxy.callbacks[msg.id];
		}
	});
});

function proxycall(name, input, user, ip, ua) {
	return new Promise(function(resolve) {
		var id = 'call' + (++proxy.index);
		var timer = setTimeout(() => resolve(null), 3000);
		proxy.callbacks[id] = function(msg) {
			clearTimeout(timer);
			resolve(msg);
		};
		proxy.client.send({ id: id, name: name, input: input, user: user, ip: ip, ua: ua });
	});
}

// The log of operations
function log() {
	try {
		return Fs.readFileSync(LOGFILE, 'utf8').split('\n').filter(line => line).map(line => JSON.parse(line));
	} catch (e) {
		return [];
	}
}

F.run({ port: PORT, release: true, watcher: false });

function meta() {
	try {
		return JSON.parse(Fs.readFileSync(NEWFILE, 'utf8'));
	} catch (e) {
		return null;
	}
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

ON('ready', function() {

	Test.push('MCP revisions', function(next) {

		if (!CAN) {
			Test.print('Meta data of revisions (skipped, the directory contains revisions)', null);
			next();
			return;
		}

		(async function() {

			var data = meta();

			try {

			// Meta data of an older version are moved
			Test.print('Meta data are moved from /databases/memorize_revisions.json', data && data.paths && data.paths['/old/file.txt'] === 3 && !Fs.existsSync(OLDFILE) ? null : (JSON.stringify(data) + ', old file: ' + Fs.existsSync(OLDFILE)));

			var path = '/' + NAME + '/a.txt';

			await ACTION('App_write', { path: path, content: 'a' }).promise();
			await ACTION('App_write', { path: path, content: 'b' }).promise();
			await wait(200);

			data = meta();
			Test.print('Meta data are stored in /revisions/revisions.json', data && data.paths[path] === 2 && data.paths['/old/file.txt'] === 3 && Object.keys(data).join(',') === 'paths' ? null : JSON.stringify(data));
			Test.print('Meta data are not stored via MEMORIZE()', !Fs.existsSync(OLDFILE) ? null : 'memorize_revisions.json exists');

			var read = await ACTION('App_read', { paths: [path] }).promise();
			Test.print('App_read returns the revision', read && read.items && read.items[0].revision === 2 ? null : JSON.stringify(read));

			var restore = await ACTION('App_restore', { path: path, revision: 1 }).promise();
			Test.print('App_restore returns the content of the revision', restore && !restore.error && restore.content === 'a' ? null : JSON.stringify(restore));

			await ACTION('App_move', { from: path, to: '/' + NAME + '/b.txt' }).promise();
			await wait(200);
			data = meta();
			Test.print('App_move', data && data.paths[path] === undefined && data.paths['/' + NAME + '/b.txt'] === 2 ? null : JSON.stringify(data));

			// Revisions of a deleted file are kept
			var del = await ACTION('App_delete', { path: '/' + NAME + '/b.txt' }).promise();
			await wait(200);
			data = meta();
			Test.print('App_delete keeps revisions', del && del.deleted && del.revision === 2 && !Fs.existsSync(Path.join(__dirname, NAME, 'b.txt')) && data && data.paths['/' + NAME + '/b.txt'] === 2 && data.paths['/old/file.txt'] === 3 ? null : JSON.stringify([del, data]));

			restore = await ACTION('App_restore', { path: '/' + NAME + '/b.txt', revision: del.revision }).promise();
			read = await ACTION('App_read', { paths: ['/' + NAME + '/b.txt'] }).promise();
			Test.print('A deleted file can be restored', restore && restore.content === 'b' && read.items[0].error === 'FILE_NOT_FOUND' && read.items[0].revision === 2 ? null : JSON.stringify([restore, read]));

			// A file without revisions and a file changed outside of the tools are stored before removing
			Fs.writeFileSync(Path.join(__dirname, NAME, 'e.txt'), 'untracked');
			del = await ACTION('App_delete', { path: '/' + NAME + '/e.txt' }).promise();
			restore = await ACTION('App_restore', { path: '/' + NAME + '/e.txt', revision: del.revision }).promise();
			Test.print('App_delete stores a file without revisions', del && del.deleted && del.revision === 1 && restore.content === 'untracked' ? null : JSON.stringify([del, restore]));

			// A new file on the path of a deleted file continues in revisions
			var again = await ACTION('App_write', { path: '/' + NAME + '/e.txt', content: 'again' }).promise();
			Test.print('App_write after App_delete', again && again.revision === 2 && again.created === true ? null : JSON.stringify(again));

			// A directory: revisions of its files are kept
			await ACTION('App_write', { path: '/' + NAME + '/dir/f.txt', content: 'f1' }).promise();
			Fs.writeFileSync(Path.join(__dirname, NAME, 'dir', 'f.txt'), 'f2');
			del = await ACTION('App_delete', { path: '/' + NAME + '/dir' }).promise();
			restore = await ACTION('App_restore', { path: '/' + NAME + '/dir/f.txt', revision: 2 }).promise();
			Test.print('App_delete of a directory keeps revisions', del && del.deleted && !Fs.existsSync(Path.join(__dirname, NAME, 'dir')) && restore.content === 'f2' ? null : JSON.stringify([del, restore]));

			// A file which exists without revisions: the original content is stored before the change
			path = '/' + NAME + '/c.txt';
			Fs.writeFileSync(Path.join(__dirname, NAME, 'c.txt'), 'original');

			var write = await ACTION('App_write', { path: path, content: 'changed' }).promise();
			restore = await ACTION('App_restore', { path: path, revision: 1 }).promise();
			var restore2 = await ACTION('App_restore', { path: path, revision: 2 }).promise();
			Test.print('App_write stores the original content of an existing file', write && write.revision === 2 && write.created === false && restore.content === 'original' && restore2.content === 'changed' ? null : JSON.stringify([write, restore, restore2]));

			// The same content as the last revision is not stored again
			write = await ACTION('App_write', { path: path, content: 'changed2' }).promise();
			Test.print('App_write does not duplicate the last revision', write && write.revision === 3 ? null : JSON.stringify(write));

			// A file changed outside of the tools
			Fs.writeFileSync(Path.join(__dirname, NAME, 'c.txt'), 'manual');
			write = await ACTION('App_write', { path: path, content: 'changed3' }).promise();
			restore = await ACTION('App_restore', { path: path, revision: 4 }).promise();
			restore2 = await ACTION('App_restore', { path: path, revision: 5 }).promise();
			Test.print('App_write stores a content changed outside of the tools', write && write.revision === 5 && restore.content === 'manual' && restore2.content === 'changed3' ? null : JSON.stringify([write, restore, restore2]));

			// A new file has only the revision with the new content
			write = await ACTION('App_write', { path: '/' + NAME + '/d.txt', content: 'new' }).promise();
			Test.print('App_write of a new file', write && write.revision === 1 && write.created === true ? null : JSON.stringify(write));

			// The log of operations: /revisions/revisions.log
			var lines = log();
			var types = lines.map(line => line.type).join(',');
			Test.print('Operations are written to /revisions/revisions.log', types === 'write,write,move,delete,backup,delete,write,write,backup,delete,backup,write,write,backup,write,write' && lines.every(line => line.user === undefined &&!isNaN(new Date(line.dt).getTime())) ? null : types + ' ' + JSON.stringify(lines[0]));

			var first = lines[0];
			var last = lines[lines.length - 1];
			Test.print('A line of the log', first.path === '/' + NAME + '/a.txt' && first.revision === 1 && first.created === true && last.path === '/' + NAME + '/d.txt' && lines[2].from === '/' + NAME + '/a.txt' && lines[2].to === '/' + NAME + '/b.txt' && lines[9].directory === true ? null : JSON.stringify([first, lines[2], lines[9], last]));

			// The name of the user
			await ACTION('App_mkdir', { path: '/' + NAME + '/users' }).user({ id: '1', name: 'Peter' }).promise();
			await ACTION('App_shell', { cmd: 'node --version' }).user({ id: '2', name: 'Lucia' }).promise();
			lines = log();
			var mkdir = lines[lines.length - 2];
			var shell = lines[lines.length - 1];
			Test.print('The log contains the name of the user', mkdir.type === 'mkdir' && mkdir.user === 'Peter' && mkdir.path === '/' + NAME + '/users' && shell.type === 'shell' && shell.user === 'Lucia' && shell.cmd === 'node --version' ? null : JSON.stringify([mkdir, shell]));

			// The project connected to the MCP proxy: "msg.user" is the name of the user
			Remote.mcp('ws://127.0.0.1:' + PORT + '/proxy/?id=test');

			for (var i = 0; i < 30 && !proxy.client; i++)
				await wait(100);

			await wait(100);

			var res = proxy.client ? await proxycall('App_write', { path: '/' + NAME + '/proxy.txt', content: 'proxy' }, 'Peter', '10.0.0.5', 'Chrome 120') : null;
			lines = log();
			last = lines[lines.length - 1];
			Test.print('MCP proxy: "msg.user" is the user in the log', res && !res.error && res.output.revision === 1 && last.type === 'write' && last.user === 'Peter' && last.path === '/' + NAME + '/proxy.txt' ? null : JSON.stringify([res, last]));
			Test.print('MCP proxy: "msg.ip" and "msg.ua" are in the log', last.ip === '10.0.0.5' && last.ua === 'Chrome 120' ? null : JSON.stringify(last));

			res = proxy.client ? await proxycall('App_write', { path: '/' + NAME + '/proxy.txt', content: 'proxy2' }) : null;
			lines = log();
			last = lines[lines.length - 1];
			Test.print('MCP proxy: without "msg.user", "msg.ip" and "msg.ua"', res && !res.error && res.output.revision === 2 && last.type === 'write' && last.user === 'AI' && last.ip === undefined && last.ua === undefined ? null : JSON.stringify([res, last]));

			// A direct call from a request: the IP address and the user-agent of the request
			res = await ACTION('App_mkdir', { path: '/' + NAME + '/request' }, { ip: '10.0.0.9', ua: '', headers: { 'user-agent': 'mcp-client/1.0' } }).promise();
			lines = log();
			last = lines[lines.length - 1];
			Test.print('A call from a request: IP address and user-agent', last.type === 'mkdir' && last.ip === '10.0.0.9' && last.ua === 'mcp-client/1.0' ? null : JSON.stringify(last));

			res = proxy.client ? await proxycall('App_write', { path: '/' + NAME + '/proxy.txt', content: 'proxy3' }, { name: 'object' }) : null;
			lines = log();
			last = lines[lines.length - 1];
			Test.print('MCP proxy: "msg.user" must be a string', res && !res.error && last.user === 'AI' ? null : JSON.stringify([res, last]));

			} catch (e) {
				Test.print('MCP tools', e + '');
			}

			next();
		})();
	});

	Test.run();
});
