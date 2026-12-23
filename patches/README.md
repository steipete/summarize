# Dependency patches

## adm-zip 0.6.1

The patch stops asynchronous extraction after a rejected directory so that the
callback fires only once. Keep it until an upstream release fixes that behavior.

Markdown-it's reference parser and inline HTML security fixes now come from
15.0.3. The retained regression tests exercise its ESM and CommonJS entrypoints
with unclosed reference labels/titles and four inline HTML constructs in
subprocesses with deadlines.

## domutils 4.1.2

Cheerio 1.2 in the extension linter still uses cheerio-select 2 and css-select 5.
Both expect the DOM adapter to export `isTag`. Re-export the predicate from
domhandler until both consumers use the current adapter API.
