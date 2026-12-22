/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Os = require('os');
const Path = require('path');
const U = F.TUtils;

// The name can't contain characters used in the date format
global.UTILSFLAG = 0;
global.FLOG = value => global.UTILSFLAG = value;

Test.push('Utils fixes', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail === undefined ? null : detail).substring(0, 400)));
	var same = function(name, fn, expected) {
		var value;
		try {
			value = fn();
		} catch (e) {
			value = 'Exception: ' + e.message;
		}
		check(name, JSON.stringify(value) === JSON.stringify(expected), value);
	};

	setTimeout(async function() {

		var dir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5utils-'));
		var arr;

		try {

			// Generated code
			var executed = function(name, fn) {
				global.UTILSFLAG = 0;
				try {
					fn();
				} catch {}
				check(name + ' does not execute a code from the argument', !global.UTILSFLAG, global.UTILSFLAG);
			};

			executed('quicksort()', () => [{ a: 1 }, { a: 2 }].quicksort('a.b||FLOG(1)'));
			executed('U.get()', () => U.get({ a: 1 }, 'a,FLOG`1`'));
			executed('U.set()', () => U.set({ a: 1 }, 'a[FLOG`1`]', 1));
			executed('Date.format()', () => new Date().format('\'+FLOG(1)+\''));
			executed('Date.format() with a backslash', () => new Date().format('\\\'+FLOG(1)+\''));

			var table = 'nosql/' + Path.join(dir, 'items');
			for (var i = 0; i < 3; i++)
				await DATA.insert(table, { id: i, a: { b: 3 - i } }).promise();

			global.UTILSFLAG = 0;
			await DATA.find(table).gridsort('a.c||FLOG(1)').promise();
			check('NoSQL gridsort() does not execute a code from the argument', !global.UTILSFLAG);
			arr = await DATA.find(table).gridsort('a.b_asc').promise();
			check('NoSQL gridsort() sorts by a nested field', arr.map(n => n.id).join() === '2,1,0', arr);

			var obj = { a: { b: 5, 'x-y': 6, list: [{ id: 7 }] }, 'c-d': { e: 8 }, 'číslo': { $x: 9 } };
			same('U.get() reads paths', () => ['a.b', 'a.x-y', 'a.list[0].id', 'c-d.e', 'číslo.$x', 'a[\'b\']', 'a.q.w', 'a'].map(n => U.get(obj, n)), [5, 6, 7, 8, 9, 5, undefined, obj.a]);
			same('U.set() writes paths', function() {
				var o = {};
				U.set(o, 'a.b', 1);
				U.set(o, 'a.x-y', 2);
				U.set(o, 'list[]', 3);
				U.set(o, 'list[]', 4);
				U.set(o, 'items[1].id', 5);
				return o;
			}, { a: { b: 1, 'x-y': 2 }, list: [3, 4], items: [null, { id: 5 }] });

			// Sorting
			same('quicksort() by a text', () => [{ n: 'Žaba' }, { n: 'cibuľa' }, { n: 'Čaj' }, { n: null }, { n: 'auto' }].quicksort('n').map(m => m.n), [null, 'auto', 'Čaj', 'cibuľa', 'Žaba']);
			same('quicksort() detects types for each array', function() {
				[{ k: 'b' }, { k: 'a' }].quicksort('k');
				return [{ k: 10 }, { k: 9 }, { k: 100 }].quicksort('k').map(m => m.k);
			}, [9, 10, 100]);
			same('quicksort() keeps the order of equal items', function() {
				var items = [];
				for (var i = 0; i < 50; i++)
					items.push({ z: i % 3, i: i });
				items.quicksort('z');
				return items.every((m, i) => !i || items[i - 1].z < m.z || (items[i - 1].z === m.z && items[i - 1].i < m.i));
			}, true);
			same('quicksort() with "_desc" in the name of the field', () => [{ x: 1, x_description: 'a' }, { x: 2, x_description: 'b' }].quicksort('x_description_asc').map(m => m.x), [1, 2]);
			same('quicksort() by several fields with empty values', () => [{ n: null, v: 1 }, { n: null, v: 3 }, { n: 'a', v: 1 }, { n: null, v: 2 }].quicksort('n,v_desc').map(m => m.v), [3, 2, 1, 1]);
			same('quicksort() with a direction', () => [{ x: 1, y: { d: new Date(1) } }, { x: 2, y: { d: new Date(2) } }].quicksort('y.d_desc').map(m => m.x), [2, 1]);
			same('quicksort() with a direction in the second argument', () => [{ x: 1 }, { x: 2 }].quicksort('x', true).map(m => m.x), [2, 1]);

			// Query arguments
			same('parseEncoded() with encoded keys', () => 'a%5B%5D=1&x+y=2&b=3'.parseEncoded(), { 'a[]': '1', 'x y': '2', b: '3' });
			same('parseEncoded() removes null characters', () => 'a=foo%00bar&b=%00&c%00d=1'.parseEncoded(), { a: 'foobar', b: '', cd: '1' });
			same('parseEncoded() with "=" in the value', () => 'token=abc==&a=b=c'.parseEncoded(), { token: 'abc==', a: 'b=c' });
			same('parseEncoded() with reserved names', () => 'constructor=1&__proto__=2&a=1&a=2'.parseEncoded(), { constructor: '1', a: '1,2' });

			// XML
			same('parseXML() with CDATA', () => '<r><a><![CDATA[x]]></a><b><![CDATA[y<]]></b></r>'.parseXML(), { 'r.a': 'x', 'r.b': 'y<' });
			same('parseXML() with comments', () => '<r><!--x--><a>1</a><!-- <b>2</b> --><c>3</c></r>'.parseXML(), { 'r.a': '1', 'r.c': '3' });
			same('parseXML() with an unclosed CDATA', function() {
				// The original code consumed the entire memory, so it's evaluated in a separate process
				var code = 'require(process.argv[1]);console.log("[" + typeof("<a><![CDATA[abc</a>".parseXML()) + "]")';
				var res = require('child_process').spawnSync(process.execPath, ['-e', code, Path.join(__dirname, '../../index.js')], { cwd: dir, timeout: 4000, killSignal: 'SIGKILL', encoding: 'utf8' });
				return res.stdout.indexOf('[object]') !== -1;
			}, true);

			// Dates
			var hours = (h, format) => new Date(2026, 0, 1, h, 30).format(format);
			same('Date.format() in the 12-hour format', () => [0, 9, 12, 13].map(h => hours(h, '!HH:mm a')), ['12:30 AM', '09:30 AM', '12:30 PM', '01:30 PM']);
			same('Date.format() with special characters', () => new Date(2026, 0, 2).format('d\'M\\yyyy\nMM'), '2\'1\\2026\n01');
			same('parseDate() in the 12-hour format', () => ['12:30 am', '10:30 am', '12:30 pm', '10:30 pm'].map(n => n.parseDate('hh:mm').getHours()), [0, 10, 12, 22]);
			same('parseDate() without a day', () => '05/2026'.parseDate('MM/yyyy').format('yyyy-MM-dd'), '2026-05-01');

			// Numbers
			same('Number.floor()', () => [(4.35).floor(2), (1.15).floor(2), (-1.234).floor(2), (1e-7).floor(2), (12.9).floor(0), (1e21).floor(2)], [4.35, 1.15, -1.24, 0, 12, 1e21]);
			same('Number.round()', () => [(1e-7).round(2), (1.005).round(2), (1.5).round(0), (1234.5678).round(3)], [0, 1.01, 2, 1234.568]);

			// Cloning
			arr = U.clone([Buffer.from('ab'), { b: Buffer.from('cd') }]);
			check('U.clone() with Buffer', Buffer.isBuffer(arr[0]) && arr[0].toString() === 'ab' && Buffer.isBuffer(arr[1].b) && U.clone(Buffer.from('ef')).toString() === 'ef', arr);

			// Others
			same('U.paginate()', () => [U.paginate(1, 2).next, U.paginate(2, 2).next, U.paginate(4, 5).next], [2, null, 5]);
			same('String.isJSON()', () => ['   ', '', '19', '1', 'Ahoj 1', '{"a":1}', ' [1] ', '"a"'].map(n => n.isJSON()), [false, false, true, false, false, true, true, true]);
			same('Array.group() with reserved names', () => [{ t: 'constructor' }, { t: 'a' }].group('t').map(n => n.name), ['a', 'constructor']);
			same('String.encode()', () => ['abc', '<a b="c">\'&'].map(n => n.encode()), ['abc', '&lt;a b=&quot;c&quot;&gt;&apos;&amp;']);
			same('ArrayBuffer.toBuffer()', () => new Uint8Array([1, 2, 3]).buffer.toBuffer().toString('hex'), '010203');
			same('DIFFARR()', () => DIFFARR('id', [{ id: 1 }, { id: 2 }], [{ id: 2, n: 1 }, { id: 3 }]), { add: [{ id: 3 }], upd: [{ db: { id: 2 }, form: { id: 2, n: 1 } }], rem: [1] });
			same('DIFFARR() with different types', () => DIFFARR('id', [{ id: 1 }], [{ id: '1' }]), { add: [], upd: [{ db: { id: 1 }, form: { id: '1' } }], rem: [] });

			F.config.$root = '/app/';
			same('String.ROOT()', () => '<img src="img.png"><img src="/img.png"><a href="/x/"><a href="#a">'.ROOT(), '<img src="img.png"><img src="/app/img.png"><a href="/app/x/"><a href="#a">');
			F.config.$root = '';

			// Events
			var emitter = new U.EventEmitter2();
			var count = 0;
			var handler = function() {
				count++;
				if (count < 100)
					emitter.once('test', handler);
			};
			emitter.once('test', handler);
			emitter.emit('test');
			check('once() registered again in the handler', count === 1, count);
			emitter.emit('test');
			check('once() is executed in the next emit', count === 2, count);

			// Queue
			var running = 0;
			var max = 0;
			var done = 0;
			await new Promise(function(resolve) {
				var job = function(next) {
					running++;
					max = Math.max(max, running);
					setTimeout(function() {
						running--;
						next();
						if (++done === 10)
							resolve();
					}, 15);
				};
				U.queue('utilsfixes', 1, job);
				U.queue('utilsfixes', 1, job);
				for (var i = 0; i < 8; i++)
					setTimeout(() => U.queue('utilsfixes', 1, job), i * 20 + 5);
			});
			check('U.queue() respects the limit', max === 1, max);

		} catch (e) {
			check('Unexpected exception', false, e + '');
		}

		Fs.rmSync(dir, { recursive: true, force: true });
		next();

	}, 500);

});

Test.run(() => process.exit(0));
