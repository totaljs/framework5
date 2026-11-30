/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8497;

CONF.$imprint = false;

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('BLOCKED()', function(next) {

		var errors = [];
		var attempts = function($, limit) {
			var count = 0;
			while (!BLOCKED($, limit)) {
				if (++count > 100)
					break;
			}
			return count;
		};

		// A custom key
		var key = 'user@example.com';
		var count = attempts(key, 3);

		if (count !== 4 || !BLOCKED(key, 3))
			errors.push('A string key is not blocked after the limit: ' + count);

		if (BLOCKED('another-key', 3))
			errors.push('Another key is blocked');

		BLOCKED(key, -1);

		if (F.temporary.bans[key] || BLOCKED(key, 3))
			errors.push('The string key was not unblocked');

		// The object with "ip" works as before and it doesn't share the counter with a string
		var $ = { ip: '10.0.0.1' };
		count = attempts($, 3);

		if (count !== 4 || !BLOCKED($, 3) || !BLOCKED('10.0.0.1', 3))
			errors.push('The IP address is not blocked after the limit: ' + count);

		BLOCKED($, null);

		if (F.temporary.bans[$.ip])
			errors.push('The IP address was not unblocked');

		BLOCKED(key, -1);
		BLOCKED('another-key', -1);

		Test.print('BLOCKED() with a string key', errors.length ? errors.join('; ') : null);
		next();
	});

	Test.run();
});
