// Total.js Bundles
// The MIT License
// Copyright 2018-2026 (c) Peter Širka <petersirka@gmail.com>

require('./index');

'use strict';

const CONSOLE = process.argv.indexOf('--restart') === -1;
const INTERNAL = { '/sitemap': 1, '/versions': 1, '/workflows': 1, '/dependencies': 1, '/config': 1, '/config-release': 1, '/config-debug': 1 };
const REG_APPEND = /\/--[a-z0-9]+/i;
const REG_APPENDREPLACE = /\/--/g;
const REG_BK = /(-|_)bk\.bundle$/i;
const REG_SKIP = /\.(socket|pid)$/;
const REG_BUNDLE = /^\/[^\n]*: ?(#\r?\n|H4sI)/;
const DATABASES = '/databases/';
const MERGE = '/.merge/'; // a temporary directory for files from bundles which must be merged
const THREADS = 8;        // count of files copied at the same time

// Files and directories in the root of the project which are not copied
const IGNORE = new Set(['/tmp/', '/bundles/', '/--bundles--/', '/.src', '/logs/', '/node_modules/', '/bundles.debug', '/debug.pid', '/debug.js.json', '/release.js.json', '/release.pid', '/index.pid', '/index.js.json', '/package-lock.json', '/superadmin.pid', '/superadmin.socket']);

function log(err, name) {
	F.error(err, 'bundles', name);
}

function normalize(path) {
	return F.isWindows ? path.replace(/\\/g, '/') : path;
}

function getdirectory(path) {
	return path.substring(0, path.lastIndexOf('/') + 1);
}

function stat(path) {
	try {
		return F.Fs.statSync(path);
	} catch {
		return null;
	}
}

// These files are merged with the same file from another bundle or from the project
function ismergeable(path) {
	return INTERNAL[path] === 1 || path.startsWith('/config') && path.lastIndexOf('/') === 0 && !F.TUtils.getExtension(path) || F.TUtils.getExtension(path) === 'resource';
}

// These files are copied from the project only if they don't exist
function isdata(path) {
	return path.startsWith(DATABASES) || path.startsWith('/flow/') || path.startsWith('/dashboard/');
}

function isbinary(buffer) {
	return buffer.subarray(0, 8000).includes(0);
}

// Returns "true" if the file can be used
function makeignore(value) {

	var rules = [];

	for (let item of value.split('\n')) {

		item = item.trim();

		if (!item || item[0] === '#')
			continue;

		let index = item.lastIndexOf('*.');
		if (index !== -1)
			rules.push({ type: 'extension', path: item.substring(0, index), value: item.substring(index + 2).toLowerCase() });
		else if (item.includes('/'))
			rules.push({ type: 'path', path: item.replace('*', ''), isfile: !!F.TUtils.getExtension(item) });
		else
			rules.push({ type: 'name', value: item });
	}

	return function(path) {

		let directory = getdirectory(path);

		for (let rule of rules) {
			switch (rule.type) {
				case 'extension':
					if ((!rule.path || rule.path === directory) && F.TUtils.getExtension(path) === rule.value)
						return false;
					break;
				case 'path':
					// All nested paths or a specific file
					if (path === rule.path || (!rule.isfile && directory.startsWith(rule.path)))
						return false;
					break;
				case 'name':
					if (path.substring(directory.length) === rule.value)
						return false;
					break;
			}
		}

		return true;
	};
}

function readignore(root) {
	for (let name of ['.bundleignore', '.bundlesignore']) {
		try {
			return makeignore(F.Fs.readFileSync(F.Path.join(root, name), 'utf8'));
		} catch {}
	}
	return () => true;
}

function readmeta(target) {
	try {
		return F.Fs.readFileSync(F.Path.join(target, 'bundle.json'), 'utf8').parseJSON(true) || {};
	} catch {
		return null;
	}
}

// Removes files from the previous extracting, "keep" contains files that will be updated from the project
function clean(target, meta, keep) {

	for (let name of meta.files || EMPTYARRAY) {
		if (!name.startsWith(DATABASES) && !keep.has(name)) {
			try {
				F.Fs.unlinkSync(F.Path.join(target, name));
			} catch {}
		}
	}

	// Nested directories must be first, not empty directories are not removed
	for (let name of (meta.directories || EMPTYARRAY).slice(0).sort((a, b) => b.length - a.length)) {
		if (!name.startsWith(DATABASES)) {
			try {
				F.Fs.rmdirSync(F.Path.join(target, name));
			} catch {}
		}
	}
}

// "exists" means that the file was created in this extracting, otherwise the file is replaced
function append(filename, body, exists) {

	var current = null;

	if (exists) {
		try {
			current = F.Fs.readFileSync(filename);
		} catch {}
	}

	F.Fs.mkdirSync(F.Path.dirname(filename), { recursive: true });

	// Binary files can't be merged
	if (!current || isbinary(current) || isbinary(body))
		F.Fs.writeFileSync(filename, body);
	else
		F.Fs.appendFileSync(filename, Buffer.concat([Buffer.from('\n'), body]));
}

async function copy(source, target) {

	var stats = await F.FsPromises.stat(source);
	if (!stats.isFile())
		return;

	var current = await F.FsPromises.stat(target).catch(NOOP);

	if (current) {

		// Directory or socket
		if (!current.isFile())
			return;

		// The file is not changed
		if (current.size === stats.size && Math.abs(current.mtimeMs - stats.mtimeMs) < 2)
			return;
	}

	try {
		await F.FsPromises.copyFile(source, target, F.Fs.constants.COPYFILE_FICLONE);
	} catch (e) {

		if (!current)
			throw e;

		// Read-only files can't be overwritten
		await F.FsPromises.access(source, F.Fs.constants.R_OK);
		await F.FsPromises.unlink(target);
		await F.FsPromises.copyFile(source, target);
	}

	// The time is needed for the comparison in the next start
	await F.FsPromises.utimes(target, stats.atimeMs / 1000, stats.mtimeMs / 1000).catch(NOOP);
}

async function extract() {

	var root = F.Path.resolve(F.path.root());
	var target = F.path.root('/.src/');
	var previous = readmeta(target);

	// Files are already extracted by another process
	if (F.config.bundling === 'shallow' && previous)
		return;

	if (CONSOLE) {
		console.log('--------------------- BUNDLING ---------------------');
		console.time('Done');
	}

	var length = root.length;
	var isallowed = readignore(root);
	var files = new Set();
	var directories = new Set();
	var project = [];
	var keep = new Set();
	var merge = [];
	var list = await F.TUtils.ls(root, null, function(path) {
		path = normalize(path.substring(length));
		return !IGNORE.has(path) && path.substring(0, 2) !== '/.';
	});

	for (let filename of list.files) {

		let name = normalize(filename.substring(length));
		let type = '';

		if (isdata(name))
			type = 'data';
		else if (REG_APPEND.test(name)) {
			name = name.replace(REG_APPENDREPLACE, '/');
			type = 'append';
		} else if (ismergeable(name))
			type = 'merge';

		if (isallowed(name) && !REG_SKIP.test(name)) {
			project.push({ name: name, filename: filename, type: type });
			if (!type)
				keep.add(name);
		}
	}

	F.Fs.mkdirSync(target, { recursive: true });
	F.Fs.rmSync(F.Path.join(target, MERGE), { recursive: true, force: true });
	clean(target, previous || EMPTYOBJECT, keep);

	// Node.js and Bun return a different order
	var bundles = (await F.TUtils.ls(F.path.root('/bundles/'))).files.sort();

	for (let filename of bundles) {

		if (!filename.endsWith('.bundle') || REG_BK.test(filename))
			continue;

		if (CONSOLE)
			console.log('-----', F.TUtils.getName(filename));

		try {
			await F.restore(filename, target, null, function(name, isdirectory) {

				if (isdirectory) {
					if (!name.startsWith(DATABASES))
						directories.add(name);
					return true;
				}

				let ismerge = REG_APPEND.test(name);
				if (ismerge)
					name = name.replace(REG_APPENDREPLACE, '/');

				let directory = getdirectory(name);
				let exists = stat(F.Path.join(target, name));

				// Executed scripts
				if (!exists && (directory === '/updates/' || directory === '/startup/'))
					exists = stat(F.Path.join(target, name + '_bk'));

				// Existing databases contain data of the app
				if (exists && (name.startsWith(DATABASES) || name.startsWith('/updates/') || name.startsWith('/startup')))
					return false;

				if (ismerge || ismergeable(name)) {
					let tmp = MERGE + merge.length;
					merge.push({ name: name, filename: F.Path.join(target, tmp) });
					return tmp;
				}

				if (!name.startsWith(DATABASES))
					files.add(name);

				return true;
			});
		} catch (e) {
			log(e, filename);
		}
	}

	// Merges files from bundles
	for (let item of merge) {
		if (isallowed(item.name) && !REG_SKIP.test(item.name)) {
			try {
				append(F.Path.join(target, item.name), F.Fs.readFileSync(item.filename), files.has(item.name));
				files.add(item.name);
			} catch (e) {
				log(e, item.name);
			}
		}
	}

	F.Fs.rmSync(F.Path.join(target, MERGE), { recursive: true, force: true });

	// Directories of the project
	for (let path of list.directories) {
		let name = normalize(path.substring(length));
		if (!REG_APPEND.test(name) || isdata(name)) {
			try {
				F.Fs.mkdirSync(F.Path.join(target, name), { recursive: true });
				directories.add(name);
			} catch (e) {
				log(e, name);
			}
		}
	}

	// Files of the project, files for merging must be the last
	var queue = project.filter(n => !n.type || n.type === 'data');
	var index = 0;

	var next = async function() {
		while (index < queue.length) {

			let item = queue[index++];
			let filename = F.Path.join(target, item.name);

			if (item.type === 'data') {
				if (stat(filename))
					continue;
			} else
				files.add(item.name);

			try {
				await copy(item.filename, filename);
			} catch (e) {
				log(e, item.name);
			}
		}
	};

	await Promise.all(Array.from({ length: THREADS }, next));

	for (let item of project) {
		if (item.type === 'append' || item.type === 'merge') {
			try {
				append(F.Path.join(target, item.name), F.Fs.readFileSync(item.filename), files.has(item.name));
				files.add(item.name);
				directories.add(getdirectory(item.name));
			} catch (e) {
				log(e, item.name);
			}
		}
	}

	directories.delete('/');

	var meta = {};
	meta.version = 1;
	meta.created = new Date();
	meta.total = 'v' + F.version_header;
	meta.node = F.version_node;
	meta.files = Array.from(files);
	meta.directories = Array.from(directories);
	F.Fs.writeFileSync(F.Path.join(target, 'bundle.json'), JSON.stringify(meta, null, '\t'));

	CONSOLE && console.timeEnd('Done');
}

// Downloads a bundle, the previous bundle is replaced only with a valid bundle
async function download(url, filename) {

	var tmp = filename + '.tmp';

	try {

		let response = await F.download(url, tmp);
		if (response && response.status !== 200)
			throw new Error('HTTP status ' + response.status);

		let file = await F.FsPromises.open(tmp, 'r');
		let buffer = Buffer.alloc(4096);

		try {
			await file.read(buffer, 0, buffer.length, 0);
		} finally {
			await file.close();
		}

		if (!REG_BUNDLE.test(buffer.toString('utf8')))
			throw new Error('Invalid bundle');

		await F.FsPromises.rename(tmp, filename);

	} catch (e) {
		F.error(e, 'Bundle: ' + url);
		await F.FsPromises.unlink(tmp).catch(NOOP);
	}
}

async function prepare() {

	try {
		if (F.Fs.readFileSync('bundles.debug')) {
			F.isBundle = true;
			F.dir(F.path.root('/.src/'));
			return;
		}
	} catch {}

	var bundles = F.path.root('/bundles/');
	var files;

	try {
		files = F.Fs.readdirSync(bundles);
	} catch {
		return;
	}

	if (!files.length)
		return;

	if (F.config.bundling !== 'shallow') {
		for (let name of files) {
			if (name.endsWith('.url')) {
				try {
					await download(F.Fs.readFileSync(F.Path.join(bundles, name), 'utf8').trim(), F.Path.join(bundles, name.substring(0, name.length - 4) + '.bundle'));
				} catch (e) {
					log(e, name);
				}
			}
		}
	}

	try {
		await extract();
	} catch (e) {
		log(e);
	}

	F.isBundle = true;
	F.dir(F.path.root('/.src/'));
}

exports.extract = function(callback, skip) {

	if (!callback)
		return new Promise(resolve => exports.extract(resolve, skip));

	if (skip)
		callback();
	else
		prepare().then(() => setImmediate(callback));
};
