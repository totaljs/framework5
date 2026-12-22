/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Http = require('http');
const PORT = 8526;

CONF.$imprint = false;

var reads = 0;
var sessions = [];

var opt = F.TBuilders.builtinauth({
	secret: 'test',
	cookie: 'auth',
	localize: user => user ? 'sk' : 'en',
	onread: function(meta, callback) {
		reads++;
		setTimeout(() => meta.userid === 'missing' ? callback(404) : callback(null, { id: meta.userid }), 50);
	},
	onsession: function(session, $, init) {
		sessions.push(!!init);
	}
});

var token = opt.sign('session1', 'peter');
var missing = opt.sign('session2', 'missing');

ROUTE('+GET /me/', $ => $.json({ user: $.user.id, sessionid: $.sessionid, session: $.session ? $.session.userid : null, language: $.language }));
ROUTE('-GET /me/', $ => $.json({ user: null, language: $.language }));
NEWACTION('Test|hello', { route: 'API /api/', action: $ => $.success('hello') });
NEWACTION('Test|bad', { route: 'API /api/', action: $ => $.invalid('Problem') });
NEWACTION('Test|publish', { publish: '*id:String, address:{city:String}', action: $ => $.publish({ id: '1', address: { city: 'BB' }, password: 'secret' }).success() });
NEWACTION('Test|publish_input', { input: '*name:String', publish: '+dt:Date', action: $ => $.publish({ name: 'A', dt: 1, token: 'secret' }).success() });

function request(url, headers, body) {
	return new Promise(function(resolve) {
		var req = Http.request({ host: '127.0.0.1', port: PORT, path: url, method: body ? 'POST' : 'GET', headers: Object.assign(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}, headers), agent: false, timeout: 2000 }, function(res) {
			var data = '';
			res.on('data', chunk => data += chunk);
			res.on('end', () => resolve({ status: res.statusCode, body: data, json: data[0] === '{' || data[0] === '[' ? JSON.parse(data) : null }));
		});
		req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: 'no response' }); });
		req.on('error', err => resolve({ status: 0, body: err + '' }));
		req.end(body);
	});
}

F.http({ load: 'none', port: PORT, ip: '127.0.0.1' });

Test.push('Builders fixes', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail || null).substring(0, 400)));

	setTimeout(async function() {

		try {

			var chrome = { cookie: 'auth=' + token, 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/120.0' };
			var firefox = { cookie: 'auth=' + token, 'user-agent': 'Mozilla/5.0 (Macintosh) Firefox/120.0' };

			// The first request reads the session, others wait for it
			var first = request('/me/', chrome);
			await new Promise(resolve => setTimeout(resolve, 20));
			var r = await Promise.all([first, request('/me/', chrome), request('/me/', chrome), request('/me/', firefox)]);

			check('The session is read only once', reads === 1, reads);
			check('Parallel requests have a session', r.slice(0, 3).every(n => n.json && n.json.user === 'peter' && n.json.sessionid === 'session1' && n.json.session === 'peter' && n.json.language === 'sk'), r);
			check('A parallel request with a different user agent is not authorized', r[3].json && r[3].json.user === null && r[3].json.language === 'en', r[3]);
			check('onsession is called for each authorized request', sessions.join(',') === 'true,false,false', sessions);

			r = await Promise.all([request('/me/', chrome), request('/me/', firefox), request('/me/', {})]);
			check('The existing session', r[0].json.sessionid === 'session1' && r[1].json.user === null && r[2].json.user === null, r);

			r = await Promise.all([1, 2, 3].map(() => request('/me/', { cookie: 'auth=' + missing, 'user-agent': 'Chrome' })));
			check('A missing session', r.every(n => n.json && n.json.user === null), r);

			// API
			r = await request('/api/', {}, '{"schema":"Test|hello"}');
			check('API with an existing schema', r.status === 200 && r.json && r.json.value === 'hello', r);
			for (let name of ['constructor', '__proto__', 'toString', 'nothing']) {
				let response = await request('/api/', {}, '{"schema":"' + name + '"}');
				check('API with the schema "' + name + '"', response.status === 400, response);
			}

			// Actions
			var error = await new Promise(resolve => ACTION('Test|bad').callback(resolve));
			check('$.invalid() in the action', error && error.items.length === 1 && error.items[0].error === 'Problem', error);

			var beg = process.hrtime.bigint();
			for (var i = 0; i < 200; i++)
				await new Promise(resolve => ACTION('Test|bad').callback(resolve));
			var duration = Number(process.hrtime.bigint() - beg) / 1e6;
			check('$.invalid() does not wait', duration < 150, duration);

			// Dictionary
			var translate = F.translate;
			F.translate = (language, text) => language + ':' + text;
			error = new ErrorBuilder();
			error.dictionary = { name: '@(Invalid name)', email: 'Invalid email' };
			error.push2('name');
			error.push2('email');
			var output = error.output('sk');
			F.translate = translate;
			check('A translated text in the dictionary', output[0].error === 'sk:@(Invalid name)' && output[1].error === 'Invalid email', output);

			// TMS
			var sent = [];
			var socket = F.TTMS.cache.socket;
			F.TTMS.cache.socket = { connections: { client: { tmsready: true, $subscribers: { 'Test|publish': true, 'Test|publish_input': true }}}, send: msg => sent.push(msg) };
			F.TTMS.cache.names = null;
			await ACTION('Test|publish').promise();
			await ACTION('Test|publish_input', { name: 'A' }).promise();
			F.TTMS.cache.socket = socket;
			F.TTMS.cache.names = null;
			sent = sent.filter(n => n.type === 'publish').map(n => n.data);
			check('publish() sends only declared fields', JSON.stringify(sent) === '[{"id":"1","address":{"city":"BB"}},{"name":"A","dt":1}]', sent);

		} catch (e) {
			Test.print('Unexpected error', e.stack);
		}

		next();
	}, 500);
});

Test.run();
