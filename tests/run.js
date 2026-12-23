require('../index');

var tests = [];

tests.push('aimodel.js');
tests.push('common/request-cancellation.js');
tests.push('common/mcp.js');
tests.push('common/mcp-code.js');
// tests.push('bundles/run.js');
// tests.push('common/utils.js');
// tests.push('tms/index.js');
tests.push('common/htmlparser.js');
tests.push('common/mail-attachments.js');
tests.push('minificators/index.js');
tests.push('nosql/index.js');
tests.push('proxy/index.js');
tests.push('routing/index.js');
tests.push('schemas/index.js');
tests.push('server/index.js');
tests.push('staticfiles/index.js');
tests.push('common/fixes.js');
tests.push('common/http-fixes.js');
tests.push('common/querybuilder-fixes.js');
tests.push('common/workers-fixes.js');
tests.push('common/views-fixes.js');
tests.push('common/services-fixes.js');
tests.push('common/mcp-fixes.js');
tests.push('common/pending-requests.js');
tests.push('common/websocketclient-ping.js');
tests.push('common/runtime-script.js');
tests.push('common/client-sqlite.js');
tests.push('common/querybuilder-sqlite.js');
tests.push('common/client-postgresql-pooling.js');
tests.push('common/memorize-exit.js');
tests.push('common/blocked.js');
tests.push('common/config-local.js');
tests.push('common/mcp-docs.js');
tests.push('common/mcp-revisions.js');
tests.push('common/static-traversal.js');
tests.push('common/multipart-limits.js');
tests.push('common/websocket-limits.js');
tests.push('common/websocket-frames.js');
tests.push('common/nosql-dates.js');
tests.push('common/cors.js');
tests.push('common/csrf.js');
tests.push('common/markdown-xss.js');
tests.push('common/actions-input.js');
tests.push('common/actions-output.js');
tests.push('common/websocket-close.js');
tests.push('common/backup.js');
tests.push('common/bundle.js');
tests.push('common/bundles.js');
tests.push('common/uibuilder.js');
tests.push('common/tangular.js');
tests.push('common/flowstream.js');
tests.push('common/templates.js');
tests.push('common/staticfiles-free.js');
tests.push('common/translate.js');
tests.push('common/runtime-compat.js');
tests.push('common/nosql-hints.js');
tests.push('common/clone.js');
tests.push('common/flowstream-events.js');
tests.push('common/flowstream-cloning.js');
tests.push('common/flowstream-orphan.js');
tests.push('common/pipeline-paths.js');
tests.push('common/filestorage-safety.js');
tests.push('common/filestorage-log.js');
tests.push('common/jsonschema.js');
tests.push('common/nosql-writes.js');
tests.push('common/querybuilder-input.js');
tests.push('common/routing-lookup.js');
tests.push('common/controller-responses.js');
tests.push('common/builders-fixes.js');
tests.push('common/utils-fixes.js');
tests.push('common/request-fixes.js');
tests.push('common/streamers-fixes.js');
tests.push('common/proxy-tunnel.js');
tests.push('common/websocket-messages.js');
tests.push('common/flowstream-fixes.js');
tests.push('common/flowstream-module.js');
tests.push('common/tms-messages.js');
tests.push('common/api-calls.js');
tests.push('common/mail-connections.js');
tests.push('common/htmlparser-content.js');
tests.push('common/cms.js');
tests.push('common/markdown-content.js');
tests.push('common/macros.js');
tests.push('common/cron-schedule.js');
tests.push('common/debug-watcher.js');
tests.push('common/images.js');
tests.push('common/ldap.js');
tests.push('common/release-watcher.js');
tests.push('common/viewengine.js');

console.log('==========================================');
console.log('Total.js v5 unit tests');
console.log('==========================================');
console.log('');
console.time('DONE');

tests.wait(function(filename, next) {

	var key = '----> ' + filename;
	console.time(key);

	var path = Total.Path.join(process.mainModule.path, Total.Path.dirname(filename));
	var scr = Total.Path.basename(filename);
	SHELL('node ' + scr, function(err, response) {
		if (err) {
			setTimeout(() => process.exit(1), 1);
			throw new Error(filename + ': ' + response);
		}
		console.timeEnd(key);
		next();
	}, path);
}, function() {
	console.log('');
	console.timeEnd('DONE');
});
