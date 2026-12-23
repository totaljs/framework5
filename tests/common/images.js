/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

// Tests with the real converter need GraphicsMagick, other tests use a fake converter

const Fs = require('fs');
const Http = require('http');
const Path = require('path');
const PORT = 8601;

const dir = Fs.mkdtempSync(Path.join(require('os').tmpdir(), 'total5-images-'));
process.on('exit', () => Fs.rmSync(dir, { recursive: true, force: true }));
F.dir(dir);
CONF.$imprint = false;

const file = name => Path.join(dir, name);
const isgm = !require('child_process').spawnSync('gm', ['version']).error;
const errors = [];

// Logged errors are a part of tests
F.error = (err, name) => errors.push((name || '') + err);

var uncaught = [];
process.removeAllListeners('uncaughtException');
process.on('uncaughtException', err => uncaught.push(err + ''));

const FAKE = file('fake converter.js');
Fs.writeFileSync(FAKE, `#!/usr/bin/env node
const Fs = require('fs');
const args = process.argv.slice(2);
const log = m => Fs.appendFileSync(${JSON.stringify(file('fake.log'))}, m + '\\n');
log('start');
if (args.includes('-fail')) { console.error('Some problem'); process.exit(1); }
if (args.includes('-warning')) console.error('WARNING: deprecated');
if (args.includes('-hang')) setTimeout(() => {}, 60000);
else setTimeout(function() { log('end'); process.stdout.write(JSON.stringify(args)); }, args.includes('-wait') ? 300 : 0);
`);
Fs.chmodSync(FAKE, 0o755);

const equal = (name, a, b) => Test.print(name, JSON.stringify(a) === JSON.stringify(b) ? null : ('Expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)));
const args = img => img.arg('a.jpg', 'b.jpg');

function read(stream, callback) {
	var chunks = [];
	stream.on('data', chunk => chunks.push(chunk));
	stream.on('error', err => callback(err));
	stream.on('end', () => callback(null, Buffer.concat(chunks)));
}

function get(url, callback) {
	var req = Http.get('http://127.0.0.1:' + PORT + url, res => read(res, (err, body) => callback(res.statusCode, res.headers, body)));
	req.setTimeout(3000, () => req.destroy());
	req.on('error', err => callback(err.message, {}));
}

function upload(name, type, body, callback) {
	var data = Buffer.concat([Buffer.from('--XX\r\nContent-Disposition: form-data; name="f"; filename="' + name + '"\r\nContent-Type: ' + type + '\r\n\r\n'), body, Buffer.from('\r\n--XX--\r\n')]);
	var req = Http.request({ host: '127.0.0.1', port: PORT, path: '/upload/', method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=XX', 'content-length': data.length }}, res => read(res, (err, body) => callback(res.statusCode, body)));
	req.setTimeout(3000, () => req.destroy());
	req.on('error', err => callback(err.message));
	req.end(data);
}

Test.push('Images: measuring', function(next) {

	for (let type of ['GIF', 'PNG', 'JPG', 'WEBP', 'BMP', 'PSD', 'SVG'])
		equal('damaged ' + type, [Image['measure' + type](Buffer.from('BM12345')), Image['measure' + type](Buffer.alloc(0))], [null, null]);

	var svg = {
		'<svg stroke-width="2" width="100" height="50">': [100, 50],
		'<svg width="100px" height="50.4px">': [100, 50],
		'<svg width=\'1in\' height=\'72pt\'>': [96, 96],
		'<?xml version="1.0"?><!-- c --><svg viewBox="0 0 24 12"><rect width="5" height="6"/></svg>': [24, 12],
		'<svg width="100%" height="100%" viewBox="0,0,24,24">': [24, 24],
		'<svg width="48" viewBox="0 0 24 12">': [48, 24]
	};

	for (let key in svg) {
		let size = Image.measureSVG(Buffer.from(key));
		equal(key, size && [size.width, size.height], svg[key]);
	}

	var time = Date.now();
	Image.measureSVG(Buffer.from('<svg ' + 'a'.repeat(60000) + ' '.repeat(5000)));
	Image.measureSVG(Buffer.from('<svg '.repeat(12000) + '"'));
	Test.print('SVG without slow expressions', Date.now() - time < 500 ? null : 'Too slow');

	// JPEG with 200 kB of meta data
	var meta = Buffer.alloc(50000);
	meta[0] = 0xff;
	meta[1] = 0xe2;
	meta.writeUInt16BE(meta.length - 2, 2);
	var sof = Buffer.from([0xff, 0xc0, 0, 17, 8, 0, 20, 0, 10, 3]);
	Fs.writeFileSync(file('meta.JPEG'), Buffer.concat([Buffer.from([0xff, 0xd8]), meta, meta, meta, meta, sof]));
	Fs.writeFileSync(file('empty.jpg'), '');
	Fs.writeFileSync(file('tiny.gif'), 'GIF89a1');

	Image.load(file('meta.JPEG')).measure(function(err, size) {
		equal('JPEG with big meta data', [err, size], [null, { width: 10, height: 20 }]);
		Image.load(file('empty.jpg')).measure(function(err, size) {
			equal('empty file', [err, size], [null, null]);
			Image.load(file('tiny.gif')).measure(function(err, size) {
				equal('incomplete file', [err, size], [null, null]);
				Image.load(new F.Stream.PassThrough()).measure(function(err) {
					Test.print('stream', err instanceof Error ? null : 'Expected an error');
					next();
				});
			});
		});
	});
});

Test.push('Images: commands', function(next) {

	const load = (name, cmd) => Image.load(name || 'a.png', cmd || 'gm');

	equal('trim()', args(load().trim()), ['convert', 'a.jpg', '-trim', '+repage', 'b.jpg']);
	equal('order of commands', args(load().flip().blur(2).flop()), ['convert', 'a.jpg', '-flip', '-blur', '2', '-flop', 'b.jpg']);
	equal('command() with the priority 0', args(load().resize(5, 5).command('-a', '1', true).command('-b', 2, 0)), ['convert', 'a.jpg', '-a', '1', '-b', '2', '-resize', '5x5', 'b.jpg']);
	equal('command() with quotes', args(load().command('-a \\( +clone \\)', '"b c" \'d "e\' f\\ g ""')), ['convert', 'a.jpg', '-a', '(', '+clone', ')', 'b c', 'd "e', 'f g', '', 'b.jpg']);
	equal('command() with an escaped value', args(load().command('-draw', 'text 0,0 \'A; $B\'', 5, true)), ['convert', 'a.jpg', '-draw', 'text 0,0 \'A; $B\'', 'b.jpg']);
	equal('watermark()', args(load().watermark('it\'s a.png', 1, 2)), ['convert', 'a.jpg', '-draw', 'image over 1,2 0,0 "it\'s a.png"', 'b.jpg']);
	equal('names of files', load().flip().arg('-a.jpg', '|b.jpg'), ['convert', './-a.jpg', '-flip', './|b.jpg']);
	equal('cmd()', load().resize(5).cmd('it\'s.jpg', 'b.jpg'), 'gm convert \'it\'\\\'\'s.jpg\' -resize \'5x\' \'b.jpg\'');

	// A command used in two images has own priority
	var a = load().command('-flip', null, 1).resize(5, 5);
	load().flip();
	equal('independent commands', args(a), ['convert', 'a.jpg', '-flip', '-resize', '5x5', 'b.jpg']);

	const hint = (fn, name, cmd) => args(fn(load(name || 'a.jpg', cmd))).find((m, i, arr) => arr[i - 1] === '-size' || arr[i - 1] === '-define') || null;
	equal('hint: resize()', hint(m => m.quality(80).resize(100, 50)), '300x150');
	equal('hint: one side', [hint(m => m.resize(100)), hint(m => m.resize(null, 50)), hint(m => m.thumbnail(100))], ['300x1', '1x150', '300x1']);
	equal('hint: miniature() and resizecenter()', [hint(m => m.miniature(10, 10)), hint(m => m.resizecenter(10, 20))], ['30x30', '30x60']);
	equal('hint: ImageMagick', hint(m => m.resize(100, 50), null, 'magick'), 'jpeg:size=300x150');
	equal('hint: not used', [hint(m => m.resize(50, 50, '%')), hint(m => m.resize(50, 50, '<')), hint(m => m.trim().resize(50, 50)), hint(m => m.crop(50, 50)), hint(m => m.command('-crop', '5x5', 0).resize(9)), hint(m => m.resize(50), 'a.png')], [null, null, null, null, null, null]);

	CONF.$imagememory = 50;
	equal('$imagememory', args(load().flip()), ['convert', '-limit', 'memory', '750MB', '-limit', 'map', '1500MB', 'a.jpg', '-flip', 'b.jpg']);
	CONF.$imagememory = 0;
	next();
});

process.platform !== 'win32' && Test.push('Images: processes', function(next) {

	const load = name => Image.load(name || 'a.png', FAKE);
	const arr = [];

	arr.push(function(resume) {
		read(load().output('jpg:x;touch ' + file('injected') + ';').command('-a', '$(touch ' + file('injected') + ')', 1, true).writer(), function(err, body) {
			Test.print('without a shell', body && body.length && !Fs.existsSync(file('injected')) ? null : 'The command was executed');
			resume();
		});
	});

	arr.push(function(resume) {
		read(load().command('-warning').writer(), function(err, body) {
			Test.print('a warning is not an error', !err && body.length ? null : 'Unexpected error');
			resume();
		});
	});

	arr.push(function(resume) {
		read(load().command('-fail').writer(), function(err) {
			Test.print('writer(): an error', err && err.message.includes('Some problem') ? null : 'Expected an error');
			resume();
		});
	});

	arr.push(function(resume) {
		errors.length = 0;
		var output = load().command('-fail').writer();
		output.resume();
		output.on('end', function() {
			Test.print('writer(): an unhandled error is logged', errors.length === 1 ? null : 'Not logged');
			resume();
		});
	});

	arr.push(function(resume) {
		errors.length = 0;
		var target = new F.Stream.PassThrough();
		target.on('close', function() {
			Test.print('pipe(): an unhandled error is logged', errors.length === 1 ? null : 'Not logged');
			resume();
		});
		load().command('-fail').pipe(target);
	});

	arr.push(function(resume) {
		var target = new F.Stream.PassThrough();
		read(target, function(err) {
			Test.print('pipe(): an error', err && err.message.includes('Some problem') ? null : 'Expected an error');
			resume();
		});
		load().command('-fail').pipe(target);
	});

	arr.push(function(resume) {
		var target = new F.Stream.PassThrough();
		read(target, function(err, body) {
			var tmp;
			try { tmp = JSON.parse(body.toString()); } catch (e) {}
			Test.print('pipe(): data are sent once', tmp ? null : 'Unexpected data: ' + body);
			resume();
		});
		load().flip().pipe(target);
	});

	arr.push(function(resume) {
		// The process ends without reading of the input
		Image.load(Buffer.alloc(5000000), FAKE).command('-fail').save(file('x.jpg'), function(err) {
			Test.print('unread input', err ? null : 'Expected an error');
			resume();
		});
	});

	arr.push(function(resume) {
		Image.load(Fs.createReadStream(file('missing.jpg')), FAKE).command('-hang').save(file('x.jpg'), function(err) {
			Test.print('an error of the source', err && err.code === 'ENOENT' ? null : 'Expected ENOENT, got ' + err);
			resume();
		});
	});

	arr.push(function(resume) {
		Image.load('a.png', file('missing')).flip().save(file('x.jpg'), function(err) {
			Test.print('a missing converter', err && err.code === 'ENOENT' ? null : 'Expected ENOENT, got ' + err);
			resume();
		});
	});

	arr.push(function(resume) {
		CONF.$imageprocesses = 2;
		Fs.writeFileSync(file('fake.log'), '');
		var pending = 7;
		var canceled = load().command('-wait');
		var done = function() {
			if (--pending)
				return;
			var count = 0;
			var max = 0;
			var total = 0;
			for (let line of Fs.readFileSync(file('fake.log'), 'utf8').trim().split('\n')) {
				count += line === 'start' ? 1 : -1;
				line === 'start' && total++;
				max = Math.max(max, count);
			}
			equal('$imageprocesses', [max, total], [2, 6]);
			resume();
		};
		for (let i = 0; i < 6; i++)
			load().command('-wait').save(file('x.jpg'), done);
		var output = canceled.writer();
		output.on('close', done);
		output.destroy();
	});

	arr.push(function(resume) {
		// The closed output stops the process
		CONF.$imageprocesses = 1;
		var output = load().command('-hang').writer();
		setTimeout(function() {
			output.destroy();
			var time = Date.now();
			load().flip().save(file('x.jpg'), function(err) {
				Test.print('closed output', !err && Date.now() - time < 3000 ? null : 'The process is still running');
				CONF.$imageprocesses = 0;
				resume();
			});
		}, 200);
	});

	arr.async(function() {
		equal('uncaught exceptions', uncaught, []);
		next();
	});
});

isgm && Test.push('Images: GraphicsMagick', function(next) {

	const gm = (...args) => require('child_process').spawnSync('gm', args);
	const arr = [];

	gm('convert', '-size', '1600x1200', 'plasma:red-blue', file('it\'s a.jpg'));
	gm('convert', '-size', '40x20', 'xc:red', file('a.png'));
	Fs.copyFileSync(file('it\'s a.jpg'), file('big.jpg'));
	Fs.writeFileSync(file('broken.jpg'), Fs.readFileSync(file('big.jpg')).subarray(0, 700));

	ROUTE('GET /image/', function($) {
		$.image({ ext: $.query.ext || 'jpg', cache: $.query.cache, load: next => next(Fs.createReadStream(file($.query.name))), image: img => img.resize(100, 100) });
	});

	ROUTE('POST /upload/ @upload', function($) {
		var item = $.files[0];
		if ($.files[0].size < 100 && item.ext === 'bmp')
			$.json([item.width, item.height]);
		else
			read(item.image().resize(10).writer(), (err, body) => $.binary(err ? Buffer.from('') : body, 'image/png'));
	});

	F.http({ port: PORT, ip: '127.0.0.1' });

	const convert = (name, fn, check) => arr.push(function(resume) {
		var img = Image.load(file('it\'s a.jpg'), 'gm');
		fn(img);
		img.save(file('output it\'s.jpg'), function(err) {
			if (err) {
				Test.print(name, err + '');
				resume();
				return;
			}
			Image.load(file('output it\'s.jpg'), 'gm').identify(function(err, size) {
				equal(name, err ? (err + '') : [size.type, size.width, size.height], ['JPEG', check[0], check[1]]);
				resume();
			});
		});
	});

	convert('resize()', img => img.resize(200, 200), [200, 150]);
	convert('resizecenter()', img => img.resizecenter(200, 200), [200, 200]);
	convert('miniature()', img => img.miniature(200, 200), [200, 200]);
	convert('watermark()', img => img.watermark(file('it\'s a.jpg'), 0, 0, 10, 10), [1600, 1200]);
	convert('trim()', img => img.trim().resize(100), [100, 75]);

	arr.push(function(resume) {
		Image.middleware('jpg', () => new F.Stream.PassThrough());
		Image.load(file('big.jpg'), 'gm').resize(50).save(file('mw.jpg'), function(err, response) {
			equal('middleware', [err, response, Fs.existsSync(file('mw.jpg_'))], [null, true, false]);
			delete F.routes.imagesmiddleware.jpg;
			resume();
		});
	});

	arr.push(function(resume) {
		get('/image/?name=big.jpg', function(status, headers, body) {
			equal('$.image()', [status, headers['content-type'], body && Image.measureJPG(body)], [200, 'image/jpeg', { width: 100, height: 75 }]);
			resume();
		});
	});

	arr.push(function(resume) {
		get('/image/?ext=png&name=a.png', function(status, headers, body) {
			equal('$.image() with PNG', [status, headers['content-type'], body && Image.measurePNG(body)], [200, 'image/png', { width: 100, height: 50 }]);
			resume();
		});
	});

	for (let url of ['/image/?name=broken.jpg', '/image/?name=empty.jpg', '/image/?name=missing.jpg', '/image/?cache=broken&name=broken.jpg']) {
		arr.push(function(resume) {
			get(url, function(status, headers) {
				equal(url, [status, headers['content-type'].split(';')[0]], [404, 'text/html']);
				resume();
			});
		});
	}

	arr.push(function(resume) {
		var pending = 10;
		var output = [];
		for (let i = 0; i < 10; i++) {
			setTimeout(() => get('/image/?cache=same&name=big.jpg', function(status, headers, body) {
				output.push(status === 200 && body.length > 500 && body[body.length - 1] === 0xd9 && body[body.length - 2] === 0xff);
				if (!--pending) {
					Test.print('$.image() with the cache at once', output.every(m => m) ? null : 'Incomplete image');
					resume();
				}
			}), i * 5);
		}
	});

	arr.push(function(resume) {
		upload('tiny.bmp', 'image/bmp', Buffer.from('BM1234567'), function(status, body) {
			equal('upload of a damaged image', [status, body + ''], [200, '[0,0]']);
			resume();
		});
	});

	arr.push(function(resume) {
		upload('a.png', 'image/png', Fs.readFileSync(file('a.png')), function(status, body) {
			equal('file.image() keeps the format', body && Image.measurePNG(body), { width: 10, height: 5 });
			resume();
		});
	});

	arr.async(function() {
		equal('uncaught exceptions', uncaught, []);
		next();
	});
});

setTimeout(() => Test.run(() => process.exit(0)), 100);
