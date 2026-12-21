/* eslint-disable */

// Pipeline: paths of tools and the content of "Pipeline_write"
// - a path with ".." is refused (it was written to a directory with the name "ERROR")
// - an absolute path of the project is converted to the project path (it created the same tree inside of the project)
// - dots in names are kept ("file..min.js" was renamed to "fileERRORmin.js")
// - the content of a file isn't trimmed
// The root of the project is the directory of the main script, so the tools run in a child process with a script in a temporary directory

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Child = require('child_process');
const Fs = require('fs');
const Os = require('os');
const Path = require('path');

const INDEX = Path.join(__dirname, '../../index.js');
const CONTENT = '\n\t  first line\n\tsecond line  \n\n';

// The main script of the child process
const SCRIPT = `require(${JSON.stringify(INDEX)});

var Fs = require('fs');
var root = process.cwd();
var pipeline = F.pipeline();

pipeline.tools();

function call(name, data) {
	return new Promise(function(resolve) {
		ACTION(name, data).callback(function(err, response) {
			resolve({ error: err ? (err.items ? err.items.map(m => m.error).join(';') : (err + '')) : null, response: response });
		});
	});
}

(async function() {

	var content = ${JSON.stringify(CONTENT)};
	var output = { root: root, write: {}, tools: {} };

	for (let path of ['a/b.txt', '/c.txt', root + '/abs/d.txt', '../outside.txt', 'e/../../f.txt', 'file..min.js', './g/./h.txt', '..hidden/i.txt'])
		output.write[path.replace(root, '<ROOT>')] = await call('Pipeline_write', { path: path, content: content });

	output.tools.tree = await call('Pipeline_tree', { path: '../' });
	output.tools.treeabsolute = await call('Pipeline_tree', { path: root + '/a' });
	output.tools.read = await call('Pipeline_read', { paths: ['a/b.txt', '../outside.txt'] });
	output.tools.delete = await call('Pipeline_delete', { path: '..' });
	output.tools.move = await call('Pipeline_move', { from: 'c.txt', to: '../c.txt' });
	output.tools.shell = await call('Pipeline_shell', { cmd: 'echo OK', path: '../' });
	output.tools.shellroot = await call('Pipeline_shell', { cmd: 'echo OK' });
	output.tools.search = await call('Pipeline_search', { search: 'first', path: 'a/..' });

	Fs.writeFileSync('output.json', JSON.stringify(output));
	process.exit(0);
})();
`;

function check(fn) {
	try {
		fn();
		return null;
	} catch (e) {
		return e.message.split('\n')[0];
	}
}

function assert(value, message) {
	if (!value)
		throw new Error(message);
}

Test.push('Pipeline paths', function(next) {

	// The project is in a subdirectory: a file written out of the project would be visible in the parent directory
	var parent = Fs.realpathSync(Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5pipeline')));
	var dir = Path.join(parent, 'project');

	Fs.mkdirSync(dir);
	Fs.writeFileSync(Path.join(dir, 'run.js'), SCRIPT);

	var res = Child.spawnSync(process.execPath, ['run.js'], { cwd: dir, timeout: 20000, killSignal: 'SIGKILL', encoding: 'utf8' });
	var output = null;

	try {
		output = JSON.parse(Fs.readFileSync(Path.join(dir, 'output.json'), 'utf8'));
	} catch (e) {}

	var exists = path => Fs.existsSync(Path.join(dir, path));
	var read = path => Fs.readFileSync(Path.join(dir, path), 'utf8');

	Test.print('The tools were executed', output ? null : ((res.stdout || '') + (res.stderr || '') + (res.error || '')).substring(0, 500));

	if (output) {

		var write = output.write;
		var tools = output.tools;
		var invalid = item => item && item.error && item.error.indexOf('Invalid path') !== -1;

		Test.print('A relative path', check(function() {
			assert(!write['a/b.txt'].error && write['a/b.txt'].response.path === '/a/b.txt' && exists('a/b.txt'), JSON.stringify(write['a/b.txt']));
			assert(!write['/c.txt'].error && write['/c.txt'].response.path === '/c.txt' && exists('c.txt'), JSON.stringify(write['/c.txt']));
			assert(!write['./g/./h.txt'].error && write['./g/./h.txt'].response.path === '/g/h.txt' && exists('g/h.txt'), JSON.stringify(write['./g/./h.txt']));
		}));

		Test.print('The content of a file isn\'t trimmed', check(function() {
			assert(read('a/b.txt') === CONTENT, JSON.stringify(read('a/b.txt')));
		}));

		Test.print('An absolute path of the project is converted to the project path', check(function() {
			var item = write['<ROOT>/abs/d.txt'];
			assert(!item.error && item.response.path === '/abs/d.txt' && exists('abs/d.txt'), JSON.stringify(item));
			assert(Fs.readdirSync(dir).sort().join(',') === '..hidden,.pipeline,a,abs,c.txt,file..min.js,g,output.json,run.js', 'the project contains: ' + Fs.readdirSync(dir).sort().join(','));
			assert(!tools.treeabsolute.error, JSON.stringify(tools.treeabsolute));
		}));

		Test.print('A path with ".." is refused', check(function() {
			assert(invalid(write['../outside.txt']), JSON.stringify(write['../outside.txt']));
			assert(invalid(write['e/../../f.txt']), JSON.stringify(write['e/../../f.txt']));
			assert(!exists('ERROR') && !exists('e'), 'a directory was created');
			assert(Fs.readdirSync(parent).join(',') === 'project', 'the parent directory contains: ' + Fs.readdirSync(parent).join(','));
		}));

		Test.print('Dots in names are kept', check(function() {
			assert(!write['file..min.js'].error && write['file..min.js'].response.path === '/file..min.js' && exists('file..min.js'), JSON.stringify(write['file..min.js']));
			assert(!write['..hidden/i.txt'].error && exists('..hidden/i.txt'), JSON.stringify(write['..hidden/i.txt']));
		}));

		Test.print('Other tools refuse a path with ".."', check(function() {
			for (let key of ['tree', 'delete', 'move', 'shell', 'search'])
				assert(invalid(tools[key]), key + ': ' + JSON.stringify(tools[key]).substring(0, 200));
			var items = tools.read.response.items || tools.read.response;
			assert(JSON.stringify(items).indexOf('INVALID_PATH') !== -1 && JSON.stringify(items).indexOf('first line') !== -1, 'read: ' + JSON.stringify(tools.read).substring(0, 300));
			assert(exists('c.txt') && exists('a/b.txt'), 'files were removed');
			assert(!tools.shellroot.error && tools.shellroot.response.response.trim() === 'OK', 'shell: ' + JSON.stringify(tools.shellroot));
		}));
	}

	try {
		Fs.rmSync(parent, { recursive: true, force: true });
	} catch (e) {}

	next();
});

Test.run();
