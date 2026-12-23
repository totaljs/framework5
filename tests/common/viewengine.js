/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Http = require('http');
const Path = require('path');
const PORT = 8710;

const dir = Fs.mkdtempSync(Path.join(require('os').tmpdir(), 'total5-views-'));
process.on('exit', () => Fs.rmSync(dir, { recursive: true, force: true }));
F.dir(dir);
Fs.mkdirSync(Path.join(dir, 'views'));
CONF.$imprint = false;
CONF.name = 'App';

var counter = 0;

// Each view is evaluated in the debug and release mode
function render(source, model, prepare) {
	var output = [];
	for (let debug of [true, false]) {
		global.DEBUG = debug;
		let view = new F.TViewEngine.View();
		view.repository.layout = '';
		view.model = model;
		prepare && prepare(view);
		try {
			output.push(F.TViewEngine.compile('view' + (counter++), source, debug)(view));
		} catch (e) {
			output.push('ERROR: ' + e.message);
		}
	}
	global.DEBUG = true;
	return output;
}

function check(source, model, expected, prepare) {
	var output = render(source, model, prepare);
	var name = source.replace(/\n/g, '\\n');
	Test.print(name.length > 100 ? (name.substring(0, 100) + '...') : name, output[0] === expected && output[1] === expected ? null : ('Expected "' + expected + '", debug: "' + output[0] + '", release: "' + output[1] + '"'));
}

Test.push('Views: comparisons and assignments', function(next) {
	check('@{model.a === 1 ? \'x\' : \'y\'}', { a: 1 }, 'x');
	check('@{model.a == 2 ? \'x\' : \'y\'}@{model.a != 2}@{model.a <= 1}@{model.a >= 2}', { a: 1 }, 'ytruetruefalse');
	check('@{model.items.filter(x => x > 1).length}', { items: [1, 2, 3] }, '2');
	check('@{model.a + \'?a=1\'}', { a: 'x' }, 'x?a=1');
	check('@{model.a + \'+\' + model.b}', { a: 'x', b: 'y' }, 'x+y');
	check('@{model.a + \'>\' + \'<\' + model.b}', { a: 'x', b: 'y' }, 'x&gt;&lt;y');
	check('[@{repository.a = model.a === 1}@{repository.b = \'=\'}@{repository.c = 1}@{repository.c++}@{repository.c += 2}] @{repository.a}@{repository.b}@{repository.c}', { a: 1 }, '[] true=4');
	next();
});

Test.push('Views: syntax', function(next) {
	check('@{helper bold(a, b)}<b>@{a}@{if b}!@{fi}</b>@{end}@{bold(\'<i>\')}@{bold(1, true)}', null, '<b>&lt;i&gt;</b><b>1!</b>');
	check('@{foreach version in model}@{foreach a in version.items}@{a}@{end}@{version.name}@{end}', [{ name: '<N>', items: [1, 2] }], '12&lt;N&gt;');
	check('@{foreach m in model}@{if m === 2}@{continue}@{fi}@{index}@{m},@{end}', [1, 2, 3], '01,23,');
	check('@{foreach m in model}@{m.key}=@{m.value};@{end}', { a: 1, b: 2 }, 'a=1;b=2;');
	check('<p title="@{model.f({ a:  \'x  y\' })}  z">#V0# #V7#</p>', { f: o => o.a }, '<p title="x  y  z">#V0# #V7#</p>');
	check('<b>@{{ skip }}</b>@{model}', 1, '<b>@{{ skip }}</b>1');
	check('@{if model > 1}A@{else if model < 1}B@{else}C@{fi}', 1, 'C');
	CONF.viewtext = 'it\'s \\ a\nb';
	check('@{\'%viewtext\'}', null, 'it&apos;s \\ a\nb');
	check('@{meta}', null, '<title>5 - App</title><meta property="og:image" content="https://a.b/?a=1&amp;b=&quot;" /><meta name="twitter:image" content="https://a.b/?a=1&amp;b=&quot;" />', function(view) {
		view.repository.title = 5;
		view.repository.image = 'https://a.b/?a=1&b="';
	});
	next();
});

Test.push('Views: errors', function(next) {

	for (let name of ['name', 'content', 'builder', 'cache']) {
		let output = render('@{' + name + '}', null);
		Test.print('Hidden variable: ' + name, output.every(m => m.startsWith('ERROR: ') && m.endsWith(name + ' is not defined')) ? null : 'Unexpected output: ' + output.join(' | '));
	}

	var output = render('<div>\n\n<!-- @{model.comment} -->\n<b>1</b>\n<b>@{model.a}</b>\n<script>\n\nvar a = 1;\n\n</script>\n<i>@{model.x.y}</i>\n@{model.a}</div>', { a: 1 });
	Test.print('A line of the error', output[0].includes('model.x.y - Line: 11 -') ? null : 'Unexpected error: ' + output[0]);
	next();
});

Test.push('Views: safe output', function(next) {

	var bad = '"><script>x</script>';
	var escaped = encodeURIComponent(bad);
	var query = obj => (view => view.query = obj);

	check('<a href="@{href(\'page\')}">', null, '<a href="?page=' + escaped + '">', query({ page: bad }));
	check('<a href="@{href(\'page\', 2)}">', null, '<a href="?' + escaped + '=1&page=2">', query({ [bad]: '1' }));
	check('<a href="@{href({ page: 2 })}">', null, '<a href="?' + escaped + '=1&page=2">', query({ [bad]: '1' }));
	check('<a href="@{href()}">', null, '<a href="?' + escaped + '=1">', query({ [bad]: '1' }));
	check('@{href(\'page\', 2, \'sort\')}', null, '?q=a%20b&page=2', query({ q: 'a b', sort: 'x' }));
	check('@{href(\'page\')}', null, '?page=5', query({ page: '5' }));

	var model = { a: '</script><!--' };
	var output = render('@{json(model, \'id\')}|@{json(model)}', model);
	var arr = output[0].split('|');
	var json = arr[0].replace('<script type="application/json" id="id">', '').replace('</script>', '');
	Test.print('json()', output[0] === output[1] && !json.includes('<') && JSON.parse(json).a === model.a && JSON.parse(arr[1]).a === model.a ? null : 'Unexpected output: ' + output[0]);
	check('<script>var a = @{json(model)};</script>', undefined, '<script>var a=undefined;</script>');
	next();
});

Test.push('Views: response', function(next) {

	Fs.writeFileSync(Path.join(dir, 'views', 'layout.html'), '<html>\n<body>\n  <div>\n    @{body}\n  </div>\n  <pre>\n  a\n  </pre>\n</body>\n</html>');
	Fs.writeFileSync(Path.join(dir, 'views', 'index.html'), '<ul>\n@{foreach m in model}\n  <li>\n    @{m}\n  </li>\n@{end}\n</ul>\n<script>\n  var a = 1;\n</script>');

	var minify = F.TMinificators.html;
	var count = 0;

	F.TMinificators.html = function(value) {
		count++;
		return minify.apply(this, arguments);
	};

	ROUTE('GET /view/', $ => $.view('index', ['a', 'b']));
	ROUTE('GET /html/', $ => $.html('<b>\n  <i>1</i>\n</b>'));
	F.http({ port: PORT, ip: '127.0.0.1' });

	const get = (url, callback) => Http.get('http://127.0.0.1:' + PORT + url, function(res) {
		var body = '';
		res.on('data', chunk => body += chunk);
		res.on('end', () => callback(body));
	});

	setTimeout(function() {
		global.DEBUG = false;
		get('/view/', function(first) {
			count = 0;
			get('/view/', function(body) {
				Test.print('A cached view is not minified again', count === 0 && first === body ? null : 'Count: ' + count);
				Test.print('The view is minified by the compiler', minify(body) === body && body.includes('<script>var a=1;</script>') ? null : 'Unexpected output: ' + body);
				get('/html/', function(body) {
					Test.print('$.html() is minified', count === 1 && body === minify('<b>\n  <i>1</i>\n</b>') ? null : 'Unexpected output: ' + body);
					next();
				});
			});
		});
	}, 500);
});

setTimeout(() => Test.run(() => process.exit(0)), 100);
