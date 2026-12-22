/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

// API(), NEWAPI() and the TotalAPI (responses are from a local server only)

const Fs = require('fs');
const Os = require('os');
const Path = require('path');
const PORT = 8541;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

console.error = NOOP; // expected errors

const uncaught = [];
process.on('uncaughtException', err => uncaught.push(err.message));

const request = F.TUtils.request;
F.TUtils.request = function(opt) {
	opt.url = opt.url.replace(/^https:\/\/[^/]+/, 'http://127.0.0.1:' + PORT);
	return request(opt);
};

const server = require('http').createServer(function(req, res) {
	req.resume();
	req.on('end', function() {
		switch (req.url.split('/')[1]) {
			case 'json':
				res.setHeader('Content-Type', 'application/json');
				res.end('{"value":1}');
				break;
			case 'text':
				res.setHeader('Content-Type', 'text/plain; charset=utf-8');
				res.end('hello');
				break;
			case 'empty':
				res.statusCode = 500;
				res.end();
				break;
			case 'error':
				res.statusCode = 400;
				res.end('[{"error":"Problem"}]');
				break;
			case 'aborted':
				res.setHeader('Content-Length', 100);
				res.write('{"value"');
				setTimeout(() => res.destroy(), 50);
				break;
		}
	});
});

Test.push('API calls', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail === undefined ? null : detail).substring(0, 400)));

	// Returns all executions of the callback
	var calls = async function(api, timeout) {
		var output = [];
		api.callback((err, response) => output.push([err ? err + '' : null, response instanceof Buffer ? 'buffer' : response]));
		await pause(timeout || 30);
		return output;
	};

	var compare = function(name, response, expected) {
		check(name, JSON.stringify(response) === JSON.stringify(expected), response);
	};

	server.listen(PORT, '127.0.0.1', async function() {

		try {

			NEWAPI('test', { token: 'a' }, function(opt, next) {
				switch (opt.schema) {
					case 'error':
						next('Problem');
						break;
					case 'twice':
						next(null, 1);
						next(null, 2);
						break;
					case 'exception':
						throw new Error('Exception');
					case 'retry':
						if (opt.retries < 2)
							opt.retry();
						else
							next(null, [opt.retries, opt.config]);
						break;
					default:
						next(null, opt.data);
						break;
				}
			});

			NEWAPI('testasync', async function(opt, next) {
				await pause(1);
				if (opt.schema === 'exception')
					throw new Error('Exception');
				next(null, opt.data);
			});

			compare('callback()', await calls(API('test', 'ok', 5)), [[null, 5]]);
			compare('promise()', await API('test', 'ok', 5).promise(), 5);
			compare('promise(): error', await API('test', 'error').promise().catch(err => err.message), 'Problem');
			compare('Unknown service', await calls(API('unknown', 'ok')), [['API is not initialized', null]].map(n => [n[0], undefined]));
			compare('next() executed twice', await calls(API('test', 'twice')), [[null, 1]]);
			compare('An exception in the service', await calls(API('test', 'exception')), [['Error: Exception', undefined]]);
			compare('An exception in the async service', await calls(API('testasync', 'exception')), [['Error: Exception', undefined]]);
			compare('Async service', await calls(API('testasync', 'ok', 1)), [[null, 1]]);
			compare('retry() and configure()', await calls(API('test', 'retry').configure({ b: 1 })), [[null, [2, { b: 1, token: 'a' }]]]);

			var output = [];
			API('test', 'ok', 5).done({ invalid: err => output.push('invalid ' + err) }, response => output.push(response));
			API('test', 'error').done({ invalid: err => output.push('invalid ' + err) }, response => output.push(response));
			API('test', 'error').fail(err => output.push('fail ' + err));
			API('test', 'ok', 6).data(response => output.push('data ' + response));
			await pause(30);
			compare('done(), fail() and data()', output, [5, 'invalid Problem', 'fail Problem', 'data 6']);

			// An exception in the callback of the caller is not an error of the service
			var count = 0;
			API('test', 'ok').callback(function() {
				count++;
				throw new Error('Caller');
			});
			await pause(30);
			check('An exception in the callback', count === 1 && uncaught.join() === 'Caller', [count, uncaught]);
			uncaught.length = 0;

			compare('error()', [(await calls(API('test', 'ok', []).error('E')))[0][0], (await calls(API('test', 'ok', [1]).error('E')))[0][0], (await calls(API('test', 'ok').error('E')))[0][0]], ['E', null, 'E']);
			compare('error(reverse)', [(await calls(API('test', 'ok', []).error('E', true)))[0][0], (await calls(API('test', 'ok', [1]).error('E', true)))[0][0], (await calls(API('test', 'ok').error('E', true)))[0][0]], [null, 'E', null]);

			var errors = [];
			var error = F.error;
			F.error = (err, name) => errors.push(err + '|' + name);
			await calls(API('test', 'error').logerror());
			await calls(API('test', 'ok').logerror());
			F.error = error;
			compare('logerror()', errors, ['Problem|API: test --> error']);

			// TotalAPI
			CONF.$tapi = true;
			compare('TAPI: json', await calls(API('TAPI', 'json'), 200), [[null, { value: 1 }]]);
			compare('TAPI: text', await calls(API('TAPI', 'text'), 200), [[null, 'hello']]);
			compare('TAPI: base64', await calls(API('TAPI', 'text').output('base64'), 200), [[null, 'aGVsbG8=']]);
			compare('TAPI: buffer', await calls(API('TAPI', 'text').output('buffer'), 200), [[null, 'buffer']]);
			compare('TAPI: error', await calls(API('TAPI', 'error'), 200), [['Problem', undefined]]);
			compare('TAPI: error without body', await calls(API('TAPI', 'empty'), 200), [['500', undefined]]);

			output = await calls(API('TAPI', 'aborted'), 300);
			check('TAPI: aborted response', output.length === 1 && output[0][0], output);

			var filename = Path.join(Os.tmpdir(), 'total5api' + process.pid + '.txt');
			output = await calls(API('TAPI', 'text').output(filename), 200);
			check('TAPI: file', output.length === 1 && !output[0][0] && output[0][1] === filename && Fs.readFileSync(filename, 'utf8') === 'hello', output);

			output = await calls(API('TAPI', 'aborted').output(filename), 300);
			check('TAPI: aborted file', output.length === 1 && output[0][0], output);
			Fs.unlinkSync(filename);

			output = await calls(API('TAPI', 'text').output(Path.join(filename, 'missing', 'file.txt')), 200);
			check('TAPI: invalid path', output.length === 1 && output[0][0], output);
			check('Uncaught exceptions', !uncaught.length, uncaught);

		} catch (e) {
			check('Unexpected exception', false, e.stack);
		}

		server.close();
		next();
	});
});

setTimeout(() => Test.run(() => process.exit(0)), 300);
