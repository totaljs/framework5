/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

// A simple FlowStream ("source" --> "sink") must deliver a message in all modes: the main thread, a worker thread and a fork
const Helper = require('./flowstream-helper');
const PORT = 8513;

CONF.$imprint = false;

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('FlowStream', function(next) {
		Helper.run(function(output) {
			Test.print('FlowStream in the main thread', Helper.check(output.thread));
			Test.print('FlowStream in a worker thread', Helper.check(output.worker));
			Test.print('FlowStream in a fork', Helper.check(output.fork));
			next();
		});
	});

	Test.run();
});
