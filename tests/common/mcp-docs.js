/* eslint-disable */

// The tools create the "databases" directory (MEMORIZE), it's removed when the test ends
const DATABASES = require('path').join(__dirname, 'databases');
const HASDATABASES = require('fs').existsSync(DATABASES);

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

process.on('exit', function() {
	try {
		!HASDATABASES && require('fs').rmSync(DATABASES, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	} catch (e) {}
});

const PORT = 8499;
const DOCSPORT = 8500;
const Http = require('http');
const Remote = require('../../remote');

Remote.tools();

// A fake documentation with ETag
var version = 1;
var requests = { full: 0, notmodified: 0 };

function markdown() {
	return [
		'# Cookbook',
		'',
		'## Contents',
		'',
		'1. [First](#1-first)',
		'',
		'## 1. First section',
		'',
		'The text of the first section, version ' + version + '.',
		'',
		'```bash',
		'## 9. A header inside a block of code',
		'```',
		'',
		'## 2. Second: WebSockets',
		'',
		'The text about SOCKETS.'
	].join('\n');
}

var server = Http.createServer(function(req, res) {
	var etag = '"v' + version + '"';
	if (req.headers['if-none-match'] === etag) {
		requests.notmodified++;
		res.writeHead(304, { etag: etag });
		res.end();
	} else {
		requests.full++;
		res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', etag: etag });
		res.end(markdown());
	}
});

CONF.$imprint = false;

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('MCP tool App_docs', function(next) {

		var errors = [];
		var check = (name, is, value) => !is && errors.push(name + (value === undefined ? '' : (': ' + JSON.stringify(value))));
		var call = model => new Promise(resolve => ACTION('App_docs', model || {}).callback((err, response) => resolve(err ? { error: err } : response)));
		var expire = () => Remote.docs.checked = 0;

		Remote.docs.url = 'http://127.0.0.1:' + DOCSPORT + '/COOKBOOK.md';

		server.listen(DOCSPORT, '127.0.0.1', async function() {

			try {

				var list = await call();
				check('The list of sections', list.sections && list.sections.length === 2 && list.sections[0].id === 1 && list.sections[0].name === 'First section' && list.sections[1].id === 2 && list.url === Remote.docs.url, list);

				var section = await call({ section: '1' });
				check('A section according to its number', section.id === 1 && section.content.startsWith('## 1. First section') && section.content.includes('version 1') && section.content.includes('## 9. A header inside') && !section.content.includes('SOCKETS'), section);

				section = await call({ section: 'websockets' });
				check('A section according to a part of its name', section.id === 2 && section.content.includes('SOCKETS'), section);

				section = await call({ section: '99' });
				check('An unknown section returns an error', !!section.error, section);

				var search = await call({ search: 'sockets' });
				check('Search', search.items && search.items.length === 2 && search.items[0].id === 2 && search.truncated === false, search);

				check('The documentation is downloaded once', requests.full === 1 && requests.notmodified === 0, requests);

				// The cached version is verified with ETag
				expire();
				section = await call({ section: '1' });
				check('An unchanged documentation is not downloaded again', requests.full === 1 && requests.notmodified === 1 && section.content.includes('version 1'), requests);

				// A changed documentation is downloaded
				version = 2;
				section = await call({ section: '1' });
				check('The cache is used until it expires', requests.full === 1 && section.content.includes('version 1'), requests);

				expire();
				section = await call({ section: '1' });
				check('A changed documentation is downloaded', requests.full === 2 && section.content.includes('version 2'), requests);

				// The server is not available: the cached version is used
				await new Promise(resolve => server.close(resolve));
				expire();
				section = await call({ section: '1' });
				check('The cached version is used when the server is not available', section.content && section.content.includes('version 2'), section);

				// Nothing is cached
				expire();
				Remote.docs.sections = null;
				section = await call({ section: '1' });
				check('An error without the cached version', !!section.error, section);

				var info = await ACTION('App_info').promise();
				check('App_info returns the address of the documentation', info.documentation === Remote.docs.url, info);

			} catch (e) {
				errors.push(e + '');
			}

			server.listening && server.close();
			Test.print('App_docs: sections, search, cache and ETag', errors.length ? errors.join('; ') : null);
			next();
		});
	});

	Test.run();
});
