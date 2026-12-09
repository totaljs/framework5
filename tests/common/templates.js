/* eslint-disable */

// Templates of the framework (the error page and the page of the paused server) are a part of the code (controller.js)
// The framework doesn't read them from files: a framework copied without ".html" files ended each error with "ENOENT"

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Path = require('path');

const PORT = 8515;

CONF.$imprint = false;

ROUTE('GET /error/', function($) {
	$.fallback(500, new Error('Custom problem'));
});

F.run({ port: PORT, release: false, watcher: false });

function request(url) {
	return new Promise(resolve => REQUEST({ method: 'GET', url: 'http://127.0.0.1:' + PORT + url, callback: (err, res) => resolve({ status: res ? res.status : 0, body: res && res.body ? res.body + '' : '' }) }));
}

ON('ready', function() {

	Test.push('Templates', async function(next) {

		var res;

		try {

			// Routes are prepared for searching after the start of the server
			await new Promise(resolve => setTimeout(resolve, 1000));

			Test.print('The framework doesn\'t contain files with the templates', !Fs.existsSync(Path.join(F.config.$total5, 'error.html')) && !Fs.existsSync(Path.join(F.config.$total5, 'pause.html')) ? null : 'The files exist');

			res = await request('/missing/');
			Test.print('The error page: 404', res.status === 404 && res.body.indexOf('class="table"') !== -1 && res.body.indexOf('<b>404</b>') !== -1 && res.body.indexOf('Not Found') !== -1 ? null : res.status + ': ' + res.body.substring(0, 200));

			res = await request('/error/');
			Test.print('The error page: an error of a route', res.status === 500 && res.body.indexOf('<b>500</b>') !== -1 ? null : res.status + ': ' + res.body.substring(0, 200));

			PAUSESERVER('Updating');
			res = await request('/');
			Test.print('The pause page', res.status === 503 && res.body.indexOf('<td>Updating</td>') !== -1 && res.body.indexOf('window.location.reload()') !== -1 ? null : res.status + ': ' + res.body.substring(0, 200));
			PAUSESERVER('Updating');

			res = await request('/missing/');
			Test.print('The error page after the pause', res.status === 404 && res.body.indexOf('<b>404</b>') !== -1 ? null : res.status + ': ' + res.body.substring(0, 200));

		} catch (e) {
			Test.print('Templates', e + '');
		}

		next();
	});

	Test.run();
});
