# Secret Files vendored editor build and review

## Rebuild

```sh
cd tools/secret-files
npm ci
npm run build
npm audit
```

Commit the lockfile and generated files in `docs/vendor/toast-ui/` together.
The website needs no npm/CDN access at runtime. The build does not change the
hosting origin or replace the rich-text editor.

TOAST UI Editor 3.2.3 is the latest npm release checked during this review, but
npm marks it deprecated/unsupported. Its ESM distribution embeds DOMPurify 2.3.3;
merely overriding the npm dependency does NOT fix that embedded copy. `build.cjs`
explicitly removes the embedded sanitizer and imports pinned DOMPurify 3.5.1,
then bundles it and the lockfile-pinned ProseMirror packages into a local script.
The build fails if the expected upstream sanitizer boundary changes.

The lockfile/build dependency audit reports zero known vulnerabilities at review
time. This is not proof that the generated editor has no vulnerabilities; npm
audits cannot discover arbitrary embedded or unpublished problems.

## Browser checks

Install Playwright separately, then run (adjust the module path as necessary):

```sh
NODE_PATH="$HOME/.local/share/browser-testing/node_modules" node tools/secret-files/test.cjs
```

Tests use a loopback HTTP server and Chromium. They check formatting, confirmed
links, several HTML/XSS payloads, inline script/handler blocking under CSP,
encryption roundtrip and tamper rejection, password dialog keyboard focus, and
recent-file permissions using mocked file handles. No real user files are read
or written. Remote requests and uncaught page errors fail the tests.

A malformed MathML mutation-XSS probe is rejected by TOAST UI's Markdown parser
with a TypeError; the test tolerates rejection only for that probe and checks
that execution has not occurred. This is a remaining parser robustness issue,
not evidence of a sandbox escape. The tests are regression checks, not a full
security audit or complete XSS corpus.

## Security boundary and remaining risks

- Application JavaScript is in `docs/javascripts/secret-files.js`; the HTML has
  no inline JavaScript. CSP permits same-origin scripts only, explicitly blocks
  script attributes, and does not allow `unsafe-inline` or `unsafe-eval` for
  scripts. Inline **styles** remain allowed because the rich-text editor uses
  dynamic inline styles.
- CSP still blocks connections, remote images, frames, objects, and forms.
  Confirmed outbound links can navigate to other sites.
- Analytics remains disabled with `usageStatistics: false`; its dormant code
  remains in upstream TOAST UI and network delivery is blocked by CSP.
- IndexedDB stores file handles/names/timestamps, not documents or passwords.
- Keeping this on the blog origin means other blog scripts share its IndexedDB
  and filesystem permission boundary. This change intentionally does not solve
  same-origin compromise or malicious hosting updates.
- The inactivity lock still only hides the editor; plaintext/passwords remain in
  memory. Browser extensions and local malware remain outside its protection.
- Save overwrites the selected file; maintain independent backups.
