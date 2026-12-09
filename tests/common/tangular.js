/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8512;

CONF.$imprint = false;

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('Tangular', function(next) {

		// Templates are used for generating of a code (Flow components): an apostrophe can't be encoded
		var inputs = '{ id: \'payload\', name: \'Payload\' }';
		var output = Tangular.render('exports.inputs = [{{ inputs }}];', { inputs: inputs });
		var valid = false;

		try {
			var scope = {};
			new Function('exports', output)(scope);
			valid = scope.inputs.length === 1 && scope.inputs[0].id === 'payload';
		} catch (e) {}

		Test.print('An apostrophe is not encoded', output === 'exports.inputs = [' + inputs + '];' && valid ? null : output);

		output = Tangular.render('{{ value }}', { value: '<a href="x">Tom & Jerry</a>' });
		Test.print('HTML characters are encoded', output === '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&lt;/a&gt;' ? null : output);

		output = Tangular.render('{{ value | raw }}', { value: '<b>\'"&</b>' });
		Test.print('The "raw" helper', output === '<b>\'"&</b>' ? null : output);

		next();
	});

	Test.run();
});
