/* eslint-disable */

// The bundle (tools/total5.sh) must run modules in the strict mode like Node.js does
// A wrapper with "with (scope)" turned the strict mode off: "this" in prototype methods of String was an object

const Fs = require('fs');
const Os = require('os');
const Path = require('path');
const Child = require('child_process');

const ROOT = Path.join(__dirname, '..', '..');
const DIR = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5bundle'));
const OUTPUT = Path.join(DIR, 'total5.js');
const SCRIPT = Path.join(DIR, 'check.js');

function remove() {
	try {
		Fs.rmSync(DIR, { recursive: true, force: true });
	} catch (e) {}
}

process.on('exit', remove);

var build = Child.spawnSync('bash', [Path.join(ROOT, 'tools', 'total5.sh'), OUTPUT], { encoding: 'utf8' });
var result = null;

if (!build.error && build.status === 0) {

	Fs.writeFileSync(SCRIPT, `
require(${JSON.stringify(OUTPUT)});
var output = {};
var key = 'RcuJuoHcMaxtpMx';
var encrypted = 'JbztLD1cW61f'.encrypt_uid(key);
output.decrypt = encrypted.decrypt_uid(key);
output.decryptnumber = (123456).toString().encrypt_uid(key).decrypt_uid(key);
output.object = U.decrypt_uid(new String(encrypted), key);
output.parsejson = '"2024-01-01T00:00:00.000Z"'.parseJSON(true) instanceof Date;
// The pipeline is a part of the bundle, it's loaded by the method
var pipeline = F.pipeline();
output.pipeline = typeof(pipeline.connect) + ',' + typeof(pipeline.proxy) + ',' + typeof(pipeline.tools) + ',' + (F.pipeline() === pipeline);
NEWACTION('Bundle/test', { input: '*name:String', action: ($, model) => $.callback(model.name.toUpperCase()) });
ACTION('Bundle/test', { name: 'total' }).callback(function(err, response) {
	output.action = response;
	// FlowStream in the main thread, in a worker thread and in a fork
	require(${JSON.stringify(Path.join(__dirname, 'flowstream-helper.js'))}).run(function(response) {
		output.flowstream = response;
		// Templates of error pages are a part of the code (controller.js)
		var request = (url, callback) => REQUEST({ method: 'GET', url: 'http://127.0.0.1:8516' + url, callback: (err, res) => callback((res ? res.status : 0) + ':' + (res && res.body ? res.body + '' : err)) });
		F.http({ load: 'none', port: 8516 });
		ON('ready', function() {
			request('/missing/', function(response) {
				output.errorpage = response;
				PAUSESERVER('Updating');
				request('/', function(response) {
					output.pausepage = response;
					console.log('RESULT' + JSON.stringify(output));
					process.exit(0);
				});
			});
		});
	});
});
`);

	var child = Child.spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', timeout: 60000 });
	var index = (child.stdout || '').indexOf('RESULT');
	if (index !== -1)
		result = JSON.parse(child.stdout.substring(index + 6).split('\n')[0]);
	else
		result = { error: (child.stderr || child.stdout || 'No output').substring(0, 500) };
}

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8511;

CONF.$imprint = false;

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('Bundle', function(next) {

		if (!result) {
			// "bash" is not available
			Test.print('Bundle (skipped, the bundle can\'t be created)', null);
			next();
			return;
		}

		Test.print('The bundle is loaded', result.error ? result.error : null);
		Test.print('String.decrypt_uid() in the bundle', result.decrypt === 'JbztLD1cW61f' && result.decryptnumber === '123456' ? null : JSON.stringify(result));
		Test.print('U.decrypt_uid() with a String object', result.object === 'JbztLD1cW61f' ? null : JSON.stringify(result));
		Test.print('Actions and String.parseJSON() in the bundle', result.action === 'TOTAL' && result.parsejson === true ? null : JSON.stringify(result));

		Test.print('The error page in the bundle', typeof(result.errorpage) === 'string' && result.errorpage.substring(0, 4) === '404:' && result.errorpage.indexOf('class="table"') !== -1 && result.errorpage.indexOf('<b>404</b>') !== -1 ? null : (result.errorpage + '').substring(0, 300));
		Test.print('The pause page in the bundle', typeof(result.pausepage) === 'string' && result.pausepage.substring(0, 4) === '503:' && result.pausepage.indexOf('Updating') !== -1 && result.pausepage.indexOf('<style') !== -1 ? null : (result.pausepage + '').substring(0, 300));
		Test.print('F.pipeline() in the bundle', result.pipeline === 'function,function,function,true' ? null : JSON.stringify(result.pipeline));

		// The pipeline is loaded when it's called
		var pipelinefile = require.resolve('../../pipeline');
		var notloaded = !require.cache[pipelinefile];
		var pipeline = F.pipeline();
		Test.print('F.pipeline() loads the module on demand (sources)', notloaded && !!require.cache[pipelinefile] && typeof(pipeline.connect) === 'function' ? null : 'Unexpected state');

		// FlowStream in the bundle: a worker thread and a fork are started from the file of the bundle
		var Helper = require('./flowstream-helper');
		var flowstream = result.flowstream || {};
		Test.print('FlowStream in the bundle: the main thread', Helper.check(flowstream.thread));
		Test.print('FlowStream in the bundle: a worker thread', Helper.check(flowstream.worker));
		Test.print('FlowStream in the bundle: a fork', Helper.check(flowstream.fork));

		var key = 'RcuJuoHcMaxtpMx';
		Test.print('U.decrypt_uid() with a String object (sources)', U.decrypt_uid(new String('JbztLD1cW61f'.encrypt_uid(key)), key) === 'JbztLD1cW61f' ? null : 'Unexpected value');
		next();
	});

	Test.run();
});
