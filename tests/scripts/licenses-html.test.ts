import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs without types
import { render } from '../../scripts/lib/render.mjs';
// @ts-expect-error plain mjs without types
import { generateLicensesHtml } from '../../scripts/lib/licenses-html.mjs';

const templates = {
  page: '<title>{{title}}</title><style>{{{resetCss}}}</style><a href="{{repositoryUrl}}">repo</a>{{{blocks}}}{{{texts}}}',
  block: '<dt><a href="{{licenseUrl}}">{{licenseId}}</a></dt><dd><ul>{{{packages}}}</ul></dd>',
  item: '<li><a href="{{url}}">{{name}}</a></li>',
  anchorItem: '<li><a href="#{{anchor}}">{{name}}</a></li>',
  text: '<section id="{{id}}"><h3>{{licenseId}}</h3><ul>{{{copyrights}}}</ul><pre>{{text}}</pre></section>',
  copyright: '<li>{{line}} ({{names}})</li>',
};

const texts: Record<string, string> = {
  '/p/alpha': 'Copyright (c) 2020 Ann\nPermission is granted.\n',
  '/p/beta': '  Copyright (c) 2021 Ben\nPermission is   granted.  ',
  '/p/gamma': 'Copyright <b>C</b> & co\nOther wording, copyright notice stays.',
};

function entry(name: string, license: string, extra: object = {}) {
  return {
    name,
    versions: ['9.8.7'],
    paths: [`/p/${name}`],
    license,
    author: 'Secret Author',
    description: 'Secret description',
    homepage: `https://example.org/${name}`,
    ...extra,
  };
}

const prod = {
  'MIT': [entry('alpha', 'MIT'), entry('beta', 'MIT'), entry('gamma', 'MIT')],
  'ISC': [entry('delta', 'ISC', { homepage: 'https://example.org/delta/v9.8.7' }), entry('epsilon', 'ISC', { homepage: undefined })],
  'MIT OR Apache-2.0': [entry('zeta', 'MIT OR Apache-2.0')],
};

function generate(overrides: object = {}) {
  return generateLicensesHtml({
    prod,
    repositoryUrl: 'https://example.org/repo',
    resetCss: '*{box-sizing:border-box}',
    templates,
    readText: (dir: string) => texts[dir] ?? '',
    ...overrides,
  }) as string;
}

describe('licenses-html', () => {
  const html = generate();

  it('lists every package name with its license', () => {
    for (const name of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta']) {
      expect(html).toContain(`>${name}</a>`);
    }
    expect(html).toContain('>MIT</a>');
    expect(html).toContain('>ISC</a>');
  });
  it('inlines the reset CSS unescaped', () => {
    expect(html).toContain('<style>*{box-sizing:border-box}</style>');
  });
  it('shares one text section per wording and lists the copyright lines of all its packages', () => {
    expect(html.split('Permission is granted.').length - 1).toBe(1);
    expect(html).toContain('<li>Copyright (c) 2020 Ann (alpha)</li>');
    expect(html).toContain('<li>Copyright (c) 2021 Ben (beta)</li>');
    expect(html).toMatch(/<li><a href="#text-1">alpha<\/a><\/li>/);
    expect(html).toMatch(/<li><a href="#text-1">beta<\/a><\/li>/);
    expect(html).toContain('<section id="text-2">');
  });
  it('keeps wording such as "copyright notice" in the shared text, not in the copyright lines', () => {
    expect(html).toContain('Other wording, copyright notice stays.');
  });
  it('keeps the homepage link for a package without a text', () => {
    expect(html).toContain('href="https://www.npmjs.com/package/delta"');
    expect(html).not.toContain('#text-3');
  });
  it('escapes HTML in license text', () => {
    expect(html).toContain('Copyright &lt;b&gt;C&lt;/b&gt; &amp; co');
    expect(html).not.toContain('<b>');
  });
  it('contains no script', () => {
    expect(html).not.toContain('<script');
  });
  it('uses the homepage, or the npm fallback for a version in the URL or a missing homepage', () => {
    expect(html).toContain('href="https://example.org/zeta"');
    expect(html).toContain('href="https://www.npmjs.com/package/delta"');
    expect(html).toContain('href="https://www.npmjs.com/package/epsilon"');
  });
  it('links license identifiers to SPDX', () => {
    expect(html).toContain('href="https://spdx.org/licenses/MIT.html"');
    expect(html).toContain('href="https://spdx.org/licenses/ISC.html"');
  });
  it('leaks no versions, authors, descriptions or paths', () => {
    for (const secret of ['9.8.7', 'Secret Author', 'Secret description', '/p/alpha']) {
      expect(html).not.toContain(secret);
    }
  });
  it('lists a package installed in several versions once', () => {
    const multi = { MIT: [entry('alpha', 'MIT', { versions: ['1.0.0', '2.0.0'], paths: ['/p/alpha', '/p/alpha2'] })] };
    expect(generate({ prod: multi }).split('>alpha</a>').length - 1).toBe(1);
  });
  it('fails on an unknown placeholder in a template', () => {
    expect(() => generate({ templates: { ...templates, item: '<li>{{name}} {{typo}}</li>' } })).toThrow(/typo/);
  });
});

describe('render', () => {
  it('escapes double braces and keeps triple braces', () => {
    expect(render('{{a}}|{{{b}}}', { a: '<i>&"\'', b: '<i>' })).toBe('&lt;i&gt;&amp;&quot;&#39;|<i>');
  });
  it('throws for a missing value', () => {
    expect(() => render('{{a}}', {})).toThrow(/a/);
  });
  it('throws for an unused value', () => {
    expect(() => render('x', { a: '1' })).toThrow(/a/);
  });
});
