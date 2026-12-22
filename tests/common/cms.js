/* eslint-disable */
require('../../index');
require('../../test');

// Compiling and rendering of CMS pages
const WIDGETS = [
	{ id: 'config', css: '.a{color:red}', js: 'var a = 1;', render: (opt, next) => next('[' + opt.config.v + ']') },
	{ id: 'html', render: (opt, next) => next(opt.html) },
	{ id: 'async', render: (opt, next) => setTimeout(next, 5, 'ASYNC') },
	{ id: 'cached', render: (opt, next) => next('[' + opt.config.v + ']', false, true) },
	{ id: 'static', css: '.s{top:0}' },
	{ id: 'error', render: () => { throw new Error('widget error'); } },
	{ id: 'reject', render: async () => { throw new Error('widget reject'); } }
];

function check(name, value, expected) {
	if (typeof(value) !== 'string')
		value = JSON.stringify(value);
	if (typeof(expected) !== 'string')
		expected = JSON.stringify(expected);
	Test.print(name, value === expected ? null : ('Expected: ' + expected + ', found: ' + value));
}

function widget(id, config, body, attrs) {
	return '<div' + (attrs ? (' ' + attrs) : '') + ' data-cms="' + id + '__' + encodeURIComponent(JSON.stringify(config || {})) + '">' + (body == null ? 'x' : body) + '</div>';
}

function navigation(attrs) {
	return '<script type="text/navigation"' + attrs + '>{{ value.name }}</script>';
}

function render(html, meta, layout) {
	return F.TCMS.compile(html, WIDGETS).render(meta || {}, layout);
}

async function failed(html, meta) {
	try {
		return 'rendered: ' + await render(html, meta);
	} catch (e) {
		return e.message;
	}
}

Test.push('CMS: compile()', async function(next) {

	check('widgets', await render('<p>1</p>' + widget('config', { v: 1 }) + '<p>2</p>' + widget('async') + '<p>3</p>'), '<p>1</p><div>[1]</div><p>2</p><div>ASYNC</div><p>3</p>');
	check('data-cms-id', await render('<p>1</p>' + widget('config', { v: 1 }, 'x', 'class="CMS_widget a" data-cms-id="u1"')), '<p>1</p><div class="a" data-cms-id="u1">[1]</div>');
	check('missing widget', await render('<p>1</p>' + widget('unknown') + '<p>2</p>'), '<p>1</p><p>2</p>');
	check('widget without render', await render(widget('static', null, 'price $& and $$ and $\'')), '<div>price $& and $$ and $\'</div>');
	check('widget in the widget without render', await render(widget('static', null, widget('config', { v: 1 }))), '<div><div>[1]</div></div>');
	check('invalid config', await render('<div data-cms="config__%E0%A4%A">x</div>'), '<div>[undefined]</div>');

	let nested = '<div>'.repeat(200) + 'x' + '</div>'.repeat(200);
	check('nested elements', await render(widget('html', null, nested) + '<p>1</p>'), '<div>' + nested + '</div><p>1</p>');
	check('similar tag name', await render(widget('html', null, '<divider>1</divider>') + '<p>1</p>'), '<div><divider>1</divider></div><p>1</p>');
	check('different element', await render('<section data-cms="html__%7B%7D"><div>1</div>2</section><p>1</p>'), '<section><div>1</div>2</section><p>1</p>');

	global.CMSHACK = 0;
	check('content with marks', await render('<b>~WIDGET#0]+(global.CMSHACK=1)+[0~</b><i>~WIDGET0~ ~WIDGETLAYOUT~ ~WIDGET</i>', { body: 'BODY' }), '<b>~WIDGET#0]+(global.CMSHACK=1)+[0~</b><i>~WIDGET0~ ~WIDGETLAYOUT~ ~WIDGET</i>');
	check('content is not evaluated', global.CMSHACK, 0);

	let html = widget('config', { v: 1 }) + widget('config', { v: 2 });
	let cms = F.TCMS.compile(html, WIDGETS, true);
	check('used: CSS only once', cms.css, '.a{color:red}');
	check('used: JS only once', cms.js, 'var a=1;');

	let changed = { id: 'config', css: '.a{top:0}' };
	F.TCMS.compile(html, [changed]);
	changed.css = '.b{top:0}';
	check('changed CSS', F.TCMS.compile(html, [changed]).css, '.b{top:0}');

	let widgets = F.TCMS.widgets('<div data-cms-id="u1" data-cms="config__%7B%22v%22%3A1%7D">x</div>');
	check('widgets()', widgets.map(n => [n.id, n.uid, n.html, n.config, n.body]), [['config', 'u1', 'x', { v: 1 }, '<div data-cms-id="u1">~BEG~x~END~</div>']]);
	check('run() without id', typeof(F.TCMS.run('<script total>exports.config = {};</script>').id), 'string');

	next();
});

Test.push('CMS: classes', async function(next) {

	check('CMS_unwrap', await render('<div class="CMS_unwrap a"><div>1</div></div><p>2</p>'), '<div>1</div><p>2</p>');
	check('CMS_unwrap in the widget', await render('<p>1</p>' + widget('config', { v: 1 }, 'x', 'class="CMS_unwrap"')), '<p>1</p>[1]');
	check('CMS_trash', await render('<div class="CMS_trash"><div>1</div>2</div><img src="a.png" class="CMS_editor"><i>3</i>'), '<i>3</i>');
	check('CMS_trash: unclosed', await render('<i>1</i><p class="CMS_trash x">2'), '<i>1</i><p class="x">2');

	let cms = F.TCMS.compile('<p>CMS_expression CMS_multiple</p><div style="color:red;" class="CMS_multiple" data-cms-id="m"><div>1</div><b class="CMS_expression">2</b></div><i class="CMS_expression">3</i>', []);
	check('CMS_multiple', cms.multiple.map(n => [n.id, n.body, n.expressions.length]), [['m', '<div>1</div><b class="CMS_expression">2</b>', 1]]);
	check('CMS_expression', cms.expressions.map(n => n.text), ['3']);

	next();
});

Test.push('CMS: navigation and layout', async function(next) {

	let nav = { navigation: id => ({ name: id }) };

	check('navigation', await render('<p>' + navigation(' id="main"') + '</p>', nav), '<p>main</p>');
	check('navigation as object', await render('<p>' + navigation(' id="main"') + '</p>', { navigation: {} }), '<p></p>');
	check('navigation without name', (await render(navigation('') + '<p>1</p>', nav)).indexOf('<p>1</p>') !== -1, true);
	check('unclosed navigation', (await render('<p>1</p><script type="text/navigation" id="a">', nav)).indexOf('<p>1</p>'), 0);

	let layout = F.TCMS.compile(navigation(' id="top"') + '<div id="CMS"><div>old</div></div><i>F</i>', []);
	nav.inlinecache = {};

	for (let i = 0; i < 2; i++) {
		nav.body = '';
		check('layout with inlinecache ' + (i + 1), await render('<p>' + navigation(' id="page"') + '</p>', nav, layout), 'top<div id="CMS"><p>page</p></div><i>F</i>');
	}

	next();
});

Test.push('CMS: render()', async function(next) {

	check('same uid', await render(widget('cached', { v: 1 }) + widget('cached', { v: 2 })), '<div>[1]</div><div>[2]</div>');
	check('error', await failed(widget('error')), 'widget error');
	check('error in the next widget', await failed(widget('async') + widget('error') + widget('async')), 'widget error');
	check('async error', await failed(widget('reject')), 'widget reject');

	let count = 0;
	let cms = F.TCMS.compile(widget('empty'), [{ id: 'empty', render: function(opt, next) { count++; next('', true, true); next('2'); } }]);
	await cms.render({});
	await cms.render({});
	check('cache of the empty response', count, 1);

	cms = F.TCMS.compile(widget('url'), [{ id: 'url', render: (opt, next) => next(opt.url, false, true) }]);

	let meta = { widgets: [{ id: 'url', cache: 'url' }] };
	for (let i = 0; i < 2500; i++) {
		meta.url = '/' + i;
		if (await cms.render(meta) !== '<div>/' + i + '</div>')
			count = -1;
	}

	check('cache by URL', count, 1);
	check('cache limit', Object.keys(cms.cache).length <= 1000, true);

	let many = F.TCMS.compile(widget('html').repeat(20000), WIDGETS);
	check('20,000 widgets', (await many.render({})).length, '<div>x</div>'.length * 20000);

	next();
});

setTimeout(() => Test.run(() => process.exit(0)), 100);
