// Test: UIBuilder compiler and NEWCOMPONENT()

require('../../index');
require('../../test');

const Http = require('http');
const PORT = 8750;
const ORIGIN = 'http://127.0.0.1:' + PORT;

const equal = (name, value, expected) => Test.print(name, JSON.stringify(value) === JSON.stringify(expected) ? null : ('Expected ' + JSON.stringify(expected) + ', but got ' + JSON.stringify(value)));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const decode = val => decodeURIComponent(Buffer.from(val.substring(7), 'base64').toString('utf8'));
const component = code => '<script total>\n' + code + '\n</script>';
const failed = promise => promise.then(() => null, e => e.message || e + '');
const limit = promise => Promise.race([promise, wait(4000).then(() => { throw new Error('Timeout'); })]);

var requests = {};
var running = 0;
var maximum = 0;

const FILES = {
	'/auto/editor.html': "<script>\nexports.id = 'auto';\n\texports.render = 'auto';\n</script>",
	'/auto/render.html': '<b>č auto</b>',
	'/custom/editor.html': 'exports.render = "/custom/{0}.html";',
	'/custom/custom.html': '<b>custom</b>',
	'/base/editor.html': "exports.render = 'base64 JTNDYiUzRQ==';",
	'/norender/editor.html': "exports.id = 'norender';",
	'/loop.json': JSON.stringify({ loop: '/loop.json', auto: '/{0}/editor.html' }),
	'/list.json': JSON.stringify({ auto: '/{0}/editor.html', other: '/other.json', invalid: { url: 1 }, auto2: '@/auto/editor.html' }),
	'/other.json': JSON.stringify({ custom: '/custom/editor.html' }),
	'/component.html': component("exports.name = 'remote';")
};

for (let i = 0; i < 20; i++)
	FILES['/many/' + i + '/editor.html'] = "exports.render = 'auto';";

for (let i = 0; i < 20; i++)
	FILES['/many/' + i + '/render.html'] = '<i>' + i + '</i>';

function handler(req, res) {
	requests[req.url] = (requests[req.url] || 0) + 1;
	maximum = Math.max(maximum, ++running);
	setTimeout(function() {
		running--;
		res.statusCode = FILES[req.url] ? 200 : 404;
		res.end(FILES[req.url] || 'Not found');
	}, 10);
}

async function uibuilder() {

	var errors = [];
	var error = F.error;
	F.error = (err, name, url) => errors.push(name + ' ' + url);

	var compile = opt => limit(F.TUIBuilder.compile(opt));
	var download = opt => limit(F.TUIBuilder.download(opt));
	var children = [[{ component: 'auto', children: [[{ component: 'custom', children: [] }]] }, { component: 'base' }]];
	var schema = { id: 'id', origin: ORIGIN, children: children, components: { auto: '/{0}/editor.html', custom: ORIGIN + '/custom/editor.html', base: '/base/editor.html', norender: '/norender/editor.html' }, editor: {}, css: 'a', cssoutput: 'b' };

	var response = await compile({ schema: JSON.stringify(schema) });
	equal('UIBuilder: compile, URL addresses', response.components, { auto: ORIGIN + '/auto/render.html', custom: ORIGIN + '/custom/custom.html', base: 'base64 JTNDYiUzRQ==' });
	equal('UIBuilder: compile, unused component is not downloaded', requests['/norender/editor.html'] || 0, 0);
	equal('UIBuilder: compile, meta data', [response.id, response.css, response.compiled, response.editor === undefined, response.cssoutput === undefined, response.children], ['id', 'b', true, true, true, children]);

	response = await compile({ schema: schema, download: true });
	equal('UIBuilder: compile, HTML', [decode(response.components.auto), decode(response.components.custom), decode(response.components.base)], ['<b>č auto</b>', '<b>custom</b>', '<b>']);

	response = await compile({ schema: schema, local: true });
	equal('UIBuilder: compile, local', response.components, { auto: '#', custom: '#', base: '#' });

	response = await limit(new Promise(resolve => F.TUIBuilder.compile({ schema: schema, local: true }, (err, response) => resolve([err, response.compiled]))));
	equal('UIBuilder: compile, callback', response, [null, true]);

	equal('UIBuilder: invalid schema', await failed(compile({ schema: '{invalid' })), 'Invalid UI Builder schema');
	equal('UIBuilder: invalid schema in callback', await limit(new Promise(resolve => F.TUIBuilder.compile({ schema: null }, err => resolve(err.message)))), 'Invalid UI Builder schema');

	requests = {};
	response = await download({ origin: ORIGIN, components: { list: '/list.json' } });
	equal('UIBuilder: download, nested lists', Object.keys(response).sort(), ['auto', 'auto2', 'custom']);
	equal('UIBuilder: download, each URL only once', Object.values(requests).every(n => n === 1), true);

	// Relative URL in the list belongs to the server with the list
	response = await compile({ schema: { origin: 'http://127.0.0.1:1', components: { list: ORIGIN + '/list.json' }, children: [[{ component: 'auto' }]] } });
	equal('UIBuilder: origin of the list', response.components, { auto: ORIGIN + '/auto/render.html' });

	requests = {};
	response = await download({ origin: ORIGIN, components: { loop: '/loop.json' } });
	equal('UIBuilder: recursive list', [Object.keys(response), requests['/loop.json']], [['auto'], 1]);

	equal('UIBuilder: no errors', errors, []);
	response = await download({ origin: ORIGIN, components: { missing: '/missing.html', offline: 'http://127.0.0.1:1/a.html', invalid: 'invalid', file: '~' + __filename, auto: '/auto/editor.html' } });
	equal('UIBuilder: unavailable components are skipped', Object.keys(response), ['auto']);
	equal('UIBuilder: unavailable components are logged', errors.map(n => n.split(' ')[1]).sort(), ['file', 'invalid', 'missing', 'offline']);

	maximum = 0;
	var many = {};
	for (let i = 0; i < 20; i++)
		many['c' + i] = '/many/' + i + '/editor.html';
	response = await download({ origin: ORIGIN, components: many });
	equal('UIBuilder: parallel download', [Object.keys(response), decode(response.c19), maximum > 1 && maximum <= 8], [Object.keys(many), '<i>19</i>', true]);

	F.error = error;
}

async function components() {

	var compile = html => limit(NEWCOMPONENT(html));

	equal('Component: URL', (await compile(ORIGIN + '/component.html')).name, 'remote');
	equal('Component: URL with 404', await failed(compile(ORIGIN + '/missing.html')), 'HTTP status 404');
	equal('Component: missing file', (await failed(compile('missing'))).includes('ENOENT'), true);
	equal('Component: invalid content', await failed(compile('<b></b>')), 'Invalid component content');
	equal('Component: error in the code', await failed(compile(component('throw new Error("bad")'))), 'bad');
	equal('Component: error in install', await failed(compile(component('exports.install = function() { throw new Error("install") }'))), 'install');

	var logs = [];
	MAIN.testlogs = logs;

	var com = await compile(component(`exports.id = 'test';
exports.inputs = [{ id: 'in', schema: '*age:Number' }, { id: 'raw' }];
exports.config = { a: 1 };
exports.make = function(instance) {
	instance.message = msg => msg.input === 'raw' && instance.send('out', msg);
	instance.message_in = msg => MAIN.testlogs.push(msg.data.age);
	instance.close = () => MAIN.testlogs.push('close');
};
exports.uninstall = () => MAIN.testlogs.push('uninstall');`));

	var output = null;
	com.output = (instance, msg) => output = [msg.output, msg.data, msg.fromid === instance.id, msg.fromcomponent];

	var first = com.create({ b: 2 });
	equal('Component: config', first.config, { a: 1, b: 2 });

	first.input('in', { age: '30' });
	equal('Component: input with schema', logs, [30]);

	first.input('raw', { a: 1 });
	equal('Component: resending of a message', output, ['out', { a: 1 }, true, 'test']);

	first.send('out', 'data');
	equal('Component: send', output, ['out', 'data', true, 'test']);

	var second = com.create();
	first.remove();
	first.remove();
	equal('Component: removing twice', [com.instances.length, com.instances[0] === second], [1, true]);

	for (let i = 0; i < 4; i++)
		com.create();

	logs.length = 0;
	com.remove();
	await wait(100);
	equal('Component: remove all', [logs, com.instances.length], [['close', 'close', 'close', 'close', 'close', 'uninstall'], 0]);

	com = await compile(component('exports.make = instance => instance.message_in = msg => MAIN.testlogs.push(msg.data);'));
	logs.length = 0;
	first = com.create();
	first.input('in', 'only');
	first.input('unknown', 'only');
	equal('Component: message_in without message', logs, ['only']);

	com.variables = { zero: 0, no: false, name: 'A B' };
	com.secrets = { key: 'secret', zero: 1 };
	equal('Component: variables', first.replace('{zero} {no} {{ name }} {key} {missing}'), '0 false A B secret {missing}');
	equal('Component: encoding', [first.replace('{name}|{missing}', null, 'url'), first.replace('{name}', null, 'json')], ['A%20B|{missing}', '"A B"']);
	equal('Component: data', first.replace('{user.name} {count}', { user: { name: 'X' }, count: 0 }), 'X 0');
	equal('Component: objects', [first.replace({ a: '{zero}', b: 1 }), first.replace(['{zero}', 2]), first.replace(null)], [{ a: '0', b: 1 }, ['0', 2], null]);
}

const server = Http.createServer(handler);

server.listen(PORT, '127.0.0.1', async function() {
	try {
		await uibuilder();
		await components();
		process.exit(0);
	} catch (e) {
		Test.print('Unexpected error', e.stack);
	}
});
