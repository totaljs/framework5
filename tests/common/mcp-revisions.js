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

const PORT = 8507;

CONF.$imprint = false;

process.on('exit', function() {
	if (CAN) {
		remove(REVISIONS);
		remove(OLDFILE);
		!HASDATABASES && remove(DATABASES);
		remove(Path.join(__dirname, NAME));
	}
});

require('../../remote').tools();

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

			await ACTION('App_delete', { path: '/' + NAME + '/b.txt' }).promise();
			await wait(200);
			data = meta();
			Test.print('App_delete', data && data.paths['/' + NAME + '/b.txt'] === undefined && data.paths['/old/file.txt'] === 3 ? null : JSON.stringify(data));

			} catch (e) {
				Test.print('MCP tools', e + '');
			}

			next();
		})();
	});

	Test.run();
});
